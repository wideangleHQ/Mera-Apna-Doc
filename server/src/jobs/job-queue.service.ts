import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BackgroundJob, JobAttemptOutcome, JobStatus, Prisma, UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AuditAction, AuditService, redactAuditMetadata } from '../audit/audit.service';
import { currentRequest } from '../common/request-context';
import type { Env } from '../config/env';
import { PrismaService, PrismaTx } from '../prisma/prisma.service';
import { JobRegistry } from './job-registry';
import { JOB_TYPE_PATTERN, MAX_PAYLOAD_BYTES, retryDelayMs } from './job.types';

export interface EnqueueInput {
  type: string;
  payload?: Record<string, unknown>;
  /** Same key ⇒ same job: a second enqueue returns the existing row and creates nothing. */
  idempotencyKey?: string;
  runAt?: Date;
  priority?: number;
  maxAttempts?: number;
  /** SCHEDULER, SYSTEM, or the staff user's id. */
  createdBy?: string;
  correlationId?: string;
}

export interface FinishInput {
  outcome: JobAttemptOutcome;
  errorCategory?: string;
  errorMessage?: string;
  result?: Record<string, unknown>;
}

/** Extra time a claimed job's lock outlives its timeout, so a slow-but-alive worker is not mistaken for a dead one. */
export const LOCK_GRACE_MS = 60_000;
const FINAL: JobStatus[] = [JobStatus.COMPLETED, JobStatus.DEAD_LETTER, JobStatus.CANCELLED];
const MAX_RESULT_BYTES = 8000;
const utc = (d: Date) => d.toISOString().replace('Z', ''); // DB session timezone is not UTC; send explicit UTC literals

export class InvalidJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidJobError';
  }
}

/**
 * The job table and every state change on it. All transitions are conditional updates guarded by the expected
 * state (and, for a running job, by the worker id and attempt number — a fencing token), so a stale worker or a
 * concurrent admin action can never overwrite a newer state.
 */
@Injectable()
export class JobQueueService {
  private readonly logger = new Logger('Jobs');

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: JobRegistry,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // ------------------------------------------------------------------------------------------------ enqueue
  /**
   * Add a job. Pass `tx` to enqueue atomically with a business change (transactional outbox). Idempotent on
   * `idempotencyKey`. The payload is validated now, so a bad job is refused instead of failing later.
   */
  async enqueue(input: EnqueueInput, tx?: PrismaTx): Promise<{ job: BackgroundJob; created: boolean }> {
    const handler = this.registry.get(input.type);
    if (!handler) throw new InvalidJobError(`Unknown job type "${input.type}"`);
    const parsed = handler.payload.safeParse(input.payload ?? {});
    if (!parsed.success) throw new InvalidJobError(`Invalid payload for ${input.type}: ${parsed.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; ')}`);
    const payload = parsed.data as Prisma.InputJsonObject;
    if (Buffer.byteLength(JSON.stringify(payload)) > MAX_PAYLOAD_BYTES) throw new InvalidJobError(`Payload for ${input.type} is too large`);

    const idempotencyKey = input.idempotencyKey ?? `${input.type}:${randomUUID()}`;
    if (idempotencyKey.length > 200) throw new InvalidJobError('Idempotency key too long');
    const client = tx ?? this.prisma;
    const { count } = await client.backgroundJob.createMany({
      data: [
        {
          type: input.type,
          payload,
          idempotencyKey,
          runAt: input.runAt ?? new Date(),
          priority: input.priority ?? 0,
          maxAttempts: input.maxAttempts ?? handler.maxAttempts ?? this.config.get('JOB_DEFAULT_MAX_ATTEMPTS', { infer: true }),
          createdBy: input.createdBy ?? 'SYSTEM',
          correlationId: input.correlationId ?? currentRequest()?.requestId ?? randomUUID(),
        },
      ],
      skipDuplicates: true,
    });
    const job = await client.backgroundJob.findUniqueOrThrow({ where: { idempotencyKey } });
    if (count === 1) this.log('job.created', job);
    return { job, created: count === 1 };
  }

  // ------------------------------------------------------------------------------------------------ worker side
  /** Claim the next due job of the given types (FOR UPDATE SKIP LOCKED: two workers never get the same row). */
  async claimNext(workerId: string, types: string[], now = new Date()): Promise<BackgroundJob | null> {
    if (types.length === 0) return null;
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; type: string }[]>`
        SELECT id, type FROM background_jobs
        WHERE status IN ('PENDING', 'RETRY_PENDING') AND run_at <= ${utc(now)}::timestamp
          AND attempts < max_attempts AND type = ANY(${types}::text[])
        ORDER BY priority DESC, run_at ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED`;
      if (rows.length === 0) return null;
      const handler = this.registry.get(rows[0].type)!;
      return tx.backgroundJob.update({
        where: { id: rows[0].id },
        data: {
          status: JobStatus.PROCESSING,
          lockedBy: workerId,
          lockExpiresAt: new Date(now.getTime() + handler.timeoutMs + LOCK_GRACE_MS),
          startedAt: now,
          finishedAt: null,
          attempts: { increment: 1 },
        },
      });
    });
  }

  /**
   * Record how an attempt ended. Only the worker that holds the claim (same worker id and attempt number) can
   * finish it; returns false if the claim was lost meanwhile (lock expired and the job was recovered).
   */
  async finish(job: BackgroundJob, workerId: string, f: FinishInput, now = new Date()): Promise<boolean> {
    const startedAt = job.startedAt ?? now;
    return this.prisma.$transaction(async (tx) => {
      const data = this.nextState(job, f, now);
      const { count } = await tx.backgroundJob.updateMany({
        where: { id: job.id, status: JobStatus.PROCESSING, lockedBy: workerId, attempts: job.attempts },
        data,
      });
      if (count === 0) {
        this.logger.warn(JSON.stringify({ event: 'job.stale-finish-ignored', jobId: job.id, type: job.type, attempt: job.attempts, workerId }));
        return false;
      }
      await tx.jobExecution.createMany({
        data: [
          {
            jobId: job.id,
            attempt: job.attempts,
            workerId,
            startedAt,
            finishedAt: now,
            durationMs: Math.max(0, now.getTime() - startedAt.getTime()),
            outcome: f.outcome,
            errorCategory: f.errorCategory ?? null,
            errorMessage: f.errorMessage ?? null,
          },
        ],
        skipDuplicates: true,
      });
      if (data.status === JobStatus.DEAD_LETTER) await this.auditDeadLetter(tx, job, f);
      this.log(data.status === JobStatus.COMPLETED ? 'job.completed' : data.status === JobStatus.DEAD_LETTER ? 'job.dead-lettered' : 'job.retry-scheduled', job, {
        attempt: job.attempts,
        durationMs: now.getTime() - startedAt.getTime(),
        outcome: f.outcome,
        nextRunAt: data.status === JobStatus.RETRY_PENDING ? (data.runAt as Date).toISOString() : undefined,
        error: f.errorMessage,
      });
      return true;
    });
  }

  /**
   * Crash recovery: a PROCESSING job whose lock expired belongs to a worker that died or hung. Its attempt is
   * recorded as LOST and the job is retried (or dead-lettered when out of attempts). Safe to run on every instance.
   */
  async recoverStale(now = new Date(), limit = 50): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM background_jobs
        WHERE status = 'PROCESSING' AND lock_expires_at < ${utc(now)}::timestamp
        ORDER BY lock_expires_at ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED`;
      for (const { id } of rows) {
        const job = await tx.backgroundJob.findUniqueOrThrow({ where: { id } });
        const f: FinishInput = { outcome: JobAttemptOutcome.LOST, errorCategory: 'LOST', errorMessage: `Worker ${job.lockedBy ?? '?'} stopped responding; lock expired` };
        const data = this.nextState(job, f, now);
        await tx.backgroundJob.update({ where: { id }, data });
        const startedAt = job.startedAt ?? now;
        await tx.jobExecution.createMany({
          data: [{ jobId: id, attempt: job.attempts, workerId: job.lockedBy ?? 'unknown', startedAt, finishedAt: now, durationMs: Math.max(0, now.getTime() - startedAt.getTime()), outcome: f.outcome, errorCategory: f.errorCategory, errorMessage: f.errorMessage }],
          skipDuplicates: true,
        });
        if (data.status === JobStatus.DEAD_LETTER) await this.auditDeadLetter(tx, job, f);
        this.log('job.recovered', job, { attempt: job.attempts, newStatus: data.status });
      }
      return rows.length;
    });
  }

  private nextState(job: BackgroundJob, f: FinishInput, now: Date): Prisma.BackgroundJobUpdateManyMutationInput {
    const release = { lockedBy: null, lockExpiresAt: null };
    if (f.outcome === JobAttemptOutcome.SUCCEEDED) {
      return { ...release, status: JobStatus.COMPLETED, finishedAt: now, lastError: null, result: this.safeResult(f.result) };
    }
    const lastError = f.errorMessage ? `${f.errorCategory ?? 'Error'}: ${f.errorMessage}`.slice(0, 2000) : null;
    const retryable = f.outcome !== JobAttemptOutcome.PERMANENT_FAILURE && job.attempts < job.maxAttempts;
    if (!retryable) return { ...release, status: JobStatus.DEAD_LETTER, finishedAt: now, lastError };
    const delay = retryDelayMs(job.attempts, this.config.get('JOB_RETRY_BASE_SECONDS', { infer: true }), this.config.get('JOB_RETRY_MAX_SECONDS', { infer: true }));
    return { ...release, status: JobStatus.RETRY_PENDING, runAt: new Date(now.getTime() + delay), lastError };
  }

  private safeResult(summary?: Record<string, unknown>): Prisma.InputJsonValue | typeof Prisma.DbNull {
    if (!summary) return Prisma.DbNull;
    const clean = redactAuditMetadata(summary) as Prisma.InputJsonObject;
    return Buffer.byteLength(JSON.stringify(clean)) <= MAX_RESULT_BYTES ? clean : { truncated: true };
  }

  private async auditDeadLetter(tx: PrismaTx, job: BackgroundJob, f: FinishInput) {
    await this.audit.record(
      {
        action: AuditAction.JOB_DEAD_LETTERED,
        outcome: 'FAILURE',
        targetType: 'BackgroundJob',
        targetId: job.id,
        metadata: { type: job.type, attempts: job.attempts, outcome: f.outcome, error: f.errorMessage ?? null, correlationId: job.correlationId },
      },
      tx,
    );
  }

  /** Housekeeping: drop finished (COMPLETED / CANCELLED) jobs older than `days`. Dead letters are always kept. */
  async pruneHistory(days: number, now = new Date(), batch = 5000): Promise<number> {
    const cutoff = new Date(now.getTime() - days * 86_400_000);
    return this.prisma.$executeRaw`
      DELETE FROM background_jobs WHERE id IN (
        SELECT id FROM background_jobs
        WHERE status IN ('COMPLETED', 'CANCELLED') AND finished_at < ${utc(cutoff)}::timestamp
        LIMIT ${batch})`;
  }

  // ------------------------------------------------------------------------------------------------ admin
  async list(q: { type?: string; status?: JobStatus; from?: Date; to?: Date; page: number; pageSize: number }) {
    const where: Prisma.BackgroundJobWhereInput = {
      ...(q.type ? { type: q.type } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.backgroundJob.count({ where }),
      this.prisma.backgroundJob.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    return { total, page: q.page, pageSize: q.pageSize, items: rows.map(toJobView) };
  }

  async get(id: string) {
    const job = await this.prisma.backgroundJob.findUnique({ where: { id }, include: { executions: { orderBy: { attempt: 'desc' }, take: 50 } } });
    if (!job) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Job not found' });
    return {
      ...toJobView(job),
      executions: job.executions.map((e) => ({
        attempt: e.attempt,
        workerId: e.workerId,
        startedAt: e.startedAt,
        finishedAt: e.finishedAt,
        durationMs: e.durationMs,
        outcome: e.outcome,
        errorCategory: e.errorCategory,
        errorMessage: e.errorMessage,
      })),
    };
  }

  /** Operational numbers for monitoring (owner API). */
  async stats(now = new Date()) {
    const since = new Date(now.getTime() - 86_400_000);
    const [byStatus, oldest, perType, attempts24h] = await Promise.all([
      this.prisma.backgroundJob.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.backgroundJob.findFirst({
        where: { status: { in: [JobStatus.PENDING, JobStatus.RETRY_PENDING] }, runAt: { lte: now } },
        orderBy: { runAt: 'asc' },
        select: { runAt: true, type: true },
      }),
      this.prisma.$queryRaw<{ type: string; runs: bigint; failures: bigint; avg_ms: number | null; max_ms: number | null }[]>`
        SELECT j.type, count(*) AS runs,
               count(*) FILTER (WHERE e.outcome <> 'SUCCEEDED') AS failures,
               avg(e.duration_ms)::float AS avg_ms, max(e.duration_ms) AS max_ms
        FROM job_executions e JOIN background_jobs j ON j.id = e.job_id
        WHERE e.started_at >= ${utc(since)}::timestamp
        GROUP BY j.type ORDER BY j.type`,
      this.prisma.jobExecution.groupBy({ by: ['outcome'], where: { startedAt: { gte: since } }, _count: { _all: true } }),
    ]);
    const counts = Object.fromEntries(Object.values(JobStatus).map((s) => [s, 0])) as Record<JobStatus, number>;
    byStatus.forEach((r) => (counts[r.status] = r._count._all));
    return {
      counts,
      backlog: counts.PENDING + counts.RETRY_PENDING,
      oldestDueJob: oldest ? { type: oldest.type, waitingSeconds: Math.max(0, Math.round((now.getTime() - oldest.runAt.getTime()) / 1000)) } : null,
      last24h: {
        attemptsByOutcome: Object.fromEntries(attempts24h.map((r) => [r.outcome, r._count._all])),
        byType: perType.map((r) => ({ type: r.type, runs: Number(r.runs), failures: Number(r.failures), avgDurationMs: r.avg_ms === null ? null : Math.round(r.avg_ms), maxDurationMs: r.max_ms })),
      },
    };
  }

  /** Put a dead-lettered job back in the queue with a fresh set of attempts. Payload cannot be changed. */
  async retry(id: string, actor: { role: UserRole; id: string }): Promise<BackgroundJob> {
    const job = await this.prisma.backgroundJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Job not found' });
    const handler = this.registry.get(job.type);
    if (!handler) throw new ConflictException({ code: 'JOB_TYPE_UNAVAILABLE', message: 'This job type is not available on this server' });
    const extra: number = handler.maxAttempts ?? this.config.get('JOB_DEFAULT_MAX_ATTEMPTS', { infer: true }) ?? 5;
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.backgroundJob.updateMany({
        where: { id, status: JobStatus.DEAD_LETTER },
        data: { status: JobStatus.PENDING, runAt: new Date(), finishedAt: null, maxAttempts: Math.min(1000, job.attempts + extra) },
      });
      if (count === 0) throw new ConflictException({ code: 'JOB_NOT_RETRYABLE', message: 'Only a dead-lettered job can be retried' });
      await this.audit.record({ action: AuditAction.JOB_RETRY_REQUESTED, actorRole: actor.role, actorId: actor.id, targetType: 'BackgroundJob', targetId: id, metadata: { type: job.type, attemptsSoFar: job.attempts } }, tx);
      this.log('job.manual-retry', job, { by: actor.id });
      return tx.backgroundJob.findUniqueOrThrow({ where: { id } });
    });
  }

  /** Cancel a job that has not started (or is waiting for a retry). A running job cannot be cancelled. */
  async cancel(id: string, actor: { role: UserRole; id: string }): Promise<BackgroundJob> {
    const job = await this.prisma.backgroundJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Job not found' });
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.backgroundJob.updateMany({
        where: { id, status: { in: [JobStatus.PENDING, JobStatus.RETRY_PENDING] } },
        data: { status: JobStatus.CANCELLED, finishedAt: new Date() },
      });
      if (count === 0) throw new ConflictException({ code: 'JOB_NOT_CANCELLABLE', message: 'Only a pending job can be cancelled' });
      await this.audit.record({ action: AuditAction.JOB_CANCELLED, actorRole: actor.role, actorId: actor.id, targetType: 'BackgroundJob', targetId: id, metadata: { type: job.type, status: job.status } }, tx);
      this.log('job.cancelled', job, { by: actor.id });
      return tx.backgroundJob.findUniqueOrThrow({ where: { id } });
    });
  }

  private log(event: string, job: Pick<BackgroundJob, 'id' | 'type' | 'correlationId'>, extra: Record<string, unknown> = {}) {
    this.logger.log(JSON.stringify({ event, jobId: job.id, type: job.type, correlationId: job.correlationId, ...extra }));
  }
}

export const isFinal = (s: JobStatus) => FINAL.includes(s);
export const isValidJobType = (t: string) => JOB_TYPE_PATTERN.test(t);

/** Owner view: no payload (ids only, but internal), sanitized error, timings. */
export function toJobView(j: BackgroundJob) {
  return {
    id: j.id,
    type: j.type,
    status: j.status,
    priority: j.priority,
    runAt: j.runAt,
    attempts: j.attempts,
    maxAttempts: j.maxAttempts,
    idempotencyKey: j.idempotencyKey,
    correlationId: j.correlationId,
    createdBy: j.createdBy,
    lockedBy: j.lockedBy,
    startedAt: j.startedAt,
    finishedAt: j.finishedAt,
    lastError: j.lastError,
    result: j.result,
    createdAt: j.createdAt,
  };
}
