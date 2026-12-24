import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { assertCanAccessOwned, canAccessOwned } from './ownership';

describe('ownership (data isolation, SEC-5)', () => {
  it('lets the owner in', () => {
    expect(canAccessOwned({ id: 'a' }, 'a')).toBe(true);
  });

  it('keeps everyone else out', () => {
    expect(canAccessOwned({ id: 'a' }, 'b')).toBe(false);
    expect(() => assertCanAccessOwned({ id: 'a' }, 'b')).toThrow(ForbiddenException);
  });
});
