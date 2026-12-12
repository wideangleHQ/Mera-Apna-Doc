import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { AuditAction, AuditService } from '../audit/audit.service';
import type { RequestContext } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { DOCTOR_PROFILE_INCLUDE, toDoctorProfile } from './doctor.presenter';
import { FieldEncryptionService } from '../common/crypto/field-encryption.service';
import type { UpdateBankDetailsDto, UpdateDoctorProfileDto } from './doctor-profile.dto';
import { LetterheadDto, type SaveLetterheadDto } from './letterhead.dto';

const MIN_YEAR = 1900;

@Injectable()
export class DoctorProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly encryption: FieldEncryptionService,
  ) {}

  async get(doctorId: string) {
    const doctor = await this.prisma.doctor.findFirst({ where: { id: doctorId, deletedAt: null }, include: DOCTOR_PROFILE_INCLUDE });
    if (!doctor) throw new NotFoundException('Doctor not found');
    return toDoctorProfile(doctor);
  }

  /** `saved` is what the editor reopens; `published` is what new prescriptions use. Both are the caller's own. */
  async getLetterhead(doctorId: string) {
    const d = await this.prisma.doctor.findFirst({ where: { id: doctorId, deletedAt: null }, select: { letterhead: true, letterheadDraft: true } });
    if (!d) throw new NotFoundException('Doctor not found');
    const read = (json: Prisma.JsonValue) => (json ? plainToInstance(LetterheadDto, json) : null);
    return { saved: read(d.letterheadDraft), published: read(d.letterhead) };
  }

  async saveLetterhead(doctorId: string, dto: SaveLetterheadDto, ctx: RequestContext) {
    const letterhead = { ...dto.letterhead };
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.doctor.updateMany({
        where: { id: doctorId, deletedAt: null },
        data: { letterheadDraft: letterhead, ...(dto.publish && { letterhead }) },
      });
      if (!count) throw new NotFoundException('Doctor not found');
      await this.audit.record(
        {
          action: dto.publish ? AuditAction.DOCTOR_LETTERHEAD_PUBLISHED : AuditAction.DOCTOR_LETTERHEAD_SAVED,
          actorRole: UserRole.DOCTOR,
          actorId: doctorId,
          targetType: 'Doctor',
          targetId: doctorId,
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
    });
    return this.getLetterhead(doctorId);
  }

  /** The account number is encrypted; only its last four digits are ever returned or kept in clear. */
  async updateBankDetails(doctorId: string, dto: UpdateBankDetailsDto, ctx: RequestContext) {
    await this.prisma.$transaction(async (tx) => {
      const doctor = await tx.doctor.findFirst({ where: { id: doctorId, deletedAt: null }, select: { bankDetails: { select: { doctorId: true } } } });
      if (!doctor) throw new NotFoundException('Doctor not found');
      const account = dto.accountNumber
        ? { accountNumberEncrypted: this.encryption.encrypt(dto.accountNumber), accountNumberLast4: dto.accountNumber.slice(-4) }
        : undefined;
      const rest = { accountHolderName: dto.accountHolderName, ifsc: dto.ifsc, bankName: dto.bankName || null, upiId: dto.upiId ?? null };
      if (doctor.bankDetails) {
        await tx.doctorBankDetails.update({ where: { doctorId }, data: { ...rest, ...account } });
      } else if (account) {
        await tx.doctorBankDetails.create({ data: { doctorId, ...rest, ...account } });
      } else {
        throw new BadRequestException({ code: 'ACCOUNT_NUMBER_REQUIRED', message: 'Enter the account number.' });
      }
      await this.audit.record(
        {
          action: AuditAction.DOCTOR_BANK_DETAILS_UPDATED,
          actorRole: UserRole.DOCTOR,
          actorId: doctorId,
          targetType: 'Doctor',
          targetId: doctorId,
          metadata: { accountNumberChanged: !!account },
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
    });
    return this.get(doctorId);
  }

  /** Changes only the fields that were sent; the doctor is always the caller, so nobody can edit another doctor. */
  async update(doctorId: string, dto: UpdateDoctorProfileDto, ctx: RequestContext) {
    const data: Prisma.DoctorUpdateInput = {};
    if (dto.department !== undefined) data.department = dto.department;
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.gender !== undefined) data.gender = dto.gender;
    if (dto.qualifications !== undefined) data.qualifications = dto.qualifications;
    if (dto.clinicName !== undefined) data.clinicName = dto.clinicName;
    if (dto.clinicAddress !== undefined) data.clinicAddress = dto.clinicAddress;
    if (dto.clinicPhone !== undefined) data.clinicPhone = dto.clinicPhone;
    if (dto.additionalLanguage !== undefined) data.additionalLanguage = dto.additionalLanguage;
    if (dto.dateOfBirth !== undefined) {
      if (dto.dateOfBirth === null) data.dateOfBirth = null;
      else {
        const dob = new Date(`${dto.dateOfBirth.slice(0, 10)}T00:00:00Z`);
        if (Number.isNaN(dob.getTime()) || dob.getUTCFullYear() < MIN_YEAR || dob.getTime() > Date.now()) {
          throw new BadRequestException({ code: 'INVALID_DATE_OF_BIRTH', message: 'Enter a valid date of birth that is not in the future.' });
        }
        data.dateOfBirth = dob;
      }
    }
    const changed = Object.keys(data);
    if (changed.length === 0) return this.get(doctorId);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.doctor.findFirst({ where: { id: doctorId, deletedAt: null }, select: { id: true } });
      if (!existing) throw new NotFoundException('Doctor not found');
      const doctor = await tx.doctor.update({ where: { id: doctorId }, data, include: DOCTOR_PROFILE_INCLUDE });
      // Checked on the result, so partial updates cannot leave both empty. Throwing rolls the update back.
      const hasClinic = !!doctor.clinicName?.trim() && !!doctor.clinicAddress?.trim();
      const hasPersonal = !!doctor.dateOfBirth && !!doctor.gender;
      if (!hasClinic && !hasPersonal) {
        throw new BadRequestException({
          code: 'CLINIC_OR_PERSONAL_REQUIRED',
          message: 'Give either clinic details (name and address) or personal details (date of birth and gender).',
        });
      }
      await this.audit.record(
        {
          action: AuditAction.DOCTOR_PROFILE_UPDATED,
          actorRole: UserRole.DOCTOR,
          actorId: doctorId,
          targetType: 'Doctor',
          targetId: doctorId,
          metadata: { fields: changed }, // names only, never the values
          ipAddress: ctx.ipAddress,
        },
        tx,
      );
      return toDoctorProfile(doctor);
    });
  }
}
