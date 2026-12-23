import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { JwtService } from '@nestjs/jwt';
import { AccountStatus, Role } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  const jwt = { verifyAsync: vi.fn() };
  const prisma = {
    account: { findUnique: vi.fn() },
    revokedSession: { findUnique: vi.fn() },
  };
  const guard = new JwtAuthGuard(
    { getAllAndOverride: () => false } as unknown as Reflector,
    jwt as unknown as JwtService,
    prisma as unknown as PrismaService,
  );
  const context = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ cookies: { psa_session: 'token' } }) }),
  } as unknown as ExecutionContext;

  function account(overrides = {}) {
    return { id: 'a', status: AccountStatus.active, sessionVersion: 2, ...overrides };
  }

  beforeEach(() => {
    vi.resetAllMocks();
    jwt.verifyAsync.mockResolvedValue({ sub: 'a', role: Role.architect, ver: 2, jti: 's' });
    prisma.account.findUnique.mockResolvedValue(account());
    prisma.revokedSession.findUnique.mockResolvedValue(null);
  });

  it('accepts a live session', async () => {
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('rejects a session ended by logout', async () => {
    prisma.revokedSession.findUnique.mockResolvedValue({ id: 's' });
    await expect(guard.canActivate(context)).rejects.toMatchObject({ status: 401 });
  });

  it('rejects a session from before a password change', async () => {
    prisma.account.findUnique.mockResolvedValue(account({ sessionVersion: 3 }));
    await expect(guard.canActivate(context)).rejects.toMatchObject({ status: 401 });
  });

  it('accepts a token issued before sessions had versions, until the password changes', async () => {
    jwt.verifyAsync.mockResolvedValue({ sub: 'a', role: Role.architect });
    prisma.account.findUnique.mockResolvedValue(account({ sessionVersion: 0 }));
    await expect(guard.canActivate(context)).resolves.toBe(true);

    prisma.account.findUnique.mockResolvedValue(account({ sessionVersion: 1 }));
    await expect(guard.canActivate(context)).rejects.toMatchObject({ status: 401 });
  });
});
