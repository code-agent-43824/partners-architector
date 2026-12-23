import { STATUS_CODES } from 'node:http';

import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Prisma } from '@prisma/client';

/**
 * Secret partner-cabinet tokens travel in the path (ADR 0004), and knowing one
 * is full authorization — so they must never reach a log file or an error
 * envelope. Everything after `/public/questionnaire/` is masked.
 */
export function redactPath(path: string): string {
  return path.replace(
    /(\/public\/questionnaire\/)[^/?#]+/,
    (_match, prefix: string) => `${prefix}***`,
  );
}

/** The status for an error that Nest did not raise itself. */
function statusOf(exception: unknown): number {
  if (exception instanceof HttpException) {
    return exception.getStatus();
  }
  if (exception instanceof Prisma.PrismaClientKnownRequestError) {
    // P2023: an id in the path that is not a UUID, so nothing can have it.
    // P2025: the row was deleted by a request that ran at the same time.
    return exception.code === 'P2023' || exception.code === 'P2025'
      ? HttpStatus.NOT_FOUND
      : HttpStatus.INTERNAL_SERVER_ERROR;
  }
  // Errors of the body parser (too large, malformed) carry their own status.
  if (isHttpError(exception) && exception.expose && exception.status < 500) {
    return exception.status;
  }
  return HttpStatus.INTERNAL_SERVER_ERROR;
}

function isHttpError(value: unknown): value is Error & { status: number; expose: boolean } {
  return (
    value instanceof Error &&
    'status' in value &&
    typeof value.status === 'number' &&
    'expose' in value &&
    value.expose === true
  );
}

/**
 * Catch-all filter that renders every error as a consistent JSON envelope and
 * logs server-side failures. Platform-agnostic via the HTTP adapter.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();

    const status = statusOf(exception);

    const path = redactPath(httpAdapter.getRequestUrl(ctx.getRequest()) as string);
    const body = {
      statusCode: status,
      timestamp: new Date().toISOString(),
      path,
      error:
        exception instanceof HttpException
          ? exception.getResponse()
          : (STATUS_CODES[status] ?? 'Internal server error'),
    };

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        `${status} ${path}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    httpAdapter.reply(ctx.getResponse(), body, status);
  }
}
