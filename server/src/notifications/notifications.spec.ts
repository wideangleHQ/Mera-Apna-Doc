import { UserRole } from '@prisma/client';
import { defaultOutcome, redactAuditMetadata } from '../audit/audit.service';
import { currentRequest, runWithRequestScope } from '../common/request-context';
import { EMAIL_BACKOFF_MS, nextBackoffMs } from './email/email-outbox.service';
import { maskEmail } from './email/email-transport';
import { NOTIFICATION_CATALOGUE, notificationSpec, typesFor } from './notification-catalogue';
import { NotificationType, toNotificationView } from './notifications.service';

describe('notification catalogue', () => {
  it('covers every notification type the code can produce, and nothing else', () => {
    expect(Object.keys(NOTIFICATION_CATALOGUE).sort()).toEqual(Object.values(NotificationType).sort());
  });

  it('DL-13: email is used only for the monthly ZIP — every operational type is in-app only', () => {
    const emailable = Object.entries(NOTIFICATION_CATALOGUE).filter(([, s]) => s.email !== 'never').map(([t]) => t);
    expect(emailable).toEqual(['MONTHLY_ZIP_READY']);
  });

  it('routes each type only to its specified audience', () => {
    expect(notificationSpec('CONSULTATION_ACTIVATED')!.audience).toEqual([UserRole.DOCTOR]);
    expect(notificationSpec('PAYMENT_FAILED')!.audience).toEqual([UserRole.PATIENT]);
    expect(notificationSpec('DOCTOR_REGISTERED')!.audience).toEqual([UserRole.ADMIN]);
    expect(notificationSpec('NOPE')).toBeUndefined();
    // Verifiers have no notification types today; patients never see billing or operations.
    expect(typesFor(UserRole.VERIFIER)).toEqual([]);
    const patientCategories = new Set(typesFor(UserRole.PATIENT).map((t) => t.spec.category));
    expect(patientCategories.has('BILLING')).toBe(false);
    expect(patientCategories.has('OPERATIONS')).toBe(false);
  });

  it('views carry the category (null for legacy types not in the catalogue)', () => {
    const base = { id: 'i', recipientRole: UserRole.DOCTOR, recipientId: 'r', title: 't', body: 'b', data: null, createdAt: new Date(0), readAt: null, dedupeKey: null, liveDeliveredAt: null };
    expect(toNotificationView({ ...base, type: 'PRESCRIPTION_ISSUED' }).category).toBe('CLINICAL');
    expect(toNotificationView({ ...base, type: 'SOMETHING_OLD' }).category).toBeNull();
  });
});

describe('audit metadata redaction', () => {
  it('removes secrets and credentials at any depth, keeps ordinary fields', () => {
    const out = redactAuditMetadata({
      reference: 'mp_x',
      password: 'hunter2',
      passcode: 'RAV3210',
      nested: { refreshToken: 'abc', apiSecret: 's', razorpay_signature: 'f00', accountNumber: '1234567890', ok: 1 },
      list: [{ otp: '123456' }, 'plain'],
      signatureFileId: 'file-1', // an id, not a signature
      orderMatches: false,
      bypassed: true,
    }) as Record<string, unknown>;
    expect(out).toEqual({
      reference: 'mp_x',
      password: '[REDACTED]',
      passcode: '[REDACTED]',
      nested: { refreshToken: '[REDACTED]', apiSecret: '[REDACTED]', razorpay_signature: '[REDACTED]', accountNumber: '[REDACTED]', ok: 1 },
      list: [{ otp: '[REDACTED]' }, 'plain'],
      signatureFileId: 'file-1',
      orderMatches: false,
      bypassed: true,
    });
  });

  it('caps oversized strings, arrays and depth', () => {
    const long = 'x'.repeat(5000);
    expect((redactAuditMetadata({ note: long }) as { note: string }).note.length).toBeLessThan(1100);
    expect((redactAuditMetadata({ a: Array.from({ length: 500 }, (_, i) => i) }) as { a: number[] }).a).toHaveLength(100);
    let deep: Record<string, unknown> = { v: 1 };
    for (let i = 0; i < 10; i++) deep = { d: deep };
    expect(JSON.stringify(redactAuditMetadata(deep))).toContain('[TRUNCATED]');
  });

  it('classifies outcomes from the action name', () => {
    expect(defaultOutcome('PAYMENT_CAPTURED')).toBe('SUCCESS');
    expect(defaultOutcome('DOCTOR_LOGIN_FAILED')).toBe('FAILURE');
    expect(defaultOutcome('PAYMENT_SIGNATURE_INVALID')).toBe('FAILURE');
    expect(defaultOutcome('REFRESH_TOKEN_REUSE_DETECTED')).toBe('FAILURE');
    expect(defaultOutcome('ACCESS_DENIED')).toBe('DENIED');
  });
});

describe('request scope', () => {
  it('is visible through async calls and isolated between requests', async () => {
    expect(currentRequest()).toBeUndefined();
    const seen = await Promise.all(
      ['req-aaaaaaaa', 'req-bbbbbbbb'].map((requestId) =>
        runWithRequestScope({ requestId, ipAddress: null, userAgent: null }, async () => {
          await new Promise((r) => setTimeout(r, 5));
          return currentRequest()?.requestId;
        }),
      ),
    );
    expect(seen).toEqual(['req-aaaaaaaa', 'req-bbbbbbbb']);
  });
});

describe('email delivery helpers', () => {
  it('backs off exponentially, then holds at the longest delay', () => {
    expect([1, 2, 3, 4, 5, 9].map(nextBackoffMs)).toEqual([...EMAIL_BACKOFF_MS, EMAIL_BACKOFF_MS[4]]);
    expect(nextBackoffMs(0)).toBe(EMAIL_BACKOFF_MS[0]);
  });

  it('masks addresses for logs and owner views', () => {
    expect(maskEmail('deepak@example.com')).toBe('d****@example.com');
  });
});
