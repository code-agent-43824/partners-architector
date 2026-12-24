/**
 * Shared primitives for the Partner Session Assistant (psa).
 *
 * Intentionally small, and not imported by the apps yet: the API takes its
 * enums from Prisma and the web app declares the shapes it receives.
 */

/** The three product roles (spec §3). */
export const USER_ROLES = ['admin', 'architect', 'client'] as const;

/** A product role: platform admin, partnership architect, or client. */
export type UserRole = (typeof USER_ROLES)[number];

/** Runtime type guard for {@link UserRole}. */
export function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (USER_ROLES as readonly string[]).includes(value);
}
