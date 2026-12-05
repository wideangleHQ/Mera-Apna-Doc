import { Doctor } from '@prisma/client';
import { acceptsNewConsultations, evaluateService } from '../subscriptions/subscription-policy';

export const CURRENTLY_UNAVAILABLE = 'Currently Unavailable';

/** Subscription grace period used by request-time checks. Set once at startup from SUBSCRIPTION_BUFFER_HOURS. */
let bufferMs = 24 * 60 * 60 * 1000;
export function configureAvailability(opts: { bufferHours: number }): void {
  bufferMs = opts.bufferHours * 60 * 60 * 1000;
}

export type AvailabilityFacts = Pick<
  Doctor,
  'deletedAt' | 'serviceStatus' | 'trialEndsAt' | 'onboardingDueAt' | 'onboardingPaidAt' | 'planPaidThrough'
>;

/**
 * Whether a doctor may receive NEW consultations (REF-05, BR-15, SUB-06). The single place this is decided.
 * - Deleted (NMC rejected) → no.
 * - Subscription state computed NOW from the stored deadlines (Phase 10): BUFFER (missed payment, 1-day grace) or
 *   HARD_PAUSED → no; patients see "Currently Unavailable". Correct even before the state evaluator has run, so a
 *   lapse takes effect at the deadline itself.
 * - The stored serviceStatus is honoured too (a pause recorded by the evaluator is never ignored).
 * - TRIAL / ACTIVE → yes. NMC verification still PENDING does not block (REG-05). Bank details never block (BR-16).
 * Existing consultations are never affected by this check. Always evaluated at request time — never cached.
 */
export function isAcceptingNewConsultations(doctor: AvailabilityFacts, now: Date = new Date()): boolean {
  if (doctor.deletedAt) return false;
  if (!acceptsNewConsultations(doctor.serviceStatus)) return false;
  return acceptsNewConsultations(evaluateService(doctor, now, bufferMs).status);
}
