import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type Session, SessionKind, SessionStatus } from '@prisma/client';

import { AgreementService } from '../agreement/agreement.service';
import type { AuthUser } from '../auth/auth.types';
import { assertCanAccessOwned } from '../common/ownership';
import { PrismaService } from '../prisma/prisma.service';
import { QUESTION_SET_VERSION } from '../seed/questions';
import type { CreateSessionDto } from './dto';

/** A session needs at least this many partners before it can be started (FR-2.3/2.5). */
export const MIN_PARTNERS_TO_START = 2;

/** Each retry waits for the change that got in the way, so a few are plenty. */
const COMPLETION_ATTEMPTS = 10;

function notInProgress(): ConflictException {
  return new ConflictException('Only an in-progress session can be completed');
}

/**
 * Sessions are scoped through their partnership's owner (SEC-5). The status
 * lifecycle is draft → in_progress → completed; starting a session enforces
 * the deferred "≥2 partners" rule. A completed session is read-only
 * (OpenCaseGuard) until it is reopened. The web warns about what is still open
 * before completing (FR-2.5); the architect decides, nothing is refused here.
 * Completing stores the protocol, so later changes to the case do not alter it.
 */
@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly agreement: AgreementService,
  ) {}

  async list(user: AuthUser, partnershipId: string): Promise<Session[]> {
    await this.assertPartnershipAccess(user, partnershipId);
    return this.prisma.session.findMany({
      where: { partnershipId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async get(user: AuthUser, partnershipId: string, sessionId: string): Promise<Session> {
    await this.assertPartnershipAccess(user, partnershipId);
    return this.getOwnedSession(partnershipId, sessionId);
  }

  async create(user: AuthUser, partnershipId: string, dto: CreateSessionDto): Promise<Session> {
    await this.assertPartnershipAccess(user, partnershipId);
    if (dto.kind === SessionKind.review) {
      const baseline = await this.prisma.session.findUnique({
        where: { id: dto.baselineSessionId },
      });
      if (!baseline || baseline.partnershipId !== partnershipId) {
        throw new BadRequestException('Baseline session not found in this partnership');
      }
    }
    // FR-3.1: instantiate the 30 methodology blocks of the current question-set
    // version as clauses, atomically with the session. (Review sessions start
    // blank too; copying agreed wording from the baseline is FR-9.3, Phase 5.)
    const questions = await this.prisma.question.findMany({
      where: { questionSetVersion: QUESTION_SET_VERSION },
      orderBy: { orderIndex: 'asc' },
      select: { id: true },
    });
    return this.prisma.$transaction(async (tx) => {
      const session = await tx.session.create({
        data: {
          partnershipId,
          kind: dto.kind,
          title: dto.title ?? null,
          baselineSessionId: dto.kind === SessionKind.review ? dto.baselineSessionId : null,
        },
      });
      if (questions.length > 0) {
        await tx.clause.createMany({
          data: questions.map((question) => ({ sessionId: session.id, questionId: question.id })),
        });
      }
      return session;
    });
  }

  async start(user: AuthUser, partnershipId: string, sessionId: string): Promise<Session> {
    await this.assertPartnershipAccess(user, partnershipId);
    const session = await this.getOwnedSession(partnershipId, sessionId);
    if (session.status !== SessionStatus.draft) {
      throw new ConflictException('Only a draft session can be started');
    }
    const partnerCount = await this.prisma.partner.count({ where: { partnershipId } });
    if (partnerCount < MIN_PARTNERS_TO_START) {
      throw new ConflictException(
        `A session needs at least ${MIN_PARTNERS_TO_START} partners to start`,
      );
    }
    return this.prisma.session.update({
      where: { id: sessionId },
      data: { status: SessionStatus.in_progress, startedAt: new Date() },
    });
  }

  async complete(user: AuthUser, partnershipId: string, sessionId: string): Promise<Session> {
    await this.assertPartnershipAccess(user, partnershipId);
    for (let attempt = 1; ; attempt += 1) {
      const session = await this.getOwnedSession(partnershipId, sessionId);
      if (session.status !== SessionStatus.in_progress) {
        throw notInProgress();
      }
      try {
        return await this.storeCompletion(sessionId);
      } catch (error) {
        const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null;
        if (code === 'P2025') {
          throw notInProgress(); // completed by a simultaneous request
        }
        // A block or the session changed meanwhile: start over from what is there now.
        if (code !== 'P2034' || attempt === COMPLETION_ATTEMPTS) {
          throw error;
        }
      }
    }
  }

  private storeCompletion(sessionId: string): Promise<Session> {
    return this.prisma.$transaction(
      async (tx) => {
        const completed = await tx.session.update({
          where: { id: sessionId, status: SessionStatus.in_progress },
          data: { status: SessionStatus.completed, completedAt: new Date() },
        });
        await this.agreement.saveSnapshot(tx, sessionId);
        return completed;
      },
      // The snapshot takes several queries, which must all see the same data. It
      // is also what makes this fail, not miss it, when a block has just changed.
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /** Back to work: the way out of a completion made too early. */
  async reopen(user: AuthUser, partnershipId: string, sessionId: string): Promise<Session> {
    await this.assertPartnershipAccess(user, partnershipId);
    const session = await this.getOwnedSession(partnershipId, sessionId);
    if (session.status !== SessionStatus.completed) {
      throw new ConflictException('Only a completed session can be reopened');
    }
    return this.prisma.session.update({
      where: { id: sessionId },
      data: { status: SessionStatus.in_progress, completedAt: null },
    });
  }

  async remove(user: AuthUser, partnershipId: string, sessionId: string): Promise<void> {
    await this.assertPartnershipAccess(user, partnershipId);
    await this.getOwnedSession(partnershipId, sessionId);
    await this.prisma.session.delete({ where: { id: sessionId } });
  }

  private async assertPartnershipAccess(user: AuthUser, partnershipId: string): Promise<void> {
    const partnership = await this.prisma.partnership.findUnique({
      where: { id: partnershipId },
      select: { ownerAccountId: true },
    });
    if (!partnership) {
      throw new NotFoundException('Partnership not found');
    }
    assertCanAccessOwned(user, partnership.ownerAccountId);
  }

  private async getOwnedSession(partnershipId: string, sessionId: string): Promise<Session> {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    if (!session || session.partnershipId !== partnershipId) {
      throw new NotFoundException('Session not found');
    }
    return session;
  }
}
