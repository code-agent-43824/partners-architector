import { ForbiddenException } from '@nestjs/common';

import type { AuthUser } from '../auth/auth.types';

/**
 * Data-isolation primitive (spec SEC-5): a user may act only on resources they
 * own, whatever their role. An admin manages accounts, not other people's
 * cases: partners are promised that only their architect sees the answers.
 */
export function canAccessOwned(user: Pick<AuthUser, 'id'>, ownerAccountId: string): boolean {
  return user.id === ownerAccountId;
}

/** Throws ForbiddenException unless {@link canAccessOwned} allows access. */
export function assertCanAccessOwned(user: Pick<AuthUser, 'id'>, ownerAccountId: string): void {
  if (!canAccessOwned(user, ownerAccountId)) {
    throw new ForbiddenException('You do not have access to this resource');
  }
}
