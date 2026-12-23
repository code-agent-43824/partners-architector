import type { ExecutionContext } from '@nestjs/common';
import { PartnershipStatus, Role, SessionStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../prisma/prisma.service';
import { OpenCaseGuard } from './open-case.guard';

describe('OpenCaseGuard', () => {
  const prisma = { partnership: { findUnique: vi.fn() }, session: { findFirst: vi.fn() } };
  const guard = new OpenCaseGuard(prisma as unknown as PrismaService);
  const CASE = { partnershipId: 'p' };
  const CLAUSE = { partnershipId: 'p', sessionId: 's', clauseId: 'c' };

  function request(method: string, params: Record<string, string>, userId = 'owner') {
    const user = { id: userId, role: Role.architect };
    return guard.canActivate({
      switchToHttp: () => ({ getRequest: () => ({ method, params, user }) }),
    } as unknown as ExecutionContext);
  }

  function stored(status: PartnershipStatus, session: SessionStatus = SessionStatus.in_progress) {
    prisma.partnership.findUnique.mockResolvedValue({ ownerAccountId: 'owner', status });
    prisma.session.findFirst.mockResolvedValue({ status: session });
  }

  beforeEach(() => vi.resetAllMocks());

  it('lets an open case be changed', async () => {
    stored(PartnershipStatus.active);
    await expect(request('POST', CASE)).resolves.toBe(true);
    await expect(request('PATCH', CLAUSE)).resolves.toBe(true);
  });

  it('keeps an archived case readable but unchanged', async () => {
    stored(PartnershipStatus.archived);
    await expect(request('GET', CASE)).resolves.toBe(true);
    await expect(request('POST', CASE)).rejects.toMatchObject({ response: { code: 'archived' } });
  });

  it('protects the blocks of a completed session, not the session itself', async () => {
    stored(PartnershipStatus.active, SessionStatus.completed);
    await expect(request('PATCH', CLAUSE)).rejects.toMatchObject({
      response: { code: 'session_completed' },
    });
    await expect(request('POST', { partnershipId: 'p', sessionId: 's' })).resolves.toBe(true);
  });

  it('says nothing about a case of someone else', async () => {
    stored(PartnershipStatus.archived);
    await expect(request('POST', CASE, 'stranger')).resolves.toBe(true);
  });
});
