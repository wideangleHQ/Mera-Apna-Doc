import { Injectable } from '@nestjs/common';
import { ConsultationStatus, Prisma, TestRequestStatus } from '@prisma/client';
import { evaluateDocumentAccess } from '../documents/document-access.policy';
import { PrismaService } from '../prisma/prisma.service';
import { CLOSED_STATUSES, OPEN_STATUSES, isClosed } from './consultation-lifecycle.service';
import {
  ConsultationWorkflowService,
  DOCTOR_VISIBLE_DOCUMENT,
  documentView,
  testRequestView,
} from './consultation-workflow.service';

export type DoctorListState = 'open' | 'active' | 'awaiting_results' | 'closed';

const DOC_INCLUDE = {
  storedFile: true,
  libraryVersion: { select: { versionNo: true, document: { select: { id: true, category: true, title: true } } } },
} satisfies Prisma.ConsultationDocumentInclude;

const TEST_REQUESTS_INCLUDE = (docFilter?: Prisma.ConsultationDocumentWhereInput) =>
  ({
    orderBy: { createdAt: 'asc' },
    include: {
      items: { orderBy: { position: 'asc' } },
      documents: { where: docFilter, orderBy: { createdAt: 'asc' }, include: DOC_INCLUDE },
    },
  }) satisfies Prisma.Consultation$testRequestsArgs;

/** Timeline data keys safe to show; anything else (e.g. payment references to the doctor) is dropped. */
const TIMELINE_KEYS_DOCTOR = ['testRequestId', 'documentId', 'kind', 'itemCount', 'fileCount', 'cancelledTestRequests', 'versionNo'];
const TIMELINE_KEYS_PATIENT = [...TIMELINE_KEYS_DOCTOR, 'paymentReference'];

function ageFrom(dob: Date | null, now = new Date()): number | null {
  if (!dob) return null;
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const m = now.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) age--;
  return age;
}

function closureView(c: { status: ConsultationStatus; closedAt: Date | null; closureReason: string | null; closedByRole: string | null }) {
  if (!isClosed(c.status)) return null;
  return {
    type: c.status,
    closedAt: c.closedAt?.toISOString() ?? null,
    reason: c.closureReason,
    closedBy: c.closedByRole,
  };
}

/** Read models for the consultation screens (patient detail, doctor dashboard and detail, timelines). */
@Injectable()
export class ConsultationQueriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workflow: ConsultationWorkflowService,
  ) {}

  /** Lifecycle part of the patient's consultation detail (merged into GET /patients/me/consultations/:id). */
  async patientDetail(patientId: string, consultationId: string) {
    const c = await this.prisma.consultation.findFirst({
      where: { id: consultationId, patientId },
      include: {
        testRequests: TEST_REQUESTS_INCLUDE(),
        documents: { where: { testRequestId: null }, orderBy: { createdAt: 'asc' }, include: DOC_INCLUDE },
        ledgerEntry: true,
        prescription: { select: { currentVersion: true } },
      },
    });
    if (!c) return null;
    const doctorActed = c.testRequests.length > 0;
    const inProgress = OPEN_STATUSES.includes(c.status);
    return {
      submission: { problem: c.problem, symptoms: c.symptoms, submittedAt: c.submittedAt?.toISOString() ?? null },
      testRequests: c.testRequests.map(testRequestView),
      documents: c.documents.map(documentView),
      payment: c.ledgerEntry
        ? { status: 'PAID' as const, amountPaise: c.ledgerEntry.amountPaise, currency: c.ledgerEntry.currency, paidAt: c.ledgerEntry.paidAt.toISOString() }
        : { status: 'UNPAID' as const, amountPaise: null, currency: null, paidAt: null },
      closure: closureView(c),
      prescription: { currentVersion: c.prescription?.currentVersion ?? 0 },
      actions: {
        canEditSubmission: (c.status === ConsultationStatus.ACTIVE && !doctorActed) || c.status === ConsultationStatus.NOT_ACTIVATED,
        canUploadDocuments: inProgress || c.status === ConsultationStatus.NOT_ACTIVATED,
        canPay: c.status === ConsultationStatus.NOT_ACTIVATED,
        filesAvailable: !isClosed(c.status),
      },
    };
  }

  async timelineForPatient(patientId: string, consultationId: string) {
    await this.workflow.ownedByPatient(patientId, consultationId);
    return this.timeline(consultationId, TIMELINE_KEYS_PATIENT);
  }

  async timelineForDoctor(doctorId: string, consultationId: string) {
    await this.workflow.ownedByDoctor(doctorId, consultationId);
    return this.timeline(consultationId, TIMELINE_KEYS_DOCTOR);
  }

  async testRequestsForPatient(patientId: string, consultationId: string) {
    await this.workflow.ownedByPatient(patientId, consultationId);
    const rows = await this.prisma.testRequest.findMany({ where: { consultationId }, ...TEST_REQUESTS_INCLUDE() });
    return rows.map(testRequestView);
  }

  // ---------- doctor ----------

  private doctorWhere(doctorId: string, state: DoctorListState | undefined): Prisma.ConsultationWhereInput {
    const visibleClosed: Prisma.ConsultationWhereInput = {
      status: { in: [...CLOSED_STATUSES] },
      closedAt: { gte: this.workflow.doctorVisibleSince() },
    };
    switch (state) {
      case 'active':
        return { doctorId, status: ConsultationStatus.ACTIVE };
      case 'awaiting_results':
        return { doctorId, status: ConsultationStatus.AWAITING_RESULTS };
      case 'closed':
        return { doctorId, ...visibleClosed };
      case 'open':
        return { doctorId, status: { in: [...OPEN_STATUSES] } };
      default:
        return { doctorId, OR: [{ status: { in: [...OPEN_STATUSES] } }, visibleClosed] };
    }
  }

  /** Dashboard counters. needsReview = submitted results waiting for the doctor. */
  async doctorSummary(doctorId: string) {
    const [active, awaiting, closed, needsReview] = await Promise.all([
      this.prisma.consultation.count({ where: this.doctorWhere(doctorId, 'active') }),
      this.prisma.consultation.count({ where: this.doctorWhere(doctorId, 'awaiting_results') }),
      this.prisma.consultation.count({ where: this.doctorWhere(doctorId, 'closed') }),
      this.prisma.consultation.count({
        where: {
          doctorId,
          status: { in: [...OPEN_STATUSES] },
          testRequests: { some: { status: TestRequestStatus.RESULTS_SUBMITTED } },
        },
      }),
    ]);
    return { active, awaitingResults: awaiting, recentlyClosed: closed, needsReview };
  }

  /** Name or mobile search inside the doctor's own visible consultations only (the doctorId filter is never optional). */
  private searchWhere(q: string | undefined): Prisma.ConsultationWhereInput {
    if (!q) return {};
    const digits = q.replace(/\D/g, '');
    const or: Prisma.ConsultationWhereInput[] = [
      { patient: { name: { contains: q, mode: 'insensitive' } } },
      { familyMember: { name: { contains: q, mode: 'insensitive' } } },
    ];
    if (digits.length >= 3) or.push({ patient: { mobile: { contains: digits } } });
    return { OR: or };
  }

  async doctorList(doctorId: string, opts: { state?: DoctorListState; q?: string; sort?: 'newest' | 'oldest'; page: number; pageSize: number }) {
    const where: Prisma.ConsultationWhereInput = { AND: [this.doctorWhere(doctorId, opts.state), this.searchWhere(opts.q)] };
    const [rows, total] = await Promise.all([
      this.prisma.consultation.findMany({
        where,
        include: {
          patient: { select: { name: true, mobile: true } },
          familyMember: true,
          testRequests: { select: { status: true } },
        },
        orderBy: [{ createdAt: opts.sort === 'oldest' ? 'asc' : 'desc' }, { id: 'asc' }],
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
      }),
      this.prisma.consultation.count({ where }),
    ]);
    return {
      items: rows.map((c) => ({
        id: c.id,
        consultationId: c.publicId,
        status: c.status,
        person: personView(c),
        // The doctor's own patient (the query is always scoped to them): the Phase 2 screens show the number.
        patientMobile: c.patient.mobile,
        problemSummary: c.problem ? c.problem.slice(0, 140) : null,
        submitted: !!c.submittedAt,
        resultsToReview: c.testRequests.filter((t) => t.status === TestRequestStatus.RESULTS_SUBMITTED).length,
        openTestRequests: c.testRequests.filter((t) => t.status === TestRequestStatus.REQUESTED).length,
        activatedAt: c.activatedAt?.toISOString() ?? null,
        updatedAt: c.updatedAt.toISOString(),
        closedAt: c.closedAt?.toISOString() ?? null,
      })),
      page: opts.page,
      pageSize: opts.pageSize,
      total,
    };
  }

  async doctorDetail(doctorId: string, consultationId: string) {
    await this.workflow.ownedByDoctor(doctorId, consultationId);
    const c = await this.prisma.consultation.findUniqueOrThrow({
      where: { id: consultationId },
      include: {
        patient: { select: { name: true } },
        familyMember: true,
        testRequests: TEST_REQUESTS_INCLUDE(DOCTOR_VISIBLE_DOCUMENT),
        documents: { where: { testRequestId: null, ...DOCTOR_VISIBLE_DOCUMENT }, orderBy: { createdAt: 'asc' }, include: DOC_INCLUDE },
        prescription: { select: { currentVersion: true, draftRevision: true, draft: true } },
      },
    });
    const inProgress = OPEN_STATUSES.includes(c.status);
    return {
      id: c.id,
      consultationId: c.publicId,
      status: c.status,
      person: personView(c),
      consultAgainOf: c.consultAgainOfId,
      submission: { problem: c.problem, symptoms: c.symptoms, submittedAt: c.submittedAt?.toISOString() ?? null },
      testRequests: c.testRequests.map(testRequestView),
      documents: c.documents.map(documentView),
      activatedAt: c.activatedAt?.toISOString() ?? null,
      closure: closureView(c),
      prescription: { currentVersion: c.prescription?.currentVersion ?? 0, hasDraft: !!c.prescription?.draft },
      actions: {
        canPrescribe: inProgress,
        canRequestTests: inProgress,
        canClose: inProgress,
        canReview: inProgress && c.testRequests.some((t) => t.status === TestRequestStatus.RESULTS_SUBMITTED),
      },
    };
  }

  /**
   * Every document of the consultation the doctor may see, with when their access ends (backend-computed).
   * Only documents attached to THIS consultation — never the patient's wider library.
   */
  async doctorDocuments(doctorId: string, consultationId: string) {
    const c = await this.workflow.ownedByDoctor(doctorId, consultationId);
    const decision = evaluateDocumentAccess('CONSULTATION_UPLOAD', 'DOCTOR', c, this.workflow.accessWindows);
    const docs = await this.prisma.consultationDocument.findMany({
      where: { consultationId, ...DOCTOR_VISIBLE_DOCUMENT },
      orderBy: { createdAt: 'asc' },
      include: DOC_INCLUDE,
    });
    return { accessExpiresAt: decision.expiresAt?.toISOString() ?? null, items: docs.map(documentView) };
  }

  private async timeline(consultationId: string, allowedKeys: string[]) {
    const events = await this.prisma.consultationEvent.findMany({ where: { consultationId }, orderBy: { id: 'asc' } });
    return events.map((e) => {
      const raw = (e.data && typeof e.data === 'object' && !Array.isArray(e.data) ? e.data : {}) as Record<string, unknown>;
      const data = Object.fromEntries(Object.entries(raw).filter(([k]) => allowedKeys.includes(k)));
      return {
        type: e.type,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        actor: e.actorRole,
        reason: e.reason,
        data,
        at: e.createdAt.toISOString(),
      };
    });
  }
}

/** Who the consultation is for. The doctor sees name, relationship, gender and age — never contact details. */
function personView(c: {
  patientAge: number | null;
  patientGender: string | null;
  patient: { name: string | null };
  familyMember: { name: string; relationship: string; gender: string | null; dateOfBirth: Date | null } | null;
}) {
  return c.familyMember
    ? {
        type: 'FAMILY_MEMBER' as const,
        name: c.familyMember.name,
        relationship: c.familyMember.relationship,
        gender: c.patientGender ?? c.familyMember.gender,
        age: c.patientAge ?? ageFrom(c.familyMember.dateOfBirth),
        bookedBy: c.patient.name,
      }
    : { type: 'SELF' as const, name: c.patient.name, relationship: null, gender: c.patientGender, age: c.patientAge, bookedBy: null };
}
