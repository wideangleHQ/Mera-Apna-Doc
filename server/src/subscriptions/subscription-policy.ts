import { DoctorServiceStatus, Prisma } from '@prisma/client';

/**
 * Pure doctor subscription policy (Phase 10). No I/O: everything is computed from a doctor's stored facts and a
 * clock, so the same rules drive request-time availability, the state evaluator (JOB-05), the owner reports and
 * the unit tests.
 *
 * Approved rules (client decisions, Phase 10):
 * - Trial: 30 days from registration (BR-11). The first plan is due when the trial ends.
 * - Plans run for calendar months (BR-13). A new period starts at payment when nothing is running; paying while a
 *   period (or the trial) is running adds the new period after the current one ends ("extend from end").
 * - Onboarding fee: separate one-time charge (BR-12), due 30 days after the trial ends.
 * - Missed deadline (plan or onboarding) → 1-day BUFFER → HARD_PAUSED (BR-14). Both block NEW consultations only;
 *   existing consultations always continue (BR-15). Paying the dues restores service (SUB-07).
 * - Bank details never affect any of this (BR-16). NMC status and account deletion are separate concerns.
 */

/** India Standard Time: UTC+05:30, no daylight saving. Calendar months are counted on the Indian calendar. */
export const IST_OFFSET_MS = (5 * 60 + 30) * 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Add whole calendar months, counted in IST, keeping the time of day. The day of month is clamped to the target
 * month's last day: 31 Jan + 1 month = 28/29 Feb, 31 Aug + 6 months = 28/29 Feb, 29 Feb + 12 months = 28 Feb.
 * Input and output are absolute instants (stored as UTC).
 */
export function addCalendarMonths(from: Date, months: number): Date {
  if (!Number.isInteger(months) || months < 0) throw new RangeError('months must be a non-negative integer');
  const wall = new Date(from.getTime() + IST_OFFSET_MS); // UTC getters now read IST wall-clock values
  const total = wall.getUTCMonth() + months;
  const year = wall.getUTCFullYear() + Math.floor(total / 12);
  const month = total % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(wall.getUTCDate(), lastDay);
  const local = Date.UTC(year, month, day, wall.getUTCHours(), wall.getUTCMinutes(), wall.getUTCSeconds(), wall.getUTCMilliseconds());
  return new Date(local - IST_OFFSET_MS);
}

/** The stored facts the policy needs (all on the doctors row). */
export interface SubscriptionFacts {
  trialEndsAt: Date;
  onboardingDueAt: Date;
  onboardingPaidAt: Date | null;
  planPaidThrough: Date | null;
}

export type Obligation = 'PLAN' | 'ONBOARDING';

export interface Deadline {
  obligation: Obligation;
  dueAt: Date;
  /** When the 1-day buffer for this deadline ends and the hard pause starts. */
  bufferEndsAt: Date;
}

export interface ServiceEvaluation {
  status: DoctorServiceStatus;
  /** Deadlines already missed (unpaid), earliest first. Empty when nothing is overdue. */
  overdue: Deadline[];
  /** Deadlines still ahead, earliest first. */
  upcoming: Deadline[];
  /** The plan (or trial) covers the doctor until this instant; the next plan payment is due then. */
  planDueAt: Date;
}

/** When the next plan payment is due: the end of the latest paid period, or the trial end if none is paid. */
export function planDueAt(f: Pick<SubscriptionFacts, 'trialEndsAt' | 'planPaidThrough'>): Date {
  const t = f.trialEndsAt.getTime();
  return new Date(f.planPaidThrough && f.planPaidThrough.getTime() > t ? f.planPaidThrough.getTime() : t);
}

/** Where a newly paid plan period starts ("extend from end"): at payment, or after whatever is still running. */
export function nextPlanPeriodStart(f: Pick<SubscriptionFacts, 'trialEndsAt' | 'planPaidThrough'>, paidAt: Date): Date {
  return new Date(Math.max(paidAt.getTime(), planDueAt(f).getTime()));
}

export function evaluateService(f: SubscriptionFacts, now: Date, bufferMs: number): ServiceEvaluation {
  const deadlines: Deadline[] = [];
  const plan = planDueAt(f);
  deadlines.push({ obligation: 'PLAN', dueAt: plan, bufferEndsAt: new Date(plan.getTime() + bufferMs) });
  if (!f.onboardingPaidAt) {
    deadlines.push({
      obligation: 'ONBOARDING',
      dueAt: f.onboardingDueAt,
      bufferEndsAt: new Date(f.onboardingDueAt.getTime() + bufferMs),
    });
  }
  deadlines.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());

  const t = now.getTime();
  const overdue = deadlines.filter((d) => t >= d.dueAt.getTime());
  const upcoming = deadlines.filter((d) => t < d.dueAt.getTime());

  let status: DoctorServiceStatus;
  if (overdue.some((d) => t >= d.bufferEndsAt.getTime())) status = DoctorServiceStatus.HARD_PAUSED;
  else if (overdue.length > 0) status = DoctorServiceStatus.BUFFER;
  else if (t < f.trialEndsAt.getTime()) status = DoctorServiceStatus.TRIAL;
  else status = DoctorServiceStatus.ACTIVE;

  return { status, overdue, upcoming, planDueAt: plan };
}

export const acceptsNewConsultations = (status: DoctorServiceStatus): boolean =>
  status === DoctorServiceStatus.TRIAL || status === DoctorServiceStatus.ACTIVE;

/**
 * The same policy as a Prisma filter on the doctors table, for paginated owner reports (computed status, not the
 * possibly not-yet-evaluated stored column). Kept in lock-step with evaluateService (see subscriptions.spec.ts).
 */
export function serviceStatusWhere(status: DoctorServiceStatus, now: Date, bufferMs: number): Prisma.DoctorWhereInput {
  const overdueAt = (at: Date): Prisma.DoctorWhereInput => ({
    OR: [
      // plan due ≤ at  ⇔  trial ended by then AND (no plan, or the paid plan also ended by then)
      { trialEndsAt: { lte: at }, OR: [{ planPaidThrough: null }, { planPaidThrough: { lte: at } }] },
      { onboardingPaidAt: null, onboardingDueAt: { lte: at } },
    ],
  });
  const pastBuffer = overdueAt(new Date(now.getTime() - bufferMs));
  const overdueNow = overdueAt(now);
  switch (status) {
    case DoctorServiceStatus.HARD_PAUSED:
      return pastBuffer;
    case DoctorServiceStatus.BUFFER:
      return { AND: [overdueNow, { NOT: pastBuffer }] };
    case DoctorServiceStatus.TRIAL:
      return { AND: [{ NOT: overdueNow }, { trialEndsAt: { gt: now } }] };
    case DoctorServiceStatus.ACTIVE:
      return { AND: [{ NOT: overdueNow }, { trialEndsAt: { lte: now } }] };
  }
}

/** Doctor-facing wording per state (pending client review, OI-09). */
export const SERVICE_STATUS_MESSAGES: Record<DoctorServiceStatus, string> = {
  TRIAL: 'You are on the free trial. New patients can start consultations with you.',
  ACTIVE: 'Your subscription is active. New patients can start consultations with you.',
  BUFFER:
    'A payment is overdue. New consultations are paused until it is paid; your existing consultations continue. ' +
    'Pay within the grace period to avoid a hard pause.',
  HARD_PAUSED:
    'Your account is paused for new consultations because a payment is overdue. Existing consultations continue. ' +
    'Pay your dues to restore service immediately.',
};

export const days = (n: number) => n * DAY_MS;
