import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BackgroundJob, JobAttemptOutcome } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { runWithRequestScope } from '../common/request-context';
import type { Env } from '../config/env';
import { JobQueueService } from './job-queue.service';
import { JobRegistry } from './job-registry';
import { JobPermanentError, JobResult, JobTimeoutError, sanitizeError } from './job.types';

const RECOVERY_INTERVAL_MS = 30_000;

/**
 * Claims due jobs and runs them, up to JOB_WORKER_CONCURRENCY at a time. The timer only decides *when to look*;
 * every job lives in PostgreSQL, so a restart, crash or extra instance never loses or duplicates one.
 *
 * Per attempt: payload validated → handler run inside a correlation scope (audit entries written by the handler
 * carry the job's correlation id) with a timeout → outcome recorded with the worker's fencing token.
 */
@Injectable()
export class JobWorkerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('JobWorker');
  readonly workerId = `${hostname().slice(0, 40)}:${process.pid}:${randomBytes(3).toString('hex')}`;
  private readonly running = new Map<string, { promise: Promise<void>; abort: AbortController }>();
  private timer: NodeJS.Timeout | null = null;
  private stopped = true;
  private polling = false;
  private lastRecovery = 0;

  constructor(
    private readonly queue: JobQueueService,
    private readonly registry: JobRegistry,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private get concurrency() {
    return this.config.get('JOB_WORKER_CONCURRENCY', { infer: true });
  }

  onApplicationBootstrap(): void {
    if (!this.config.get('JOBS_WORKER_ENABLED', { infer: true })) {
      this.logger.log('Job worker disabled on this instance (JOBS_WORKER_ENABLED=false)');
      return;
    }
    this.stopped = false;
    this.logger.log(`Job worker ${this.workerId} started (concurrency ${this.concurrency}; types: ${this.registry.types().join(', ')})`);
    this.schedule(0);
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.running.size === 0) return;
    const graceMs = this.config.get('JOB_SHUTDOWN_GRACE_SECONDS', { infer: true }) * 1000;
    this.logger.log(`Waiting up to ${graceMs / 1000}s for ${this.running.size} running job(s)`);
    const all = Promise.allSettled([...this.running.values()].map((r) => r.promise));
    const timedOut = await Promise.race([all.then(() => false), new Promise<boolean>((r) => setTimeout(() => r(true), graceMs).unref())]);
    if (timedOut) {
      // Tell handlers to stop; their locks expire and another worker recovers the jobs (attempt recorded as LOST).
      this.running.forEach((r) => r.abort.abort(new Error('worker shutting down')));
      this.logger.warn(`${this.running.size} job(s) still running at shutdown; they will be recovered after their lock expires`);
    }
  }

  private schedule(ms: number) {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.poll(), ms);
    this.timer.unref();
  }

  private async poll() {
    if (this.polling || this.stopped) return;
    this.polling = true;
    try {
      const started = await this.fill();
      this.schedule(started > 0 && this.running.size < this.concurrency ? 0 : this.config.get('JOB_POLL_INTERVAL_MS', { infer: true }));
    } catch (err) {
      this.logger.error(`Job poll failed: ${(err as Error).message}`);
      this.schedule(this.config.get('JOB_POLL_INTERVAL_MS', { infer: true }));
    } finally {
      this.polling = false;
    }
  }

  /** Recover stale locks (at most every 30 s), then claim jobs into free slots. Returns how many were started. */
  private async fill(now = new Date()): Promise<number> {
    if (now.getTime() - this.lastRecovery >= RECOVERY_INTERVAL_MS) {
      this.lastRecovery = now.getTime();
      await this.queue.recoverStale(now);
    }
    let started = 0;
    while (!this.stopped && this.running.size < this.concurrency) {
      const job = await this.queue.claimNext(this.workerId, this.registry.types());
      if (!job) break;
      this.start(job);
      started++;
    }
    return started;
  }

  private start(job: BackgroundJob) {
    const abort = new AbortController();
    const promise = this.execute(job, abort).finally(() => {
      this.running.delete(job.id);
      this.schedule(0); // a slot freed up — look for more work
    });
    this.running.set(job.id, { promise, abort });
  }

  /** Run one claimed job to its recorded outcome. Never throws. */
  async execute(job: BackgroundJob, abort = new AbortController()): Promise<void> {
    const handler = this.registry.get(job.type);
    const startedAt = job.startedAt ?? new Date();
    this.logger.log(JSON.stringify({ event: 'job.started', jobId: job.id, type: job.type, correlationId: job.correlationId, attempt: job.attempts, workerId: this.workerId }));
    let outcome: JobAttemptOutcome;
    let result: JobResult | undefined;
    let error: { category: string; message: string } | undefined;
    try {
      if (!handler) throw new JobPermanentError('UNKNOWN_JOB_TYPE', `No handler for ${job.type}`);
      const parsed = handler.payload.safeParse(job.payload);
      if (!parsed.success) throw new JobPermanentError('INVALID_PAYLOAD', parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '));
      result = await this.withTimeout(handler.timeoutMs, abort, () =>
        runWithRequestScope({ requestId: job.correlationId, ipAddress: null, userAgent: `job-worker/${job.type}` }, () =>
          handler.run(parsed.data, { jobId: job.id, attempt: job.attempts, maxAttempts: job.maxAttempts, correlationId: job.correlationId, signal: abort.signal }),
        ),
      );
      outcome = JobAttemptOutcome.SUCCEEDED;
    } catch (err) {
      error = sanitizeError(err);
      outcome = err instanceof JobPermanentError ? JobAttemptOutcome.PERMANENT_FAILURE : err instanceof JobTimeoutError ? JobAttemptOutcome.TIMED_OUT : JobAttemptOutcome.RETRYABLE_FAILURE;
    }
    try {
      // Finish as the claim's holder: the update only applies while that claim (worker id + attempt) is current.
      await this.queue.finish(
        { ...job, startedAt },
        job.lockedBy ?? this.workerId,
        {
          outcome,
          errorCategory: error?.category,
          errorMessage: error?.message,
          result: result ? { outcome: result.outcome, ...(result.summary ?? {}) } : undefined,
        },
      );
    } catch (err) {
      // Could not record the outcome (DB down). The lock expires and recovery retries the job — handlers are idempotent.
      this.logger.error(`Could not record outcome of job ${job.id}: ${(err as Error).message}`);
    }
  }

  private async withTimeout<T>(ms: number, abort: AbortController, fn: () => Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        abort.abort(new JobTimeoutError(ms));
        reject(new JobTimeoutError(ms));
      }, ms);
      timer.unref();
    });
    try {
      return await Promise.race([fn(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Run due jobs until none are left (tests and one-off operations). Respects concurrency; returns jobs executed.
   */
  async drain(maxJobs = 100): Promise<number> {
    let done = 0;
    while (done < maxJobs) {
      const batch: BackgroundJob[] = [];
      while (batch.length < this.concurrency) {
        const job = await this.queue.claimNext(this.workerId, this.registry.types());
        if (!job) break;
        batch.push(job);
      }
      if (batch.length === 0) break;
      await Promise.all(batch.map((j) => this.execute(j)));
      done += batch.length;
    }
    return done;
  }
}
