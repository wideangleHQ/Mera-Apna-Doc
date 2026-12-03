import { Injectable, UnauthorizedException } from '@nestjs/common';
import { Patient, Prisma, UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { IssuedTokens, RequestContext } from '../auth/auth.types';
import { TokenService } from '../auth/token.service';
import { PrismaService } from '../prisma/prisma.service';
import { InvitationsService } from '../referrals/invitations.service';
import { derivePasscode, passcodeMatches } from '../referrals/referral-passcode';
import { PatientProfileView, toPatientProfile } from './patient.presenter';

/**
 * Patient sign-in through a doctor's personal invitation (client's rule).
 * The link carries the invitation code and the passcode (first 3 letters of the patient's name + last 4 digits of the
 * patient's mobile); the patient types only their mobile number, which must be the number the doctor invited.
 *
 * The mobile number identifies the patient: an existing profile is reused — also when another doctor invites the same
 * number — and otherwise one is created (patients never self-register, BR-01).
 */
@Injectable()
export class PatientAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly invitations: InvitationsService,
  ) {}

  async login(
    input: { invitationCode: string; passcode: string; mobile: string },
    ctx: RequestContext,
  ): Promise<{ patient: PatientProfileView; tokens: IssuedTokens; isNewPatient: boolean }> {
    // 1. The invitation must be valid (unknown / revoked / deleted doctor → 404 INVITATION_NOT_FOUND).
    const inv = await this.invitations.resolve(input.invitationCode);

    // 2. Only the invited number can use it, and the passcode must be this patient's.
    const fail = async (code: string, message: string, reason: string) => {
      await this.audit.recordSafely({
        action: AuditAction.PATIENT_LOGIN_FAILED,
        actorRole: UserRole.PATIENT,
        targetType: 'PatientInvitation',
        targetId: inv.id,
        metadata: { reason },
        ipAddress: ctx.ipAddress,
      });
      return new UnauthorizedException({ code, message });
    };
    if (input.mobile !== inv.patientMobile) {
      throw await fail(
        'MOBILE_MISMATCH',
        'This invitation was sent to a different mobile number. Please enter the number your doctor invited.',
        'mobile_mismatch',
      );
    }
    if (!passcodeMatches(input.passcode, derivePasscode(inv.patientName, inv.patientMobile))) {
      throw await fail('PASSCODE_INVALID', 'The passcode does not match. Please open the link your doctor sent you again.', 'wrong_passcode');
    }

    // 3. Find the patient by mobile, or create them through this invitation — one transaction.
    const result = await this.prisma.$transaction(async (tx) => {
      const created = await this.findOrCreatePatient(tx, inv.patientMobile, inv.patientName, inv.referralId, inv.referral.languages);
      const { patient, isNew } = created;
      if (isNew) {
        await this.audit.record(
          {
            action: AuditAction.PATIENT_REGISTERED,
            actorRole: UserRole.PATIENT,
            actorId: patient.id,
            targetType: 'Patient',
            targetId: patient.id,
            metadata: { invitationId: inv.id, doctorId: inv.doctorId },
            ipAddress: ctx.ipAddress,
          },
          tx,
        );
      }
      // Remember who used the invitation first (for the doctor's list).
      await tx.patientInvitation.updateMany({
        where: { id: inv.id, firstUsedAt: null },
        data: { firstUsedAt: new Date(), patientId: patient.id },
      });
      const tokens = await this.tokens.createSession(UserRole.PATIENT, patient.id, ctx, tx);
      await this.audit.record(
        {
          action: AuditAction.PATIENT_LOGIN_SUCCEEDED,
          actorRole: UserRole.PATIENT,
          actorId: patient.id,
          targetType: 'Patient',
          targetId: patient.id,
          metadata: { invitationId: inv.id, doctorId: inv.doctorId },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return { patient, tokens, isNewPatient: isNew };
    });

    return { patient: toPatientProfile(result.patient), tokens: result.tokens, isNewPatient: result.isNewPatient };
  }

  private async findOrCreatePatient(
    tx: Prisma.TransactionClient,
    mobile: string,
    name: string,
    referralId: string,
    languages: string[],
  ): Promise<{ patient: Patient; isNew: boolean }> {
    // First invitation language other than English is a sensible starting language; the patient can change it.
    const preferredLanguage = languages.find((l) => l !== 'en') ?? 'en';
    // ON CONFLICT DO NOTHING: simultaneous first logins with one number end up on a single profile.
    // Timestamps are UTC wall-clock (as Prisma writes them) whatever the DB session time zone is.
    const inserted = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO patients (id, mobile, name, first_referral_id, preferred_language, created_at, updated_at)
      VALUES (gen_random_uuid(), ${mobile}, ${name}, ${referralId}::uuid, ${preferredLanguage}, now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC')
      ON CONFLICT (mobile) DO NOTHING
      RETURNING id`;
    let patient = await tx.patient.findUniqueOrThrow({ where: { mobile } });
    // Returning patient who never set a name: take the one the doctor entered.
    if (!patient.name) patient = await tx.patient.update({ where: { id: patient.id }, data: { name } });
    return { patient, isNew: inserted.length === 1 };
  }
}
