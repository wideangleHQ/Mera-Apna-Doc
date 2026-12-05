import { FileCategory } from '@prisma/client';
import { MEDIA_POLICY_ID, PolicySettings, buildRetentionPolicies, deletionDueAt, policyIdFromReason, policyReason, validatePolicies } from './retention-policies';
import { RetentionPolicyService } from './retention-policy.service';

const base: PolicySettings = { mediaDeletionEnabled: false, mediaDeleteAfterDays: 7, doctorAfterClosureDays: 7, patientGeneratedDays: 90, doctorDocumentDeletionEnabled: false, auditRetentionDays: 1095, timeZone: 'Asia/Kolkata', monthlyReportsEnabled: false, reportTimeZone: 'Asia/Kolkata' };
const service = (over: Partial<PolicySettings> = {}) => {
  const s = { ...base, ...over };
  const map: Record<string, unknown> = {
    RETENTION_MEDIA_DELETION_ENABLED: s.mediaDeletionEnabled,
    RETENTION_MEDIA_DELETE_AFTER_DAYS: s.mediaDeleteAfterDays,
    DOCTOR_CLOSED_VISIBILITY_DAYS: s.doctorAfterClosureDays,
    PATIENT_GENERATED_DOCUMENT_ACCESS_DAYS: s.patientGeneratedDays,
    RETENTION_DOCTOR_DOCUMENT_DELETION_ENABLED: s.doctorDocumentDeletionEnabled,
    AUDIT_LOG_RETENTION_DAYS: s.auditRetentionDays,
    DAY_BOUNDARY_TIMEZONE: s.timeZone,
    MONTHLY_REPORT_TRIGGER_ENABLED: s.monthlyReportsEnabled,
    JOBS_TIMEZONE: s.reportTimeZone,
  };
  return new RetentionPolicyService({ get: (k: string) => map[k] } as never);
};

describe('retention policy catalogue', () => {
  it('with both file switches off, no file policy deletes; the audit prune policy stays on', () => {
    const p = buildRetentionPolicies(base);
    expect(validatePolicies(p, base)).toEqual([]);
    expect(p.filter((x) => x.deletionEnabled).map((x) => x.id)).toEqual(['RET-11']);
    expect(service().activeDeletionPolicies()).toEqual([]);
  });

  it('client decisions of 2026-12-05: RET-03 and RET-04 delete files, RET-11 prunes audit after 3 years', () => {
    const on = { ...base, mediaDeletionEnabled: true, doctorDocumentDeletionEnabled: true };
    const p = buildRetentionPolicies(on);
    expect(validatePolicies(p, on)).toEqual([]);
    expect(service(on).activeDeletionPolicies().map((x) => x.id)).toEqual(['RET-03', 'RET-04']);
    const byId = Object.fromEntries(p.map((x) => [x.id, x]));
    expect(byId['RET-03'].deletion).toEqual({ kind: 'DELETE_FILE', afterDays: 7, referenceEvent: 'CONSULTATION_CLOSED' });
    expect(byId['RET-04'].deletion).toEqual({ kind: 'DELETE_FILE', afterDays: 90, referenceEvent: 'DOCUMENT_GENERATED' });
    expect(byId['RET-04'].approval).toBe('CLIENT_APPROVED');
    expect(byId['RET-11'].deletion).toMatchObject({ kind: 'PRUNE_RECORDS', afterDays: 1095 });
    expect(byId['RET-06'].deletion.kind).toBe('PRESERVE'); // payments and ledger
    expect(byId['PRS-01'].deletion.kind).toBe('PRESERVE'); // prescription content outlives its PDFs
    expect(byId['LIB-01'].deletion.kind).toBe('NOT_AUTOMATIC');
    expect(byId['BKP-01'].deletion.kind).toBe('NOT_AUTOMATIC'); // infrastructure, 30 days rolling
  });

  it('covers each file category at most once, and media covers exactly supporting files and test results', () => {
    const p = buildRetentionPolicies(base);
    const claimed = p.flatMap((x) => x.fileCategories);
    expect(new Set(claimed).size).toBe(claimed.length);
    expect(p.find((x) => x.id === MEDIA_POLICY_ID)!.fileCategories.sort()).toEqual([FileCategory.PATIENT_SUPPORTING_DOCUMENT, FileCategory.PATIENT_TEST_RESULT].sort());
  });

  it('refuses unsafe configurations at startup', () => {
    // deleting media before the doctor's 7-day access ends
    expect(() => service({ mediaDeleteAfterDays: 3 }).onModuleInit()).toThrow(/before the doctor's access window ends/);
    // audit entries kept less than a year (DPDP Rules 2025)
    expect(validatePolicies(buildRetentionPolicies({ ...base, auditRetentionDays: 100 }), base)).toEqual(expect.arrayContaining(['RET-11: records must be kept at least 365 days (DPDP Rules 2025)']));
    // enabling a policy that is not SRS-confirmed, or not DELETE_FILE
    const p = buildRetentionPolicies(base);
    const audit = p.find((x) => x.id === 'RET-11')!;
    audit.approval = 'PENDING_CLIENT';
    const pending = p.find((x) => x.id === 'PRS-01')!;
    pending.deletionEnabled = true;
    const issues = validatePolicies(p, base);
    expect(issues).toEqual(expect.arrayContaining(['RET-11: cannot enable a policy that is not approved', 'PRS-01: only DELETE_FILE / PRUNE_RECORDS policies can be enabled']));
    expect(validatePolicies([...buildRetentionPolicies(base), buildRetentionPolicies(base)[0]], base)).toEqual(expect.arrayContaining(['Duplicate policy id RET-03']));
  });

  it('computes the deadline as the end of the Nth calendar day in IST (same clock as access expiry)', () => {
    // closed 1 Dec 18:30 IST → deletable from 9 Dec 00:00 IST
    expect(deletionDueAt(new Date('2026-12-01T13:00:00Z'), 7, 'Asia/Kolkata').toISOString()).toBe('2026-12-08T18:30:00.000Z');
    // closed 1 Dec 00:10 IST → same day, same deadline
    expect(deletionDueAt(new Date('2026-11-30T18:40:00Z'), 7, 'Asia/Kolkata').toISOString()).toBe('2026-12-08T18:30:00.000Z');
  });

  it('maps policy ids to job-payload reasons and back', () => {
    expect(policyReason('RET-03')).toBe('RET_03');
    expect(policyIdFromReason('RET_03')).toBe('RET-03');
    expect(/^[A-Z0-9_]{3,64}$/.test(policyReason('RET-03'))).toBe(true);
  });

  it('get() rejects unknown policies with 404', () => {
    expect(() => service().get('NOPE-1')).toThrow(expect.objectContaining({ status: 404 }) as unknown as Error);
    expect(service().parametersOf(service().get('RET-03'))).toMatchObject({ afterDays: 7, referenceEvent: 'CONSULTATION_CLOSED', dayBoundary: 'calendar day, Asia/Kolkata' });
  });
});
