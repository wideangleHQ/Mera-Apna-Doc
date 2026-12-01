import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Doctor, DoctorReferral, Prisma, StoredFile, UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { RequestContext } from '../auth/auth.types';
import type { Env } from '../config/env';
import { doctorDisplayName } from '../doctors/doctor.presenter';
import { PrismaService, PrismaTx } from '../prisma/prisma.service';
import { CURRENTLY_UNAVAILABLE, isAcceptingNewConsultations } from './doctor-availability';
import { describeLanguages, normaliseInvitationLanguages } from './languages';
import { generateReferralCode, normaliseReferralCode } from './referral-code';

export interface DoctorReferralView {
  code: string;
  link: string;
  languages: { code: string; name: string }[];
  /** Prewritten message for manual sharing (wording pending client, OI-16). */
  shareText: string;
  /** Opens WhatsApp with the message filled in; the doctor picks the contact and sends it themselves. */
  whatsappShareUrl: string;
  createdAt: string;
}

/** What anyone holding the link may see (PRO-05: never the doctor's full profile). */
export interface PublicReferralView {
  code: string;
  doctor: { displayName: string; department: string; hasPhoto: boolean };
  languages: { code: string; name: string }[];
  acceptingNewConsultations: boolean;
  unavailableMessage: string | null;
}

export type ResolvedReferral = DoctorReferral & { doctor: Doctor & { photoFile: StoredFile | null } };

const notFound = () =>
  new NotFoundException({ code: 'REFERRAL_NOT_FOUND', message: 'This referral link is not valid. Please ask your doctor for a new one.' });

@Injectable()
export class ReferralsService {
  private readonly appUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    config: ConfigService<Env, true>,
  ) {
    this.appUrl = config.get('PATIENT_APP_URL', { infer: true });
  }

  /** The doctor's current referral, or 404 if they have not created one yet. */
  async getForDoctor(doctorId: string): Promise<DoctorReferralView> {
    const referral = await this.prisma.doctorReferral.findFirst({
      where: { doctorId, active: true },
      include: { doctor: true },
    });
    if (!referral) {
      throw new NotFoundException({ code: 'REFERRAL_NOT_CREATED', message: 'You have not created a referral link yet.' });
    }
    return this.toDoctorView(referral, referral.doctor);
  }

  /**
   * Create the doctor's referral code — or a fresh one, deactivating the previous code (e.g. if a link was shared
   * too widely). Old codes stay on record and keep pointing at this doctor; they just stop accepting patients.
   */
  async createForDoctor(doctorId: string, languages: string[], ctx: RequestContext): Promise<DoctorReferralView> {
    const langs = normaliseInvitationLanguages(languages);
    for (let attempt = 0; ; attempt++) {
      try {
        const referral = await this.prisma.$transaction(async (tx) => {
          const doctor = await tx.doctor.findFirst({ where: { id: doctorId, deletedAt: null } });
          if (!doctor) throw new NotFoundException('Doctor not found');
          const { count: revoked } = await tx.doctorReferral.updateMany({
            where: { doctorId, active: true },
            data: { active: false, revokedAt: new Date() },
          });
          const created = await tx.doctorReferral.create({
            data: { doctorId, code: generateReferralCode(), languages: langs },
            include: { doctor: true },
          });
          await this.audit.record(
            {
              action: AuditAction.REFERRAL_CODE_CREATED,
              actorRole: UserRole.DOCTOR,
              actorId: doctorId,
              targetType: 'DoctorReferral',
              targetId: created.id,
              metadata: { languages: langs, replacedPrevious: revoked > 0 },
              ipAddress: ctx.ipAddress,
            },
            tx,
          );
          return created;
        });
        return this.toDoctorView(referral, referral.doctor);
      } catch (err) {
        // Astronomically unlikely code collision → try a new code.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002' && attempt < 3) continue;
        throw err;
      }
    }
  }

  /** Change the invitation languages without changing the code (links already shared keep working). */
  async updateLanguages(doctorId: string, languages: string[]): Promise<DoctorReferralView> {
    const current = await this.prisma.doctorReferral.findFirst({ where: { doctorId, active: true } });
    if (!current) {
      throw new NotFoundException({ code: 'REFERRAL_NOT_CREATED', message: 'You have not created a referral link yet.' });
    }
    const updated = await this.prisma.doctorReferral.update({
      where: { id: current.id },
      data: { languages: normaliseInvitationLanguages(languages) },
      include: { doctor: true },
    });
    return this.toDoctorView(updated, updated.doctor);
  }

  /** Public: what a patient sees when opening a referral link. */
  async resolvePublic(rawCode: string): Promise<PublicReferralView> {
    const referral = await this.resolve(rawCode);
    const accepting = isAcceptingNewConsultations(referral.doctor);
    return {
      code: referral.code,
      doctor: {
        displayName: doctorDisplayName(referral.doctor.name),
        department: referral.doctor.department,
        hasPhoto: !!referral.doctor.photoFile,
      },
      languages: describeLanguages(referral.languages),
      acceptingNewConsultations: accepting,
      unavailableMessage: accepting ? null : CURRENTLY_UNAVAILABLE,
    };
  }

  /**
   * Resolve a code to its active referral and doctor. Unknown, malformed, deactivated codes and deleted doctors all
   * give the same 404, so the endpoint reveals nothing about which codes exist.
   */
  async resolve(rawCode: string, tx?: PrismaTx): Promise<ResolvedReferral> {
    const code = normaliseReferralCode(rawCode);
    if (!code) throw notFound();
    const db = tx ?? this.prisma;
    const referral = await db.doctorReferral.findUnique({
      where: { code },
      include: { doctor: { include: { photoFile: true } } },
    });
    if (!referral || !referral.active || referral.doctor.deletedAt) throw notFound();
    return referral;
  }

  private toDoctorView(referral: DoctorReferral, doctor: Doctor): DoctorReferralView {
    const link = `${this.appUrl}/r/${referral.code}`;
    const shareText =
      `${doctorDisplayName(doctor.name)} has invited you to an online consultation on MeraApnaDoc. ` +
      `Open this link to start: ${link}`;
    return {
      code: referral.code,
      link,
      languages: describeLanguages(referral.languages),
      shareText,
      whatsappShareUrl: `https://wa.me/?text=${encodeURIComponent(shareText)}`,
      createdAt: referral.createdAt.toISOString(),
    };
  }
}
