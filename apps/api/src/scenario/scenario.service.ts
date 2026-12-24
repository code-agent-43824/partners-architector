import { isDeepStrictEqual } from 'node:util';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type Clause,
  type ClauseSignoff,
  ClauseStatus,
  type ClauseVersion,
  Prisma,
} from '@prisma/client';

import type { AuthUser } from '../auth/auth.types';
import { sessionCompletedError } from '../common/open-case.guard';
import { assertCanAccessOwned } from '../common/ownership';
import { PrismaService } from '../prisma/prisma.service';
import type { SaveVersionDto, SetSignoffDto, StructuredData, UpdateClauseDto } from './dto';
import { hasClauseContent, sanitizeClauseHtml } from './html-sanitizer';

/** Question fields surfaced alongside a clause for the scenario walk (FR-3.3). */
const questionSelect = {
  number: true,
  title: true,
  prompt: true,
  helperQuestions: true,
  category: true,
  isSensitive: true,
  orderIndex: true,
} as const;

/**
 * The relations the web needs on every clause it renders. Reads *and* writes
 * return this shape so the client can trust a mutation response as a drop-in
 * cache replacement (it renders `clause.question`/`clause.signoffs` directly).
 */
const clauseInclude = { question: { select: questionSelect }, signoffs: true } as const;

function isMissingRow(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';
}

/** No such row any more: the block has moved on from the version the change was made to. */
function rethrowAsChanged(error: unknown): never {
  if (isMissingRow(error)) {
    throw new ConflictException({
      message: 'The block has been changed since it was loaded',
      code: 'clause_changed',
    });
  }
  throw error;
}

/**
 * The scenario walk: read the instantiated blocks (clauses) of a session and
 * drive their statuses (FR-3.2–3.6). Clauses are scoped through their session's
 * partnership owner (SEC-5). Instantiation of the 30 blocks happens on session
 * creation (see SessionsService).
 */
@Injectable()
export class ScenarioService {
  constructor(private readonly prisma: PrismaService) {}

  async listClauses(user: AuthUser, partnershipId: string, sessionId: string): Promise<Clause[]> {
    await this.assertSessionAccess(user, partnershipId, sessionId);
    return this.prisma.clause.findMany({
      where: { sessionId },
      orderBy: { question: { orderIndex: 'asc' } },
      include: clauseInclude,
    });
  }

  /**
   * Set a partner's sign-off on a clause (FR-4.3): per-partner `agreed` with a
   * timestamp. A clause is "fully confirmed" once every partner has agreed —
   * the web derives that from the sign-offs returned by {@link listClauses}.
   */
  async setSignoff(
    user: AuthUser,
    partnershipId: string,
    sessionId: string,
    clauseId: string,
    partnerId: string,
    dto: SetSignoffDto,
  ): Promise<ClauseSignoff> {
    await this.assertSessionAccess(user, partnershipId, sessionId);
    const clause = await this.prisma.clause.findUnique({
      where: { id: clauseId },
      select: { sessionId: true },
    });
    if (!clause || clause.sessionId !== sessionId) {
      throw new NotFoundException('Clause not found');
    }
    const partner = await this.prisma.partner.findUnique({
      where: { id: partnerId },
      select: { partnershipId: true },
    });
    if (!partner || partner.partnershipId !== partnershipId) {
      throw new NotFoundException('Partner not found');
    }
    const signedAt = dto.agreed ? new Date() : null;
    return this.inOpenSession(sessionId, (tx) =>
      tx.clauseSignoff.upsert({
        where: { clauseId_partnerId: { clauseId, partnerId } },
        update: { agreed: dto.agreed, signedAt },
        create: { clauseId, partnerId, agreed: dto.agreed, signedAt },
      }),
    );
  }

  async updateClause(
    user: AuthUser,
    partnershipId: string,
    sessionId: string,
    clauseId: string,
    dto: UpdateClauseDto,
  ): Promise<Clause> {
    await this.assertSessionAccess(user, partnershipId, sessionId);
    await this.assertKnownPartners(partnershipId, dto.structuredData);
    return this.inOpenSession(sessionId, (tx) => this.applyUpdate(tx, sessionId, clauseId, dto));
  }

  private async applyUpdate(
    tx: Prisma.TransactionClient,
    sessionId: string,
    clauseId: string,
    dto: UpdateClauseDto,
  ): Promise<Clause> {
    const clause = await this.getClauseInSession(clauseId, sessionId, tx);
    const text =
      dto.text === undefined || dto.text === null ? dto.text : sanitizeClauseHtml(dto.text);

    const statusData: { status?: ClauseStatus; naReason?: string | null } = {};
    if (dto.status !== undefined) {
      // FR-3.4: "agreed" is only available when there is agreement text —
      // counting sanitized text being set in the same request.
      const effectiveText = text !== undefined ? text : clause.text;
      if (dto.status === ClauseStatus.agreed && !hasClauseContent(effectiveText)) {
        throw new ConflictException('A block can be marked agreed only when it has agreement text');
      }
      statusData.status = dto.status;
      // FR-3.6: keep the reason only while the block is "not applicable".
      statusData.naReason =
        dto.status === ClauseStatus.not_applicable ? (dto.naReason ?? null) : null;
    } else if (
      text !== undefined &&
      clause.status === ClauseStatus.agreed &&
      !hasClauseContent(text)
    ) {
      // FR-3.4 again: a block whose text was cleared is no longer agreed.
      statusData.status = ClauseStatus.in_progress;
    }

    const data = {
      // FR-4.1/4.2: capture formulation text + rationale. Source stays
      // `manual` (default) until AI drafting arrives in Phase 7.
      ...(text !== undefined ? { text } : {}),
      ...(dto.rationale !== undefined ? { rationale: dto.rationale } : {}),
      ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      // FR-5.7/5.8: structured shares (block №5) / meaning of shares (block №6).
      ...(dto.structuredData !== undefined
        ? { structuredData: dto.structuredData as Prisma.InputJsonValue }
        : {}),
      ...statusData,
    };

    // FR-4.4: a transition to "agreed" is a significant event — snapshot the
    // agreed formulation as a version alongside the update.
    const becameAgreed =
      dto.status === ClauseStatus.agreed && clause.status !== ClauseStatus.agreed;
    // FR-4.3: partners confirm particular content, so changing it voids their
    // sign-offs. The rationale only explains the wording and keeps them.
    const contentChanged =
      (text !== undefined && (text ?? '') !== (clause.text ?? '')) ||
      (dto.structuredData !== undefined &&
        !isDeepStrictEqual(dto.structuredData, clause.structuredData));
    const where = {
      id: clauseId,
      ...(dto.expectedUpdatedAt ? { updatedAt: new Date(dto.expectedUpdatedAt) } : {}),
    };
    if (contentChanged) {
      await this.clearSignoffs(tx, clauseId);
    }
    let updated: Clause;
    try {
      updated = await tx.clause.update({ where, data, include: clauseInclude });
    } catch (error) {
      // The same change sent again because its first answer never arrived.
      const isRepeat = Object.entries(data).every(([field, value]) =>
        isDeepStrictEqual(value ?? null, clause[field as keyof Clause] ?? null),
      );
      if (isRepeat && isMissingRow(error)) {
        return tx.clause.findUniqueOrThrow({ where: { id: clauseId }, include: clauseInclude });
      }
      return rethrowAsChanged(error);
    }
    if (becameAgreed) {
      await tx.clauseVersion.create({ data: this.versionData(updated, null) });
    }
    return updated;
  }

  async listVersions(
    user: AuthUser,
    partnershipId: string,
    sessionId: string,
    clauseId: string,
  ): Promise<ClauseVersion[]> {
    await this.assertSessionAccess(user, partnershipId, sessionId);
    await this.getClauseInSession(clauseId, sessionId);
    return this.prisma.clauseVersion.findMany({
      where: { clauseId },
      orderBy: { editedAt: 'desc' },
    });
  }

  /** Explicitly snapshot the clause's current formulation as a version (FR-4.4). */
  async saveVersion(
    user: AuthUser,
    partnershipId: string,
    sessionId: string,
    clauseId: string,
    dto: SaveVersionDto,
  ): Promise<ClauseVersion> {
    await this.assertSessionAccess(user, partnershipId, sessionId);
    const clause = await this.getClauseInSession(clauseId, sessionId);
    return this.prisma.clauseVersion.create({ data: this.versionData(clause, dto.note ?? null) });
  }

  /**
   * Roll the clause back to a past version (FR-4.4). The current formulation is
   * snapshotted first, so a restore never loses work and can itself be undone.
   */
  async restoreVersion(
    user: AuthUser,
    partnershipId: string,
    sessionId: string,
    clauseId: string,
    versionId: string,
  ): Promise<Clause> {
    await this.assertSessionAccess(user, partnershipId, sessionId);
    await this.getClauseInSession(clauseId, sessionId);
    const version = await this.prisma.clauseVersion.findUnique({ where: { id: versionId } });
    if (!version || version.clauseId !== clauseId) {
      throw new NotFoundException('Version not found');
    }
    // Re-sanitize on restore: versions snapshotted before the write-side
    // sanitizer went live may still carry unsanitized editor HTML.
    const text = version.text === null ? null : sanitizeClauseHtml(version.text);
    // Versions saved before shares were recorded hold null: keep the current ones.
    const structuredData = version.structuredData;
    return this.inOpenSession(sessionId, async (tx) => {
      const clause = await this.getClauseInSession(clauseId, sessionId, tx);
      await tx.clauseVersion.create({ data: this.versionData(clause, null) });
      const sharesChanged =
        structuredData !== null && !isDeepStrictEqual(structuredData, clause.structuredData ?? {});
      if ((text ?? '') !== (clause.text ?? '') || sharesChanged) {
        await this.clearSignoffs(tx, clauseId);
      }
      return tx.clause.update({
        where: { id: clauseId },
        data: {
          text,
          rationale: version.rationale,
          status: version.status,
          naReason:
            version.status === ClauseStatus.not_applicable
              ? (version.naReason ?? clause.naReason)
              : null,
          ...(structuredData === null
            ? {}
            : { structuredData: structuredData as Prisma.InputJsonValue }),
        },
        include: clauseInclude,
      });
    });
  }

  private async assertSessionAccess(
    user: AuthUser,
    partnershipId: string,
    sessionId: string,
  ): Promise<void> {
    const partnership = await this.prisma.partnership.findUnique({
      where: { id: partnershipId },
      select: { ownerAccountId: true },
    });
    if (!partnership) {
      throw new NotFoundException('Partnership not found');
    }
    assertCanAccessOwned(user, partnership.ownerAccountId);
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { partnershipId: true },
    });
    if (!session || session.partnershipId !== partnershipId) {
      throw new NotFoundException('Session not found');
    }
  }

  /**
   * Runs a change to a block together with a write to its session's row, so that
   * a change and a completion cannot pass each other: the later of the two waits
   * for the first. A change that comes second is refused; a completion that does
   * starts over and stores the change (SessionsService.complete).
   */
  private inOpenSession<T>(
    sessionId: string,
    change: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      const open = await tx.$executeRaw`
        UPDATE session SET status = status WHERE id = ${sessionId}::uuid AND status <> 'completed'`;
      if (open === 0) {
        throw sessionCompletedError();
      }
      return change(tx);
    });
  }

  private async getClauseInSession(
    clauseId: string,
    sessionId: string,
    client: Prisma.TransactionClient = this.prisma,
  ): Promise<Clause> {
    const clause = await client.clause.findUnique({ where: { id: clauseId } });
    if (!clause || clause.sessionId !== sessionId) {
      throw new NotFoundException('Clause not found');
    }
    return clause;
  }

  private async assertKnownPartners(
    partnershipId: string,
    structuredData: StructuredData | undefined,
  ): Promise<void> {
    const ids = structuredData?.shares?.allocations.map((item) => item.partnerId) ?? [];
    if (ids.length === 0) {
      return;
    }
    const known = await this.prisma.partner.count({ where: { partnershipId, id: { in: ids } } });
    if (known !== ids.length) {
      throw new BadRequestException('Shares may only be given to partners of this partnership');
    }
  }

  private async clearSignoffs(tx: Prisma.TransactionClient, clauseId: string): Promise<void> {
    await tx.clauseSignoff.updateMany({
      where: { clauseId, agreed: true },
      data: { agreed: false, signedAt: null },
    });
  }

  private versionData(
    clause: Pick<Clause, 'id' | 'text' | 'rationale' | 'status' | 'naReason' | 'structuredData'>,
    note: string | null,
  ) {
    return {
      clauseId: clause.id,
      text: clause.text,
      rationale: clause.rationale,
      status: clause.status,
      naReason: clause.naReason,
      structuredData: (clause.structuredData ?? {}) as Prisma.InputJsonValue,
      note,
    };
  }
}
