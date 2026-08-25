import { randomBytes } from 'node:crypto';

import { z } from 'zod';

/**
 * D10 — pre-session questionnaire (spec §4.11, access per ADR 0004).
 * A partner opens their cabinet by a secret link; per question they set how
 * important it is for them and may already give their own answer.
 */

/** Free-text answer cap: a partner writes a position, not a document. */
export const MAX_ANSWER_LENGTH = 4000;

export const importanceSchema = z.enum(['low', 'medium', 'high']);
export type Importance = z.infer<typeof importanceSchema>;

/**
 * Partial per-question save (autosave): each field may be omitted (leave as
 * is) or sent as null (clear it). At least one field must be present.
 */
export const saveAnswerSchema = z
  .object({
    importance: importanceSchema.nullable().optional(),
    text: z.string().max(MAX_ANSWER_LENGTH).nullable().optional(),
  })
  .strict()
  .refine(
    (value) => value.importance !== undefined || value.text !== undefined,
    'Provide importance and/or text',
  );

export type SaveAnswerDto = z.infer<typeof saveAnswerSchema>;

/**
 * Secret cabinet token: 32 bytes of CSPRNG output (256 bits), base64url so it
 * is URL-safe and copy-pasteable. Knowing it is the sole authorization, so it
 * must never be logged or exported (ADR 0004).
 */
export function createInviteToken(): string {
  return randomBytes(32).toString('base64url');
}
