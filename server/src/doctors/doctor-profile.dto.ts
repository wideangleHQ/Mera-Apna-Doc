import { ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { Gender } from '@prisma/client';
import { IsEmail, IsEnum, IsIn, IsISO8601, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { BankDetailsDto } from '../auth/dto/doctor-auth.dto';
import { DEFAULT_LANGUAGE, LANGUAGE_CODES } from '../referrals/languages';

/** Empty text means "clear it"; other values are trimmed. */
const textOrNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? (value.trim() === '' ? null : value.trim()) : value);

/**
 * What a doctor may change about themselves. Deliberately absent: name, mobile number, registration number and
 * council (they are tied to the NMC verification and the login), and the referral code. Send only changed fields;
 * `null` clears an optional one.
 */
export class UpdateDoctorProfileDto {
  @ApiPropertyOptional({ example: 'Orthopaedics' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  department?: string;

  @ApiPropertyOptional({ example: 'asha@example.com' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ example: '1980-04-23', nullable: true })
  @IsOptional()
  @Transform(textOrNull)
  @ValidateIf((_, v) => v !== null)
  @IsISO8601({ strict: true })
  dateOfBirth?: string | null;

  @ApiPropertyOptional({ enum: Gender, nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsEnum(Gender)
  gender?: Gender | null;

  @ApiPropertyOptional({ example: 'MBBS, MS (Orthopaedics)', nullable: true })
  @IsOptional()
  @Transform(textOrNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(200)
  qualifications?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(textOrNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(150)
  clinicName?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(textOrNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(400)
  clinicAddress?: string | null;

  @ApiPropertyOptional({ example: '+91 9437000000', nullable: true })
  @IsOptional()
  @Transform(textOrNull)
  @ValidateIf((_, v) => v !== null)
  @Matches(/^[0-9+()\-\s]{6,20}$/, { message: 'clinicPhone must be a phone number' })
  clinicPhone?: string | null;

  @ApiPropertyOptional({ example: 'or', nullable: true, description: 'One language besides English; null = English only' })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(LANGUAGE_CODES.filter((c) => c !== DEFAULT_LANGUAGE), { message: 'additionalLanguage must be one supported language other than English' })
  additionalLanguage?: string | null;
}

/** Same rules as at registration, except that leaving the account number out keeps the stored one. */
export class UpdateBankDetailsDto extends OmitType(BankDetailsDto, ['accountNumber'] as const) {
  @ApiPropertyOptional({ description: '9–18 digits. Required when no account is stored yet.' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\s/g, '') || undefined : value))
  @Matches(/^\d{9,18}$/, { message: 'accountNumber must be 9–18 digits' })
  accountNumber?: string;
}
