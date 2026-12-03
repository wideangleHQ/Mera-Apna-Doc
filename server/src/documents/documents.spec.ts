import { ConsultationStatus } from '@prisma/client';
import { sanitiseOriginalName } from '../file-storage/file-validation';
import { evaluateDocumentAccess } from './document-access.policy';

const DAY = 24 * 60 * 60 * 1000;
const windows = { doctorAfterClosureDays: 7, patientGeneratedAfterClosureDays: 90 };
const now = new Date('2026-12-05T12:00:00Z');
const open = { status: ConsultationStatus.ACTIVE, closedAt: null };
const closedDaysAgo = (d: number) => ({ status: ConsultationStatus.CLOSED_DOCTOR, closedAt: new Date(now.getTime() - d * DAY) });

describe('document access policy', () => {
  it('library: the patient always, a doctor never (only shared copies)', () => {
    expect(evaluateDocumentAccess('PATIENT_LIBRARY', 'PATIENT', null, windows, now)).toEqual({ allowed: true, expiresAt: null });
    expect(evaluateDocumentAccess('PATIENT_LIBRARY', 'DOCTOR', open, windows, now)).toMatchObject({ allowed: false, reason: 'NOT_SHARED' });
  });

  it('consultation uploads and results: patient until closure, doctor until closure + 7 days', () => {
    for (const ctx of ['CONSULTATION_UPLOAD', 'TEST_RESULT'] as const) {
      expect(evaluateDocumentAccess(ctx, 'PATIENT', open, windows, now).allowed).toBe(true);
      expect(evaluateDocumentAccess(ctx, 'PATIENT', closedDaysAgo(0), windows, now)).toMatchObject({ allowed: false, reason: 'CONSULTATION_CLOSED' });
      expect(evaluateDocumentAccess(ctx, 'DOCTOR', open, windows, now)).toEqual({ allowed: true, expiresAt: null });
      const six = evaluateDocumentAccess(ctx, 'DOCTOR', closedDaysAgo(6), windows, now);
      expect(six).toMatchObject({ allowed: true });
      expect(six.expiresAt!.getTime()).toBe(now.getTime() + DAY);
      expect(evaluateDocumentAccess(ctx, 'DOCTOR', closedDaysAgo(7), windows, now)).toMatchObject({ allowed: false, reason: 'ACCESS_EXPIRED' });
    }
  });

  it('doctor-generated: patient keeps access 90 days after closure', () => {
    expect(evaluateDocumentAccess('DOCTOR_GENERATED', 'PATIENT', closedDaysAgo(89), windows, now).allowed).toBe(true);
    expect(evaluateDocumentAccess('DOCTOR_GENERATED', 'PATIENT', closedDaysAgo(90), windows, now)).toMatchObject({ allowed: false, reason: 'ACCESS_EXPIRED' });
    expect(evaluateDocumentAccess('DOCTOR_GENERATED', 'DOCTOR', closedDaysAgo(8), windows, now).allowed).toBe(false);
  });

  it('unpaid or missing consultations give nobody access', () => {
    const unpaid = { status: ConsultationStatus.NOT_ACTIVATED, closedAt: null };
    for (const v of ['PATIENT', 'DOCTOR'] as const) {
      expect(evaluateDocumentAccess('CONSULTATION_UPLOAD', v, unpaid, windows, now)).toMatchObject({ allowed: false, reason: 'CONSULTATION_NOT_ACTIVE' });
      expect(evaluateDocumentAccess('DOCTOR_GENERATED', v, null, windows, now).allowed).toBe(false);
    }
  });

  it('a closed row without a closure time fails closed for everyone', () => {
    const odd = { status: ConsultationStatus.CLOSED_AUTO, closedAt: null };
    expect(evaluateDocumentAccess('CONSULTATION_UPLOAD', 'DOCTOR', odd, windows, now)).toMatchObject({ allowed: false, reason: 'ACCESS_EXPIRED' });
    expect(evaluateDocumentAccess('DOCTOR_GENERATED', 'PATIENT', odd, windows, now)).toMatchObject({ allowed: false, reason: 'ACCESS_EXPIRED' });
    expect(evaluateDocumentAccess('CONSULTATION_UPLOAD', 'PATIENT', odd, windows, now).allowed).toBe(false);
  });
});

describe('original file name sanitising', () => {
  it.each([
    ['report.pdf', 'report.pdf'],
    ['../../etc/passwd.pdf', 'passwd.pdf'],
    ['C:\\Users\\x\\scan 1.png', 'scan 1.png'],
    ['a\u0000b\u202ec.pdf', 'abc.pdf'],
    ['"<script>".pdf', 'script.pdf'],
    ['  lots   of   space .pdf ', 'lots of space .pdf'],
    ['', 'file'],
  ])('%j → %j', (input, expected) => expect(sanitiseOriginalName(input)).toBe(expected));

  it('caps the length but keeps the extension', () => {
    const out = sanitiseOriginalName('x'.repeat(400) + '.pdf');
    expect(out).toHaveLength(150);
    expect(out.endsWith('.pdf')).toBe(true);
  });
});
