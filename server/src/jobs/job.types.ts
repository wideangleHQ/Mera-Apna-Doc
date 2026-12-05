import type { ZodType } from 'zod';

/**
 * Contracts of the background-job system (Phase 12). Infrastructure (queue, worker, scheduler) knows nothing about
 * consultations, payments or subscriptions: each job type is a small handler that validates its payload and calls an
 * existing business service. Business rules stay in those services.
 */

/** What a handler reports back. `summary` is a small, non-personal report (counts, ids) stored on the job. */
export interface JobResult {
  /** DONE: work happened. NOOP: nothing was due. ALREADY_DONE: the effect had been applied before (idempotent replay). */
  outcome: 'DONE' | 'NOOP' | 'ALREADY_DONE';
  summary?: Record<string, unknown>;
}

export interface JobContext {
  jobId: string;
  attempt: number;
  /** Attempts allowed in total; `attempt === maxAttempts` is the last try. */
  maxAttempts: number;
  correlationId: string;
  /** Aborted when the job's timeout elapses or the worker shuts down; long loops should stop early. */
  signal: AbortSignal;
}

export interface JobHandler<P extends object = Record<string, unknown>> {
  /** Stable identifier, e.g. "consultation.auto-close". Lowercase, dots and dashes. */
  readonly type: string;
  readonly description: string;
  /** Validates the stored payload. A payload that fails validation is a permanent failure (never retried). */
  readonly payload: ZodType<P>;
  /** Attempts before the job is dead-lettered (defaults to JOB_DEFAULT_MAX_ATTEMPTS). */
  readonly maxAttempts?: number;
  /** Per-attempt time limit. */
  readonly timeoutMs: number;
  run(payload: P, ctx: JobContext): Promise<JobResult>;
}

/** Throw from a handler when retrying cannot help (bad input, missing prerequisite). The job is dead-lettered at once. */
export class JobPermanentError extends Error {
  constructor(
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'JobPermanentError';
  }
}

export class JobTimeoutError extends Error {
  constructor(ms: number) {
    super(`Timed out after ${ms} ms`);
    this.name = 'JobTimeoutError';
  }
}

export const JOB_TYPE_PATTERN = /^[a-z][a-z0-9.-]{2,63}$/;
/** Upper bound of a stored payload (also enforced by a database CHECK). */
export const MAX_PAYLOAD_BYTES = 4096;

/**
 * Retry delay for the attempt that just failed (1-based): base × 2^(attempt−1), capped at max, with "equal jitter"
 * (half fixed, half random) so many failing jobs do not retry in lock-step.
 */
export function retryDelayMs(attempt: number, baseSeconds: number, maxSeconds: number, random: () => number = Math.random): number {
  const exp = Math.min(maxSeconds, baseSeconds * 2 ** Math.max(0, attempt - 1)) * 1000;
  return Math.round(exp / 2 + random() * (exp / 2));
}

/**
 * Error text that is safe to store and show to the owner: one line, size-capped, with e-mail addresses, long digit
 * runs (phone / account numbers) and bearer-like tokens masked. Stack traces are never stored.
 */
export function sanitizeError(err: unknown, maxLength = 500): { category: string; message: string } {
  const e = err instanceof Error ? err : new Error(String(err));
  const category = e instanceof JobPermanentError ? `PERMANENT:${e.code}` : e.name || 'Error';
  const message = (e.message || category)
    .replace(/\s+/g, ' ')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\b(?:Bearer\s+)?[A-Za-z0-9_-]{32,}\b/g, '[token]')
    .replace(/\d{10,}/g, '[number]')
    .trim()
    .slice(0, maxLength);
  return { category: category.slice(0, 100), message };
}
