import { BackgroundJob, JobAttemptOutcome, JobStatus } from '@prisma/client';
import { z } from 'zod';
import { DENY_ALL_RETENTION } from './job-extensions';
import { BuiltInJobHandlers, JobType } from './job-handlers';
import type { JobQueueService } from './job-queue.service';
import { JobRegistry } from './job-registry';
import { JobWorkerService } from './job-worker.service';
import { JobHandler, JobPermanentError, retryDelayMs, sanitizeError } from './job.types';
import { intervalSlot, monthlySlot, zonedTimeToUtc } from './schedule-time';

describe('retry backoff', () => {
  it('doubles per attempt, caps at the maximum, and jitters within [half, full]', () => {
    const low = (a: number) => retryDelayMs(a, 30, 3600, () => 0);
    const high = (a: number) => retryDelayMs(a, 30, 3600, () => 1);
    expect([1, 2, 3, 4].map(high)).toEqual([30_000, 60_000, 120_000, 240_000]);
    expect([1, 2, 3].map(low)).toEqual([15_000, 30_000, 60_000]);
    expect(high(20)).toBe(3_600_000);
    expect(low(20)).toBe(1_800_000);
  });
});

describe('error sanitizing', () => {
  it('masks emails, long numbers and tokens; keeps one capped line; labels permanent errors', () => {
    const e = sanitizeError(new Error('send to asha@example.com failed\n acct 123456789012 key abcdefghijklmnopqrstuvwxyz0123456789ABCD'));
    expect(e.message).toBe('send to [email] failed acct [number] key [token]');
    expect(e.category).toBe('Error');
    expect(sanitizeError(new JobPermanentError('NO_REPORT_GENERATOR')).category).toBe('PERMANENT:NO_REPORT_GENERATOR');
    expect(sanitizeError(new Error('ab '.repeat(2000))).message).toHaveLength(500);
    expect(sanitizeError('plain string').message).toBe('plain string');
  });
});

describe('schedule slots', () => {
  it('interval slots are the same for every instance within a window and differ across windows', () => {
    const a = intervalSlot(new Date('2026-12-04T10:07:10Z'), 15);
    const b = intervalSlot(new Date('2026-12-04T10:14:59Z'), 15);
    const c = intervalSlot(new Date('2026-12-04T10:15:00Z'), 15);
    expect(a.key).toBe('2026-12-04T10:00:00.000Z');
    expect(b.key).toBe(a.key);
    expect(c.key).toBe('2026-12-04T10:15:00.000Z');
    expect(a.next.toISOString()).toBe(c.key);
  });

  it('converts wall-clock time in a timezone to UTC (IST and a DST zone)', () => {
    expect(zonedTimeToUtc(2026, 12, 2, 2, 'Asia/Kolkata').toISOString()).toBe('2026-12-01T20:30:00.000Z');
    expect(zonedTimeToUtc(2026, 7, 2, 2, 'America/New_York').toISOString()).toBe('2026-07-02T06:00:00.000Z');
    expect(zonedTimeToUtc(2026, 12, 2, 2, 'America/New_York').toISOString()).toBe('2026-12-02T07:00:00.000Z');
  });

  it('monthly: the closed month is triggered once, on the 2nd at 02:00 IST (RET-07), including year rollover', () => {
    const before = monthlySlot(new Date('2026-12-01T20:29:00Z'), 2, 2, 'Asia/Kolkata'); // 1 Dec 01:59 IST... trigger not reached
    expect(before.payload).toEqual({ period: '2026-10', timezone: 'Asia/Kolkata' });
    const at = monthlySlot(new Date('2026-12-01T20:30:00Z'), 2, 2, 'Asia/Kolkata'); // 2 Dec 02:00 IST
    expect(at.key).toBe('2026-11');
    expect(at.runAt.toISOString()).toBe('2026-12-01T20:30:00.000Z');
    expect(at.next.toISOString()).toBe('2027-01-01T20:30:00.000Z');
    const lateInMonth = monthlySlot(new Date('2026-12-31T23:00:00Z'), 2, 2, 'Asia/Kolkata'); // 1 Jan 04:30 IST
    expect(lateInMonth.key).toBe('2026-11');
    expect(monthlySlot(new Date('2027-01-02T00:00:00Z'), 2, 2, 'Asia/Kolkata').key).toBe('2026-12');
  });
});

describe('job registry and catalogue', () => {
  const handler = (type: string): JobHandler => ({ type, description: 'd', payload: z.object({}), timeoutMs: 1000, run: async () => ({ outcome: 'NOOP' }) });

  it('rejects duplicate or malformed types and too-short timeouts', () => {
    const r = new JobRegistry();
    r.register(handler('test.one'));
    expect(() => r.register(handler('test.one'))).toThrow(/twice/);
    expect(() => r.register(handler('Bad Type'))).toThrow(/Invalid job type/);
    expect(() => r.register({ ...handler('test.two'), timeoutMs: 10 })).toThrow(/timeout/);
  });

  it('every built-in type is registered with a strict payload schema', () => {
    const r = new JobRegistry();
    const deps = new Array(10).fill({}) as never[];
    const built = new BuiltInJobHandlers(r, ...(deps as [never, never, never, never, never, never, never, never, never, never]));
    built.onModuleInit();
    expect(r.types()).toEqual(Object.values(JobType).sort());
    expect(r.get(JobType.EMAIL_OUTBOX)!.payload.safeParse({ extra: 1 }).success).toBe(false);
    const retention = r.get(JobType.FILES_RETENTION_DELETE)!.payload;
    expect(retention.safeParse({ fileId: '00000000-0000-4000-8000-000000000000', reason: 'POST_CLOSURE_MEDIA' }).success).toBe(true);
    expect(retention.safeParse({ fileId: 'nope', reason: 'X' }).success).toBe(false);
    expect(retention.safeParse({ fileId: '00000000-0000-4000-8000-000000000000', reason: 'ok', patientName: 'A' }).success).toBe(false);
    const monthly = r.get(JobType.MONTHLY_REPORT_TRIGGER)!.payload;
    expect(monthly.safeParse({ period: '2026-11', timezone: 'Asia/Kolkata' }).success).toBe(true);
    expect(monthly.safeParse({ period: '2026-13', timezone: 'Asia/Kolkata' }).success).toBe(false);
  });

  it('without a retention engine installed, nothing is ever deleted', async () => {
    await expect(DENY_ALL_RETENTION.execute('f1', 'ANY', {} as never)).resolves.toEqual({ outcome: 'NOOP', summary: { fileId: 'f1', deleted: false, refused: 'NO_RETENTION_ENGINE' } });
  });
});

describe('job worker: routing and failure classification', () => {
  const job = (type: string, payload: object = {}): BackgroundJob =>
    ({ id: 'j1', type, payload, status: JobStatus.PROCESSING, attempts: 1, maxAttempts: 3, correlationId: 'corr-1', startedAt: new Date() }) as unknown as BackgroundJob;

  const setup = (h: Partial<JobHandler> & { type: string }) => {
    const registry = new JobRegistry();
    registry.register({ description: 'd', payload: z.object({ n: z.number() }).strict(), timeoutMs: 1000, run: async () => ({ outcome: 'DONE' }), ...h } as JobHandler);
    const finish = jest.fn().mockResolvedValue(true);
    const config = { get: (k: string) => ({ JOB_WORKER_CONCURRENCY: 1, JOB_POLL_INTERVAL_MS: 1000 })[k] };
    const worker = new JobWorkerService({ finish } as unknown as JobQueueService, registry, config as never);
    return { worker, finish, outcome: () => finish.mock.calls[0][2] };
  };

  it('success → SUCCEEDED with the summary', async () => {
    const t = setup({ type: 'test.ok', run: async (p: { n: number }) => ({ outcome: 'DONE', summary: { n: p.n } }) } as never);
    await t.worker.execute(job('test.ok', { n: 2 }));
    expect(t.outcome()).toMatchObject({ outcome: JobAttemptOutcome.SUCCEEDED, result: { outcome: 'DONE', n: 2 } });
  });

  it('ordinary error → RETRYABLE_FAILURE; JobPermanentError → PERMANENT_FAILURE', async () => {
    const a = setup({ type: 'test.flaky', run: async () => Promise.reject(new Error('gateway 503')) });
    await a.worker.execute(job('test.flaky', { n: 1 }));
    expect(a.outcome()).toMatchObject({ outcome: JobAttemptOutcome.RETRYABLE_FAILURE, errorMessage: 'gateway 503' });
    const b = setup({ type: 'test.perm', run: async () => Promise.reject(new JobPermanentError('BAD_STATE')) });
    await b.worker.execute(job('test.perm', { n: 1 }));
    expect(b.outcome()).toMatchObject({ outcome: JobAttemptOutcome.PERMANENT_FAILURE, errorCategory: 'PERMANENT:BAD_STATE' });
  });

  it('invalid payload and unknown type are permanent (never retried)', async () => {
    const t = setup({ type: 'test.payload' });
    await t.worker.execute(job('test.payload', { n: 'x' }));
    expect(t.outcome()).toMatchObject({ outcome: JobAttemptOutcome.PERMANENT_FAILURE, errorCategory: 'PERMANENT:INVALID_PAYLOAD' });
    await t.worker.execute(job('test.missing'));
    expect(t.finish.mock.calls[1][2]).toMatchObject({ outcome: JobAttemptOutcome.PERMANENT_FAILURE, errorCategory: 'PERMANENT:UNKNOWN_JOB_TYPE' });
  });

  it('a handler exceeding its timeout → TIMED_OUT, and its abort signal fires', async () => {
    let aborted = false;
    const t = setup({
      type: 'test.slow',
      timeoutMs: 1000,
      run: (_p, ctx) =>
        new Promise((resolve) => {
          ctx.signal.addEventListener('abort', () => (aborted = true));
          setTimeout(() => resolve({ outcome: 'DONE' }), 3000).unref();
        }),
    });
    await t.worker.execute(job('test.slow', { n: 1 }));
    expect(t.outcome()).toMatchObject({ outcome: JobAttemptOutcome.TIMED_OUT });
    expect(aborted).toBe(true);
  });
});
