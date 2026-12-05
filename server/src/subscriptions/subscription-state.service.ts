import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Doctor, DoctorServiceStatus, Notification, Prisma, UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { Env } from '../config/env';
import { NotificationsService, NotificationType } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { configureAvailability } from '../referrals/doctor-availability';
import { Deadline, ServiceEvaluation, acceptsNewConsultations, days, evaluateService } from './subscription-policy';

export type EvaluationTrigger = 'EVALUATOR' | 'PAYMENT' | 'DOCTOR_VIEW';

export interface EvaluationResult {
  doctorId: string;
  from: DoctorServiceStatus;
  to: DoctorServiceStatus;
  changed: boolean;
}

export interface EvaluationReport {
  checked: number;
  changed: number;
  errors: number;
  transitions: Record<string, number>;
}

const BATCH = 200;
const DOCTOR_FACTS = {
  id: true,
  deletedAt: true,
  serviceStatus: true,
  trialEndsAt: true,
  onboardingDueAt: true,
  onboardingPaidAt: true,
  planPaidThrough: true,
} as const;

const obligationLabel = (d: Deadline) => (d.obligation === 'PLAN' ? 'subscription plan' : 'one-time onboarding fee');
const istDate = (d: Date) =>
  d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * Keeps each doctor's stored serviceStatus in line with the subscription policy, and records every change
 * (subscription_events + audit + one notification). Idempotent and safe to run concurrently: each doctor is
 * evaluated under its row lock and only an actual change writes anything, so repeated runs never duplicate
 * events or notifications.
 *
 * Entry points for the Phase 12 scheduler (JOB-05 / JOB-06): evaluateAll() and sendDueReminders().
 * No scheduler is started here.
 */
@Injectable()
export class SubscriptionStateService {
  private readonly logger = new Logger(SubscriptionStateService.name);
  readonly bufferMs: number;
  private readonly reminderDays: number[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    config: ConfigService<Env, true>,
  ) {
    const bufferHours = config.get('SUBSCRIPTION_BUFFER_HOURS', { infer: true });
    this.bufferMs = bufferHours * 60 * 60 * 1000;
    this.reminderDays = config.get('SUBSCRIPTION_REMINDER_DAYS_BEFORE', { infer: true }) ?? [];
    configureAvailability({ bufferHours });
  }

  evaluate(doctor: Pick<Doctor, 'trialEndsAt' | 'onboardingDueAt' | 'onboardingPaidAt' | 'planPaidThrough'>, now = new Date()): ServiceEvaluation {
    return evaluateService(doctor, now, this.bufferMs);
  }

  /** Evaluate one doctor now (own transaction). */
  async evaluateDoctor(doctorId: string, trigger: EvaluationTrigger = 'EVALUATOR', now = new Date()): Promise<EvaluationResult> {
    const outbox: Notification[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM doctors WHERE id = ${doctorId}::uuid FOR UPDATE`;
      return this.applyLocked(tx, doctorId, trigger, now, outbox);
    });
    this.notifications.publish(outbox);
    return result;
  }

  /**
   * Apply the policy to a doctor whose row the caller has ALREADY locked (FOR UPDATE) in `tx`. Used by payment
   * settlement so a grant and the resulting restore commit together.
   */
  async applyLocked(
    tx: Prisma.TransactionClient,
    doctorId: string,
    trigger: EvaluationTrigger,
    now: Date,
    outbox: Notification[],
  ): Promise<EvaluationResult> {
    const doctor = await tx.doctor.findUniqueOrThrow({ where: { id: doctorId }, select: DOCTOR_FACTS });
    const from = doctor.serviceStatus;
    // Deleted accounts (NMC rejection) are frozen as they are: never re-activated or paused by billing.
    if (doctor.deletedAt) return { doctorId, from, to: from, changed: false };

    const ev = this.evaluate(doctor, now);
    const to = ev.status;
    if (to === from) return { doctorId, from, to, changed: false };

    await tx.doctor.update({ where: { id: doctorId }, data: { serviceStatus: to, serviceStatusChangedAt: now } });
    const reason = this.describe(ev, from, to);
    const data = {
      trigger,
      overdue: ev.overdue.map((d) => ({ obligation: d.obligation, dueAt: d.dueAt.toISOString(), bufferEndsAt: d.bufferEndsAt.toISOString() })),
      planDueAt: ev.planDueAt.toISOString(),
    };
    await tx.subscriptionEvent.create({ data: { doctorId, type: 'STATUS_CHANGED', fromStatus: from, toStatus: to, reason, data } });
    await this.audit.record(
      {
        action: AuditAction.DOCTOR_SERVICE_STATUS_CHANGED,
        targetType: 'Doctor',
        targetId: doctorId,
        metadata: { from, to, reason, ...data },
      },
      tx,
    );

    const notification = this.transitionNotification(ev, from, to);
    if (notification) outbox.push(...(await this.notifications.create(tx, [{ role: UserRole.DOCTOR, id: doctorId }], notification)));
    return { doctorId, from, to, changed: true };
  }

  /**
   * JOB-05: evaluate every live doctor. Facts are read in batches and only doctors whose stored status differs
   * from the computed one are locked and updated. Safe to re-run at any time (missed runs simply catch up).
   */
  async evaluateAll(now = new Date()): Promise<EvaluationReport> {
    const report: EvaluationReport = { checked: 0, changed: 0, errors: 0, transitions: {} };
    let cursor: string | undefined;
    for (;;) {
      const rows = await this.prisma.doctor.findMany({
        where: { deletedAt: null },
        select: DOCTOR_FACTS,
        orderBy: { id: 'asc' },
        take: BATCH,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (rows.length === 0) break;
      cursor = rows[rows.length - 1].id;
      for (const d of rows) {
        report.checked++;
        if (this.evaluate(d, now).status === d.serviceStatus) continue;
        try {
          const r = await this.evaluateDoctor(d.id, 'EVALUATOR', now);
          if (r.changed) {
            report.changed++;
            const key = `${r.from}->${r.to}`;
            report.transitions[key] = (report.transitions[key] ?? 0) + 1;
          }
        } catch (err) {
          report.errors++;
          this.logger.warn(`Subscription evaluation failed for doctor ${d.id}: ${(err as Error).message}`);
        }
      }
    }
    await this.audit.recordSafely({ action: AuditAction.SUBSCRIPTION_EVALUATION_RUN, targetType: 'Doctor', metadata: { ...report } });
    return report;
  }

  /**
   * JOB-06 (SUB-02, NOT-08): remind doctors before a payment falls due. Lead times come from
   * SUBSCRIPTION_REMINDER_DAYS_BEFORE (unset = disabled: the cadence is a pending client decision). For each
   * upcoming deadline only the closest lead time already reached is sent, at most once ever (dedupe key in the
   * append-only subscription_events table), so repeated or concurrent runs never send duplicates.
   */
  async sendDueReminders(now = new Date()): Promise<{ enabled: boolean; checked: number; sent: number }> {
    if (this.reminderDays.length === 0) return { enabled: false, checked: 0, sent: 0 };
    const horizon = new Date(now.getTime() + days(Math.max(...this.reminderDays)));
    const t = now.getTime();
    let checked = 0;
    let sent = 0;
    let cursor: string | undefined;
    for (;;) {
      // Only doctors with something falling due within the longest lead time.
      const rows = await this.prisma.doctor.findMany({
        where: {
          deletedAt: null,
          OR: [
            { trialEndsAt: { gt: now, lte: horizon }, planPaidThrough: null },
            { planPaidThrough: { gt: now, lte: horizon } },
            { onboardingPaidAt: null, onboardingDueAt: { gt: now, lte: horizon } },
          ],
        },
        select: DOCTOR_FACTS,
        orderBy: { id: 'asc' },
        take: BATCH,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (rows.length === 0) break;
      cursor = rows[rows.length - 1].id;
      for (const d of rows) {
        checked++;
        for (const deadline of this.evaluate(d, now).upcoming) {
          const msLeft = deadline.dueAt.getTime() - t;
          const lead = [...this.reminderDays].sort((a, b) => a - b).find((n) => msLeft <= days(n));
          if (lead === undefined) continue;
          if (await this.sendReminder(d.id, deadline, lead)) sent++;
        }
      }
    }
    await this.audit.recordSafely({ action: AuditAction.SUBSCRIPTION_REMINDERS_RUN, targetType: 'Doctor', metadata: { checked, sent } });
    return { enabled: true, checked, sent };
  }

  private async sendReminder(doctorId: string, d: Deadline, leadDays: number): Promise<boolean> {
    const dedupeKey = `reminder:${doctorId}:${d.obligation}:${d.dueAt.toISOString()}:${leadDays}d`;
    const outbox: Notification[] = [];
    const created = await this.prisma.$transaction(async (tx) => {
      const r = await tx.subscriptionEvent.createMany({
        data: [{ doctorId, type: 'REMINDER_SENT', reason: `${d.obligation} due ${d.dueAt.toISOString()} (${leadDays}d)`, dedupeKey, data: { obligation: d.obligation, dueAt: d.dueAt.toISOString(), leadDays } }],
        skipDuplicates: true,
      });
      if (r.count !== 1) return false;
      outbox.push(
        ...(await this.notifications.create(tx, [{ role: UserRole.DOCTOR, id: doctorId }], {
          type: NotificationType.SUBSCRIPTION_REMINDER,
          dedupeKey,
          title: d.obligation === 'PLAN' ? 'Subscription payment due soon' : 'Onboarding fee due soon',
          body:
            `Your ${obligationLabel(d)} is due on ${istDate(d.dueAt)} IST. Pay before then to keep receiving new ` +
            'consultations. Existing consultations are never affected.',
          data: { obligation: d.obligation, dueAt: d.dueAt.toISOString(), leadDays },
        })),
      );
      return true;
    });
    this.notifications.publish(outbox);
    return created;
  }

  private describe(ev: ServiceEvaluation, from: DoctorServiceStatus, to: DoctorServiceStatus): string {
    if (ev.overdue.length > 0) {
      const what = ev.overdue.map((d) => `${d.obligation} due ${d.dueAt.toISOString()}`).join(', ');
      return to === 'HARD_PAUSED' ? `grace period ended: ${what}` : `payment overdue: ${what}`;
    }
    if (!acceptsNewConsultations(from)) return 'dues paid';
    return to === 'ACTIVE' ? 'trial ended; plan paid' : 'in good standing';
  }

  private transitionNotification(ev: ServiceEvaluation, from: DoctorServiceStatus, to: DoctorServiceStatus) {
    const overdue = ev.overdue.map(obligationLabel).join(' and ');
    if (to === 'BUFFER') {
      const ends = ev.overdue[0]?.bufferEndsAt;
      return {
        type: NotificationType.SUBSCRIPTION_BUFFER_STARTED,
        title: 'Payment overdue — new consultations paused',
        body:
          `Your ${overdue} is overdue. New patients cannot start consultations with you until it is paid` +
          (ends ? `; your account will be hard-paused after ${istDate(ends)} IST` : '') +
          '. Existing consultations continue.',
        data: { status: to, overdue: ev.overdue.map((d) => d.obligation) },
      };
    }
    if (to === 'HARD_PAUSED') {
      return {
        type: NotificationType.SUBSCRIPTION_HARD_PAUSED,
        title: 'Account paused for new consultations',
        body: `Your ${overdue} is still unpaid, so your account is paused for new consultations. Existing consultations continue. Pay your dues to restore service immediately.`,
        data: { status: to, overdue: ev.overdue.map((d) => d.obligation) },
      };
    }
    if (!acceptsNewConsultations(from) && acceptsNewConsultations(to)) {
      return {
        type: NotificationType.SUBSCRIPTION_RESTORED,
        title: 'Service restored',
        body: 'Thank you — your dues are paid. New patients can start consultations with you again.',
        data: { status: to },
      };
    }
    return null; // TRIAL → ACTIVE: no notification specified
  }
}
