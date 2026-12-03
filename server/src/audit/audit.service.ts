import { Injectable, Logger } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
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
  PATIENT_REGISTERED: 'PATIENT_REGISTERED',
  PATIENT_LOGIN_SUCCEEDED: 'PATIENT_LOGIN_SUCCEEDED',
  PATIENT_LOGIN_FAILED: 'PATIENT_LOGIN_FAILED',
  PATIENT_PROFILE_UPDATED: 'PATIENT_PROFILE_UPDATED',
  FAMILY_MEMBER_ADDED: 'FAMILY_MEMBER_ADDED',
  FAMILY_MEMBER_UPDATED: 'FAMILY_MEMBER_UPDATED',
  FAMILY_MEMBER_REMOVED: 'FAMILY_MEMBER_REMOVED',
  CONSULTATION_STARTED: 'CONSULTATION_STARTED',
  CONSULT_AGAIN_STARTED: 'CONSULT_AGAIN_STARTED',
} as const;
export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction];

export interface AuditEntry {
  action: AuditAction;
  actorRole?: UserRole | null;
  actorId?: string | null;
  targetType?: string;
  targetId?: string;
  metadata?: Prisma.InputJsonValue;
  ipAddress?: string | null;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Append an audit entry. Pass `tx` to make it part of the caller's transaction. */
  async record(entry: AuditEntry, tx?: PrismaTx): Promise<void> {
    const db = tx ?? this.prisma;
    await db.auditLog.create({
      data: {
        action: entry.action,
        actorRole: entry.actorRole ?? null,
        actorId: entry.actorId ?? null,
        targetType: entry.targetType,
        targetId: entry.targetId,
        metadata: entry.metadata,
        ipAddress: entry.ipAddress ?? null,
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
