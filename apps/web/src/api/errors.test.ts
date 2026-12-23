import { describe, expect, it } from 'vitest';

import { t } from '../i18n';
import { ApiError } from './client';
import { apiErrorMessage, errorCode } from './errors';

describe('apiErrorMessage', () => {
  const coded = (code: string) =>
    new ApiError(409, '', { statusCode: 409, error: { message: 'x', code } });

  it('names the reason the server gave, or falls back to the status', () => {
    expect(apiErrorMessage(coded('archived'))).toBe(t('error.archived'));
    expect(apiErrorMessage(coded('something_new'))).toBe(t('error.conflict'));
    expect(apiErrorMessage(new ApiError(413, '', undefined))).toBe(t('error.tooLarge'));
    expect(apiErrorMessage(new TypeError('Failed to fetch'))).toBe(t('error.network'));
  });

  it('reads the code only from an API answer', () => {
    expect(errorCode(coded('clause_changed'))).toBe('clause_changed');
    expect(errorCode(new ApiError(409, '', { error: 'Conflict' }))).toBeUndefined();
    expect(errorCode(new Error('x'))).toBeUndefined();
  });
});
