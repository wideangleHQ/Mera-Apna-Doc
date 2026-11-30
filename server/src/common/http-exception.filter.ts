import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { STATUS_CODES } from 'node:http';
import type { Request, Response } from 'express';

/**
 * One error shape for the whole API:
 * { statusCode, error, message, details?, path, timestamp }
 * Unexpected errors are logged and returned as a generic 500 — internals never leak to clients.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Something went wrong. Please try again.';
    let details: unknown;
    let code: string | undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object') {
        const b = body as { message?: unknown; details?: unknown; code?: unknown };
        if (typeof b.code === 'string') code = b.code;
        if (typeof b.message === 'string') message = b.message;
        else if (Array.isArray(b.message)) {
          message = 'Validation failed';
          details = b.message;
        }
        if (b.details !== undefined) details = b.details;
      }
      if (status === HttpStatus.TOO_MANY_REQUESTS) message = 'Too many requests. Please wait a minute and try again.';
      // Multer's own size-limit error has no code; give it the same one our validator uses.
      if (status === HttpStatus.PAYLOAD_TOO_LARGE && !code) {
        code = 'FILE_TOO_LARGE';
        message = 'The file is too large.';
      }
    } else if (isDatabaseUnavailable(exception)) {
      status = HttpStatus.SERVICE_UNAVAILABLE;
      code = 'DATABASE_UNAVAILABLE';
      message = 'The service is temporarily unavailable. Please try again shortly.';
      this.logger.error(`${req.method} ${req.url}: database unavailable`, (exception as Error).message);
    } else {
      this.logger.error(`${req.method} ${req.url}`, exception instanceof Error ? exception.stack : String(exception));
    }

    res.status(status).json({
      statusCode: status,
      error: STATUS_CODES[status] ?? 'Error',
      ...(code ? { code } : {}),
      message,
      ...(details !== undefined ? { details } : {}),
      path: req.originalUrl ?? req.url,
      timestamp: new Date().toISOString(),
    });
  }
}

/** Connection-level database failures (not query bugs): unreachable, timed out, pool exhausted. */
function isDatabaseUnavailable(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientInitializationError) return true;
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    return ['P1001', 'P1002', 'P1008', 'P1017', 'P2024'].includes(err.code);
  }
  return false;
}
