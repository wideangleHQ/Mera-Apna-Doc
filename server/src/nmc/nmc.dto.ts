import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NmcStatus } from '@prisma/client';
import { DoctorFileSummary } from '../auth/dto/auth-responses.dto';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class ListNmcQuery {
  @ApiPropertyOptional({ enum: NmcStatus, default: NmcStatus.PENDING })
  @IsOptional()
  @IsEnum(NmcStatus)
  status: NmcStatus = NmcStatus.PENDING;

  @ApiPropertyOptional({ description: 'Search name, mobile, email or registration number' })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;
}

export class RejectNmcDto {
  @ApiProperty({
    example: 'Registration number MMC/2015/12345 is not listed on the NMC Indian Medical Register.',
    description: 'Specific reason or cause — shown to the doctor (REG-08). 10–1000 characters.',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  reason: string;
}

/** What the verifier needs to check a registration on the NMC website. No bank details, no password hash. */
export class NmcReviewItem {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'Dr. Asha Verma' }) displayName: string;
  @ApiProperty() department: string;
  @ApiProperty({ example: '+919876543210' }) mobile: string;
  @ApiProperty() email: string;
  @ApiProperty() registrationNumber: string;
  @ApiProperty() registrationAuthority: string;
  @ApiProperty({ enum: NmcStatus }) nmcStatus: NmcStatus;
  @ApiPropertyOptional({ nullable: true, type: String }) nmcRejectionReason: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, format: 'date-time' }) nmcReviewedAt: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, format: 'uuid' }) nmcReviewedById: string | null;
  @ApiProperty({ format: 'date-time' }) registeredAt: string;
  @ApiProperty({ description: 'True once the account has been deleted after rejection' }) accountDeleted: boolean;
  @ApiPropertyOptional({ type: DoctorFileSummary, nullable: true, description: 'View via GET /admin/doctors/{id}/photo' })
  photo: DoctorFileSummary | null;
  @ApiPropertyOptional({ type: DoctorFileSummary, nullable: true, description: 'View via GET /admin/doctors/{id}/signature' })
  signature: DoctorFileSummary | null;
}

export class NmcReviewPage {
  @ApiProperty({ type: [NmcReviewItem] }) items: NmcReviewItem[];
  @ApiProperty() page: number;
  @ApiProperty() pageSize: number;
  @ApiProperty() total: number;
}
