import { Injectable, Logger } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { currentRequest } from '../common/request-context';
import { PrismaService, PrismaTx } from '../prisma/prisma.service';

/** Sensitive actions recorded in the audit log (NFR-07). Extend per module. */
export const AuditAction = {
  DOCTOR_REGISTERED: 'DOCTOR_REGISTERED',
  DOCTOR_LOGIN_SUCCEEDED: 'DOCTOR_LOGIN_SUCCEEDED',
  DOCTOR_LOGIN_FAILED: 'DOCTOR_LOGIN_FAILED',
  SESSION_LOGGED_OUT: 'SESSION_LOGGED_OUT',
  REFRESH_TOKEN_REUSE_DETECTED: 'REFRESH_TOKEN_REUSE_DETECTED',
  STAFF_LOGIN_SUCCEEDED: 'STAFF_LOGIN_SUCCEEDED',
  STAFF_LOGIN_FAILED: 'STAFF_LOGIN_FAILED',
  NMC_VERIFIED: 'NMC_VERIFIED',
  NMC_REJECTED: 'NMC_REJECTED',
  DOCTOR_ACCOUNT_DELETED: 'DOCTOR_ACCOUNT_DELETED',
  DOCTOR_PHOTO_UPLOADED: 'DOCTOR_PHOTO_UPLOADED',
  DOCTOR_PHOTO_REPLACED: 'DOCTOR_PHOTO_REPLACED',
  DOCTOR_PHOTO_DELETED: 'DOCTOR_PHOTO_DELETED',
  DOCTOR_SIGNATURE_UPLOADED: 'DOCTOR_SIGNATURE_UPLOADED',
  DOCTOR_SIGNATURE_REPLACED: 'DOCTOR_SIGNATURE_REPLACED',
  DOCTOR_SIGNATURE_DELETED: 'DOCTOR_SIGNATURE_DELETED',
  DOCTOR_PHOTO_VIEWED_BY_STAFF: 'DOCTOR_PHOTO_VIEWED_BY_STAFF',
  DOCTOR_SIGNATURE_VIEWED_BY_STAFF: 'DOCTOR_SIGNATURE_VIEWED_BY_STAFF',
  REFERRAL_CODE_CREATED: 'REFERRAL_CODE_CREATED',
  PATIENT_INVITATION_CREATED: 'PATIENT_INVITATION_CREATED',
  PATIENT_INVITATION_REVOKED: 'PATIENT_INVITATION_REVOKED',
  PAYMENT_INITIATED: 'PAYMENT_INITIATED',
  PAYMENT_ORDER_CREATED: 'PAYMENT_ORDER_CREATED',
  PAYMENT_SIGNATURE_INVALID: 'PAYMENT_SIGNATURE_INVALID',
  PAYMENT_STATUS_CHANGED: 'PAYMENT_STATUS_CHANGED',
  PAYMENT_CAPTURED: 'PAYMENT_CAPTURED',
  PAYMENT_NEEDS_REVIEW: 'PAYMENT_NEEDS_REVIEW',
  CONSULTATION_ACTIVATED: 'CONSULTATION_ACTIVATED',
  WEBHOOK_SIGNATURE_INVALID: 'WEBHOOK_SIGNATURE_INVALID',
  PAYMENT_RECONCILIATION_RUN: 'PAYMENT_RECONCILIATION_RUN',
  CONSULTATION_STATUS_CHANGED: 'CONSULTATION_STATUS_CHANGED',
  CONSULTATION_SUBMISSION_UPDATED: 'CONSULTATION_SUBMISSION_UPDATED',
  CONSULTATION_DOCUMENT_UPLOADED: 'CONSULTATION_DOCUMENT_UPLOADED',
  PATIENT_DOCUMENT_RELEVANCE_CONFIRMED: 'PATIENT_DOCUMENT_RELEVANCE_CONFIRMED',
  DOCTOR_VIEWED_PATIENT_DOCUMENT: 'DOCTOR_VIEWED_PATIENT_DOCUMENT',
  TEST_REQUEST_CREATED: 'TEST_REQUEST_CREATED',
  TEST_REQUEST_CANCELLED: 'TEST_REQUEST_CANCELLED',
  TEST_RESULTS_SUBMITTED: 'TEST_RESULTS_SUBMITTED',
  TEST_RESULTS_REVIEWED: 'TEST_RESULTS_REVIEWED',
  CONSULTATION_CLOSED: 'CONSULTATION_CLOSED',
  PATIENT_DOCUMENT_UPLOADED: 'PATIENT_DOCUMENT_UPLOADED',
  PATIENT_DOCUMENT_REPLACED: 'PATIENT_DOCUMENT_REPLACED',
  PATIENT_DOCUMENT_UPDATED: 'PATIENT_DOCUMENT_UPDATED',
  PATIENT_DOCUMENT_DELETED: 'PATIENT_DOCUMENT_DELETED',
  PATIENT_DOCUMENT_SHARED: 'PATIENT_DOCUMENT_SHARED',
  DOCUMENT_ACCESS_DENIED: 'DOCUMENT_ACCESS_DENIED',
  DOCUMENT_ACCESS_EXPIRED: 'DOCUMENT_ACCESS_EXPIRED',
  PRESCRIPTION_DRAFT_SAVED: 'PRESCRIPTION_DRAFT_SAVED',
  PRESCRIPTION_DRAFT_DISCARDED: 'PRESCRIPTION_DRAFT_DISCARDED',
  PRESCRIPTION_ISSUED: 'PRESCRIPTION_ISSUED',
  PRESCRIPTION_AMENDED: 'PRESCRIPTION_AMENDED',
  PATIENT_REGISTERED: 'PATIENT_REGISTERED',
  PATIENT_LOGIN_SUCCEEDED: 'PATIENT_LOGIN_SUCCEEDED',
  PATIENT_LOGIN_FAILED: 'PATIENT_LOGIN_FAILED',
  PATIENT_PROFILE_UPDATED: 'PATIENT_PROFILE_UPDATED',
  FAMILY_MEMBER_ADDED: 'FAMILY_MEMBER_ADDED',
  FAMILY_MEMBER_UPDATED: 'FAMILY_MEMBER_UPDATED',
  FAMILY_MEMBER_REMOVED: 'FAMILY_MEMBER_REMOVED',
  CONSULTATION_STARTED: 'CONSULTATION_STARTED',
  CONSULT_AGAIN_STARTED: 'CONSULT_AGAIN_STARTED',
  DOCTOR_PAYMENT_INITIATED: 'DOCTOR_PAYMENT_INITIATED',
  DOCTOR_PAYMENT_ORDER_CREATED: 'DOCTOR_PAYMENT_ORDER_CREATED',
  DOCTOR_PAYMENT_SIGNATURE_INVALID: 'DOCTOR_PAYMENT_SIGNATURE_INVALID',
  DOCTOR_PAYMENT_STATUS_CHANGED: 'DOCTOR_PAYMENT_STATUS_CHANGED',
  DOCTOR_PAYMENT_CAPTURED: 'DOCTOR_PAYMENT_CAPTURED',
  DOCTOR_PAYMENT_NEEDS_REVIEW: 'DOCTOR_PAYMENT_NEEDS_REVIEW',
  SUBSCRIPTION_ONBOARDING_PAID: 'SUBSCRIPTION_ONBOARDING_PAID',
  SUBSCRIPTION_PLAN_PERIOD_ADDED: 'SUBSCRIPTION_PLAN_PERIOD_ADDED',
  DOCTOR_SERVICE_STATUS_CHANGED: 'DOCTOR_SERVICE_STATUS_CHANGED',
  SUBSCRIPTION_EVALUATION_RUN: 'SUBSCRIPTION_EVALUATION_RUN',
  SUBSCRIPTION_REMINDERS_RUN: 'SUBSCRIPTION_REMINDERS_RUN',
  ACCESS_DENIED: 'ACCESS_DENIED',
  AUDIT_LOG_VIEWED: 'AUDIT_LOG_VIEWED',
  NOTIFICATION_PREFERENCES_UPDATED: 'NOTIFICATION_PREFERENCES_UPDATED',
  EMAIL_QUEUED: 'EMAIL_QUEUED',
  EMAIL_DELIVERY_FAILED: 'EMAIL_DELIVERY_FAILED',
  EMAIL_RETRY_REQUESTED: 'EMAIL_RETRY_REQUESTED',
  EMAIL_OUTBOX_RUN: 'EMAIL_OUTBOX_RUN',
  // Background jobs (Phase 12). Routine starts/completions live in job_executions; the audit trail records failures
  // that need attention and every manual action by staff.
  JOB_DEAD_LETTERED: 'JOB_DEAD_LETTERED',
  JOB_RUN_REQUESTED: 'JOB_RUN_REQUESTED',
  JOB_RETRY_REQUESTED: 'JOB_RETRY_REQUESTED',
  JOB_CANCELLED: 'JOB_CANCELLED',
  FILE_RETENTION_DELETED: 'FILE_RETENTION_DELETED',
  // Data retention (Phase 13).
  RETENTION_SCAN_RUN: 'RETENTION_SCAN_RUN',
  RETENTION_DELETION_SCHEDULED: 'RETENTION_DELETION_SCHEDULED',
  RETENTION_DELETION_BLOCKED: 'RETENTION_DELETION_BLOCKED',
  RETENTION_DELETION_STARTED: 'RETENTION_DELETION_STARTED',
  RETENTION_DELETION_FAILED: 'RETENTION_DELETION_FAILED',
  RETENTION_DELETION_RETRY_REQUESTED: 'RETENTION_DELETION_RETRY_REQUESTED',
  LEGAL_HOLD_APPLIED: 'LEGAL_HOLD_APPLIED',
  LEGAL_HOLD_RELEASED: 'LEGAL_HOLD_RELEASED',
  AUDIT_LOG_PRUNED: 'AUDIT_LOG_PRUNED',
  // Phase 14 — monthly reports
  MONTHLY_REPORT_RUN: 'MONTHLY_REPORT_RUN',
  MONTHLY_REPORT_RUN_REQUESTED: 'MONTHLY_REPORT_RUN_REQUESTED',
  MONTHLY_REPORT_GENERATION_STARTED: 'MONTHLY_REPORT_GENERATION_STARTED',
  MONTHLY_REPORT_GENERATED: 'MONTHLY_REPORT_GENERATED',
  MONTHLY_REPORT_GENERATION_FAILED: 'MONTHLY_REPORT_GENERATION_FAILED',
  MONTHLY_REPORT_VALIDATION_FAILED: 'MONTHLY_REPORT_VALIDATION_FAILED',
  MONTHLY_REPORT_REGENERATE_REQUESTED: 'MONTHLY_REPORT_REGENERATE_REQUESTED',
  MONTHLY_REPORT_DELIVERED: 'MONTHLY_REPORT_DELIVERED',
  MONTHLY_REPORT_DELIVERY_FAILED: 'MONTHLY_REPORT_DELIVERY_FAILED',
  MONTHLY_REPORT_VIEWED: 'MONTHLY_REPORT_VIEWED',
  MONTHLY_REPORT_DOWNLOADED: 'MONTHLY_REPORT_DOWNLOADED',
} as const;
export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction];

export type AuditOutcome = 'SUCCESS' | 'FAILURE' | 'DENIED';

export interface AuditEntry {
  action: AuditAction;
  actorRole?: UserRole | null;
  actorId?: string | null;
  targetType?: string;
  targetId?: string;
  metadata?: Prisma.InputJsonValue;
  ipAddress?: string | null;
  /** Defaults from the action name (…_FAILED / …_INVALID / …_DETECTED → FAILURE, ACCESS_DENIED → DENIED). */
  outcome?: AuditOutcome;
}

/** Metadata keys whose values are never stored, whatever the caller passes (secrets, credentials, raw identifiers). */
const SENSITIVE_KEY =
  /^(password|passcode|otp|cvv|pin|cookie|authorization|aadhaar)$|password|passcode|secret|token$|tokens?_?hash|accesstoken|refreshtoken|^signature$|razorpay_?signature|account_?number|card_?number|aadhaar/i;
const MAX_STRING = 1000;
const MAX_DEPTH = 6;

/** Recursively redact sensitive keys and cap oversized values, so audit rows never carry secrets. Exported for tests. */
export function redactAuditMetadata(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (depth > MAX_DEPTH) return '[TRUNCATED]';
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…[TRUNCATED]` : value;
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => redactAuditMetadata(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE_KEY.test(k) && v !== null && typeof v !== 'boolean' ? '[REDACTED]' : redactAuditMetadata(v, depth + 1);
  }
  return out;
}

export function defaultOutcome(action: string): AuditOutcome {
  if (action === 'ACCESS_DENIED') return 'DENIED';
  return /_(FAILED|INVALID|DETECTED)$/.test(action) ? 'FAILURE' : 'SUCCESS';
}

/**
 * Central audit trail (NFR-07, OPS-04). Append-only at the database level (trigger, Phase 11). Every entry is
 * stamped with the current request's correlation id, IP and user agent when written while serving a request, and
 * its metadata is redacted before storage.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Append an audit entry. Pass `tx` to make it part of the caller's transaction. */
  async record(entry: AuditEntry, tx?: PrismaTx): Promise<void> {
    const db = tx ?? this.prisma;
    const scope = currentRequest();
    await db.auditLog.create({
      data: {
        action: entry.action,
        actorRole: entry.actorRole ?? null,
        actorId: entry.actorId ?? null,
        targetType: entry.targetType,
        targetId: entry.targetId,
        metadata: entry.metadata === undefined ? undefined : (redactAuditMetadata(entry.metadata) as Prisma.InputJsonValue),
        ipAddress: entry.ipAddress ?? scope?.ipAddress ?? null,
        requestId: scope?.requestId ?? null,
        userAgent: scope?.userAgent ?? null,
        outcome: entry.outcome ?? defaultOutcome(entry.action),
      },
    });
  }

  /** Best-effort variant for paths where an audit failure must not change the response (e.g. failed logins). */
  async recordSafely(entry: AuditEntry): Promise<void> {
    try {
      await this.record(entry);
    } catch (err) {
      this.logger.error(`Failed to write audit entry ${entry.action}`, err as Error);
    }
  }
}
