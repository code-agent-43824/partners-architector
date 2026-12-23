import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { ZodBody } from './zod-validation.pipe';

describe('ZodBody', () => {
  it('drops characters the database cannot store, at any depth', () => {
    const pipe = new ZodBody(z.object({ a: z.string(), b: z.array(z.object({ c: z.string() })) }));
    expect(pipe.transform({ a: 'x\0y', b: [{ c: '\0z' }] })).toEqual({ a: 'xy', b: [{ c: 'z' }] });
  });
});
