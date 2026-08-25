import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';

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

    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

    const path = redactPath(httpAdapter.getRequestUrl(ctx.getRequest()) as string);
    const body = {
      statusCode: status,
      timestamp: new Date().toISOString(),
      path,
      error: exception instanceof HttpException ? exception.getResponse() : 'Internal server error',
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
