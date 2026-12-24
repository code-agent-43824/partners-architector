import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AuthUser } from '../auth/auth.types';
import type { PrismaService } from '../prisma/prisma.service';
import { QuestionnaireService } from './questionnaire.service';

const architect: AuthUser = {
  id: 'arch-1',
  email: 'a@x.io',
  role: Role.architect,
  displayName: null,
  guidedMode: true,
};
const OTHER_OWNER = 'arch-2';
const PID = 'p-1';
const TOKEN = 'secret-token';
/** Deliberately not the current QUESTION_SET_VERSION. */
const PINNED = 'older-set';

const QUESTIONS = [
  {
    id: 'q-1',
    number: 1,
    title: 'Состав совладельцев',
    prompt: 'Кто',
    category: 'Партнёрский',
    isSensitive: false,
  },
  {
    id: 'q-2',
    number: 2,
    title: 'Зачем партнёрам бизнес',
    prompt: null,
    category: 'Партнёрский',
    isSensitive: false,
  },
];

function makePrisma() {
  return {
    partnership: { findUnique: vi.fn() },
    partner: { findMany: vi.fn() },
    question: {
      findMany: vi.fn().mockResolvedValue(QUESTIONS),
      count: vi.fn().mockResolvedValue(QUESTIONS.length),
    },
    questionnaireInvite: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      update: vi.fn().mockResolvedValue({}),
    },
    questionnaireAnswer: {
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
}

function invite(overrides: Record<string, unknown> = {}) {
  return {
    id: 'inv-1',
    partnershipId: PID,
    partnerId: 'partner-1',
    token: TOKEN,
    status: 'sent',
    questionIds: [],
    openedAt: null,
    submittedAt: null,
    partner: { fullName: 'Иван Петров' },
    partnership: { name: 'Кофейня', status: 'active', questionSetVersion: PINNED },
    ...overrides,
  };
}

describe('QuestionnaireService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let service: QuestionnaireService;

  beforeEach(() => {
    prisma = makePrisma();
    service = new QuestionnaireService(prisma as unknown as PrismaService);
  });

  function ownedBy(ownerAccountId: string) {
    prisma.partnership.findUnique.mockResolvedValue({ ownerAccountId, questionSetVersion: PINNED });
  }

  it('reads the question set the case was created with, not the current one', async () => {
    const pinned = expect.objectContaining({ where: { questionSetVersion: PINNED } });
    ownedBy(architect.id);
    prisma.partner.findMany.mockResolvedValue([]);
    prisma.questionnaireInvite.findUnique.mockResolvedValue(invite());

    await service.cabinet(TOKEN);
    await service.divergences(architect, PID);
    await service.summary(architect, PID);

    expect(prisma.question.findMany.mock.calls).toEqual([[pinned], [pinned]]);
    expect(prisma.question.count).toHaveBeenCalledWith(pinned);
  });

  describe('architect side', () => {
    it('enforces ownership and a live partnership', async () => {
      prisma.partnership.findUnique.mockResolvedValue(null);
      await expect(service.summary(architect, PID)).rejects.toBeInstanceOf(NotFoundException);

      ownedBy(OTHER_OWNER);
      await expect(service.summary(architect, PID)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.reactions(architect, PID)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.rotate(architect, PID, 'partner-1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      await expect(service.divergences(architect, PID)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('divergences read the case questionnaire and classify it (D11)', async () => {
      ownedBy(architect.id);
      prisma.partner.findMany.mockResolvedValue([
        { id: 'partner-1', fullName: 'Иван' },
        { id: 'partner-2', fullName: 'Мария' },
      ]);
      prisma.questionnaireAnswer.findMany.mockResolvedValue([
        {
          questionId: 'q-1',
          importance: 'high',
          text: 'По вкладу',
          invite: { partnerId: 'partner-1' },
        },
        { questionId: 'q-1', importance: 'low', text: null, invite: { partnerId: 'partner-2' } },
        { questionId: 'q-2', importance: 'medium', text: null, invite: { partnerId: 'partner-1' } },
      ]);

      const summary = await service.divergences(architect, PID);

      expect(summary.questions).toHaveLength(QUESTIONS.length);
      expect(summary.questions[0]).toMatchObject({ number: 1, level: 'strong', spread: 2 });
      expect(summary.questions[1]).toMatchObject({ number: 2, level: 'insufficient' });
      expect(summary.totals).toMatchObject({ strong: 1, respondingPartners: 2 });
    });

    it('creates missing invites for partners added before D10', async () => {
      ownedBy(architect.id);
      prisma.partner.findMany.mockResolvedValue([
        { id: 'partner-1', fullName: 'Иван' },
        { id: 'partner-2', fullName: 'Мария' },
      ]);
      prisma.questionnaireInvite.findMany
        .mockResolvedValueOnce([{ partnerId: 'partner-1' }]) // backfill probe
        .mockResolvedValueOnce([{ ...invite(), answers: [] }]);

      await service.summary(architect, PID);

      const created = prisma.questionnaireInvite.createMany.mock.calls[0]![0].data as {
        partnerId: string;
        token: string;
      }[];
      expect(created).toHaveLength(1);
      expect(created[0]!.partnerId).toBe('partner-2');
      expect(created[0]!.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    });

    it('summarizes readiness and flags an incomplete case', async () => {
      ownedBy(architect.id);
      prisma.partner.findMany.mockResolvedValue([
        { id: 'partner-1', fullName: 'Иван' },
        { id: 'partner-2', fullName: 'Мария' },
        { id: 'partner-3', fullName: 'Алексей' },
      ]);
      prisma.questionnaireInvite.findMany.mockResolvedValueOnce([
        { partnerId: 'partner-1' },
        { partnerId: 'partner-2' },
        { partnerId: 'partner-3' },
      ]);
      prisma.questionnaireInvite.findMany.mockResolvedValueOnce([
        {
          ...invite({ status: 'submitted', submittedAt: new Date('2026-08-20T10:00:00Z') }),
          answers: [
            { importance: 'high', text: 'Мой вариант' },
            { importance: 'low', text: null },
          ],
        },
        {
          ...invite({ id: 'inv-2', partnerId: 'partner-2', token: 't2', status: 'opened' }),
          answers: [{ importance: 'medium', text: '   ' }],
        },
        {
          ...invite({ id: 'inv-3', partnerId: 'partner-3', token: 't3', status: 'sent' }),
          answers: [],
        },
      ]);

      const summary = await service.summary(architect, PID);

      expect(summary.partners.map((row) => row.link)).toEqual([`/q/${TOKEN}`, '/q/t2', '/q/t3']);
      expect(summary.partners[0]).toMatchObject({ marked: 2, answered: 1, total: 2 });
      expect(summary.partners[1]).toMatchObject({ marked: 1, answered: 0 });
      expect(summary).toMatchObject({
        total: 3,
        submitted: 1,
        inProgress: 1,
        notStarted: 1,
        incomplete: true,
      });
    });

    it('rotate mints a new token for the partner', async () => {
      ownedBy(architect.id);
      prisma.questionnaireInvite.findFirst.mockResolvedValue(invite());
      prisma.partner.findMany.mockResolvedValue([{ id: 'partner-1', fullName: 'Иван' }]);
      prisma.questionnaireInvite.findMany
        .mockResolvedValueOnce([{ partnerId: 'partner-1' }])
        .mockResolvedValueOnce([{ ...invite({ token: 'rotated' }), answers: [] }]);

      const row = await service.rotate(architect, PID, 'partner-1');

      const update = prisma.questionnaireInvite.update.mock.calls[0]![0] as {
        data: { token: string };
      };
      expect(update.data.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(update.data.token).not.toBe(TOKEN);
      expect(row.link).toBe('/q/rotated');
    });

    it('reactions drop empty answers and carry partner names', async () => {
      ownedBy(architect.id);
      prisma.questionnaireAnswer.findMany.mockResolvedValue([
        {
          questionId: 'q-1',
          importance: 'high',
          text: null,
          question: { number: 1 },
          invite: { partnerId: 'partner-1', partner: { fullName: 'Иван' } },
        },
        {
          questionId: 'q-2',
          importance: null,
          text: '  ',
          question: { number: 2 },
          invite: { partnerId: 'partner-2', partner: { fullName: 'Мария' } },
        },
        {
          questionId: 'q-2',
          importance: null,
          text: 'Свой вариант',
          question: { number: 2 },
          invite: { partnerId: 'partner-3', partner: { fullName: 'Алексей' } },
        },
      ]);

      const reactions = await service.reactions(architect, PID);

      expect(reactions).toHaveLength(2);
      expect(reactions[0]).toMatchObject({
        questionNumber: 1,
        partnerName: 'Иван',
        importance: 'high',
      });
      expect(reactions[1]).toMatchObject({ questionNumber: 2, text: 'Свой вариант' });
    });
  });

  describe('partner side (token only)', () => {
    it('hides whether a token ever existed', async () => {
      prisma.questionnaireInvite.findUnique.mockResolvedValue(null);
      await expect(service.cabinet('nope')).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        service.saveAnswer('nope', 'q-1', { importance: 'high' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.submit('nope')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('shows the answers of an archived case but does not change them', async () => {
      prisma.questionnaireInvite.findUnique.mockResolvedValue(
        invite({ partnership: { name: 'Кофейня', status: 'archived' } }),
      );
      await expect(service.cabinet(TOKEN)).resolves.toMatchObject({ closed: true });
      await expect(service.saveAnswer(TOKEN, 'q-1', { importance: 'high' })).rejects.toMatchObject({
        response: { code: 'archived' },
      });
      await expect(service.submit(TOKEN)).rejects.toMatchObject({ status: 409 });
      expect(prisma.questionnaireAnswer.upsert).not.toHaveBeenCalled();
    });

    it('marks the invite opened on the first visit only', async () => {
      prisma.questionnaireInvite.findUnique.mockResolvedValue(invite());
      await service.cabinet(TOKEN);
      expect(prisma.questionnaireInvite.update).toHaveBeenCalledTimes(1);
      const data = prisma.questionnaireInvite.update.mock.calls[0]![0].data as {
        status: string;
        openedAt: Date;
      };
      expect(data.status).toBe('opened');
      expect(data.openedAt).toBeInstanceOf(Date);

      prisma.questionnaireInvite.update.mockClear();
      prisma.questionnaireInvite.findUnique.mockResolvedValue(invite({ status: 'opened' }));
      await service.cabinet(TOKEN);
      expect(prisma.questionnaireInvite.update).not.toHaveBeenCalled();
    });

    it('returns the methodology questions merged with own answers', async () => {
      prisma.questionnaireInvite.findUnique.mockResolvedValue(invite({ status: 'opened' }));
      prisma.questionnaireAnswer.findMany.mockResolvedValue([
        { questionId: 'q-2', importance: 'high', text: 'Мой вариант' },
      ]);

      const view = await service.cabinet(TOKEN);

      expect(view).toMatchObject({
        partnershipName: 'Кофейня',
        partnerName: 'Иван Петров',
        total: 2,
        marked: 1,
        answered: 1,
      });
      expect(view.questions[0]).toMatchObject({ number: 1, importance: null, text: null });
      expect(view.questions[1]).toMatchObject({
        number: 2,
        importance: 'high',
        text: 'Мой вариант',
      });
    });

    it('saves importance and trims the answer; blank clears it', async () => {
      prisma.questionnaireInvite.findUnique.mockResolvedValue(invite({ status: 'opened' }));

      await service.saveAnswer(TOKEN, 'q-1', { importance: 'medium', text: '  Ответ  ' });
      const first = prisma.questionnaireAnswer.upsert.mock.calls[0]![0] as {
        where: { inviteId_questionId: { inviteId: string; questionId: string } };
        update: Record<string, unknown>;
      };
      expect(first.where.inviteId_questionId).toEqual({ inviteId: 'inv-1', questionId: 'q-1' });
      expect(first.update).toEqual({ importance: 'medium', text: 'Ответ' });

      prisma.questionnaireAnswer.upsert.mockClear();
      await service.saveAnswer(TOKEN, 'q-1', { text: '   ' });
      const second = prisma.questionnaireAnswer.upsert.mock.calls[0]![0] as {
        update: Record<string, unknown>;
      };
      expect(second.update).toEqual({ text: null });
    });

    it('refuses a question outside this questionnaire', async () => {
      prisma.questionnaireInvite.findUnique.mockResolvedValue(invite({ status: 'opened' }));
      await expect(
        service.saveAnswer(TOKEN, 'q-999', { importance: 'high' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.questionnaireAnswer.upsert).not.toHaveBeenCalled();
    });

    it('submit stamps the invite and the pending answers', async () => {
      prisma.questionnaireInvite.findUnique.mockResolvedValue(invite({ status: 'opened' }));
      await service.submit(TOKEN);

      const data = prisma.questionnaireInvite.update.mock.calls[0]![0].data as {
        status: string;
        submittedAt: Date;
      };
      expect(data.status).toBe('submitted');
      expect(data.submittedAt).toBeInstanceOf(Date);
      expect(prisma.questionnaireAnswer.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { inviteId: 'inv-1', submittedAt: null } }),
      );
    });
  });
});
