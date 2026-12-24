import { Injectable, NotFoundException } from '@nestjs/common';
import {
  PartnershipStatus,
  type Prisma,
  type Question,
  type QuestionnaireInvite,
  QuestionnaireInviteStatus,
} from '@prisma/client';

import type { AuthUser } from '../auth/auth.types';
import { archivedError } from '../common/open-case.guard';
import { assertCanAccessOwned } from '../common/ownership';
import { PrismaService } from '../prisma/prisma.service';
import { buildDivergenceSummary, type DivergenceSummary } from './divergence';
import { createInviteToken, type SaveAnswerDto } from './dto';
import type {
  CabinetView,
  PartnerQuestionnaireStatus,
  QuestionnaireReaction,
  QuestionnaireSummary,
} from './questionnaire.types';

/** Cabinet path handed to a partner; the web app routes it to the cabinet. */
export function cabinetLink(token: string): string {
  return `/q/${token}`;
}

/**
 * Pre-session questionnaire (D10). Two audiences share one store:
 * - the architect (auth + SEC-5) sees readiness and every answer of their own
 *   case — answers are private from the other partners (FR-11.3);
 * - the partner reaches their own questionnaire by secret token only, with no
 *   account (ADR 0004); nothing here exposes another partner's answers.
 *
 * The questions are those of the version the case was created with: answers
 * belong to the questions of one version, and partners are compared on one set.
 */
@Injectable()
export class QuestionnaireService {
  constructor(private readonly prisma: PrismaService) {}

  /** Creates the invite that backs a partner's secret link (called on add). */
  async createInvite(
    tx: Prisma.TransactionClient,
    partnershipId: string,
    partnerId: string,
  ): Promise<QuestionnaireInvite> {
    return tx.questionnaireInvite.create({
      data: { partnershipId, partnerId, token: createInviteToken() },
    });
  }

  /** Readiness of every partner — the panel shown before working on questions. */
  async summary(user: AuthUser, partnershipId: string): Promise<QuestionnaireSummary> {
    const { questionSetVersion } = await this.assertPartnershipAccess(user, partnershipId);
    const partners = await this.prisma.partner.findMany({
      where: { partnershipId },
      orderBy: { orderIndex: 'asc' },
      select: { id: true, fullName: true },
    });
    // Partners created before D10 (and any invite lost to a failed add) get
    // their link here, so no data migration is needed.
    await this.backfillInvites(
      partnershipId,
      partners.map((partner) => partner.id),
    );

    const invites = await this.prisma.questionnaireInvite.findMany({
      where: { partnershipId },
      include: { answers: { select: { importance: true, text: true } } },
    });
    const total = await this.prisma.question.count({ where: { questionSetVersion } });
    const byPartner = new Map(invites.map((invite) => [invite.partnerId, invite]));

    const rows: PartnerQuestionnaireStatus[] = [];
    for (const partner of partners) {
      const invite = byPartner.get(partner.id);
      if (!invite) {
        continue;
      }
      rows.push({
        partnerId: partner.id,
        fullName: partner.fullName,
        inviteId: invite.id,
        link: cabinetLink(invite.token),
        status: invite.status,
        openedAt: invite.openedAt?.toISOString() ?? null,
        submittedAt: invite.submittedAt?.toISOString() ?? null,
        marked: invite.answers.filter((answer) => answer.importance !== null).length,
        answered: invite.answers.filter((answer) => (answer.text ?? '').trim() !== '').length,
        total,
      });
    }

    const submitted = rows.filter(
      (row) => row.status === QuestionnaireInviteStatus.submitted,
    ).length;
    const notStarted = rows.filter((row) => row.marked === 0 && row.answered === 0).length;
    return {
      partners: rows,
      total: rows.length,
      submitted,
      inProgress: rows.length - submitted - notStarted,
      notStarted,
      incomplete: rows.length > 0 && submitted < rows.length,
    };
  }

  /** Issues a fresh token; the previous link stops working immediately. */
  async rotate(
    user: AuthUser,
    partnershipId: string,
    partnerId: string,
  ): Promise<PartnerQuestionnaireStatus> {
    await this.assertPartnershipAccess(user, partnershipId);
    const invite = await this.prisma.questionnaireInvite.findFirst({
      where: { partnershipId, partnerId },
    });
    if (!invite) {
      throw new NotFoundException('Questionnaire invite not found');
    }
    await this.prisma.questionnaireInvite.update({
      where: { id: invite.id },
      data: { token: createInviteToken() },
    });
    const summary = await this.summary(user, partnershipId);
    const row = summary.partners.find((partner) => partner.partnerId === partnerId);
    if (!row) {
      throw new NotFoundException('Partner not found');
    }
    return row;
  }

  /** Every partner reaction in the case, for the architect's question list. */
  async reactions(user: AuthUser, partnershipId: string): Promise<QuestionnaireReaction[]> {
    await this.assertPartnershipAccess(user, partnershipId);
    const answers = await this.prisma.questionnaireAnswer.findMany({
      where: { invite: { partnershipId } },
      select: {
        questionId: true,
        importance: true,
        text: true,
        question: { select: { number: true } },
        invite: { select: { partnerId: true, partner: { select: { fullName: true } } } },
      },
    });
    return answers
      .filter((answer) => answer.importance !== null || (answer.text ?? '').trim() !== '')
      .map((answer) => ({
        questionId: answer.questionId,
        questionNumber: answer.question.number,
        partnerId: answer.invite.partnerId,
        partnerName: answer.invite.partner.fullName,
        importance: answer.importance,
        text: answer.text,
      }));
  }

  /**
   * D11 (FR-11.4): where partner positions diverge. Computed server-side so
   * the screen works without an open session and can later feed the protocol.
   */
  async divergences(user: AuthUser, partnershipId: string): Promise<DivergenceSummary> {
    const { questionSetVersion } = await this.assertPartnershipAccess(user, partnershipId);
    const [partners, questions, answers] = await Promise.all([
      this.prisma.partner.findMany({
        where: { partnershipId },
        orderBy: { orderIndex: 'asc' },
        select: { id: true, fullName: true },
      }),
      this.prisma.question.findMany({
        where: { questionSetVersion },
        orderBy: { orderIndex: 'asc' },
        select: { id: true, number: true, title: true, category: true, isSensitive: true },
      }),
      this.prisma.questionnaireAnswer.findMany({
        where: { invite: { partnershipId } },
        select: {
          questionId: true,
          importance: true,
          text: true,
          invite: { select: { partnerId: true } },
        },
      }),
    ]);

    return buildDivergenceSummary({
      partners,
      questions,
      answers: answers.map((answer) => ({
        questionId: answer.questionId,
        partnerId: answer.invite.partnerId,
        importance: answer.importance,
        text: answer.text,
      })),
    });
  }

  // ---------------- Public (token-only) side — ADR 0004 ----------------

  /** The cabinet payload; the first open marks the invite as opened. */
  async cabinet(token: string): Promise<CabinetView> {
    const invite = await this.getInvite(token);
    if (invite.status === QuestionnaireInviteStatus.sent) {
      await this.prisma.questionnaireInvite.update({
        where: { id: invite.id },
        data: { status: QuestionnaireInviteStatus.opened, openedAt: new Date() },
      });
      invite.status = QuestionnaireInviteStatus.opened;
    }

    const questions = await this.questionsFor(invite);
    const answers = await this.prisma.questionnaireAnswer.findMany({
      where: { inviteId: invite.id },
      select: { questionId: true, importance: true, text: true },
    });
    const byQuestion = new Map(answers.map((answer) => [answer.questionId, answer]));

    return {
      partnershipName: invite.partnership.name,
      partnerName: invite.partner.fullName,
      status: invite.status,
      closed: invite.partnership.status === PartnershipStatus.archived,
      submittedAt: invite.submittedAt?.toISOString() ?? null,
      marked: answers.filter((answer) => answer.importance !== null).length,
      answered: answers.filter((answer) => (answer.text ?? '').trim() !== '').length,
      total: questions.length,
      questions: questions.map((question) => ({
        id: question.id,
        number: question.number,
        title: question.title,
        prompt: question.prompt,
        category: question.category,
        importance: byQuestion.get(question.id)?.importance ?? null,
        text: byQuestion.get(question.id)?.text ?? null,
      })),
    };
  }

  /** Autosave of one question: importance and/or the partner's own answer. */
  async saveAnswer(token: string, questionId: string, dto: SaveAnswerDto): Promise<CabinetView> {
    const invite = await this.getOpenInvite(token);
    const questions = await this.questionsFor(invite);
    if (!questions.some((question) => question.id === questionId)) {
      throw new NotFoundException('Question not found in this questionnaire');
    }
    const text = dto.text === undefined ? undefined : normalizeText(dto.text);
    await this.prisma.questionnaireAnswer.upsert({
      where: { inviteId_questionId: { inviteId: invite.id, questionId } },
      create: {
        inviteId: invite.id,
        questionId,
        importance: dto.importance ?? null,
        text: text ?? null,
      },
      update: {
        ...(dto.importance === undefined ? {} : { importance: dto.importance }),
        ...(text === undefined ? {} : { text }),
      },
    });
    return this.cabinet(token);
  }

  /** «Отправить архитектору». Editing afterwards stays allowed. */
  async submit(token: string): Promise<CabinetView> {
    const invite = await this.getOpenInvite(token);
    const now = new Date();
    await this.prisma.questionnaireAnswer.updateMany({
      where: { inviteId: invite.id, submittedAt: null },
      data: { submittedAt: now },
    });
    await this.prisma.questionnaireInvite.update({
      where: { id: invite.id },
      data: { status: QuestionnaireInviteStatus.submitted, submittedAt: now },
    });
    return this.cabinet(token);
  }

  // ---------------- internals ----------------

  private async getInvite(token: string) {
    const invite = await this.prisma.questionnaireInvite.findUnique({
      where: { token },
      include: {
        partner: { select: { fullName: true } },
        partnership: { select: { name: true, status: true, questionSetVersion: true } },
      },
    });
    if (!invite) {
      // Deliberately indistinguishable from a wrong token.
      throw new NotFoundException('Questionnaire not found');
    }
    return invite;
  }

  /** The invite, for a change to its answers: an archived case takes none. */
  private async getOpenInvite(token: string) {
    const invite = await this.getInvite(token);
    if (invite.partnership.status === PartnershipStatus.archived) {
      throw archivedError();
    }
    return invite;
  }

  /** The invite's own question set, or the methodology set of the case. */
  private async questionsFor(invite: {
    questionIds: string[];
    partnership: { questionSetVersion: string };
  }): Promise<Question[]> {
    if (invite.questionIds.length > 0) {
      const questions = await this.prisma.question.findMany({
        where: { id: { in: invite.questionIds } },
        orderBy: { orderIndex: 'asc' },
      });
      return questions;
    }
    return this.prisma.question.findMany({
      where: { questionSetVersion: invite.partnership.questionSetVersion },
      orderBy: { orderIndex: 'asc' },
    });
  }

  private async backfillInvites(partnershipId: string, partnerIds: string[]): Promise<void> {
    if (partnerIds.length === 0) {
      return;
    }
    const existing = await this.prisma.questionnaireInvite.findMany({
      where: { partnershipId, partnerId: { in: partnerIds } },
      select: { partnerId: true },
    });
    const known = new Set(existing.map((invite) => invite.partnerId));
    const missing = partnerIds.filter((partnerId) => !known.has(partnerId));
    if (missing.length === 0) {
      return;
    }
    const data: Prisma.QuestionnaireInviteCreateManyInput[] = missing.map((partnerId) => ({
      partnershipId,
      partnerId,
      token: createInviteToken(),
    }));
    await this.prisma.questionnaireInvite.createMany({ data, skipDuplicates: true });
  }

  private async assertPartnershipAccess(
    user: AuthUser,
    partnershipId: string,
  ): Promise<{ questionSetVersion: string }> {
    const partnership = await this.prisma.partnership.findUnique({
      where: { id: partnershipId },
      select: { ownerAccountId: true, questionSetVersion: true },
    });
    if (!partnership) {
      throw new NotFoundException('Partnership not found');
    }
    assertCanAccessOwned(user, partnership.ownerAccountId);
    return partnership;
  }
}

/** Trims a partner's answer; an empty string clears the answer. */
function normalizeText(text: string | null): string | null {
  const trimmed = (text ?? '').trim();
  return trimmed === '' ? null : trimmed;
}
