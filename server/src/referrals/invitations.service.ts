import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Doctor, DoctorReferral, PatientInvitation, Prisma, StoredFile, UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { RequestContext } from '../auth/auth.types';
import type { Env } from '../config/env';
import { doctorDisplayName } from '../doctors/doctor.presenter';
import { PrismaService } from '../prisma/prisma.service';
import { CURRENTLY_UNAVAILABLE, isAcceptingNewConsultations } from './doctor-availability';
import { DEFAULT_LANGUAGE, describeLanguages } from './languages';
import { generateReferralCode, normaliseReferralCode } from './referral-code';
import { derivePasscode } from './referral-passcode';

export interface DoctorInvitationView {
  id: string;
  code: string;
  patientName: string;
  mobile: string;
  /** First 3 letters of the patient's name + last 4 digits of the patient's mobile. Filled in from the link. */
  passcode: string;
  /** Opens the patient app with the invitation code and passcode filled in; the patient types only their mobile. */
  link: string;
  shareText: string;
  /** Opens WhatsApp addressed to the patient's number with the message filled in (manual sending, no API). */
  whatsappShareUrl: string;
  status: 'ACTIVE' | 'REVOKED';
  firstUsedAt: string | null;
  createdAt: string;
}

/** What anyone opening the link sees. Never the mobile number or the doctor's full profile. */
export interface PublicInvitationView {
  code: string;
  patientFirstName: string;
  doctor: { displayName: string; department: string; hasPhoto: boolean };
  languages: { code: string; name: string }[];
  acceptingNewConsultations: boolean;
  unavailableMessage: string | null;
}

export type ResolvedInvitation = PatientInvitation & {
  doctor: Doctor & { photoFile: StoredFile | null };
  referral: DoctorReferral;
};

const notFound = () =>
  new NotFoundException({
    code: 'INVITATION_NOT_FOUND',
    message: 'This invitation link is not valid. Please ask your doctor to send a new one.',
  });

/**
 * Personal patient invitations (client's rule): the doctor enters a patient's name and mobile number and gets a
 * link for that patient. Sending a new invitation to the same number replaces the previous one.
 */
@Injectable()
export class InvitationsService {
  private readonly appUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    config: ConfigService<Env, true>,
  ) {
    this.appUrl = config.get('PATIENT_APP_URL', { infer: true });
  }

  async create(
    doctorId: string,
    input: { patientName: string; mobile: string },
    ctx: RequestContext,
  ): Promise<DoctorInvitationView> {
    for (let attempt = 0; ; attempt++) {
      try {
        const invitation = await this.prisma.$transaction(async (tx) => {
          const doctor = await tx.doctor.findFirst({ where: { id: doctorId, deletedAt: null } });
          if (!doctor) throw new NotFoundException('Doctor not found');
          const referral = await this.ensureReferral(tx, doctorId);
          // One live invitation per doctor + number: a new one replaces the old (e.g. name corrected).
          await tx.patientInvitation.updateMany({
            where: { doctorId, patientMobile: input.mobile, revokedAt: null },
            data: { revokedAt: new Date() },
          });
          const created = await tx.patientInvitation.create({
            data: {
              code: generateReferralCode(),
              doctorId,
              referralId: referral.id,
              patientName: input.patientName,
              patientMobile: input.mobile,
            },
            include: { doctor: true },
          });
          await this.audit.record(
            {
              action: AuditAction.PATIENT_INVITATION_CREATED,
              actorRole: UserRole.DOCTOR,
              actorId: doctorId,
              targetType: 'PatientInvitation',
              targetId: created.id,
              ipAddress: ctx.ipAddress,
            },
            tx,
          );
          return created;
        });
        return this.toDoctorView(invitation, invitation.doctor);
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002' && attempt < 3) continue;
        throw err;
      }
    }
  }

  async list(doctorId: string): Promise<DoctorInvitationView[]> {
    const rows = await this.prisma.patientInvitation.findMany({
      where: { doctorId },
      include: { doctor: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((r) => this.toDoctorView(r, r.doctor));
  }

  async revoke(doctorId: string, id: string, ctx: RequestContext): Promise<void> {
    const { count } = await this.prisma.patientInvitation.updateMany({
      where: { id, doctorId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count !== 1) throw notFound();
    await this.audit.recordSafely({
      action: AuditAction.PATIENT_INVITATION_REVOKED,
      actorRole: UserRole.DOCTOR,
      actorId: doctorId,
      targetType: 'PatientInvitation',
      targetId: id,
      ipAddress: ctx.ipAddress,
    });
  }

  async resolvePublic(rawCode: string): Promise<PublicInvitationView> {
    const inv = await this.resolve(rawCode);
    const accepting = isAcceptingNewConsultations(inv.doctor);
    return {
      code: inv.code,
      patientFirstName: inv.patientName.trim().split(/\s+/)[0],
      doctor: {
        displayName: doctorDisplayName(inv.doctor.name),
        department: inv.doctor.department,
        hasPhoto: !!inv.doctor.photoFile,
      },
      languages: describeLanguages(inv.referral.languages),
      acceptingNewConsultations: accepting,
      unavailableMessage: accepting ? null : CURRENTLY_UNAVAILABLE,
    };
  }

  /** Unknown, malformed, revoked invitations and deleted doctors all give the same 404. */
  async resolve(rawCode: string, tx?: Prisma.TransactionClient): Promise<ResolvedInvitation> {
    const code = normaliseReferralCode(rawCode);
    if (!code) throw notFound();
    const db = tx ?? this.prisma;
    const inv = await db.patientInvitation.findUnique({
      where: { code },
      include: { doctor: { include: { photoFile: true } }, referral: true },
    });
    if (!inv || inv.revokedAt || inv.doctor.deletedAt) throw notFound();
    return inv;
  }

  /** The doctor's active referral (their doctor code + languages); created on first use. */
  private async ensureReferral(tx: Prisma.TransactionClient, doctorId: string): Promise<DoctorReferral> {
    const existing = await tx.doctorReferral.findFirst({ where: { doctorId, active: true } });
    if (existing) return existing;
    return tx.doctorReferral.create({ data: { doctorId, code: generateReferralCode(), languages: [DEFAULT_LANGUAGE] } });
  }

  private toDoctorView(inv: PatientInvitation, doctor: Doctor): DoctorInvitationView {
    const passcode = derivePasscode(inv.patientName, inv.patientMobile);
    // In the fragment, so the passcode never reaches server logs.
    const link = `${this.appUrl}/i/${inv.code}#passcode=${encodeURIComponent(passcode)}`;
    const shareText =
      `Hello ${inv.patientName.trim().split(/\s+/)[0]}, ${doctorDisplayName(doctor.name)} has invited you to an online ` +
      `consultation on MeraApnaDoc. Open this link and enter your mobile number: ${link}`;
    return {
      id: inv.id,
      code: inv.code,
      patientName: inv.patientName,
      mobile: inv.patientMobile,
      passcode,
      link,
      shareText,
      whatsappShareUrl: `https://wa.me/${inv.patientMobile.replace(/\D/g, '')}?text=${encodeURIComponent(shareText)}`,
      status: inv.revokedAt ? 'REVOKED' : 'ACTIVE',
      firstUsedAt: inv.firstUsedAt ? inv.firstUsedAt.toISOString() : null,
      createdAt: inv.createdAt.toISOString(),
    };
  }
}
