import { ConsultationStatus } from '@prisma/client';
import { sanitiseOriginalName } from '../file-storage/file-validation';
import { calendarWindowEnd, calendarWindowOpenSince, evaluateDocumentAccess } from './document-access.policy';

const windows = { doctorAfterClosureDays: 7, patientGeneratedDays: 90, timeZone: 'Asia/Kolkata' };
const now = new Date('2026-12-05T12:00:00Z'); // 5 Dec 17:30 IST
const open = { status: ConsultationStatus.ACTIVE, closedAt: null };
const closedAt = (iso: string) => ({ status: ConsultationStatus.CLOSED_DOCTOR, closedAt: new Date(iso) });

describe('calendar-day windows (client decision: end of the Nth calendar day, IST)', () => {
  it('closed 1 Dec 18:30 IST with 7 days → open until 8 Dec 23:59:59 IST', () => {
    const end = calendarWindowEnd(new Date('2026-12-01T13:00:00Z'), 7, 'Asia/Kolkata');
    expect(end.toISOString()).toBe('2026-12-08T18:30:00.000Z'); // 9 Dec 00:00 IST
    // the same calendar day early in the morning gives the same end
    expect(calendarWindowEnd(new Date('2026-11-30T18:31:00Z'), 7, 'Asia/Kolkata').toISOString()).toBe(end.toISOString());
  });

  it('open-since is local midnight N days ago (doctor dashboard query)', () => {
    expect(calendarWindowOpenSince(now, 7, 'Asia/Kolkata').toISOString()).toBe('2026-11-27T18:30:00.000Z'); // 28 Nov 00:00 IST
  });

  it('crosses month and year ends', () => {
    expect(calendarWindowEnd(new Date('2026-12-30T10:00:00Z'), 7, 'Asia/Kolkata').toISOString()).toBe('2027-01-06T18:30:00.000Z');
    expect(calendarWindowEnd(new Date('2026-12-01T10:00:00Z'), 90, 'Asia/Kolkata').toISOString()).toBe('2027-03-01T18:30:00.000Z');
  });
});

describe('document access policy', () => {
  it('library: the patient always, a doctor never (only shared copies)', () => {
    expect(evaluateDocumentAccess('PATIENT_LIBRARY', 'PATIENT', null, windows, now)).toEqual({ allowed: true, expiresAt: null });
    expect(evaluateDocumentAccess('PATIENT_LIBRARY', 'DOCTOR', open, windows, now)).toMatchObject({ allowed: false, reason: 'NOT_SHARED' });
  });

  it('consultation uploads and results: patient until closure, doctor until the end of the 7th calendar day', () => {
    for (const ctx of ['CONSULTATION_UPLOAD', 'TEST_RESULT'] as const) {
      expect(evaluateDocumentAccess(ctx, 'PATIENT', open, windows, now).allowed).toBe(true);
      expect(evaluateDocumentAccess(ctx, 'PATIENT', closedAt('2026-12-05T10:00:00Z'), windows, now)).toMatchObject({ allowed: false, reason: 'CONSULTATION_CLOSED' });
      expect(evaluateDocumentAccess(ctx, 'DOCTOR', open, windows, now)).toEqual({ allowed: true, expiresAt: null });
      // closed 28 Nov 00:05 IST → still open on 5 Dec (until 5 Dec 23:59:59 IST)
      const edge = evaluateDocumentAccess(ctx, 'DOCTOR', closedAt('2026-11-27T18:35:00Z'), windows, now);
      expect(edge).toMatchObject({ allowed: true });
      expect(edge.expiresAt!.toISOString()).toBe('2026-12-05T18:30:00.000Z');
      // closed 27 Nov 23:55 IST → expired at the end of 4 Dec
      expect(evaluateDocumentAccess(ctx, 'DOCTOR', closedAt('2026-11-27T18:25:00Z'), windows, now)).toMatchObject({ allowed: false, reason: 'ACCESS_EXPIRED' });
    }
  });

  it('doctor-generated: patient keeps access 90 calendar days after GENERATION (open or closed)', () => {
    const c = closedAt('2026-09-01T00:00:00Z');
    // generated 6 Sep 12:00 IST → open until the end of 5 Dec IST
    expect(evaluateDocumentAccess('DOCTOR_GENERATED', 'PATIENT', c, windows, now, new Date('2026-09-06T06:30:00Z')).allowed).toBe(true);
    expect(evaluateDocumentAccess('DOCTOR_GENERATED', 'PATIENT', c, windows, now, new Date('2026-09-05T06:30:00Z'))).toMatchObject({ allowed: false, reason: 'ACCESS_EXPIRED' });
    expect(evaluateDocumentAccess('DOCTOR_GENERATED', 'PATIENT', open, windows, now, new Date('2026-08-01T00:00:00Z'))).toMatchObject({ allowed: false, reason: 'ACCESS_EXPIRED' });
    expect(evaluateDocumentAccess('DOCTOR_GENERATED', 'PATIENT', c, windows, now, null)).toMatchObject({ allowed: false });
    expect(evaluateDocumentAccess('DOCTOR_GENERATED', 'DOCTOR', closedAt('2026-11-20T00:00:00Z'), windows, now).allowed).toBe(false);
  });

  it('unpaid or missing consultations give nobody access', () => {
    const unpaid = { status: ConsultationStatus.NOT_ACTIVATED, closedAt: null };
    for (const v of ['PATIENT', 'DOCTOR'] as const) {
      // The patient may preview their own uploads before paying; the doctor may not.
      expect(evaluateDocumentAccess('CONSULTATION_UPLOAD', v, unpaid, windows, now)).toMatchObject(
        v === 'PATIENT' ? { allowed: true } : { allowed: false, reason: 'CONSULTATION_NOT_ACTIVE' },
      );
      expect(evaluateDocumentAccess('DOCTOR_GENERATED', v, null, windows, now, now).allowed).toBe(false);
    }
  });

  it('a closed row without a closure time fails closed for the doctor', () => {
    const odd = { status: ConsultationStatus.CLOSED_AUTO, closedAt: null };
    expect(evaluateDocumentAccess('CONSULTATION_UPLOAD', 'DOCTOR', odd, windows, now)).toMatchObject({ allowed: false, reason: 'ACCESS_EXPIRED' });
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
