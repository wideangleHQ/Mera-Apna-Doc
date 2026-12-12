import { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { JobAttemptOutcome, JobStatus } from "@prisma/client";
import request from "supertest";
import { z } from "zod";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { AuditService } from "../src/audit/audit.service";
import { PasswordService } from "../src/auth/password.service";
import { JobExtensions } from "../src/jobs/job-extensions";
import { JobType } from "../src/jobs/job-handlers";
import { JobQueueService } from "../src/jobs/job-queue.service";
import { JobRegistry } from "../src/jobs/job-registry";
import { JobSchedulerService } from "../src/jobs/job-scheduler.service";
import { JobWorkerService } from "../src/jobs/job-worker.service";
import { JobPermanentError } from "../src/jobs/job.types";
import { PAYMENT_GATEWAY } from "../src/payments/gateway/payment-gateway";
import { PrismaService } from "../src/prisma/prisma.service";
import { SimulatedRazorpay } from "./fixtures/simulated-razorpay";

const api = "/api/v1";
const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const block = Math.floor(Math.random() * 90_000) + 10_000;
let n = 0;

describe("Background jobs (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let queue: JobQueueService;
  let worker: JobWorkerService;
  let scheduler: JobSchedulerService;
  let registry: JobRegistry;
  let extensions: JobExtensions;
  let audit: AuditService;
  const req = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  let ownerToken: string;
  let ownerId: string;
  let verifierToken: string;

  // Test-only job types, so assertions never depend on other rows in the shared test database.
  const effects = new Map<string, number>();
  const flakyFailures = new Map<string, number>();
  const T = {
    echo: `test.echo-${run}`,
    flaky: `test.flaky-${run}`,
    perm: `test.perm-${run}`,
    always: `test.always-${run}`,
    slow: `test.slow-${run}`,
  };
  const key = (s: string) => `${s}:${run}:${++n}`;
  const claim = (type: string, who?: string) =>
    queue.claimNext(who ?? worker.workerId, [type]);
  /** Run due jobs of `type` until `expectedId` has run (rows left by earlier interrupted runs are drained first). */
  const runOne = async (type: string, expectedId?: string) => {
    for (let i = 0; i < 50; i++) {
      const job = await claim(type);
      if (!job) throw new Error(`no due ${type} job`);
      await worker.execute(job);
      if (!expectedId || job.id === expectedId) {
        return prisma.backgroundJob.findUniqueOrThrow({
          where: { id: job.id },
          include: { executions: { orderBy: { attempt: "asc" } } },
        });
      }
    }
    throw new Error(`job ${expectedId} was not reached`);
  };
  const enqueueAndRun = async (
    input: Parameters<JobQueueService["enqueue"]>[0],
  ) => runOne(input.type, (await queue.enqueue(input)).job.id);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PAYMENT_GATEWAY)
      .useValue(new SimulatedRazorpay())
      .compile(); // never call the real gateway
    app = moduleRef.createNestApplication({ rawBody: true });
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    queue = app.get(JobQueueService);
    worker = app.get(JobWorkerService);
    scheduler = app.get(JobSchedulerService);
    registry = app.get(JobRegistry);
    extensions = app.get(JobExtensions);
    audit = app.get(AuditService);

    const counted = (k: string) => effects.set(k, (effects.get(k) ?? 0) + 1);
    registry.register({
      type: T.echo,
      description: "test",
      payload: z.object({ tag: z.string() }).strict(),
      timeoutMs: 5000,
      run: async (p: { tag: string }, ctx) => {
        await new Promise((r) => setTimeout(r, 30)); // widen race windows
        counted(p.tag);
        await audit.record({
          action: "JOB_RUN_REQUESTED",
          targetType: "TestJobEffect",
          targetId: p.tag,
        });
        return {
          outcome: "DONE",
          summary: { tag: p.tag, attempt: ctx.attempt },
        };
      },
    });
    registry.register({
      type: T.flaky,
      description: "test",
      payload: z.object({ tag: z.string() }).strict(),
      timeoutMs: 5000,
      run: async (p: { tag: string }) => {
        if ((flakyFailures.get(p.tag) ?? 0) < 1) {
          flakyFailures.set(p.tag, 1);
          throw new Error("provider timeout for patient@example.com");
        }
        return { outcome: "DONE" };
      },
    });
    registry.register({
      type: T.perm,
      description: "test",
      payload: z.object({}),
      timeoutMs: 5000,
      run: async () => Promise.reject(new JobPermanentError("BAD_INPUT")),
    });
    registry.register({
      type: T.always,
      description: "test",
      payload: z.object({}),
      maxAttempts: 2,
      timeoutMs: 5000,
      run: async () => Promise.reject(new Error("still down")),
    });
    registry.register({
      type: T.slow,
      description: "test",
      payload: z.object({}),
      timeoutMs: 1000,
      run: () =>
        new Promise((r) =>
          setTimeout(() => r({ outcome: "DONE" }), 3000).unref(),
        ),
    });

    const hash = await new PasswordService().hash("Staff-Passw0rd-123");
    const owner = await prisma.staffUser.create({
      data: {
        role: "ADMIN",
        name: "Jobs Owner",
        email: `jobs-owner-${run}@test.local`,
        passwordHash: hash,
      },
    });
    const verifier = await prisma.staffUser.create({
      data: {
        role: "VERIFIER",
        name: "Jobs Verifier",
        email: `jobs-verifier-${run}@test.local`,
        passwordHash: hash,
      },
    });
    ownerId = owner.id;
    ownerToken = (
      await req()
        .post(`${api}/auth/staff/login`)
        .send({ email: owner.email, password: "Staff-Passw0rd-123" })
        .expect(200)
    ).body.tokens.accessToken;
    verifierToken = (
      await req()
        .post(`${api}/auth/staff/login`)
        .send({ email: verifier.email, password: "Staff-Passw0rd-123" })
        .expect(200)
    ).body.tokens.accessToken;
  });
  afterAll(async () => app.close());

  const newDoctor = async () => {
    const res = await req()
      .post(`${api}/auth/doctor/register`)
      .send({
        name: `Jobs Doctor ${run}`,
        department: "General Medicine",
        mobile: `9${block}${String(++n).padStart(4, "0")}`,
        email: "jd@example.com",
        registrationNumber: `JOB-${run}-${n}`,
        registrationAuthority: "Test Council",
        password: "Doct0rPass1",
        confirmPassword: "Doct0rPass1",
      })
      .expect(201);
    return {
      token: res.body.tokens.accessToken as string,
      id: res.body.doctor.id as string,
    };
  };

  // ====================================================================================== enqueue & idempotency
  describe("enqueue", () => {
    it("the same idempotency key creates one job, even with concurrent requests", async () => {
      const k = key("idem");
      const results = await Promise.all(
        [0, 1, 2, 3, 4].map(() =>
          queue.enqueue({
            type: T.echo,
            payload: { tag: k },
            idempotencyKey: k,
          }),
        ),
      );
      expect(results.filter((r) => r.created)).toHaveLength(1);
      expect(new Set(results.map((r) => r.job.id)).size).toBe(1);
      expect(
        await prisma.backgroundJob.count({ where: { idempotencyKey: k } }),
      ).toBe(1);
      await runOne(T.echo);
      expect(effects.get(k)).toBe(1);
    });

    it("refuses unknown types, invalid or oversized payloads", async () => {
      await expect(queue.enqueue({ type: "test.nope-nope" })).rejects.toThrow(
        /Unknown job type/,
      );
      await expect(
        queue.enqueue({ type: T.echo, payload: { tag: 1 } as never }),
      ).rejects.toThrow(/Invalid payload/);
      await expect(
        queue.enqueue({ type: T.echo, payload: { tag: "x", extra: true } }),
      ).rejects.toThrow(/Invalid payload/);
      await expect(
        queue.enqueue({ type: T.echo, payload: { tag: "x".repeat(5000) } }),
      ).rejects.toThrow(/too large/);
    });

    it("enqueued inside a business transaction, it disappears if that transaction rolls back", async () => {
      const k = key("tx");
      await expect(
        prisma.$transaction(async (tx) => {
          await queue.enqueue(
            { type: T.echo, payload: { tag: k }, idempotencyKey: k },
            tx,
          );
          throw new Error("business failure");
        }),
      ).rejects.toThrow("business failure");
      expect(
        await prisma.backgroundJob.count({ where: { idempotencyKey: k } }),
      ).toBe(0);
    });
  });

  // ====================================================================================== execution & concurrency
  describe("execution", () => {
    it("runs a job once, records the attempt, and stamps audit entries with the job correlation id", async () => {
      const k = key("ok");
      const { job } = await queue.enqueue({
        type: T.echo,
        payload: { tag: k },
        idempotencyKey: k,
      });
      const done = await runOne(T.echo);
      expect(done.id).toBe(job.id);
      expect(done).toMatchObject({
        status: JobStatus.COMPLETED,
        attempts: 1,
        lockedBy: null,
        lastError: null,
        result: { outcome: "DONE", tag: k, attempt: 1 },
      });
      expect(done.executions).toHaveLength(1);
      expect(done.executions[0]).toMatchObject({
        attempt: 1,
        outcome: JobAttemptOutcome.SUCCEEDED,
        workerId: worker.workerId,
      });
      const entry = await prisma.auditLog.findFirstOrThrow({
        where: { targetType: "TestJobEffect", targetId: k },
      });
      expect(entry.requestId).toBe(job.correlationId);
      expect(entry.userAgent).toBe(`job-worker/${T.echo}`);
      expect(await claim(T.echo)).toBeNull(); // completed jobs are never claimed again
    });

    it("two workers never get the same job; many workers run each job exactly once", async () => {
      const k = key("race");
      await queue.enqueue({
        type: T.echo,
        payload: { tag: k },
        idempotencyKey: k,
      });
      const claims = await Promise.all(
        [0, 1, 2, 3, 4].map((i) => claim(T.echo, `w${i}`)),
      );
      expect(claims.filter(Boolean)).toHaveLength(1);
      await worker.execute(claims.find(Boolean)!);

      const tags = [0, 1, 2, 3, 4, 5, 6, 7].map(() => key("many"));
      for (const t of tags)
        await queue.enqueue({
          type: T.echo,
          payload: { tag: t },
          idempotencyKey: t,
        });
      const workerLoop = async (who: string) => {
        for (
          let job = await claim(T.echo, who);
          job;
          job = await claim(T.echo, who)
        )
          await worker.execute(job);
      };
      await Promise.all(["a", "b", "c"].map(workerLoop));
      tags.forEach((t) => expect(effects.get(t)).toBe(1));
    });

    it("not due yet → not claimed; higher priority first", async () => {
      const later = key("later");
      await queue.enqueue({
        type: T.echo,
        payload: { tag: later },
        idempotencyKey: later,
        runAt: new Date(Date.now() + 3_600_000),
      });
      expect(await claim(T.echo)).toBeNull();
      const low = key("low");
      const high = key("high");
      await queue.enqueue({
        type: T.echo,
        payload: { tag: low },
        idempotencyKey: low,
        priority: 0,
      });
      await queue.enqueue({
        type: T.echo,
        payload: { tag: high },
        idempotencyKey: high,
        priority: 9,
      });
      const first = (await claim(T.echo))!;
      const second = (await claim(T.echo))!;
      expect([first.idempotencyKey, second.idempotencyKey]).toEqual([
        high,
        low,
      ]);
      await Promise.all([worker.execute(first), worker.execute(second)]);
      await prisma.backgroundJob.updateMany({
        where: { idempotencyKey: later },
        data: { status: JobStatus.CANCELLED, finishedAt: new Date() },
      });
    });
  });

  // ====================================================================================== failures
  describe("failures and retries", () => {
    it("a transient failure is retried after a backoff, with a sanitized error, then succeeds", async () => {
      const k = key("flaky");
      const { job } = await queue.enqueue({
        type: T.flaky,
        payload: { tag: k },
        idempotencyKey: k,
      });
      const first = await runOne(T.flaky);
      expect(first).toMatchObject({
        status: JobStatus.RETRY_PENDING,
        attempts: 1,
        lockedBy: null,
      });
      expect(first.lastError).toBe("Error: provider timeout for [email]");
      const wait = first.runAt.getTime() - Date.now();
      expect(wait).toBeGreaterThan(10_000); // base 30 s with jitter: 15–30 s
      expect(wait).toBeLessThanOrEqual(30_000);
      expect(await claim(T.flaky)).toBeNull();
      await prisma.backgroundJob.update({
        where: { id: job.id },
        data: { runAt: new Date(Date.now() - 1000) },
      });
      const second = await runOne(T.flaky);
      expect(second).toMatchObject({
        status: JobStatus.COMPLETED,
        attempts: 2,
        lastError: null,
      });
      expect(second.executions.map((e) => e.outcome)).toEqual([
        JobAttemptOutcome.RETRYABLE_FAILURE,
        JobAttemptOutcome.SUCCEEDED,
      ]);
    });

    it("stops after max attempts (dead letter, audited); permanent errors stop at once", async () => {
      const { job } = await queue.enqueue({
        type: T.always,
        idempotencyKey: key("always"),
      });
      await runOne(T.always);
      await prisma.backgroundJob.update({
        where: { id: job.id },
        data: { runAt: new Date(Date.now() - 1000) },
      });
      const dead = await runOne(T.always);
      expect(dead).toMatchObject({
        status: JobStatus.DEAD_LETTER,
        attempts: 2,
        maxAttempts: 2,
      });
      expect(dead.finishedAt).not.toBeNull();
      expect(await claim(T.always)).toBeNull();
      const a = await prisma.auditLog.findFirstOrThrow({
        where: { action: "JOB_DEAD_LETTERED", targetId: job.id },
      });
      expect(a.outcome).toBe("FAILURE");

      await queue.enqueue({ type: T.perm, idempotencyKey: key("perm") });
      const perm = await runOne(T.perm);
      expect(perm).toMatchObject({
        status: JobStatus.DEAD_LETTER,
        attempts: 1,
      });
      expect(perm.executions[0]).toMatchObject({
        outcome: JobAttemptOutcome.PERMANENT_FAILURE,
        errorCategory: "PERMANENT:BAD_INPUT",
      });
    });

    it("a stored payload that no longer validates is dead-lettered without running", async () => {
      const k = key("badpayload");
      await prisma.backgroundJob.create({
        data: {
          type: T.echo,
          payload: { tag: 42 },
          idempotencyKey: k,
          maxAttempts: 5,
          correlationId: k,
          createdBy: "SYSTEM",
        },
      });
      const job = await prisma.backgroundJob.findUniqueOrThrow({
        where: { idempotencyKey: k },
      });
      const claimed = (await claim(T.echo))!;
      expect(claimed.id).toBe(job.id);
      await worker.execute(claimed);
      const after = await prisma.backgroundJob.findUniqueOrThrow({
        where: { id: job.id },
      });
      expect(after.status).toBe(JobStatus.DEAD_LETTER);
      expect(after.lastError).toContain("INVALID_PAYLOAD");
    });

    it("a job exceeding its timeout is recorded as TIMED_OUT and retried", async () => {
      await queue.enqueue({ type: T.slow, idempotencyKey: key("slow") });
      const slow = await runOne(T.slow);
      expect(slow.status).toBe(JobStatus.RETRY_PENDING);
      expect(slow.executions[0].outcome).toBe(JobAttemptOutcome.TIMED_OUT);
    });
  });

  // ====================================================================================== crash recovery
  describe("crash recovery", () => {
    it("a dead worker’s job is recovered (attempt LOST); the stale worker can no longer overwrite it", async () => {
      const k = key("crash");
      const { job } = await queue.enqueue({
        type: T.echo,
        payload: { tag: k },
        idempotencyKey: k,
      });
      const stale = (await claim(T.echo, "crashed-worker"))!;
      expect(stale.id).toBe(job.id);
      expect(stale.lockExpiresAt!.getTime()).toBeGreaterThan(Date.now()); // timeout + grace
      await queue.recoverStale(); // (may recover rows orphaned by earlier runs of this suite)
      expect(
        (
          await prisma.backgroundJob.findUniqueOrThrow({
            where: { id: job.id },
          })
        ).status,
      ).toBe(JobStatus.PROCESSING); // lock still valid → left alone

      await prisma.backgroundJob.update({
        where: { id: job.id },
        data: { lockExpiresAt: new Date(Date.now() - 1000) },
      });
      const recovered = await Promise.all([
        queue.recoverStale(),
        queue.recoverStale(),
      ]); // concurrent recoverers
      expect(recovered.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(1);
      const after = await prisma.backgroundJob.findUniqueOrThrow({
        where: { id: job.id },
        include: { executions: true },
      });
      expect(after).toMatchObject({
        status: JobStatus.RETRY_PENDING,
        lockedBy: null,
      });
      expect(after.executions).toHaveLength(1);
      expect(after.executions[0]).toMatchObject({
        attempt: 1,
        outcome: JobAttemptOutcome.LOST,
        workerId: "crashed-worker",
      });

      // The "crashed" worker wakes up and tries to report success: ignored (fencing by worker id + attempt).
      expect(
        await queue.finish(stale, "crashed-worker", {
          outcome: JobAttemptOutcome.SUCCEEDED,
        }),
      ).toBe(false);
      expect(
        (
          await prisma.backgroundJob.findUniqueOrThrow({
            where: { id: job.id },
          })
        ).status,
      ).toBe(JobStatus.RETRY_PENDING);

      await prisma.backgroundJob.update({
        where: { id: job.id },
        data: { runAt: new Date(Date.now() - 1000) },
      });
      const done = await runOne(T.echo);
      expect(done).toMatchObject({
        id: job.id,
        status: JobStatus.COMPLETED,
        attempts: 2,
      });
      expect(effects.get(k)).toBe(1);
    });
  });

  // ====================================================================================== scheduler
  describe("scheduler", () => {
    it("one job per schedule slot, however many schedulers tick at once", async () => {
      // A unique far-future instant: this run's slots cannot collide with earlier runs (and are never due).
      const at = new Date(
        Date.UTC(
          3000 + Math.floor(Math.random() * 900),
          Math.floor(Math.random() * 12),
          10,
          10,
          0,
          0,
        ),
      );
      const second = new JobSchedulerService(
        queue,
        registry,
        prisma,
        app.get(ConfigService),
      );
      const [a, b] = await Promise.all([scheduler.tick(at), second.tick(at)]);
      const enabled = scheduler
        .recurring()
        .filter((r) => r.enabled)
        .map((r) => r.type)
        .sort();
      expect([...a, ...b].sort()).toEqual(enabled);
      expect(await scheduler.tick(at)).toEqual([]);
      expect(await scheduler.tick(new Date(at.getTime() + 30_000))).toEqual([]); // same slots
      const rows = await prisma.backgroundJob.findMany({
        where: {
          createdBy: "SCHEDULER",
          runAt: { gte: new Date(at.getTime() - 86_400_000), lte: at },
        },
      });
      expect(rows.map((r) => r.type).sort()).toEqual(enabled);
      expect(enabled).toContain(JobType.EMAIL_OUTBOX);
      expect(enabled).not.toContain(JobType.MONTHLY_REPORT_TRIGGER); // off until Phase 14
      expect(enabled).not.toContain(JobType.CONSULTATION_AUTO_CLOSE); // AUTO_CLOSE_JOB_ENABLED=false in tests
      await prisma.backgroundJob.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { status: JobStatus.CANCELLED, finishedAt: new Date() },
      });
    });

    it("every built-in sweep runs end-to-end through the worker and reuses its business service", async () => {
      for (const type of [
        JobType.CONSULTATION_AUTO_CLOSE,
        JobType.SUBSCRIPTION_EVALUATE,
        JobType.SUBSCRIPTION_REMINDERS,
        JobType.EMAIL_OUTBOX,
        JobType.PAYMENTS_RECONCILE,
        JobType.DOCTOR_PAYMENTS_RECONCILE,
        JobType.FILES_PURGE_PENDING,
        JobType.JOBS_PRUNE_HISTORY,
      ]) {
        const { job } = await queue.enqueue({
          type,
          idempotencyKey: key(type),
          priority: 1000,
        });
        const claimed = (await queue.claimNext("sweep-test", [type]))!;
        expect(claimed).not.toBeNull();
        await worker.execute(claimed);
        const done = await prisma.backgroundJob.findUniqueOrThrow({
          where: { id: claimed.id },
        });
        expect({ type, status: done.status, error: done.lastError }).toEqual({
          type,
          status: JobStatus.COMPLETED,
          error: null,
        });
        if (claimed.id === job.id)
          expect(done.result).toHaveProperty("outcome");
      }
    });
  });

  // ====================================================================================== phase 13 / 14 boundaries
  describe("extension points", () => {
    it("monthly trigger: dead-lettered until a generator exists, then recoverable by the owner", async () => {
      // Phase 14 registers the real generator at startup. Detach it for this test of the Phase 12 contract; restore after.
      const slot = extensions as unknown as { generator: unknown };
      const real = slot.generator;
      expect(real).toBeTruthy();
      expect(real?.constructor?.name).toBe("MonthlyReportService");
      slot.generator = null;
      try {
        const period = `${2100 + Math.floor(Math.random() * 800)}-0${1 + Math.floor(Math.random() * 9)}`;
        const k = `${JobType.MONTHLY_REPORT_TRIGGER}@${period}:${run}`;
        const { job } = await queue.enqueue({
          type: JobType.MONTHLY_REPORT_TRIGGER,
          payload: { period, timezone: "Asia/Kolkata" },
          idempotencyKey: k,
          priority: 1000,
        });
        const first = await runOne(JobType.MONTHLY_REPORT_TRIGGER, job.id);
        expect(first).toMatchObject({
          id: job.id,
          status: JobStatus.DEAD_LETTER,
          attempts: 1,
        });
        expect(first.lastError).toContain("NO_REPORT_GENERATOR");

        const calls: string[] = [];
        extensions.registerMonthlyReportGenerator({
          generate: async (p) => (
            calls.push(p),
            { outcome: "DONE", summary: { packages: 0 } }
          ),
        });
        expect(() =>
          extensions.registerMonthlyReportGenerator({
            generate: async () => ({ outcome: "NOOP" }),
          }),
        ).toThrow(/already/);
        await req()
          .post(`${api}/admin/jobs/${job.id}/retry`)
          .set(auth(ownerToken))
          .expect(200);
        const second = await runOne(JobType.MONTHLY_REPORT_TRIGGER, job.id);
        expect(second).toMatchObject({
          status: JobStatus.COMPLETED,
          attempts: 2,
        });
        expect(calls).toEqual([period]);
      } finally {
        slot.generator = real;
      }
    });

    // Retention deletion itself is covered end-to-end by test/retention.e2e-spec.ts (Phase 13 engine).
  });

  // ====================================================================================== owner API
  describe("owner monitoring API", () => {
    it("is owner-only", async () => {
      const d = await newDoctor();
      await req().get(`${api}/admin/jobs`).expect(401);
      await req().get(`${api}/admin/jobs`).set(auth(verifierToken)).expect(403);
      await req().get(`${api}/admin/jobs/stats`).set(auth(d.token)).expect(403);
      await req()
        .post(`${api}/admin/jobs/schedules/email.outbox/run`)
        .set(auth(d.token))
        .expect(403);
    });

    it("lists, filters, shows attempts without payloads, and reports stats and schedules", async () => {
      const k = key("api");
      const { job } = await queue.enqueue({
        type: T.always,
        idempotencyKey: k,
      });
      await runOne(T.always);
      const list = (
        await req()
          .get(
            `${api}/admin/jobs?type=${T.always}&status=RETRY_PENDING&pageSize=100`,
          )
          .set(auth(ownerToken))
          .expect(200)
      ).body;
      expect(list.items.map((i: { id: string }) => i.id)).toContain(job.id);
      list.items.forEach((i: object) =>
        expect(i).not.toHaveProperty("payload"),
      );
      const one = (
        await req()
          .get(`${api}/admin/jobs/${job.id}`)
          .set(auth(ownerToken))
          .expect(200)
      ).body;
      expect(one).toMatchObject({
        id: job.id,
        status: "RETRY_PENDING",
        attempts: 1,
        executions: [
          {
            attempt: 1,
            outcome: "RETRYABLE_FAILURE",
            errorMessage: "still down",
          },
        ],
      });
      expect(one).not.toHaveProperty("payload");
      await req()
        .get(`${api}/admin/jobs/00000000-0000-4000-8000-000000000000`)
        .set(auth(ownerToken))
        .expect(404);
      await req()
        .get(`${api}/admin/jobs?status=EXPLODED`)
        .set(auth(ownerToken))
        .expect(400);

      const stats = (
        await req()
          .get(`${api}/admin/jobs/stats`)
          .set(auth(ownerToken))
          .expect(200)
      ).body;
      expect(stats.counts).toHaveProperty("DEAD_LETTER");
      expect(typeof stats.backlog).toBe("number");
      expect(
        stats.last24h.byType.map((t: { type: string }) => t.type),
      ).toContain(T.always);

      const schedules = (
        await req()
          .get(`${api}/admin/jobs/schedules`)
          .set(auth(ownerToken))
          .expect(200)
      ).body.items;
      const monthly = schedules.find(
        (s: { type: string }) => s.type === JobType.MONTHLY_REPORT_TRIGGER,
      );
      expect(monthly).toMatchObject({ enabled: false, nextRunAt: null });
      expect(monthly.schedule).toContain("day 2 at 02:00 Asia/Kolkata");
      expect(
        schedules.find(
          (s: { type: string }) => s.type === JobType.EMAIL_OUTBOX,
        ),
      ).toMatchObject({ enabled: true, schedule: "every 1 min" });
    });

    it("run-now, retry and cancel are guarded and audited", async () => {
      const r1 = (
        await req()
          .post(
            `${api}/admin/jobs/schedules/${JobType.FILES_PURGE_PENDING}/run`,
          )
          .set(auth(ownerToken))
          .expect(200)
      ).body;
      const r2 = (
        await req()
          .post(
            `${api}/admin/jobs/schedules/${JobType.FILES_PURGE_PENDING}/run`,
          )
          .set(auth(ownerToken))
          .expect(200)
      ).body;
      expect(r1.job.id).toBe(r2.job.id); // double click within a minute → one job
      expect(
        [r1.created, r2.created].filter(Boolean).length,
      ).toBeLessThanOrEqual(1);
      expect(
        (
          await req()
            .post(
              `${api}/admin/jobs/schedules/${JobType.MONTHLY_REPORT_TRIGGER}/run`,
            )
            .set(auth(ownerToken))
            .expect(409)
        ).body.code,
      ).toBe("JOB_SCHEDULE_DISABLED");
      await req()
        .post(`${api}/admin/jobs/schedules/no.such-job/run`)
        .set(auth(ownerToken))
        .expect(404);

      const pending = await queue.enqueue({
        type: T.echo,
        payload: { tag: key("cancel") },
        idempotencyKey: key("cancel"),
        runAt: new Date(Date.now() + 3_600_000),
      });
      expect(
        (
          await req()
            .post(`${api}/admin/jobs/${pending.job.id}/cancel`)
            .set(auth(ownerToken))
            .expect(200)
        ).body.status,
      ).toBe("CANCELLED");
      expect(
        (
          await req()
            .post(`${api}/admin/jobs/${pending.job.id}/cancel`)
            .set(auth(ownerToken))
            .expect(409)
        ).body.code,
      ).toBe("JOB_NOT_CANCELLABLE");
      expect(
        (
          await req()
            .post(`${api}/admin/jobs/${pending.job.id}/retry`)
            .set(auth(ownerToken))
            .expect(409)
        ).body.code,
      ).toBe("JOB_NOT_RETRYABLE");
      expect(
        await prisma.auditLog.count({
          where: {
            action: "JOB_CANCELLED",
            targetId: pending.job.id,
            actorId: ownerId,
          },
        }),
      ).toBe(1);

      const { job } = await queue.enqueue({
        type: T.perm,
        idempotencyKey: key("retry"),
      });
      await runOne(T.perm);
      const retried = (
        await req()
          .post(`${api}/admin/jobs/${job.id}/retry`)
          .set(auth(ownerToken))
          .expect(200)
      ).body;
      expect(retried).toMatchObject({ status: "PENDING", attempts: 1 });
      expect(retried.maxAttempts).toBeGreaterThan(1);
      expect(
        await prisma.auditLog.count({
          where: {
            action: "JOB_RETRY_REQUESTED",
            targetId: job.id,
            actorId: ownerId,
          },
        }),
      ).toBe(1);
      // A running job cannot be cancelled.
      const running = (await claim(T.perm))!;
      expect(running.id).toBe(job.id);
      await req()
        .post(`${api}/admin/jobs/${job.id}/cancel`)
        .set(auth(ownerToken))
        .expect(409);
      await worker.execute(running);
    });
  });
});
