import { FileCategory } from '@prisma/client';
import { calendarWindowEnd } from '../documents/document-access.policy';

/**
 * The retention catalogue (Phase 13): every class of data the platform keeps, what the SRS says about it, and
 * whether anything may ever be deleted automatically. Single source of truth — no other module computes retention.
 *
 * Three separate concepts, never interchangeable:
 *  - ACCESS expiry  — who may still open something. Computed at request time by documents/document-access.policy.ts
 *                     (TR-07: refused at the server). Never deletes anything.
 *  - RETENTION      — how long the data must or may be kept.
 *  - DELETION       — physical removal, only for a policy with kind DELETE_FILE that is approved AND enabled, executed
 *                     by a background job that re-checks eligibility (holds, references, deadline) first.
 */

export const DataClass = {
  CONSULTATION_PATIENT_MEDIA: 'CONSULTATION_PATIENT_MEDIA',
  DOCTOR_GENERATED_DOCUMENT: 'DOCTOR_GENERATED_DOCUMENT',
  PRESCRIPTION_RECORD: 'PRESCRIPTION_RECORD',
  PATIENT_LIBRARY_DOCUMENT: 'PATIENT_LIBRARY_DOCUMENT',
  DOCTOR_PROFILE_PHOTO: 'DOCTOR_PROFILE_PHOTO',
  DOCTOR_SIGNATURE: 'DOCTOR_SIGNATURE',
  DOCTOR_REGISTRATION_CERTIFICATE: 'DOCTOR_REGISTRATION_CERTIFICATE',
  CONSULTATION_RECORD: 'CONSULTATION_RECORD',
  PAYMENT_AND_LEDGER: 'PAYMENT_AND_LEDGER',
  SUBSCRIPTION_BILLING: 'SUBSCRIPTION_BILLING',
  AUDIT_LOG: 'AUDIT_LOG',
  BACKUPS: 'BACKUPS',
  MONTHLY_REPORT_ARCHIVE: 'MONTHLY_REPORT_ARCHIVE',
} as const;
export type DataClass = (typeof DataClass)[keyof typeof DataClass];

/**
 * SRS_CONFIRMED: marked [C] in the SRS (and activation approved by the client). CLIENT_APPROVED: decided by the
 * client (2026-12-05). DELEGATED: the client delegated the choice to engineering, within the law (2026-12-05).
 * PENDING_CLIENT: open question. PRESERVE: must be kept (no deletion rule).
 */
export type Approval = 'SRS_CONFIRMED' | 'CLIENT_APPROVED' | 'DELEGATED' | 'PENDING_CLIENT' | 'PRESERVE';
const DESTRUCTIVE_APPROVALS: Approval[] = ['SRS_CONFIRMED', 'CLIENT_APPROVED', 'DELEGATED'];

export type DeletionRule =
  | { kind: 'DELETE_FILE'; afterDays: number; referenceEvent: 'CONSULTATION_CLOSED' | 'DOCUMENT_GENERATED' }
  /** Database records removed after a period (the audit log). */
  | { kind: 'PRUNE_RECORDS'; afterDays: number; note: string }
  | { kind: 'PRESERVE'; note: string }
  | { kind: 'NOT_AUTOMATIC'; note: string }
  | { kind: 'PENDING'; question: string };

export interface RetentionPolicy {
  id: string;
  version: number;
  dataClass: DataClass;
  name: string;
  /** Stored-file categories covered (only for file policies). */
  fileCategories: FileCategory[];
  access: { patient: string; doctor: string };
  deletion: DeletionRule;
  approval: Approval;
  /** Automatic deletion is running. Always false unless the rule is DELETE_FILE, SRS-confirmed and switched on. */
  deletionEnabled: boolean;
  disabledReason: string | null;
  specRefs: string[];
}

export interface PolicySettings {
  mediaDeletionEnabled: boolean;
  mediaDeleteAfterDays: number;
  doctorAfterClosureDays: number;
  patientGeneratedDays: number;
  doctorDocumentDeletionEnabled: boolean;
  auditRetentionDays: number;
  timeZone: string;
  /** Phase 14 trigger on: RET-04 then waits until the doctor's monthly ZIP for the closure month exists. */
  monthlyReportsEnabled: boolean;
  reportTimeZone: string;
}

/** Policy id used in job payloads (payload pattern allows only [A-Z0-9_]). */
export const policyReason = (policyId: string) => policyId.replace(/-/g, '_');
export const policyIdFromReason = (reason: string) => reason.replace(/_/g, '-');

export const MEDIA_POLICY_ID = 'RET-03';
export const DOCTOR_DOCUMENT_POLICY_ID = 'RET-04';
export const AUDIT_POLICY_ID = 'RET-11';

/**
 * When something becomes deletable: the end of the `afterDays`-th calendar day after the event (client decision
 * 2026-12-05), the same clock as access expiry (documents/document-access.policy.ts).
 */
export function deletionDueAt(event: Date, afterDays: number, timeZone: string): Date {
  return calendarWindowEnd(event, afterDays, timeZone);
}

export function buildRetentionPolicies(s: PolicySettings): RetentionPolicy[] {
  const media: RetentionPolicy = {
    id: MEDIA_POLICY_ID,
    version: 1,
    dataClass: DataClass.CONSULTATION_PATIENT_MEDIA,
    name: 'Patient-uploaded consultation media (supporting files and test results)',
    fileCategories: [FileCategory.PATIENT_SUPPORTING_DOCUMENT, FileCategory.PATIENT_TEST_RESULT],
    access: { patient: 'ends at closure (RET-01)', doctor: `until the end of calendar day ${s.doctorAfterClosureDays} after closure (RET-02)` },
    deletion: { kind: 'DELETE_FILE', afterDays: s.mediaDeleteAfterDays, referenceEvent: 'CONSULTATION_CLOSED' },
    approval: 'SRS_CONFIRMED',
    deletionEnabled: s.mediaDeletionEnabled,
    disabledReason: s.mediaDeletionEnabled ? null : 'RETENTION_MEDIA_DELETION_ENABLED=false on this deployment',
    specRefs: ['RET-01', 'RET-02', 'RET-03', 'BR-21', 'client decision 2026-12-05 (activation, calendar days)'],
  };
  const preserve = (p: Omit<RetentionPolicy, 'version' | 'deletionEnabled' | 'disabledReason'>): RetentionPolicy => ({
    ...p,
    version: 1,
    deletionEnabled: false,
    disabledReason: p.deletion.kind === 'PENDING' ? 'Rule not specified — nothing is deleted' : 'No automatic deletion by the app',
  });
  return [
    media,
    {
      id: DOCTOR_DOCUMENT_POLICY_ID,
      version: 1,
      dataClass: DataClass.DOCTOR_GENERATED_DOCUMENT,
      name: 'Doctor-generated documents (prescription PDFs, incl. translated copies)',
      fileCategories: [FileCategory.DOCTOR_GENERATED_DOCUMENT],
      access: {
        patient: `until the end of calendar day ${s.patientGeneratedDays} after generation (latest issued version) — RET-04 / RET-05`,
        doctor: `until the end of calendar day ${s.doctorAfterClosureDays} after closure (RET-02)`,
      },
      // Deleted when the patient's window ends — never before the consultation is closed and the doctor's window ended.
      // The prescription CONTENT (PRS-01) is kept; only the PDF files go.
      deletion: { kind: 'DELETE_FILE', afterDays: s.patientGeneratedDays, referenceEvent: 'DOCUMENT_GENERATED' },
      approval: 'CLIENT_APPROVED',
      deletionEnabled: s.doctorDocumentDeletionEnabled,
      disabledReason: s.doctorDocumentDeletionEnabled ? null : 'RETENTION_DOCTOR_DOCUMENT_DELETION_ENABLED=false on this deployment',
      specRefs: ['RET-02', 'RET-04', 'RET-05', 'RET-08', 'client decision 2026-12-05 (window from generation, delete after 90 days)'],
    },
    preserve({
      id: 'PRS-01',
      dataClass: DataClass.PRESCRIPTION_RECORD,
      name: 'Prescription content and version history',
      fileCategories: [],
      access: { patient: 'via the prescription PDF window', doctor: 'consulting doctor, per dashboard window' },
      deletion: { kind: 'PRESERVE', note: 'Issued prescriptions are clinical records; never deleted with file cleanup' },
      approval: 'PRESERVE',
      specRefs: ['RX'],
    }),
    preserve({
      id: 'LIB-01',
      dataClass: DataClass.PATIENT_LIBRARY_DOCUMENT,
      name: "Patient's own document library",
      fileCategories: [FileCategory.PATIENT_LIBRARY_DOCUMENT],
      access: { patient: 'always, until the patient deletes it', doctor: 'only copies shared into a consultation' },
      deletion: { kind: 'NOT_AUTOMATIC', note: 'Patient-controlled. A library file shared into a consultation is protected from RET-03' },
      approval: 'PRESERVE',
      specRefs: ['Phase 8'],
    }),
    preserve({
      id: 'DOC-01',
      dataClass: DataClass.DOCTOR_PROFILE_PHOTO,
      name: 'Doctor profile photo',
      fileCategories: [FileCategory.DOCTOR_PHOTO],
      access: { patient: 'shown on the doctor profile', doctor: 'own' },
      deletion: { kind: 'NOT_AUTOMATIC', note: 'Account asset; a replaced photo is removed by the upload flow' },
      approval: 'PRESERVE',
      specRefs: ['Phase 3'],
    }),
    preserve({
      id: 'DOC-02',
      dataClass: DataClass.DOCTOR_SIGNATURE,
      name: 'Doctor signature',
      fileCategories: [FileCategory.DOCTOR_SIGNATURE],
      access: { patient: 'embedded in issued prescription PDFs', doctor: 'own' },
      deletion: { kind: 'NOT_AUTOMATIC', note: 'Account asset; issued PDFs keep their own embedded copy' },
      approval: 'PRESERVE',
      specRefs: ['Phase 3', 'Phase 9'],
    }),
    preserve({
      id: 'DOC-03',
      dataClass: DataClass.DOCTOR_REGISTRATION_CERTIFICATE,
      name: 'Doctor registration certificate',
      fileCategories: [FileCategory.DOCTOR_REGISTRATION_CERTIFICATE],
      access: { patient: 'none', doctor: 'own' },
      deletion: { kind: 'NOT_AUTOMATIC', note: 'Account asset; a replaced certificate is removed by the upload flow' },
      approval: 'PRESERVE',
      specRefs: ['Phase 3'],
    }),
    preserve({
      id: 'CON-01',
      dataClass: DataClass.CONSULTATION_RECORD,
      name: 'Consultation records, events and file metadata',
      fileCategories: [],
      access: { patient: 'own history', doctor: 'per dashboard window' },
      deletion: { kind: 'PRESERVE', note: 'Database records are never removed by file retention (only file contents are)' },
      approval: 'PRESERVE',
      specRefs: ['RET-06'],
    }),
    preserve({
      id: 'RET-06',
      dataClass: DataClass.PAYMENT_AND_LEDGER,
      name: 'Payments, payment events and the consultation ledger',
      fileCategories: [],
      access: { patient: 'own payments', doctor: 'own ledger' },
      deletion: { kind: 'PRESERVE', note: 'Retained regardless (RET-06); append-only in the database' },
      approval: 'PRESERVE',
      specRefs: ['RET-06'],
    }),
    preserve({
      id: 'SUB-RET',
      dataClass: DataClass.SUBSCRIPTION_BILLING,
      name: 'Doctor payments and subscription history',
      fileCategories: [],
      access: { patient: '—', doctor: 'own billing history' },
      deletion: { kind: 'PRESERVE', note: 'Financial records; append-only in the database' },
      approval: 'PRESERVE',
      specRefs: ['Phase 10'],
    }),
    {
      id: AUDIT_POLICY_ID,
      version: 1,
      dataClass: DataClass.AUDIT_LOG,
      name: 'Audit log',
      fileCategories: [],
      access: { patient: '—', doctor: '—' },
      deletion: {
        kind: 'PRUNE_RECORDS',
        afterDays: s.auditRetentionDays,
        note: 'Entries older than this are removed daily, except those about a record under an active legal hold. Floor 365 days (DPDP Rules 2025 r.8(3)); default 3 years (limitation period).',
      },
      approval: 'DELEGATED',
      deletionEnabled: true,
      disabledReason: null,
      specRefs: ['NFR-07', 'OI-04', 'RET-11', 'DPDP Rules 2025 r.8(3)', 'CERT-In Directions 2022 (180 days)', 'Limitation Act 1963'],
    },
    preserve({
      id: 'RPT-01',
      dataClass: DataClass.MONTHLY_REPORT_ARCHIVE,
      name: 'Monthly ZIP archives (Phase 14)',
      fileCategories: [FileCategory.MONTHLY_REPORT_ARCHIVE],
      access: { patient: '—', doctor: 'own archives (authenticated download, audited); the owner: all' },
      deletion: { kind: 'PENDING', question: 'How long monthly ZIPs are kept is not specified (SRS §19 open question) — kept; no automatic deletion' },
      approval: 'PENDING_CLIENT',
      specRefs: ['RET-07', 'RET-08', 'RET-09', 'SRS §19 open questions'],
    }),
    preserve({
      id: 'BKP-01',
      dataClass: DataClass.BACKUPS,
      name: 'Backups (infrastructure)',
      fileCategories: [],
      access: { patient: '—', doctor: '—' },
      deletion: {
        kind: 'NOT_AUTOMATIC',
        note: 'Infrastructure policy: encrypted backups in India, rolling 30 days. Deleted files leave backups within 30 days. After any restore, run retention.scan before reopening.',
      },
      approval: 'DELEGATED',
      specRefs: ['RET-11', 'OI-04', 'client delegation 2026-12-05'],
    }),
  ];
}

/** Startup validation: a destructive policy must be SRS-confirmed and consistent with the access windows. */
export function validatePolicies(policies: RetentionPolicy[], s: PolicySettings): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  for (const p of policies) {
    if (ids.has(p.id)) issues.push(`Duplicate policy id ${p.id}`);
    ids.add(p.id);
    if (p.deletionEnabled && p.deletion.kind !== 'DELETE_FILE' && p.deletion.kind !== 'PRUNE_RECORDS') issues.push(`${p.id}: only DELETE_FILE / PRUNE_RECORDS policies can be enabled`);
    if (p.deletionEnabled && !DESTRUCTIVE_APPROVALS.includes(p.approval)) issues.push(`${p.id}: cannot enable a policy that is not approved`);
    if (p.deletion.kind === 'PRUNE_RECORDS' && p.deletion.afterDays < 365) issues.push(`${p.id}: records must be kept at least 365 days (DPDP Rules 2025)`);
    if (p.deletion.kind === 'DELETE_FILE' && p.fileCategories.length === 0) issues.push(`${p.id}: a file policy needs categories`);
  }
  const media = policies.find((p) => p.id === MEDIA_POLICY_ID);
  if (media?.deletion.kind === 'DELETE_FILE' && media.deletion.afterDays < s.doctorAfterClosureDays) {
    issues.push(`${MEDIA_POLICY_ID}: media would be deleted before the doctor's access window ends`);
  }
  const docs = policies.find((p) => p.id === DOCTOR_DOCUMENT_POLICY_ID);
  if (docs?.deletion.kind === 'DELETE_FILE' && docs.deletion.afterDays < s.patientGeneratedDays) {
    issues.push(`${DOCTOR_DOCUMENT_POLICY_ID}: documents would be deleted before the patient's access window ends`);
  }
  const claimed = policies.flatMap((p) => p.fileCategories);
  if (new Set(claimed).size !== claimed.length) issues.push('A file category is covered by more than one policy');
  return issues;
}
