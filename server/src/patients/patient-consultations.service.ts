import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Consultation, ConsultationStatus, Doctor, FamilyMember, Prisma, StoredFile, UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import { CLOSED_STATUSES, OPEN_STATUSES } from '../consultations/consultation-lifecycle.service';
import { ConsultationQueriesService } from '../consultations/consultation-queries.service';
import type { RequestContext } from '../auth/auth.types';
import { doctorDisplayName } from '../doctors/doctor.presenter';
import { DoctorFilesService } from '../doctors/doctor-files.service';
import { PrismaService } from '../prisma/prisma.service';
import { CURRENTLY_UNAVAILABLE, isAcceptingNewConsultations } from '../referrals/doctor-availability';
import { InvitationsService } from '../referrals/invitations.service';
import { ReferralsService } from '../referrals/referrals.service';

type ConsultationWithRelations = Consultation & {
  doctor: Doctor & { photoFile: StoredFile | null };
  familyMember: FamilyMember | null;
};

const INCLUDE = { doctor: { include: { photoFile: true } }, familyMember: true } as const;

export interface PatientConsultationView {
  id: string;
  /** Patient-facing consultation ID — assigned when payment is verified (Phase 6); null until then. */
  consultationId: string | null;
  status: ConsultationStatus;
  person: { type: 'SELF' | 'FAMILY_MEMBER'; familyMemberId: string | null; name: string | null };
  /** Only the doctor's name, department and photo — never the full profile (PRO-04, PRO-05). */
  doctor: { displayName: string; department: string; hasPhoto: boolean };
  consultAgainOf: string | null;
  canConsultAgain: boolean;
  createdAt: string;
  activatedAt: string | null;
  closedAt: string | null;
}

const notFound = () => new NotFoundException({ code: 'CONSULTATION_NOT_FOUND', message: 'Consultation not found.' });
const unavailable = () =>
  new ConflictException({ code: 'DOCTOR_UNAVAILABLE', message: CURRENTLY_UNAVAILABLE });

/**
 * The patient side of consultations: start one from a referral, list history, Consult Again (REF-04, PRO-03,
 * PRO-04, PRO-06, BR-05). A new consultation is created NOT_ACTIVATED; it becomes ACTIVE only after verified
 * payment (Phase 6). Every consultation records the patient who started it, also when it is for a family member.
 */
@Injectable()
export class PatientConsultationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly referrals: ReferralsService,
    private readonly audit: AuditService,
    private readonly doctorFiles: DoctorFilesService,
    private readonly invitations: InvitationsService,
    private readonly queries: ConsultationQueriesService,
  ) {}

  /** Start a new consultation with the doctor behind a referral code, for the patient or one of their family members. */
  async start(
    patientId: string,
    input: { invitationCode?: string; referralCode?: string; familyMemberId?: string },
    ctx: RequestContext,
  ): Promise<PatientConsultationView & { reused: boolean }> {
    if (!!input.invitationCode === !!input.referralCode) {
      throw new BadRequestException({
        message: 'Validation failed',
        details: [{ field: 'invitationCode', errors: ['provide exactly one of invitationCode or referralCode'] }],
      });
    }
    return this.prisma.$transaction(async (tx) => {
      let doctor: Pick<Doctor, 'id' | 'deletedAt' | 'serviceStatus'>;
      let referralId: string;
      if (input.invitationCode) {
        const inv = await this.invitations.resolve(input.invitationCode, tx);
        // An invitation belongs to one patient: it cannot be used from anyone else's account.
        const me = await tx.patient.findUniqueOrThrow({ where: { id: patientId }, select: { mobile: true } });
        if (inv.patientMobile !== me.mobile) {
          throw new NotFoundException({ code: 'INVITATION_NOT_FOUND', message: 'This invitation is not for your account.' });
        }
        doctor = inv.doctor;
        referralId = inv.referralId;
      } else {
        const referral = await this.referrals.resolve(input.referralCode!, tx);
        doctor = referral.doctor;
        referralId = referral.id;
      }
      return this.createOrReuse(tx, patientId, {
        doctor,
        familyMemberId: input.familyMemberId ?? null,
        referralId,
        consultAgainOfId: null,
        ctx,
      });
    });
  }

  /**
   * Consult Again (PRO-06): a brand-new consultation with the same doctor for the same person. The earlier
   * consultation is only read, never modified. A new ₹101 payment is required (Phase 6).
   */
  async consultAgain(
    patientId: string,
    consultationId: string,
    ctx: RequestContext,
  ): Promise<PatientConsultationView & { reused: boolean }> {
    return this.prisma.$transaction(async (tx) => {
      const previous = await tx.consultation.findFirst({
        where: { id: consultationId, patientId },
        include: { doctor: true },
      });
      if (!previous) throw notFound();
      if (previous.status === ConsultationStatus.NOT_ACTIVATED) {
        throw new ConflictException({
          code: 'CONSULTATION_NOT_STARTED',
          message: 'This consultation has not started yet — complete its payment instead.',
        });
      }
      // Keep the link to the doctor's referral if they still have an active one; the doctor is fixed either way.
      const activeReferral = await tx.doctorReferral.findFirst({
        where: { doctorId: previous.doctorId, active: true },
        select: { id: true },
      });
      return this.createOrReuse(tx, patientId, {
        doctor: previous.doctor,
        familyMemberId: previous.familyMemberId,
        referralId: activeReferral?.id ?? previous.referralId,
        consultAgainOfId: previous.id,
        ctx,
      });
    });
  }

  async list(
    patientId: string,
    opts: { familyMemberId?: string; self?: boolean; state?: 'pending' | 'active' | 'closed'; page: number; pageSize: number },
  ): Promise<{ items: PatientConsultationView[]; page: number; pageSize: number; total: number }> {
    const where: Prisma.ConsultationWhereInput = {
      patientId,
      ...(opts.familyMemberId ? { familyMemberId: opts.familyMemberId } : {}),
      ...(opts.self ? { familyMemberId: null } : {}),
      ...(opts.state === 'pending' ? { status: ConsultationStatus.NOT_ACTIVATED } : {}),
      ...(opts.state === 'active' ? { status: { in: [...OPEN_STATUSES] } } : {}),
      ...(opts.state === 'closed' ? { status: { in: [...CLOSED_STATUSES] } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.consultation.findMany({
        where,
        include: INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (opts.page - 1) * opts.pageSize,
        take: opts.pageSize,
      }),
      this.prisma.consultation.count({ where }),
    ]);
    return { items: rows.map(toView), page: opts.page, pageSize: opts.pageSize, total };
  }

  /** Summary + lifecycle detail: submission, test requests, documents, payment and closure (Phase 7). */
  async get(patientId: string, id: string) {
    const row = await this.prisma.consultation.findFirst({ where: { id, patientId }, include: INCLUDE });
    if (!row) throw notFound();
    const detail = await this.queries.patientDetail(patientId, id);
    return { ...toView(row), ...detail };
  }

  /** The doctor's photo for a consultation in the patient's own history (PRO-04). */
  async doctorPhoto(patientId: string, consultationId: string) {
    const row = await this.prisma.consultation.findFirst({ where: { id: consultationId, patientId }, select: { doctorId: true } });
    if (!row) throw notFound();
    return this.doctorFiles.open(row.doctorId, 'photo');
  }

  private async createOrReuse(
    tx: Prisma.TransactionClient,
    patientId: string,
    args: {
      doctor: Pick<Doctor, 'id' | 'deletedAt' | 'serviceStatus'>;
      familyMemberId: string | null;
      referralId: string | null;
      consultAgainOfId: string | null;
      ctx: RequestContext;
    },
  ): Promise<PatientConsultationView & { reused: boolean }> {
    // Paused / deleted doctor → "Currently Unavailable" (REF-05). Checked now, never cached.
    if (!isAcceptingNewConsultations(args.doctor)) throw unavailable();

    // Serialise starts per patient (double taps, two tabs) so duplicates cannot be created (BR-10).
    await tx.$queryRaw`SELECT id FROM patients WHERE id = ${patientId}::uuid FOR UPDATE`;

    if (args.familyMemberId) {
      // Ownership: the family member must belong to this patient and still be on their list.
      const member = await tx.familyMember.findFirst({
        where: { id: args.familyMemberId, patientId, deletedAt: null },
        select: { id: true },
      });
      if (!member) throw new NotFoundException({ code: 'FAMILY_MEMBER_NOT_FOUND', message: 'Family member not found.' });
    }

    // An unpaid consultation for the same doctor and person is reused instead of creating another one.
    const pending = await tx.consultation.findFirst({
      where: {
        patientId,
        doctorId: args.doctor.id,
        familyMemberId: args.familyMemberId,
        status: ConsultationStatus.NOT_ACTIVATED,
      },
      include: INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    if (pending) return { ...toView(pending), reused: true };

    const created = await tx.consultation.create({
      data: {
        patientId,
        doctorId: args.doctor.id,
        familyMemberId: args.familyMemberId,
        referralId: args.referralId,
        consultAgainOfId: args.consultAgainOfId,
      },
      include: INCLUDE,
    });
    await this.audit.record(
      {
        action: args.consultAgainOfId ? AuditAction.CONSULT_AGAIN_STARTED : AuditAction.CONSULTATION_STARTED,
        actorRole: UserRole.PATIENT,
        actorId: patientId,
        targetType: 'Consultation',
        targetId: created.id,
        metadata: {
          doctorId: args.doctor.id,
          familyMemberId: args.familyMemberId,
          referralId: args.referralId,
          consultAgainOfId: args.consultAgainOfId,
        },
        ipAddress: args.ctx.ipAddress,
      },
      tx,
    );
    return { ...toView(created), reused: false };
  }
}

function toView(c: ConsultationWithRelations): PatientConsultationView {
  return {
    id: c.id,
    consultationId: c.publicId,
    status: c.status,
    person: c.familyMember
      ? { type: 'FAMILY_MEMBER', familyMemberId: c.familyMember.id, name: c.familyMember.name }
      : { type: 'SELF', familyMemberId: null, name: null },
    doctor: {
      displayName: doctorDisplayName(c.doctor.name),
      department: c.doctor.department,
      hasPhoto: !!c.doctor.photoFile,
    },
    consultAgainOf: c.consultAgainOfId,
    canConsultAgain:
      c.status !== ConsultationStatus.NOT_ACTIVATED && isAcceptingNewConsultations(c.doctor) &&
      !(c.familyMember && c.familyMember.deletedAt),
    createdAt: c.createdAt.toISOString(),
    activatedAt: c.activatedAt ? c.activatedAt.toISOString() : null,
    closedAt: c.closedAt ? c.closedAt.toISOString() : null,
  };
}
