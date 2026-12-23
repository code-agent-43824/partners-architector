import type { Role } from '@prisma/client';

/** The authenticated principal attached to each request by the JWT guard. */
export interface AuthUser {
  id: string;
  email: string;
  role: Role;
  displayName: string | null;
  /** Guided onboarding interstitials (D7): per-user toggle. */
  guidedMode: boolean;
}

/** Claims carried in the session JWT. */
export interface JwtPayload {
  sub: string;
  role: Role;
  /** The account's `sessionVersion` at login; absent in older tokens (= 0). */
  ver?: number;
  /** Identifies this session, so that logout can end it; absent in older tokens. */
  jti?: string;
  /** Expiry, in seconds since the epoch. */
  exp?: number;
}
