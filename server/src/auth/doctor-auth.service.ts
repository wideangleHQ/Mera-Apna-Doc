import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma, UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import { FieldEncryptionService } from '../common/crypto/field-encryption.service';
import type { Env } from '../config/env';
import { DOCTOR_PROFILE_INCLUDE, doctorDisplayName, stripDoctorPrefix, toDoctorProfile } from '../doctors/doctor.presenter';
import { DoctorRegisteredEvent } from '../doctors/doctor.events';
import { NotificationsService, NotificationType } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { DoctorAuthResponse, DoctorProfileResponse } from './dto/auth-responses.dto';
import type { DoctorLoginDto, RegisterDoctorDto } from './dto/doctor-auth.dto';
import type { RequestContext } from './auth.types';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const INVALID_CREDENTIALS = 'Invalid mobile number or password';

@Injectable()
export class DoctorAuthService {
  private readonly trialDays: number;
  private readonly onboardingDueDays: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly encryption: FieldEncryptionService,
    private readonly events: EventEmitter2,
    private readonly notifications: NotificationsService,
    config: ConfigService<Env, true>,
  ) {
    this.trialDays = config.get('DOCTOR_TRIAL_DAYS', { infer: true });
    this.onboardingDueDays = config.get('ONBOARDING_FEE_DUE_DAYS_AFTER_TRIAL', { infer: true });
  }

  /**
   * OP-01 — Register a doctor. The doctor can use the app immediately (REG-05, no admin approval);
   * NMC verification starts as PENDING (REG-07). Starts the 30-day free trial (SUB-01).
   */
  async register(dto: RegisterDoctorDto, ctx: RequestContext): Promise<DoctorAuthResponse> {
    if (dto.password !== dto.confirmPassword) {
      throw new BadRequestException({
        message: 'Validation failed',
        details: [{ field: 'confirmPassword', errors: ['confirmPassword must match password'] }],
      });
    }
    const name = stripDoctorPrefix(dto.name);
    if (name.length < 2) {
      throw new BadRequestException({
        message: 'Validation failed',
        details: [{ field: 'name', errors: ['name must contain the doctor’s name without the "Dr." prefix'] }],
      });
    }

    const passwordHash = await this.passwords.hash(dto.password);
    const now = new Date();

    try {
      const { doctor, tokens, ownerAlerts } = await this.prisma.$transaction(async (tx) => {
        const doctor = await tx.doctor.create({
          data: {
            name,
            department: dto.department,
            mobile: dto.mobile,
            email: dto.email,
            registrationNumber: dto.registrationNumber,
            registrationAuthority: dto.registrationAuthority,
            passwordHash,
            trialStartedAt: now,
            trialEndsAt: new Date(now.getTime() + this.trialDays * DAY_MS),
            // Phase 10: the one-time onboarding fee falls due a fixed number of days after the trial ends.
            onboardingDueAt: new Date(now.getTime() + (this.trialDays + this.onboardingDueDays) * DAY_MS),
            bankDetails: dto.bankDetails
              ? {
                  create: {
                    accountHolderName: dto.bankDetails.accountHolderName,
                    accountNumberEncrypted: this.encryption.encrypt(dto.bankDetails.accountNumber),
                    accountNumberLast4: dto.bankDetails.accountNumber.slice(-4),
                    ifsc: dto.bankDetails.ifsc,
                    bankName: dto.bankDetails.bankName ?? null,
                    upiId: dto.bankDetails.upiId ?? null,
                  },
                }
              : undefined,
          },
          include: DOCTOR_PROFILE_INCLUDE,
        });

        await this.audit.record(
          {
            action: AuditAction.DOCTOR_REGISTERED,
            actorRole: UserRole.DOCTOR,
            actorId: doctor.id,
            targetType: 'Doctor',
            targetId: doctor.id,
            metadata: { bankDetailsProvided: !!dto.bankDetails },
            ipAddress: ctx.ipAddress,
          },
          tx,
        );

        // NOT-01: in-software notification to the platform owner for every new registration (REG-06).
        const ownerAlerts = await this.notifications.create(tx, await this.notifications.owners(tx), {
          type: NotificationType.DOCTOR_REGISTERED,
          dedupeKey: `doctor-registered:${doctor.id}`,
          title: 'New doctor registered',
          body: `${doctorDisplayName(doctor.name)} (${doctor.department}) registered — NMC verification pending.`,
          data: {
            doctorId: doctor.id,
            registrationNumber: doctor.registrationNumber,
            registrationAuthority: doctor.registrationAuthority,
          },
        });

        const tokens = await this.tokens.createSession(UserRole.DOCTOR, doctor.id, ctx, tx);
        return { doctor, tokens, ownerAlerts };
      });

      // After commit: live delivery + domain event for other modules.
      this.notifications.publish(ownerAlerts);
      this.events.emit(DoctorRegisteredEvent.EVENT, new DoctorRegisteredEvent(doctor.id, doctor.name, now));

      return { doctor: toDoctorProfile(doctor), tokens };
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('A doctor account with this mobile number already exists');
      }
      throw err;
    }
  }

  /**
   * OP-02 — Doctor login with mobile number and password (REG-10).
   *
   * A doctor whose account was deleted after NMC rejection, and who enters the correct password, gets
   * 403 NMC_REJECTED with the reason. This is our proposed answer to OI-05 / REG-09 (how the reason reaches a
   * deleted doctor without email); anyone without the password still gets the generic 401.
   */
  async login(dto: DoctorLoginDto, ctx: RequestContext): Promise<DoctorAuthResponse> {
    const doctor = await this.prisma.doctor.findUnique({
      where: { mobile: dto.mobile },
      include: DOCTOR_PROFILE_INCLUDE,
    });

    if (!doctor || doctor.deletedAt) {
      const rejected = doctor
        ? null
        : await this.prisma.doctor.findFirst({
            where: { deletedMobile: dto.mobile, nmcStatus: 'REJECTED' },
            orderBy: { deletedAt: 'desc' },
          });
      const ok = rejected
        ? await this.passwords.verify(rejected.passwordHash, dto.password)
        : await this.passwords.verifyAgainstDummy(dto.password);
      await this.recordFailure(ctx, rejected?.id ?? doctor?.id, rejected && ok ? 'nmc_rejected' : doctor ? 'account_deleted' : 'unknown_mobile');
      if (rejected && ok) {
        throw new ForbiddenException({
          code: 'NMC_REJECTED',
          message: 'Your NMC verification was unsuccessful and this account has been deleted.',
          details: { reason: rejected.nmcRejectionReason, rejectedAt: rejected.nmcReviewedAt?.toISOString() ?? null },
        });
      }
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    if (!(await this.passwords.verify(doctor.passwordHash, dto.password))) {
      await this.recordFailure(ctx, doctor.id, 'wrong_password');
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    // Password was correct: if it was hashed with weaker settings, upgrade it now (best effort).
    if (this.passwords.needsRehash(doctor.passwordHash)) {
      await this.passwords
        .hash(dto.password)
        .then((passwordHash) => this.prisma.doctor.update({ where: { id: doctor.id }, data: { passwordHash } }))
        .catch(() => undefined);
    }

    const tokens = await this.tokens.createSession(UserRole.DOCTOR, doctor.id, ctx);
    await this.audit.recordSafely({
      action: AuditAction.DOCTOR_LOGIN_SUCCEEDED,
      actorRole: UserRole.DOCTOR,
      actorId: doctor.id,
      targetType: 'Doctor',
      targetId: doctor.id,
      ipAddress: ctx.ipAddress,
    });

    return { doctor: toDoctorProfile(doctor), tokens };
  }

  private recordFailure(ctx: RequestContext, doctorId: string | undefined, reason: string) {
    return this.audit.recordSafely({
      action: AuditAction.DOCTOR_LOGIN_FAILED,
      actorRole: UserRole.DOCTOR,
      actorId: doctorId ?? null,
      targetType: 'Doctor',
      targetId: doctorId,
      metadata: { reason }, // internal only — clients get a generic message
      ipAddress: ctx.ipAddress,
    });
  }

  /** The logged-in doctor's own profile. */
  async me(doctorId: string): Promise<DoctorProfileResponse> {
    const doctor = await this.prisma.doctor.findFirst({
      where: { id: doctorId, deletedAt: null },
      include: DOCTOR_PROFILE_INCLUDE,
    });
    if (!doctor) throw new NotFoundException('Doctor not found');
    return toDoctorProfile(doctor);
  }

  /** Used by refresh: a deleted doctor's sessions must not be renewed. */
  async isActiveDoctor(doctorId: string): Promise<boolean> {
    const doctor = await this.prisma.doctor.findUnique({ where: { id: doctorId }, select: { deletedAt: true } });
    return !!doctor && !doctor.deletedAt;
  }
}
