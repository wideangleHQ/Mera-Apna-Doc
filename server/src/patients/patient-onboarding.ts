import { BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { ConsultationStatus, Gender, Prisma, UserRole } from '@prisma/client';
import { Transform } from 'class-transformer';
import { Equals, IsEnum, IsIn, IsInt, IsNotEmpty, IsString, Max, MaxLength, Min } from 'class-validator';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { AuthUser, RequestContext } from '../auth/auth.types';
import { CurrentUser, ReqContext, Roles } from '../auth/decorators';
import { ConsultationQueriesService } from '../consultations/consultation-queries.service';
import { doctorDisplayName } from '../doctors/doctor.presenter';
import { PrismaService } from '../prisma/prisma.service';
import { LANGUAGE_CODES } from '../referrals/languages';
import { isLanguageLocked } from './language-lock';
import { TERMS } from './terms';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value);

export class OnboardingDetailsDto {
  @ApiProperty({ example: 'Ravi' }) @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(50)
  firstName!: string;

  @ApiProperty({ example: 'Kumar' }) @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(50)
  lastName!: string;

  @ApiProperty({ example: 34, description: 'Completed years' }) @IsInt() @Min(0) @Max(120)
  age!: number;

  @ApiProperty({ enum: Gender }) @IsEnum(Gender)
  gender!: Gender;
}

export class OnboardingConsentDto {
  @ApiProperty({ example: 'hi' }) @IsIn(LANGUAGE_CODES)
  preferredLanguage!: string;

  @ApiProperty({ example: true }) @Equals(true, { message: 'You must accept the terms to continue.' })
  acceptTerms!: boolean;

  @ApiProperty({ example: TERMS.version }) @IsString() @MaxLength(40)
  termsVersion!: string;
}

/**
 * What a patient completes before paying. It is kept on the unpaid (NOT_ACTIVATED) consultation, which no doctor
 * can see; only verified payment turns it into a consultation. Payment is refused until consent() has run.
 */
@Injectable()
export class PatientOnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queries: ConsultationQueriesService,
    private readonly audit: AuditService,
  ) {}

  async get(patientId: string, id: string) {
    const c = await this.prisma.consultation.findFirst({
      where: { id, patientId },
      include: { patient: true, familyMember: true, doctor: { select: { name: true } } },
    });
    if (!c) throw notFound();
    const detail = await this.queries.patientDetail(patientId, id);
    // Prefill from the last consultation for the same person, so returning patients do not retype.
    const last = c.patientFirstName
      ? c
      : await this.prisma.consultation.findFirst({
          where: { patientId, familyMemberId: c.familyMemberId, patientFirstName: { not: null } },
          orderBy: { createdAt: 'desc' },
        });
    const [first = '', ...rest] = ((c.familyMember ? c.familyMember.name : c.patient.name) ?? '').split(' ');
    return {
      id: c.id,
      status: c.status,
      doctorName: doctorDisplayName(c.doctor.name),
      mobile: c.patient.mobile,
      forFamilyMember: c.familyMember ? { name: c.familyMember.name, relationship: c.familyMember.relationship } : null,
      firstName: last?.patientFirstName ?? first,
      lastName: last?.patientLastName ?? rest.join(' '),
      age: last?.patientAge ?? null,
      gender: last?.patientGender ?? c.familyMember?.gender ?? null,
      detailsSaved: !!c.patientFirstName,
      problem: c.problem,
      symptoms: c.symptoms,
      documents: detail?.documents ?? [],
      language: c.patient.preferredLanguage,
      languageLocked: await isLanguageLocked(this.prisma, patientId),
      terms: TERMS,
      termsAcceptedAt: c.termsVersion === TERMS.version ? (c.termsAcceptedAt?.toISOString() ?? null) : null,
    };
  }

  async saveDetails(patientId: string, id: string, dto: OnboardingDetailsDto, ctx: RequestContext) {
    await this.prisma.$transaction(async (tx) => {
      const c = await this.lockPending(tx, patientId, id);
      const name = `${dto.firstName} ${dto.lastName}`;
      await tx.consultation.update({
        where: { id },
        data: { patientFirstName: dto.firstName, patientLastName: dto.lastName, patientAge: dto.age, patientGender: dto.gender },
      });
      if (c.familyMemberId) await tx.familyMember.update({ where: { id: c.familyMemberId }, data: { name } });
      else await tx.patient.update({ where: { id: patientId }, data: { name } });
      await this.record(tx, patientId, id, 'details', ctx);
    });
    return this.get(patientId, id);
  }

  async consent(patientId: string, id: string, dto: OnboardingConsentDto, ctx: RequestContext) {
    if (dto.termsVersion !== TERMS.version) {
      throw new ConflictException({ code: 'TERMS_CHANGED', message: 'The terms have changed. Please read them again.' });
    }
    await this.prisma.$transaction(async (tx) => {
      const c = await this.lockPending(tx, patientId, id);
      if (!c.patientFirstName || c.patientAge === null || !c.patientGender || !c.submittedAt) {
        throw new BadRequestException({ code: 'ONBOARDING_INCOMPLETE', message: 'Complete your details and medical information first.' });
      }
      const patient = await tx.patient.findUniqueOrThrow({ where: { id: patientId }, select: { preferredLanguage: true } });
      if (patient.preferredLanguage !== dto.preferredLanguage) {
        if (await isLanguageLocked(tx, patientId)) {
          throw new ConflictException({ code: 'LANGUAGE_LOCKED', message: 'Your language was chosen earlier and cannot be changed.' });
        }
        await tx.patient.update({ where: { id: patientId }, data: { preferredLanguage: dto.preferredLanguage } });
      }
      await tx.consultation.update({ where: { id }, data: { termsVersion: TERMS.version, termsAcceptedAt: new Date() } });
      await this.record(tx, patientId, id, 'consent', ctx);
    });
    return this.get(patientId, id);
  }

  /** Ownership and state are checked under the row lock that payment also takes, so nothing changes mid-checkout. */
  private async lockPending(tx: Prisma.TransactionClient, patientId: string, id: string) {
    await tx.$queryRaw`SELECT id FROM consultations WHERE id = ${id}::uuid FOR UPDATE`;
    const c = await tx.consultation.findFirst({ where: { id, patientId } });
    if (!c) throw notFound();
    if (c.status !== ConsultationStatus.NOT_ACTIVATED) {
      throw new ConflictException({ code: 'CONSULTATION_ALREADY_PAID', message: 'This consultation is already paid.' });
    }
    return c;
  }

  private record(tx: Prisma.TransactionClient, patientId: string, id: string, step: string, ctx: RequestContext) {
    return this.audit.record(
      {
        action: AuditAction.PATIENT_ONBOARDING_SAVED,
        actorRole: UserRole.PATIENT,
        actorId: patientId,
        targetType: 'Consultation',
        targetId: id,
        metadata: { step }, // never the personal or medical values
        ipAddress: ctx.ipAddress,
      },
      tx,
    );
  }
}

const notFound = () => new NotFoundException({ code: 'CONSULTATION_NOT_FOUND', message: 'Consultation not found.' });

@ApiTags('Patient: onboarding')
@ApiBearerAuth()
@Roles(UserRole.PATIENT)
@Controller('patients/me/consultations/:id/onboarding')
export class PatientOnboardingController {
  constructor(private readonly onboarding: PatientOnboardingService) {}

  @Get()
  @ApiOperation({ summary: 'Saved details, documents, language and terms for an unpaid consultation' })
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.onboarding.get(u.id, id);
  }

  @Put('details')
  @ApiOperation({ summary: 'Save first name, last name, age and gender (before payment)' })
  details(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OnboardingDetailsDto, @ReqContext() ctx: RequestContext) {
    return this.onboarding.saveDetails(u.id, id, dto, ctx);
  }

  @Put('consent')
  @ApiOperation({ summary: 'Choose the language and accept the terms; after this the consultation can be paid' })
  consent(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: OnboardingConsentDto, @ReqContext() ctx: RequestContext) {
    return this.onboarding.consent(u.id, id, dto, ctx);
  }
}
