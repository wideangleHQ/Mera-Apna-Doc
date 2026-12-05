import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Env } from '../config/env';
import { ConsultationWorkflowService } from '../consultations/consultation-workflow.service';
import { FileStorageService } from '../file-storage/file-storage.service';
import { EmailOutboxService } from '../notifications/email/email-outbox.service';
import { PaymentReconciliationService } from '../payments/payment-reconciliation.service';
import { PaymentWebhookService } from '../payments/payment-webhook.service';
import { DoctorBillingService } from '../subscriptions/doctor-billing.service';
import { SubscriptionStateService } from '../subscriptions/subscription-state.service';
import { JobExtensions } from './job-extensions';
import { JobQueueService } from './job-queue.service';
import { JobRegistry } from './job-registry';
import { JobHandler, JobPermanentError, JobResult } from './job.types';

export const JobType = {
  CONSULTATION_AUTO_CLOSE: 'consultation.auto-close',
  SUBSCRIPTION_EVALUATE: 'subscription.evaluate',
  SUBSCRIPTION_REMINDERS: 'subscription.reminders',
  EMAIL_OUTBOX: 'email.outbox',
  PAYMENTS_RECONCILE: 'payments.reconcile',
  DOCTOR_PAYMENTS_RECONCILE: 'doctor-payments.reconcile',
  FILES_PURGE_PENDING: 'files.purge-pending',
  FILES_RETENTION_DELETE: 'files.retention-delete',
  MONTHLY_REPORT_TRIGGER: 'reports.monthly-trigger',
  JOBS_PRUNE_HISTORY: 'jobs.prune-history',
} as const;
export type JobType = (typeof JobType)[keyof typeof JobType];

const noPayload = z.object({}).strict();
const MIN = 60_000;
/** Keeps each handler's payload type checked while storing them in one list. */
const define = <P extends object>(h: JobHandler<P>): JobHandler<object> => h as unknown as JobHandler<object>;
const sweep = (changed: number, summary: Record<string, unknown>): JobResult => ({ outcome: changed > 0 ? 'DONE' : 'NOOP', summary });

/**
 * The job catalogue. Each handler is a thin adapter: validate the payload, call the existing business service,
 * report counts. No business rule lives here — the services already lock rows, check the current state and
 * de-duplicate notifications, so a job that runs twice (retry, crash recovery, manual run) has no extra effect.
 *
 * Recurring sweeps get few attempts: the next slot re-runs them anyway (SRS JOB-01 "re-evaluate on next run").
 */
@Injectable()
export class BuiltInJobHandlers implements OnModuleInit {
  constructor(
    private readonly registry: JobRegistry,
    private readonly extensions: JobExtensions,
    private readonly queue: JobQueueService,
    private readonly config: ConfigService<Env, true>,
    private readonly consultations: ConsultationWorkflowService,
    private readonly subscriptions: SubscriptionStateService,
    private readonly billing: DoctorBillingService,
    private readonly reconciliation: PaymentReconciliationService,
    private readonly webhooks: PaymentWebhookService,
    private readonly email: EmailOutboxService,
    private readonly storage: FileStorageService,
  ) {}

  onModuleInit(): void {
    for (const h of this.handlers()) this.registry.register(h);
  }

  handlers(): JobHandler<object>[] {
    return [
      define({
        type: JobType.CONSULTATION_AUTO_CLOSE,
        description: 'JOB-01 / BR-19: close consultations whose test-results window ended with nothing submitted',
        payload: noPayload,
        maxAttempts: 3,
        timeoutMs: 10 * MIN,
        run: async () => {
          const closed = await this.consultations.autoCloseExpired();
          return sweep(closed.length, { closed: closed.length });
        },
      }),
      define({
        type: JobType.SUBSCRIPTION_EVALUATE,
        description: 'JOB-05: apply subscription state transitions (trial / active → buffer → hard pause, and back after payment)',
        payload: noPayload,
        maxAttempts: 3,
        timeoutMs: 10 * MIN,
        run: async () => {
          const r = await this.subscriptions.evaluateAll();
          return sweep(r.changed, { ...r });
        },
      }),
      define({
        type: JobType.SUBSCRIPTION_REMINDERS,
        description: 'JOB-06: onboarding-fee and renewal reminders (in-app only; off until the cadence is approved)',
        payload: noPayload,
        maxAttempts: 3,
        timeoutMs: 10 * MIN,
        run: async () => {
          const r = await this.subscriptions.sendDueReminders();
          return sweep(r.sent, { ...r });
        },
      }),
      define({
        type: JobType.EMAIL_OUTBOX,
        description: 'Send queued emails (monthly ZIP only, DL-13) with per-email retries',
        payload: noPayload,
        maxAttempts: 2,
        timeoutMs: 5 * MIN,
        run: async () => {
          const r = await this.email.processOutbox();
          return sweep(r.claimed, { ...r });
        },
      }),
      define({
        type: JobType.PAYMENTS_RECONCILE,
        description: 'JOB-07: check open consultation payments with Razorpay and re-process failed webhooks',
        payload: noPayload,
        maxAttempts: 3,
        timeoutMs: 10 * MIN,
        run: async () => {
          const r = await this.reconciliation.reconcileOpenPayments();
          r.webhooksReprocessed = await this.webhooks.reprocessFailed();
          return sweep(r.changed + r.webhooksReprocessed, { ...r });
        },
      }),
      define({
        type: JobType.DOCTOR_PAYMENTS_RECONCILE,
        description: 'JOB-07: check open doctor fee / plan payments with Razorpay',
        payload: noPayload,
        maxAttempts: 3,
        timeoutMs: 10 * MIN,
        run: async () => {
          const r = await this.billing.reconcileOpen();
          return sweep(r.changed, { ...r });
        },
      }),
      define({
        type: JobType.FILES_PURGE_PENDING,
        description: 'Finish file deletions already decided by the business (objects whose removal failed earlier)',
        payload: noPayload,
        maxAttempts: 3,
        timeoutMs: 10 * MIN,
        run: async () => {
          const removed = await this.storage.purgeAllPending();
          return sweep(removed, { removed });
        },
      }),
      define({
        type: JobType.FILES_RETENTION_DELETE,
        description: 'Delete one stored file under a retention policy (Phase 13 engine re-checks eligibility first)',
        payload: z.object({ fileId: z.uuid(), reason: z.string().regex(/^[A-Z0-9_]{3,64}$/) }).strict(),
        timeoutMs: 2 * MIN,
        // The retention engine (Phase 13) re-validates eligibility under lock and records the real outcome.
        run: (p: { fileId: string; reason: string }, ctx) => this.extensions.retentionExecutor.execute(p.fileId, p.reason, ctx),
      }),
      define({
        type: JobType.MONTHLY_REPORT_TRIGGER,
        description: 'JOB-04 boundary: start monthly package generation for a closed period (generation is Phase 14)',
        payload: z.object({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), timezone: z.string().min(1).max(64) }).strict(),
        maxAttempts: 5,
        timeoutMs: 60 * MIN,
        run: async (p: { period: string; timezone: string }, ctx) => {
          const generator = this.extensions.monthlyReportGenerator;
          if (!generator) throw new JobPermanentError('NO_REPORT_GENERATOR', 'Monthly report generation is not installed (Phase 14)');
          return generator.generate(p.period, ctx);
        },
      }),
      define({
        type: JobType.JOBS_PRUNE_HISTORY,
        description: 'Remove completed / cancelled job rows older than JOB_HISTORY_RETENTION_DAYS (dead letters kept)',
        payload: noPayload,
        maxAttempts: 2,
        timeoutMs: 10 * MIN,
        run: async () => {
          const days = this.config.get('JOB_HISTORY_RETENTION_DAYS', { infer: true });
          if (!days) return { outcome: 'NOOP', summary: { reason: 'retention not configured' } };
          const removed = await this.queue.pruneHistory(days);
          return sweep(removed, { removed, days });
        },
      }),
    ];
  }
}
