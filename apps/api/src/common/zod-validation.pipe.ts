import { BadRequestException, type PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';

/** PostgreSQL text cannot hold U+0000, and nobody types it on purpose. */
function withoutNul(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replaceAll('\0', '');
  }
  if (Array.isArray(value)) {
    return value.map(withoutNul);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutNul(item)]));
  }
  return value;
}

/**
 * Validates a request payload against a zod schema, keeping zod as the single
 * validation library across the app. Use as `@Body(new ZodBody(schema))`.
 */
export class ZodBody<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(withoutNul(value));
    if (!result.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
    return result.data;
  }
}
