import { ConsultationStatus } from '@prisma/client';
import { makePdf, makeScriptedPdf } from '../../test/fixtures/pdf';
import { UploadRejectedError, validateUpload } from '../file-storage/file-validation';
import { CLOSED_STATUSES, ConsultationLifecycleService, LifecycleActorRole, canTransition } from './consultation-lifecycle.service';

const S = ConsultationStatus;
const ALL = Object.values(S);
const ACTORS: LifecycleActorRole[] = ['DOCTOR', 'PATIENT', 'SYSTEM'];

describe('consultation state machine', () => {
  const allowed: [ConsultationStatus, ConsultationStatus, LifecycleActorRole][] = [
    [S.NOT_ACTIVATED, S.ACTIVE, 'SYSTEM'],
    [S.ACTIVE, S.AWAITING_RESULTS, 'DOCTOR'],
    [S.AWAITING_RESULTS, S.ACTIVE, 'PATIENT'],
    [S.AWAITING_RESULTS, S.ACTIVE, 'DOCTOR'],
    [S.ACTIVE, S.CLOSED_DOCTOR, 'DOCTOR'],
    [S.ACTIVE, S.CLOSED_NO_ACTION, 'DOCTOR'],
    [S.AWAITING_RESULTS, S.CLOSED_DOCTOR, 'DOCTOR'],
    [S.AWAITING_RESULTS, S.CLOSED_NO_ACTION, 'DOCTOR'],
    [S.AWAITING_RESULTS, S.CLOSED_AUTO, 'SYSTEM'],
  ];

  it('allows exactly the documented transitions (every other from/to/actor combination is refused)', () => {
    for (const from of ALL)
      for (const to of ALL)
        for (const actor of ACTORS) {
          const expected = allowed.some(([f, t, a]) => f === from && t === to && a === actor);
          expect([from, to, actor, canTransition(from, to, actor)]).toEqual([from, to, actor, expected]);
        }
  });

  it('closed states are terminal', () => {
    for (const from of CLOSED_STATUSES) for (const to of ALL) for (const a of ACTORS) expect(canTransition(from, to, a)).toBe(false);
  });

  it('patients can never close, activate or request tests', () => {
    for (const from of ALL)
      for (const to of ALL) if (canTransition(from, to, 'PATIENT')) expect([from, to]).toEqual([S.AWAITING_RESULTS, S.ACTIVE]);
  });

  it('only the system activates (payment) and auto-closes', () => {
    expect(canTransition(S.NOT_ACTIVATED, S.ACTIVE, 'DOCTOR')).toBe(false);
    expect(canTransition(S.AWAITING_RESULTS, S.CLOSED_AUTO, 'DOCTOR')).toBe(false);
  });

  it('transition() refuses an invalid move before touching the database', async () => {
    const tx = { consultation: { updateMany: jest.fn() } };
    const svc = new ConsultationLifecycleService({ record: jest.fn() } as never);
    const closed = { id: 'c', status: S.CLOSED_DOCTOR } as never;
    await expect(svc.transition(tx as never, closed, S.ACTIVE, { role: 'DOCTOR', id: 'd' })).rejects.toMatchObject({
      response: { code: 'CONSULTATION_CLOSED' },
    });
    const active = { id: 'c', status: S.ACTIVE } as never;
    await expect(svc.transition(tx as never, active, S.ACTIVE, { role: 'PATIENT', id: 'p' })).rejects.toMatchObject({
      response: { code: 'INVALID_TRANSITION' },
    });
    expect(tx.consultation.updateMany).not.toHaveBeenCalled();
  });

  it('transition() reports a lost race as CONCURRENT_MODIFICATION', async () => {
    const tx = { consultation: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) } };
    const svc = new ConsultationLifecycleService({ record: jest.fn() } as never);
    await expect(
      svc.transition(tx as never, { id: 'c', status: S.ACTIVE } as never, S.CLOSED_DOCTOR, { role: 'DOCTOR', id: 'd' }),
    ).rejects.toMatchObject({ response: { code: 'CONCURRENT_MODIFICATION' } });
  });
});

describe('PDF upload validation', () => {
  const policy = { allowedTypes: ['application/pdf', 'image/png'] as const, maxBytes: 100_000 };
  const file = (buffer: Buffer, name = 'report.pdf', mimetype = 'application/pdf') => ({ buffer, originalname: name, mimetype, size: buffer.length });
  const code = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      return (e as UploadRejectedError).code;
    }
    return 'ACCEPTED';
  };

  it('accepts a well-formed PDF, detected from content', () => {
    const v = validateUpload(file(makePdf()), policy);
    expect(v.mimeType).toBe('application/pdf');
    expect(v.storageExtension).toBe('pdf');
    expect(v.width).toBeNull();
  });
  it('refuses a PDF where the policy does not allow it', () => {
    expect(code(() => validateUpload(file(makePdf()), { allowedTypes: ['image/png'], maxBytes: 100_000 }))).toBe('UNSUPPORTED_FILE_TYPE');
  });
  it('refuses a truncated PDF (no end-of-file marker)', () => {
    const pdf = makePdf();
    expect(code(() => validateUpload(file(pdf.subarray(0, pdf.length - 8)), policy))).toBe('MALFORMED_FILE');
  });
  it('refuses a PDF with scripts or auto-run actions', () => {
    expect(code(() => validateUpload(file(makeScriptedPdf()), policy))).toBe('ACTIVE_CONTENT_NOT_ALLOWED');
  });
  it('refuses an encrypted PDF', () => {
    const enc = Buffer.from(makePdf().toString('latin1').replace('trailer <<', 'trailer << /Encrypt 9 0 R'), 'latin1');
    expect(code(() => validateUpload(file(enc), policy))).toBe('MALFORMED_FILE');
  });
  it('refuses a PDF disguised as an image, and an image named .pdf', () => {
    expect(code(() => validateUpload(file(makePdf(), 'scan.png', 'image/png'), policy))).toBe('FILE_TYPE_MISMATCH');
    expect(code(() => validateUpload(file(Buffer.from('%PDX-not really'), 'x.pdf'), policy))).toBe('UNSUPPORTED_FILE_TYPE');
  });
});
