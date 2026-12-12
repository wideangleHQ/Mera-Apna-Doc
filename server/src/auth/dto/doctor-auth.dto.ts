import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { normalizeIndianMobile } from '../../common/mobile';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** Normalise to +91XXXXXXXXXX; leaves invalid input untouched so @Matches reports it. */
const toMobile = ({ value }: { value: unknown }) => normalizeIndianMobile(value) ?? value;
const MOBILE_E164 = /^\+91[6-9]\d{9}$/;
const MOBILE_MESSAGE = 'mobile must be a valid 10-digit Indian mobile number';

// 8–128 chars, at least one letter and one digit.
const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{8,128}$/;
const PASSWORD_MESSAGE = 'password must be 8–128 characters and contain at least one letter and one number';

export class BankDetailsDto {
  @ApiProperty({ example: 'Asha Verma' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  accountHolderName: string;

  @ApiProperty({ example: '123456789012', description: '9–18 digits' })
  @Transform(({ value }) => (typeof value === 'string' ? value.replace(/\s/g, '') : value))
  @Matches(/^\d{9,18}$/, { message: 'accountNumber must be 9–18 digits' })
  accountNumber: string;

  @ApiProperty({ example: 'HDFC0001234' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, { message: 'ifsc must be a valid 11-character IFSC code' })
  ifsc: string;

  @ApiPropertyOptional({ example: 'HDFC Bank' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  bankName?: string;

  @ApiPropertyOptional({ example: 'asha.verma@okhdfcbank' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() || undefined : value))
  @Matches(/^[a-z0-9._-]{2,256}@[a-z][a-z0-9]{1,63}$/, { message: 'upiId must look like name@bank' })
  upiId?: string;
}

export class RegisterDoctorDto {
  @ApiProperty({ example: 'Asha Verma', description: 'Without the "Dr." prefix — the system adds it (REG-01)' })
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @ApiProperty({ example: 'General Medicine', description: 'Client-supplied department list is pending (OI-16)' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  department: string;

  @ApiProperty({ example: '9876543210' })
  @Transform(toMobile)
  @Matches(MOBILE_E164, { message: MOBILE_MESSAGE })
  mobile: string;

  @ApiProperty({ example: 'asha.verma@example.com', description: 'Used only for the monthly ZIP email' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(254)
  email: string;

  @ApiProperty({ example: 'MMC/2015/12345', description: 'Mandatory (REG-02)' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  registrationNumber: string;

  @ApiProperty({ example: 'Maharashtra Medical Council', description: 'State / registration authority — mandatory (REG-02)' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  registrationAuthority: string;

  @ApiProperty({ example: 'Str0ngPass!' })
  @IsString()
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password: string;

  @ApiProperty({ example: 'Str0ngPass!' })
  @IsString()
  confirmPassword: string;

  @ApiPropertyOptional({ type: BankDetailsDto, description: 'Optional — reminders are sent until provided (REG-04)' })
  @IsOptional()
  @ValidateNested()
  @Type(() => BankDetailsDto)
  bankDetails?: BankDetailsDto;
}

export class DoctorLoginDto {
  @ApiProperty({ example: '9876543210' })
  @Transform(toMobile)
  @Matches(MOBILE_E164, { message: MOBILE_MESSAGE })
  mobile: string;

  @ApiProperty({ example: 'Str0ngPass!' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password: string;
}

export class RefreshTokenDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  refreshToken: string;
}
