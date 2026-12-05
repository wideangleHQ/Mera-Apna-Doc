import { Logger } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/**
 * Per-request context (Phase 11), available anywhere in the call chain without passing it through every
 * function: the correlation id (X-Request-Id), client IP and user agent. The audit service stamps every entry with
 * it, so all audit rows written while serving one request can be found together.
 */
export interface RequestScope {
  requestId: string;
  ipAddress: string | null;
  userAgent: string | null;
}

const storage = new AsyncLocalStorage<RequestScope>();
const logger = new Logger('HTTP');

/** A client-supplied id is reused only if it is short and plain (it ends up in logs and the audit table). */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{8,64}$/;

export const currentRequest = (): RequestScope | undefined => storage.getStore();

/** Run `fn` inside a request scope (used by the middleware and by tests / background jobs). */
export function runWithRequestScope<T>(scope: RequestScope, fn: () => T): T {
  return storage.run(scope, fn);
}

/**
 * Express middleware: assigns the request id (echoed as X-Request-Id), opens the async scope, and writes one
 * structured access-log line per request. Only method, route path (no query string), status, duration and ids
 * are logged — never bodies, tokens or personal data.
 */
export function requestContextMiddleware(opts: { logRequests: boolean }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const incoming = req.headers['x-request-id'];
    const requestId = typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    const ua = req.headers['user-agent'];
    res.setHeader('X-Request-Id', requestId);
    const started = process.hrtime.bigint();
    if (opts.logRequests) {
      res.on('finish', () => {
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        const user = (req as Request & { user?: { role: string; id: string } }).user;
        logger.log(
          JSON.stringify({
            requestId,
            method: req.method,
            path: req.originalUrl.split('?')[0],
            status: res.statusCode,
            ms: Math.round(ms),
            role: user?.role ?? null,
            userId: user?.id ?? null,
          }),
        );
      });
    }
    storage.run({ requestId, ipAddress: req.ip ?? null, userAgent: typeof ua === 'string' ? ua.slice(0, 512) : null }, () => next());
  };
}
