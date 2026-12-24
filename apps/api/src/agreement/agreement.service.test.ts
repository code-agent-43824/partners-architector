import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ClauseStatus, Role, SessionKind, SessionStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AuthUser } from '../auth/auth.types';
import type { PrismaService } from '../prisma/prisma.service';
import { AgreementService } from './agreement.service';

const architect: AuthUser = {
  id: 'arch-1',
  email: 'a@x.io',
  role: Role.architect,
  displayName: null,
  guidedMode: true,
};
const PID = 'p-1';
const SID = 's-1';

function makePrisma() {
  return {
    partnership: { findUnique: vi.fn() },
    session: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn() },
    sessionProtocol: { findUnique: vi.fn().mockResolvedValue(null), upsert: vi.fn() },
    earlierProtocol: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    partner: { findMany: vi.fn() },
    clause: { findMany: vi.fn() },
  };
}

function clause(number: number, over: Record<string, unknown> = {}) {
  return {
    status: ClauseStatus.not_started,
    text: null,
    rationale: null,
    naReason: null,
    structuredData: null,
    signoffs: [],
    question: { number, title: `Блок ${number}`, category: 'Контур', isSensitive: false },
    ...over,
  };
}

describe('AgreementService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let service: AgreementService;

  beforeEach(() => {
    prisma = makePrisma();
    service = new AgreementService(prisma as unknown as PrismaService);
  });

  function grant(ownerAccountId = architect.id, status: SessionStatus = SessionStatus.in_progress) {
    const session = {
      partnershipId: PID,
      title: 'Первичная',
      kind: SessionKind.initial,
      status,
      partnership: { name: 'Кофейня' },
    };
    prisma.partnership.findUnique.mockResolvedValue({ ownerAccountId });
    prisma.session.findUnique.mockResolvedValue(session);
    prisma.session.findUniqueOrThrow.mockResolvedValue(session);
  }

  it('denies another architect but allows the owner', async () => {
    prisma.partner.findMany.mockResolvedValue([]);
    prisma.clause.findMany.mockResolvedValue([]);

    grant('someone-else');
    await expect(service.assemble(architect, PID, SID)).rejects.toBeInstanceOf(ForbiddenException);

    grant(architect.id);
    await expect(service.assemble(architect, PID, SID)).resolves.toMatchObject({
      partnershipName: 'Кофейня',
    });
  });

  it('404s when the session is not in the partnership', async () => {
    grant();
    prisma.session.findUnique.mockResolvedValue({ partnershipId: 'other' });
    await expect(service.assemble(architect, PID, SID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('assembles principles, ordered sections, shares, meaning and a summary', async () => {
    grant();
    prisma.partner.findMany.mockResolvedValue([
      { id: 'pa', fullName: 'Иван', role: 'Сооснователь' },
      { id: 'pb', fullName: 'Мария', role: null },
    ]);
    prisma.clause.findMany.mockResolvedValue([
      clause(1, {
        status: ClauseStatus.agreed,
        text: '<p>Иван и Мария</p>',
        signoffs: [
          { partnerId: 'pa', agreed: true },
          { partnerId: 'pb', agreed: true },
        ],
      }),
      clause(5, {
        status: ClauseStatus.agreed,
        structuredData: {
          shares: {
            mode: 'manual',
            allocations: [
              { partnerId: 'pa', percent: 60 },
              { partnerId: 'pb', percent: 40 },
            ],
          },
        },
        signoffs: [{ partnerId: 'pa', agreed: true }],
      }),
      clause(6, {
        status: ClauseStatus.in_progress,
        structuredData: {
          meaning: { voting: true, profit: true, ownership: false, losses: false },
        },
      }),
      clause(12, { status: ClauseStatus.not_applicable, naReason: 'Нет инвесторов' }),
    ]);

    const doc = await service.assemble(architect, PID, SID);

    expect(doc.principles).toHaveLength(4);
    expect(doc.participants).toEqual([
      { fullName: 'Иван', role: 'Сооснователь' },
      { fullName: 'Мария', role: null },
    ]);
    expect(doc.sections.map((s) => s.number)).toEqual([1, 5, 6, 12]);

    const shares = doc.sections.find((s) => s.number === 5)?.shares;
    expect(shares).toEqual({
      allocations: [
        { partnerName: 'Иван', percent: 60 },
        { partnerName: 'Мария', percent: 40 },
      ],
      total: 100,
    });
    expect(doc.sections.find((s) => s.number === 6)?.meaning).toEqual({
      voting: true,
      profit: true,
      ownership: false,
      losses: false,
    });
    // Only blocks 5/6 carry structured data.
    expect(doc.sections.find((s) => s.number === 1)?.shares).toBeNull();

    // na block excluded from "applicable"; only block 1 is fully confirmed.
    expect(doc.summary).toEqual({ total: 4, applicable: 3, agreed: 2, fullyConfirmed: 1 });
    expect(doc.sections.find((s) => s.number === 12)?.naReason).toBe('Нет инвесторов');
  });

  it('serves a completed session from its snapshot, to its owner only', async () => {
    const document = { partnershipName: 'Как было при завершении' };
    prisma.sessionProtocol.findUnique.mockResolvedValue({ document });

    grant(architect.id, SessionStatus.completed);
    await expect(service.assemble(architect, PID, SID)).resolves.toEqual(document);
    expect(prisma.partner.findMany).not.toHaveBeenCalled();

    grant('someone-else', SessionStatus.completed);
    await expect(service.assemble(architect, PID, SID)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('serves a chosen snapshot of that session only, whatever its status', async () => {
    const document = { partnershipName: 'Первое завершение' };
    grant(architect.id, SessionStatus.in_progress);
    prisma.earlierProtocol.findFirst.mockResolvedValue({ document });
    await expect(service.assemble(architect, PID, SID, 'old')).resolves.toEqual(document);
    expect(prisma.earlierProtocol.findFirst).toHaveBeenCalledWith({
      where: { id: 'old', sessionId: SID },
    });

    prisma.earlierProtocol.findFirst.mockResolvedValue(null);
    await expect(service.assemble(architect, PID, SID, 'other')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    grant('someone-else', SessionStatus.in_progress);
    await expect(service.assemble(architect, PID, SID, 'old')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.listSnapshots(architect, PID, SID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('assembles from the current data without a snapshot or after reopening', async () => {
    prisma.partner.findMany.mockResolvedValue([{ id: 'pa', fullName: 'Иван', role: null }]);
    prisma.clause.findMany.mockResolvedValue([]);

    grant(architect.id, SessionStatus.completed);
    await expect(service.assemble(architect, PID, SID)).resolves.toMatchObject({
      sessionStatus: 'completed',
      participants: [{ fullName: 'Иван' }],
    });

    prisma.sessionProtocol.findUnique.mockResolvedValue({ document: { participants: [] } });
    grant(architect.id, SessionStatus.in_progress);
    await expect(service.assemble(architect, PID, SID)).resolves.toMatchObject({
      participants: [{ fullName: 'Иван' }],
    });
  });
});
