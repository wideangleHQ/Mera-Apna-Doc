import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FamilyRelationship, Gender } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { normalizeIndianMobile } from '../common/mobile';
import { LANGUAGE_CODES } from '../referrals/languages';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

@ValidatorConstraint({ name: 'notInFuture' })
class NotInFuture implements ValidatorConstraintInterface {
  validate(v: unknown) {
    return typeof v !== 'string' || v <= new Date().toISOString().slice(0, 10);
  }
  defaultMessage() {
    return 'dateOfBirth cannot be in the future';
  }
}

// ---------- sign-in ----------

export class PatientLoginDto {
  @ApiProperty({ example: 'K7MQ2XPA', description: 'Invitation code from the link (filled in by the app)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  invitationCode: string;

  @ApiProperty({
    example: 'RAV3210',
    description: "Passcode from the link (filled in by the app): first 3 letters of the patient's name + last 4 digits of the patient's mobile",
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(16)
  passcode: string;

  @ApiProperty({ example: '9876543210', description: 'The patient types this — it must be the number the doctor invited' })
  @Transform(({ value }) => normalizeIndianMobile(value) ?? value)
  @Matches(/^\+91[6-9]\d{9}$/, { message: 'mobile must be a valid 10-digit Indian mobile number' })
  mobile: string;
}

// ---------- profile ----------

export class UpdatePatientProfileDto {
  @ApiPropertyOptional({ example: 'Ravi Kumar', nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ example: 'hi', description: `One of: ${LANGUAGE_CODES.join(', ')}` })
  @IsOptional()
  @IsIn(LANGUAGE_CODES, { message: `preferredLanguage must be one of: ${LANGUAGE_CODES.join(', ')}` })
  preferredLanguage?: string;
}

// ---------- family members ----------

export class CreateFamilyMemberDto {
  @ApiProperty({ example: 'Meena Kumar' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @ApiProperty({ enum: FamilyRelationship })
  @IsEnum(FamilyRelationship)
  relationship: FamilyRelationship;

  @ApiPropertyOptional({ example: '2015-06-21', nullable: true })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'dateOfBirth must be a date (YYYY-MM-DD)' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dateOfBirth must be a date (YYYY-MM-DD)' })
  @Validate(NotInFuture)
  dateOfBirth?: string | null;

  @ApiPropertyOptional({ enum: Gender, nullable: true })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender | null;
}

export class UpdateFamilyMemberDto {
  @ApiPropertyOptional({ example: 'Meena Kumar' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ enum: FamilyRelationship })
  @IsOptional()
  @IsEnum(FamilyRelationship)
  relationship?: FamilyRelationship;

  @ApiPropertyOptional({ example: '2015-06-21', nullable: true, description: 'null clears it' })
  @IsOptional()
  @IsISO8601({ strict: true }, { message: 'dateOfBirth must be a date (YYYY-MM-DD)' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dateOfBirth must be a date (YYYY-MM-DD)' })
  @Validate(NotInFuture)
  dateOfBirth?: string | null;

  @ApiPropertyOptional({ enum: Gender, nullable: true, description: 'null clears it' })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender | null;
}

// ---------- consultations ----------

export class StartConsultationDto {
  @ApiPropertyOptional({ example: 'K7MQ2XPA', description: 'Invitation code the patient signed in with (usual case)' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  invitationCode?: string;

  @ApiPropertyOptional({ example: 'J4KMN8QX', description: "Alternatively, the doctor's referral (doctor) code" })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  referralCode?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'Omit to consult for yourself' })
  @IsOptional()
  @IsUUID()
  familyMemberId?: string;
}

export class ListConsultationsQuery {
  @ApiPropertyOptional({ format: 'uuid', description: 'Only consultations for this family member' })
  @IsOptional()
  @IsUUID()
  familyMemberId?: string;

  @ApiPropertyOptional({ description: 'true = only consultations for yourself' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  self?: boolean;

  @ApiPropertyOptional({ enum: ['pending', 'active', 'closed'], description: 'pending = awaiting payment; active = in progress' })
  @IsOptional()
  @IsIn(['pending', 'active', 'closed'])
  state?: 'pending' | 'active' | 'closed';

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize: number = 20;
}
