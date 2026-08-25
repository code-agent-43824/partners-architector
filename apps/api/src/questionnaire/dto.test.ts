import { describe, expect, it } from 'vitest';

import { createInviteToken, MAX_ANSWER_LENGTH, saveAnswerSchema } from './dto';

describe('questionnaire dto', () => {
  it('accepts partial autosave payloads', () => {
    expect(saveAnswerSchema.safeParse({ importance: 'high' }).success).toBe(true);
    expect(saveAnswerSchema.safeParse({ text: 'Мой вариант' }).success).toBe(true);
    expect(saveAnswerSchema.safeParse({ importance: null, text: null }).success).toBe(true);
  });

  it('rejects empty, unknown and oversized payloads', () => {
    expect(saveAnswerSchema.safeParse({}).success).toBe(false);
    expect(saveAnswerSchema.safeParse({ importance: 'critical' }).success).toBe(false);
    expect(saveAnswerSchema.safeParse({ importance: 'high', extra: 1 }).success).toBe(false);
    expect(saveAnswerSchema.safeParse({ text: 'x'.repeat(MAX_ANSWER_LENGTH + 1) }).success).toBe(
      false,
    );
  });

  it('mints unguessable url-safe tokens', () => {
    const token = createInviteToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const many = new Set(Array.from({ length: 50 }, () => createInviteToken()));
    expect(many.size).toBe(50);
  });
});
