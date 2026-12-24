import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ClauseStatus, Prisma, Role } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AuthUser } from '../auth/auth.types';
import type { PrismaService } from '../prisma/prisma.service';
import { ScenarioService } from './scenario.service';

const architect: AuthUser = {
  id: 'arch-1',
  email: 'a@x.io',
  role: Role.architect,
  displayName: null,
  guidedMode: true,
};
const admin: AuthUser = {
  id: 'admin-1',
  email: 'admin@x.io',
  role: Role.admin,
  displayName: null,
  guidedMode: true,
};
const OTHER_OWNER = 'arch-2';
const PID = 'p-1';
const SID = 's-1';
const CID = 'c-1';
const PARTNER = 'partner-1';
const VID = 'v-1';

function makePrisma() {
  const prisma = {
    partnership: { findUnique: vi.fn() },
    session: { findUnique: vi.fn() },
    partner: { findUnique: vi.fn(), count: vi.fn().mockResolvedValue(1) },
    clause: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
    },
    clauseSignoff: { upsert: vi.fn(), updateMany: vi.fn() },
    clauseVersion: { create: vi.fn(), findMany: vi.fn(), findUnique: vi.fn() },
    $executeRaw: vi.fn().mockResolvedValue(1),
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation((cb: (tx: typeof prisma) => unknown) => cb(prisma));
  return prisma;
}

describe('ScenarioService', () => {
  let prisma: ReturnType<typeof makePrisma>;
  let service: ScenarioService;

  beforeEach(() => {
    prisma = makePrisma();
    service = new ScenarioService(prisma as unknown as PrismaService);
  });

  function grantAccess(ownerAccountId: string = architect.id) {
    prisma.partnership.findUnique.mockResolvedValue({ ownerAccountId });
    prisma.session.findUnique.mockResolvedValue({ partnershipId: PID });
  }

  it('list denies another architect and an admin but allows the owner', async () => {
    prisma.clause.findMany.mockResolvedValue([]);

    grantAccess(OTHER_OWNER);
    await expect(service.listClauses(architect, PID, SID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    grantAccess(architect.id);
    await expect(service.listClauses(architect, PID, SID)).resolves.toEqual([]);

    grantAccess(OTHER_OWNER);
    await expect(service.listClauses(admin, PID, SID)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('throws NotFound when the session is not in the partnership', async () => {
    prisma.partnership.findUnique.mockResolvedValue({ ownerAccountId: architect.id });
    prisma.session.findUnique.mockResolvedValue({ partnershipId: 'other' });
    await expect(service.listClauses(architect, PID, SID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('updateStatus throws NotFound for a clause in another session', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ id: CID, sessionId: 'other-session' });
    await expect(
      service.updateClause(architect, PID, SID, CID, { status: ClauseStatus.in_progress }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a change once the session has been completed', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ id: CID, sessionId: SID, text: 'x' });
    prisma.partner.findUnique.mockResolvedValue({ partnershipId: PID });
    prisma.clauseVersion.findUnique.mockResolvedValue({ id: VID, clauseId: CID, text: 'y' });
    prisma.$executeRaw.mockResolvedValue(0);
    for (const change of [
      service.updateClause(architect, PID, SID, CID, { text: 'z' }),
      service.setSignoff(architect, PID, SID, CID, PARTNER, { agreed: true }),
      service.restoreVersion(architect, PID, SID, CID, VID),
    ]) {
      await expect(change).rejects.toMatchObject({ response: { code: 'session_completed' } });
    }
    expect(prisma.clause.update).not.toHaveBeenCalled();
    expect(prisma.clauseSignoff.upsert).not.toHaveBeenCalled();
  });

  it('refuses "agreed" without agreement text but allows it once text exists', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ id: CID, sessionId: SID, text: null });
    await expect(
      service.updateClause(architect, PID, SID, CID, { status: ClauseStatus.agreed }),
    ).rejects.toBeInstanceOf(ConflictException);

    prisma.clause.findUnique.mockResolvedValue({ id: CID, sessionId: SID, text: 'agreed wording' });
    prisma.clause.update.mockResolvedValue({ id: CID, status: ClauseStatus.agreed });
    await service.updateClause(architect, PID, SID, CID, { status: ClauseStatus.agreed });
    expect(prisma.clause.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CID },
        data: { status: ClauseStatus.agreed, naReason: null },
      }),
    );
  });

  it('keeps the reason only while "not applicable"', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ id: CID, sessionId: SID, text: null });
    prisma.clause.update.mockResolvedValue({});

    await service.updateClause(architect, PID, SID, CID, {
      status: ClauseStatus.not_applicable,
      naReason: 'не наш случай',
    });
    expect(prisma.clause.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CID },
        data: { status: ClauseStatus.not_applicable, naReason: 'не наш случай' },
      }),
    );

    prisma.clause.update.mockClear();
    await service.updateClause(architect, PID, SID, CID, { status: ClauseStatus.parked });
    expect(prisma.clause.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CID },
        data: { status: ClauseStatus.parked, naReason: null },
      }),
    );
  });

  it('saves formulation text and rationale', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ id: CID, sessionId: SID, text: null });
    prisma.clause.update.mockResolvedValue({});
    await service.updateClause(architect, PID, SID, CID, {
      text: 'agreed wording',
      rationale: 'why',
    });
    expect(prisma.clause.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CID },
        data: { text: 'agreed wording', rationale: 'why' },
      }),
    );
  });

  it('sanitizes formulation HTML before persisting it', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ id: CID, sessionId: SID, text: null });
    prisma.clause.update.mockResolvedValue({});
    await service.updateClause(architect, PID, SID, CID, {
      text: '<p onclick="x">Hello <strong data-x="1">team</strong></p><script>alert(1)</script><img src=x onerror=alert(2)>',
    });
    expect(prisma.clause.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CID },
        data: { text: '<p>Hello <strong>team</strong></p>' },
      }),
    );
  });

  it('checks "agreed" against sanitized text from the same request', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ id: CID, sessionId: SID, text: null });
    await expect(
      service.updateClause(architect, PID, SID, CID, {
        status: ClauseStatus.agreed,
        text: '<script>alert(1)</script>',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.clause.update).not.toHaveBeenCalled();
  });

  it('persists structured shares data (FR-5.7) and returns clause relations', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ id: CID, sessionId: SID, text: null });
    prisma.clause.update.mockResolvedValue({});
    const structuredData = {
      shares: { mode: 'manual' as const, allocations: [{ partnerId: PARTNER, percent: 60 }] },
    };
    await service.updateClause(architect, PID, SID, CID, { structuredData });
    expect(prisma.clause.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CID },
        data: { structuredData },
        include: expect.objectContaining({ signoffs: true }),
      }),
    );
  });

  it('refuses shares for someone who is not a partner of the case', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ id: CID, sessionId: SID, text: null });
    prisma.partner.count.mockResolvedValue(0);
    await expect(
      service.updateClause(architect, PID, SID, CID, {
        structuredData: {
          shares: { mode: 'manual', allocations: [{ partnerId: 'stranger', percent: 60 }] },
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.clause.update).not.toHaveBeenCalled();
  });

  it('refuses a change made to an older version of the block', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ id: CID, sessionId: SID, text: 'theirs' });
    prisma.clause.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('gone', { code: 'P2025', clientVersion: 'x' }),
    );
    const expectedUpdatedAt = '2026-12-23T10:00:00.000Z';
    for (const change of [{ text: 'mine' }, { rationale: 'mine' }]) {
      await expect(
        service.updateClause(architect, PID, SID, CID, { ...change, expectedUpdatedAt }),
      ).rejects.toMatchObject({ status: 409, response: { code: 'clause_changed' } });
      expect(prisma.clause.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: { id: CID, updatedAt: new Date(expectedUpdatedAt) } }),
      );
    }
  });

  it('accepts the same change sent again', async () => {
    grantAccess();
    const stored = { id: CID, sessionId: SID, text: 'mine', rationale: null };
    prisma.clause.findUnique.mockResolvedValue(stored);
    prisma.clause.findUniqueOrThrow.mockResolvedValue(stored);
    prisma.clause.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('gone', { code: 'P2025', clientVersion: 'x' }),
    );
    await expect(
      service.updateClause(architect, PID, SID, CID, {
        text: 'mine',
        expectedUpdatedAt: '2026-12-23T10:00:00.000Z',
      }),
    ).resolves.toBe(stored);
  });

  it('allows "agreed" when text is provided in the same request', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ id: CID, sessionId: SID, text: null });
    prisma.clause.update.mockResolvedValue({});
    await service.updateClause(architect, PID, SID, CID, {
      status: ClauseStatus.agreed,
      text: 'wording',
    });
    expect(prisma.clause.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CID },
        data: { text: 'wording', status: ClauseStatus.agreed, naReason: null },
      }),
    );
  });

  function grantSignoffAccess() {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ sessionId: SID });
    prisma.partner.findUnique.mockResolvedValue({ partnershipId: PID });
  }

  it('setSignoff upserts a partner agreement with a timestamp', async () => {
    grantSignoffAccess();
    prisma.clauseSignoff.upsert.mockResolvedValue({});
    await service.setSignoff(architect, PID, SID, CID, PARTNER, { agreed: true });
    expect(prisma.clauseSignoff.upsert).toHaveBeenCalledWith({
      where: { clauseId_partnerId: { clauseId: CID, partnerId: PARTNER } },
      update: { agreed: true, signedAt: expect.any(Date) },
      create: { clauseId: CID, partnerId: PARTNER, agreed: true, signedAt: expect.any(Date) },
    });
  });

  it('setSignoff clears the timestamp when agreed is false', async () => {
    grantSignoffAccess();
    prisma.clauseSignoff.upsert.mockResolvedValue({});
    await service.setSignoff(architect, PID, SID, CID, PARTNER, { agreed: false });
    expect(prisma.clauseSignoff.upsert).toHaveBeenCalledWith({
      where: { clauseId_partnerId: { clauseId: CID, partnerId: PARTNER } },
      update: { agreed: false, signedAt: null },
      create: { clauseId: CID, partnerId: PARTNER, agreed: false, signedAt: null },
    });
  });

  it('setSignoff rejects a partner from another partnership', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ sessionId: SID });
    prisma.partner.findUnique.mockResolvedValue({ partnershipId: 'other' });
    await expect(
      service.setSignoff(architect, PID, SID, CID, PARTNER, { agreed: true }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.clauseSignoff.upsert).not.toHaveBeenCalled();
  });

  it('setSignoff rejects a clause from another session', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({ sessionId: 'other-session' });
    await expect(
      service.setSignoff(architect, PID, SID, CID, PARTNER, { agreed: true }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.clauseSignoff.upsert).not.toHaveBeenCalled();
  });

  it('snapshots a version when a block transitions to agreed', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({
      id: CID,
      sessionId: SID,
      text: null,
      status: ClauseStatus.in_progress,
    });
    prisma.clause.update.mockResolvedValue({
      id: CID,
      text: 'wording',
      rationale: null,
      status: ClauseStatus.agreed,
    });
    await service.updateClause(architect, PID, SID, CID, {
      status: ClauseStatus.agreed,
      text: 'wording',
    });
    expect(prisma.clauseVersion.create).toHaveBeenCalledWith({
      data: {
        clauseId: CID,
        text: 'wording',
        rationale: null,
        status: ClauseStatus.agreed,
        naReason: undefined,
        structuredData: {},
        note: null,
      },
    });
  });

  it('does not snapshot when the block is already agreed', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({
      id: CID,
      sessionId: SID,
      text: 'wording',
      status: ClauseStatus.agreed,
    });
    prisma.clause.update.mockResolvedValue({});
    await service.updateClause(architect, PID, SID, CID, { rationale: 'more' });
    expect(prisma.clauseVersion.create).not.toHaveBeenCalled();
  });

  describe('sign-offs follow the content they confirm', () => {
    const SHARES = {
      shares: { mode: 'manual' as const, allocations: [{ partnerId: PARTNER, percent: 60 }] },
    };
    const CLEARED = {
      where: { clauseId: CID, agreed: true },
      data: { agreed: false, signedAt: null },
    };

    beforeEach(() => {
      grantAccess();
      prisma.clause.findUnique.mockResolvedValue({
        id: CID,
        sessionId: SID,
        text: '<p>wording</p>',
        // jsonb does not keep key order; the comparison must not depend on it.
        structuredData: {
          shares: { allocations: [{ percent: 60, partnerId: PARTNER }], mode: 'manual' },
        },
        status: ClauseStatus.agreed,
      });
      prisma.clause.update.mockResolvedValue({});
    });

    it('voids them when the formulation or the shares change', async () => {
      await service.updateClause(architect, PID, SID, CID, { text: '<p>other</p>' });
      expect(prisma.clauseSignoff.updateMany).toHaveBeenLastCalledWith(CLEARED);

      prisma.clauseSignoff.updateMany.mockClear();
      await service.updateClause(architect, PID, SID, CID, {
        structuredData: {
          shares: { mode: 'manual', allocations: [{ partnerId: PARTNER, percent: 61 }] },
        },
      });
      expect(prisma.clauseSignoff.updateMany).toHaveBeenLastCalledWith(CLEARED);
      expect(prisma.clauseVersion.create).not.toHaveBeenCalled();
    });

    it('keeps them when nothing they cover changes', async () => {
      await service.updateClause(architect, PID, SID, CID, {
        text: '<p>wording</p>',
        structuredData: SHARES,
        rationale: 'more context',
      });
      await service.updateClause(architect, PID, SID, CID, { status: ClauseStatus.parked });
      expect(prisma.clauseSignoff.updateMany).not.toHaveBeenCalled();
    });

    it('voids them when a restored version has another text', async () => {
      prisma.clauseVersion.findUnique.mockResolvedValue({
        id: VID,
        structuredData: null,
        clauseId: CID,
        text: '<p>older</p>',
        rationale: null,
        status: ClauseStatus.agreed,
      });
      await service.restoreVersion(architect, PID, SID, CID, VID);
      expect(prisma.clauseSignoff.updateMany).toHaveBeenCalledWith(CLEARED);
    });

    it('brings the shares of the version back and voids them', async () => {
      prisma.clauseVersion.findUnique.mockResolvedValue({
        id: VID,
        clauseId: CID,
        text: '<p>wording</p>',
        rationale: null,
        status: ClauseStatus.agreed,
        structuredData: {},
      });
      await service.restoreVersion(architect, PID, SID, CID, VID);
      expect(prisma.clause.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ structuredData: {} }) }),
      );
      expect(prisma.clauseSignoff.updateMany).toHaveBeenCalledWith(CLEARED);
    });

    it('keeps the current shares when the version predates recording them', async () => {
      prisma.clauseVersion.findUnique.mockResolvedValue({
        id: VID,
        clauseId: CID,
        text: '<p>wording</p>',
        rationale: null,
        status: ClauseStatus.agreed,
        structuredData: null,
      });
      await service.restoreVersion(architect, PID, SID, CID, VID);
      expect(prisma.clause.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.not.objectContaining({ structuredData: expect.anything() }),
        }),
      );
      expect(prisma.clauseSignoff.updateMany).not.toHaveBeenCalled();
    });

    it('takes a block out of "agreed" once its text is cleared', async () => {
      await service.updateClause(architect, PID, SID, CID, { text: '' });
      expect(prisma.clause.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { text: '', status: ClauseStatus.in_progress } }),
      );
    });

    it('does not take markup without text for agreement text', async () => {
      await expect(
        service.updateClause(architect, PID, SID, CID, {
          status: ClauseStatus.agreed,
          text: '<p>&nbsp;</p>',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  it('saveVersion snapshots the current formulation with a note', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({
      id: CID,
      sessionId: SID,
      text: 'current',
      rationale: 'why',
      status: ClauseStatus.in_progress,
    });
    prisma.clauseVersion.create.mockResolvedValue({});
    await service.saveVersion(architect, PID, SID, CID, { note: 'checkpoint' });
    expect(prisma.clauseVersion.create).toHaveBeenCalledWith({
      data: {
        clauseId: CID,
        text: 'current',
        rationale: 'why',
        status: ClauseStatus.in_progress,
        naReason: undefined,
        structuredData: {},
        note: 'checkpoint',
      },
    });
  });

  it('restoreVersion snapshots the current state then applies the version', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({
      id: CID,
      sessionId: SID,
      text: 'current',
      rationale: null,
      status: ClauseStatus.in_progress,
    });
    prisma.clauseVersion.findUnique.mockResolvedValue({
      id: VID,
      structuredData: null,
      clauseId: CID,
      text: 'old wording',
      rationale: 'old why',
      status: ClauseStatus.agreed,
    });
    prisma.clause.update.mockResolvedValue({});
    await service.restoreVersion(architect, PID, SID, CID, VID);
    expect(prisma.clauseVersion.create).toHaveBeenCalledWith({
      data: {
        clauseId: CID,
        text: 'current',
        rationale: null,
        status: ClauseStatus.in_progress,
        naReason: undefined,
        structuredData: {},
        note: null,
      },
    });
    expect(prisma.clause.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: CID },
        data: {
          text: 'old wording',
          rationale: 'old why',
          status: ClauseStatus.agreed,
          naReason: null,
        },
      }),
    );
  });

  it('restoreVersion sanitizes version HTML written before the write-side sanitizer', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({
      id: CID,
      sessionId: SID,
      text: 'current',
      rationale: null,
      status: ClauseStatus.in_progress,
    });
    prisma.clauseVersion.findUnique.mockResolvedValue({
      id: VID,
      structuredData: null,
      clauseId: CID,
      text: '<p onclick="x">Old</p><script>alert(1)</script>',
      rationale: null,
      status: ClauseStatus.in_progress,
    });
    prisma.clause.update.mockResolvedValue({});
    await service.restoreVersion(architect, PID, SID, CID, VID);
    expect(prisma.clause.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          text: '<p>Old</p>',
          rationale: null,
          status: ClauseStatus.in_progress,
          naReason: null,
        },
      }),
    );
  });

  it('restoreVersion rejects a version from another clause', async () => {
    grantAccess();
    prisma.clause.findUnique.mockResolvedValue({
      id: CID,
      sessionId: SID,
      status: ClauseStatus.in_progress,
    });
    prisma.clauseVersion.findUnique.mockResolvedValue({ id: VID, clauseId: 'other-clause' });
    await expect(service.restoreVersion(architect, PID, SID, CID, VID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.clause.update).not.toHaveBeenCalled();
  });
});
