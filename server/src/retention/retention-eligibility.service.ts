import { Injectable } from '@nestjs/common';
import { ConsultationStatus, DocumentSource, MonthlyReportStatus, StoredFileStatus } from '@prisma/client';
import { zonedParts } from '../jobs/schedule-time';
import { PrismaService, PrismaTx } from '../prisma/prisma.service';
import { LegalHoldService } from './legal-hold.service';
import { RetentionPolicyService } from './retention-policy.service';
import { deletionDueAt } from './retention-policies';

export type EligibilityReason =
  | 'ELIGIBLE'
  | 'POLICY_UNKNOWN'
  | 'POLICY_NOT_DESTRUCTIVE'
  | 'POLICY_DISABLED'
  | 'FILE_NOT_FOUND'
  | 'ALREADY_DELETED'
  | 'DELETION_IN_PROGRESS'
  | 'CATEGORY_NOT_COVERED'
  | 'PROTECTED_LIBRARY_DOCUMENT'
  | 'PROTECTED_REFERENCE'
  | 'NO_CONSULTATION_REFERENCE'
  | 'NOT_DOCTOR_GENERATED'
  | 'AWAITING_MONTHLY_REPORT'
  | 'CONSULTATION_OPEN'
  | 'MISSING_REFERENCE_EVENT'
  | 'NOT_YET_DUE'
  | 'LEGAL_HOLD';

export interface EligibilityContext {
  consultationIds: string[];
  patientIds: string[];
  doctorIds: string[];
}

export interface Eligibility {
  eligible: boolean;
  reason: EligibilityReason;
  /** When the file became / becomes deletable (null when no deadline applies). */
  eligibleAt: Date | null;
  context: EligibilityContext;
  holdIds: string[];
}

const CLOSED: ConsultationStatus[] = [ConsultationStatus.CLOSED_DOCTOR, ConsultationStatus.CLOSED_NO_ACTION, ConsultationStatus.CLOSED_AUTO];
const none: EligibilityContext = { consultationIds: [], patientIds: [], doctorIds: [] };
const CONSULTATION = { id: true, status: true, closedAt: true, patientId: true, doctorId: true } as const;
type Ref = { id: string; status: ConsultationStatus; closedAt: Date | null; patientId: string; doctorId: string };
const latest = (dates: Date[]) => new Date(Math.max(...dates.map((d) => d.getTime())));
const uniq = (xs: string[]) => [...new Set(xs)];
const contextOf = (cs: Ref[], patients: string[] = []): EligibilityContext => ({
  consultationIds: uniq(cs.map((c) => c.id)),
  patientIds: uniq([...cs.map((c) => c.patientId), ...patients]),
  doctorIds: uniq(cs.map((c) => c.doctorId)),
});

/**
 * The one place that decides whether a stored file may be deleted under a policy, from the database state alone
 * (never from a job payload). Run inside the deletion transaction (file row locked) so nothing changes under it.
 * Order matters only for the reported reason; every check must pass.
 */
@Injectable()
export class RetentionEligibilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: RetentionPolicyService,
    private readonly holds: LegalHoldService,
  ) {}

  async evaluate(fileId: string, policyId: string, now = new Date(), db: PrismaService | PrismaTx = this.prisma, opts: { ignoreEnabled?: boolean } = {}): Promise<Eligibility> {
    const no = (reason: EligibilityReason, eligibleAt: Date | null = null, context = none, holdIds: string[] = []): Eligibility => ({ eligible: false, reason, eligibleAt, context, holdIds });

    const policy = this.policies.find(policyId);
    if (!policy) return no('POLICY_UNKNOWN');
    if (policy.deletion.kind !== 'DELETE_FILE') return no('POLICY_NOT_DESTRUCTIVE');
    if (!policy.deletionEnabled && !opts.ignoreEnabled) return no('POLICY_DISABLED');

    const file = await db.storedFile.findUnique({
      where: { id: fileId },
      include: {
        consultationDocuments: { select: { consultation: { select: CONSULTATION } } },
        documentVersion: {
          select: {
            id: true,
            document: {
              select: { id: true, source: true, patientId: true, consultation: { select: CONSULTATION }, versions: { select: { createdAt: true }, orderBy: { createdAt: 'desc' }, take: 1 } },
            },
          },
        },
        photoOf: { select: { id: true } },
        signatureOf: { select: { id: true } },
      },
    });
    if (!file) return no('FILE_NOT_FOUND');
    if (file.status === StoredFileStatus.DELETED) return no('ALREADY_DELETED');
    if (file.status === StoredFileStatus.PENDING_DELETION) return no('DELETION_IN_PROGRESS');
    if (!policy.fileCategories.includes(file.category)) return no('CATEGORY_NOT_COVERED');
    if (file.photoOf || file.signatureOf) return no('PROTECTED_REFERENCE');

    const { doctorAfterClosureDays, timeZone } = this.policies.settingsView;
    const shared = file.consultationDocuments.map((d) => d.consultation);
    let consultations: Ref[];
    let eligibleAt: Date;
    const extraPatients: string[] = [];

    if (policy.deletion.referenceEvent === 'CONSULTATION_CLOSED') {
      // RET-03 media. Same physical file as the patient's own library copy (shared, not copied): never deleted here.
      if (file.documentVersion) return no('PROTECTED_LIBRARY_DOCUMENT');
      consultations = shared;
      if (consultations.length === 0) return no('NO_CONSULTATION_REFERENCE');
      const blocked = this.closedCheck(consultations);
      if (blocked) return no(blocked, null, contextOf(consultations));
      eligibleAt = latest(consultations.map((c) => deletionDueAt(c.closedAt!, policy.deletion.kind === 'DELETE_FILE' ? policy.deletion.afterDays : 0, timeZone)));
    } else {
      // RET-04 doctor-generated: patient window from generation (latest version), and never before every consultation
      // involved (its own, plus any it was shared into) is closed and past the doctor's window.
      const doc = file.documentVersion?.document;
      if (!doc || doc.source !== DocumentSource.DOCTOR_GENERATED || !doc.consultation) return no('NOT_DOCTOR_GENERATED');
      consultations = [doc.consultation, ...shared];
      extraPatients.push(doc.patientId);
      const blocked = this.closedCheck(consultations);
      if (blocked) return no(blocked, null, contextOf(consultations, extraPatients));
      const generatedAt = doc.versions[0]?.createdAt;
      if (!generatedAt) return no('MISSING_REFERENCE_EVENT', null, contextOf(consultations, extraPatients));
      eligibleAt = latest([
        deletionDueAt(generatedAt, policy.deletion.kind === 'DELETE_FILE' ? policy.deletion.afterDays : 0, timeZone),
        ...consultations.map((c) => deletionDueAt(c.closedAt!, doctorAfterClosureDays, timeZone)),
      ]);
    }
    const context = contextOf(consultations, extraPatients);
    if (now < eligibleAt) return no('NOT_YET_DUE', eligibleAt, context);
    // SRS §18/§19: doctor-generated documents must survive until the monthly ZIP of their closure month has them.
    if (policy.deletion.referenceEvent === 'DOCUMENT_GENERATED' && this.policies.settingsView.monthlyReportsEnabled) {
      for (const c of consultations) {
        const p = zonedParts(c.closedAt!, this.policies.settingsView.reportTimeZone);
        const period = `${p.year}-${String(p.month).padStart(2, '0')}`;
        const done = await db.monthlyReport.findFirst({ where: { doctorId: c.doctorId, period, status: MonthlyReportStatus.GENERATED }, select: { id: true } });
        if (!done) return no('AWAITING_MONTHLY_REPORT', eligibleAt, context);
      }
    }

    const holds = await this.holds.activeFor(db, { fileIds: [file.id], ...context });
    if (holds.length) return no('LEGAL_HOLD', eligibleAt, context, holds.map((h) => h.id));
    return { eligible: true, reason: 'ELIGIBLE', eligibleAt, context, holdIds: [] };
  }

  /** Every consultation using the file must be closed, with a closure time. */
  private closedCheck(cs: Ref[]): EligibilityReason | null {
    if (cs.some((c) => !CLOSED.includes(c.status))) return 'CONSULTATION_OPEN';
    if (cs.some((c) => !c.closedAt)) return 'MISSING_REFERENCE_EVENT';
    return null;
  }
}
