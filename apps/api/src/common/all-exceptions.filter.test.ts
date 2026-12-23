import type { ArgumentsHost } from '@nestjs/common';
import type { HttpAdapterHost } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import { AllExceptionsFilter, redactPath } from './all-exceptions.filter';

describe('AllExceptionsFilter', () => {
  function statusFor(exception: unknown): number {
    const reply = vi.fn();
    const adapter = { httpAdapter: { getRequestUrl: () => '/x', reply } };
    const host = { switchToHttp: () => ({ getRequest: vi.fn(), getResponse: vi.fn() }) };
    const filter = new AllExceptionsFilter(adapter as unknown as HttpAdapterHost);
    Object.assign(filter, { logger: { error: vi.fn() } });
    filter.catch(exception, host as unknown as ArgumentsHost);
    return reply.mock.calls[0]?.[2] as number;
  }

  it('blames the request, not the server, for what is wrong with the request', () => {
    const prisma = (code: string) =>
      new Prisma.PrismaClientKnownRequestError('', { code, clientVersion: 'x' });
    expect(statusFor(prisma('P2023'))).toBe(404);
    expect(statusFor(prisma('P2025'))).toBe(404);
    expect(statusFor(Object.assign(new Error(), { status: 413, expose: true }))).toBe(413);

    expect(statusFor(prisma('P2002'))).toBe(500);
    expect(statusFor(Object.assign(new Error(), { status: 413 }))).toBe(500);
    expect(statusFor(new Error())).toBe(500);
  });
});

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
