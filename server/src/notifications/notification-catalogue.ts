import { UserRole } from '@prisma/client';

/**
 * Every notification type the system can produce, with who may receive it and on which channels (Phase 11).
 * The single source of truth for routing and for the preferences screen.
 *
 * Channel policy (20_notifications_and_emails.md, DL-13): every operational event is in-software / browser only.
 * Email is used ONLY for the monthly ZIP (NOT-09). No WhatsApp, no SMS.
 *
 * - inApp: always true — every notification is persisted and listed (NOT-10, TR-09); preferences never drop it.
 * - browserPush: the live browser alert. The recipient may mute it per type (the in-app record stays).
 * - email: 'never' | 'optional' (recipient may opt out) | 'required' (cannot be turned off).
 */
export type NotificationCategory = 'ACCOUNT' | 'CONSULTATION' | 'PAYMENT' | 'CLINICAL' | 'BILLING' | 'OPERATIONS' | 'REPORTS';

export interface NotificationTypeSpec {
  category: NotificationCategory;
  audience: readonly UserRole[];
  description: string;
  email: 'never' | 'optional' | 'required';
  /** Requirement id(s) from the specification. */
  ref: string;
}

const D = UserRole.DOCTOR;
const P = UserRole.PATIENT;
const O = UserRole.OWNER;

export const NOTIFICATION_CATALOGUE = {
  DOCTOR_REGISTERED: { category: 'OPERATIONS', audience: [O], description: 'A new doctor registered', email: 'never', ref: 'NOT-01' },
  NMC_REJECTED: { category: 'ACCOUNT', audience: [D], description: 'NMC verification was rejected', email: 'never', ref: 'NOT-02' },
  CONSULTATION_ACTIVATED: { category: 'CONSULTATION', audience: [D], description: 'A new paid consultation', email: 'never', ref: 'NOT-03' },
  PAYMENT_FAILED: { category: 'PAYMENT', audience: [P], description: 'A consultation payment failed', email: 'never', ref: 'NOT-04' },
  PAYMENT_NEEDS_REVIEW: { category: 'OPERATIONS', audience: [O], description: 'A payment needs a manual check', email: 'never', ref: 'OPS-02' },
  TESTS_REQUESTED: { category: 'CLINICAL', audience: [P], description: 'The doctor requested tests', email: 'never', ref: 'NOT-05' },
  TEST_RESULTS_SUBMITTED: { category: 'CLINICAL', audience: [D], description: 'The patient submitted test results', email: 'never', ref: 'CON-*' },
  CONSULTATION_CLOSED: { category: 'CONSULTATION', audience: [P], description: 'The doctor closed the consultation', email: 'never', ref: 'CON-*' },
  CONSULTATION_AUTO_CLOSED: { category: 'CONSULTATION', audience: [P, D], description: 'Closed automatically (no results in time)', email: 'never', ref: 'NOT-07' },
  CONSULTATION_DOCUMENTS_ADDED: { category: 'CLINICAL', audience: [D], description: 'The patient shared documents', email: 'never', ref: 'DOC-*' },
  PRESCRIPTION_ISSUED: { category: 'CLINICAL', audience: [P], description: 'A prescription is available', email: 'never', ref: 'NOT-06' },
  SUBSCRIPTION_PAYMENT_SUCCEEDED: { category: 'BILLING', audience: [D], description: 'A subscription payment succeeded', email: 'never', ref: 'SUB-*' },
  SUBSCRIPTION_PAYMENT_FAILED: { category: 'BILLING', audience: [D], description: 'A subscription payment failed', email: 'never', ref: 'SUB-04' },
  SUBSCRIPTION_REMINDER: { category: 'BILLING', audience: [D], description: 'A payment falls due soon', email: 'never', ref: 'NOT-08' },
  SUBSCRIPTION_BUFFER_STARTED: { category: 'BILLING', audience: [D], description: 'Payment overdue — grace period', email: 'never', ref: 'SUB-05' },
  SUBSCRIPTION_HARD_PAUSED: { category: 'BILLING', audience: [D], description: 'Paused for new consultations', email: 'never', ref: 'BR-14' },
  SUBSCRIPTION_RESTORED: { category: 'BILLING', audience: [D], description: 'Service restored', email: 'never', ref: 'SUB-07' },
  // The only email-eligible type (NOT-09). Produced by the monthly ZIP job (later phase).
  MONTHLY_ZIP_READY: { category: 'REPORTS', audience: [D, O], description: 'Monthly ZIP archive', email: 'required', ref: 'NOT-09' },
} as const satisfies Record<string, NotificationTypeSpec>;

export type CatalogueType = keyof typeof NOTIFICATION_CATALOGUE;

export const notificationSpec = (type: string): NotificationTypeSpec | undefined =>
  (NOTIFICATION_CATALOGUE as Record<string, NotificationTypeSpec>)[type];

/** Types a role can receive (for the preferences screen and filters). */
export function typesFor(role: UserRole): { type: string; spec: NotificationTypeSpec }[] {
  return Object.entries(NOTIFICATION_CATALOGUE as Record<string, NotificationTypeSpec>)
    .filter(([, spec]) => spec.audience.includes(role))
    .map(([type, spec]) => ({ type, spec }));
}

export const ALL_CATEGORIES: readonly NotificationCategory[] = ['ACCOUNT', 'CONSULTATION', 'PAYMENT', 'CLINICAL', 'BILLING', 'OPERATIONS', 'REPORTS'];
