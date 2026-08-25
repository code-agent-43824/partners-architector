import { describe, expect, it } from 'vitest';

import { redactPath } from './all-exceptions.filter';

describe('redactPath', () => {
  it('masks the partner cabinet token in every shape of the URL', () => {
    expect(redactPath('/public/questionnaire/s3cr3t-token')).toBe('/public/questionnaire/***');
    expect(redactPath('/public/questionnaire/s3cr3t-token/submit')).toBe(
      '/public/questionnaire/***/submit',
    );
    expect(redactPath('/public/questionnaire/s3cr3t-token/answers/q-1')).toBe(
      '/public/questionnaire/***/answers/q-1',
    );
    expect(redactPath('/public/questionnaire/s3cr3t-token?x=1')).toBe(
      '/public/questionnaire/***?x=1',
    );
  });

  it('leaves other paths untouched', () => {
    expect(redactPath('/partnerships/abc/questionnaire')).toBe('/partnerships/abc/questionnaire');
    expect(redactPath('/health')).toBe('/health');
  });
});
