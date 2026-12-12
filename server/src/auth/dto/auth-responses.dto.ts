import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NmcStatus } from '@prisma/client';

// Response shapes, declared as classes so they appear in the OpenAPI document.

export class TokensResponse {
  @ApiProperty({ example: 'Bearer' }) tokenType: 'Bearer';
  @ApiProperty() accessToken: string;
  @ApiProperty({ example: 900, description: 'Seconds' }) accessTokenExpiresIn: number;
  @ApiProperty() refreshToken: string;
  @ApiProperty({ format: 'date-time' }) refreshTokenExpiresAt: string;
}

export class BankDetailsSummary {
  @ApiProperty() accountHolderName: string;
  @ApiProperty({ example: '9012' }) accountNumberLast4: string;
  @ApiProperty() ifsc: string;
  @ApiPropertyOptional({ nullable: true, type: String }) bankName: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) upiId: string | null;
}

export class DoctorFileSummary {
  @ApiProperty({ enum: ['photo', 'signature', 'certificate'] }) kind: 'photo' | 'signature' | 'certificate';
  @ApiProperty({ example: 'image/png' }) mimeType: string;
  @ApiProperty() sizeBytes: number;
  @ApiProperty({ format: 'date-time' }) uploadedAt: string;
}

export class DoctorProfileResponse {
  @ApiProperty({ format: 'uuid' }) id: string;
  @ApiProperty({ example: 'Dr. Asha Verma' }) displayName: string;
  @ApiProperty({ example: 'Asha Verma' }) name: string;
  @ApiProperty() department: string;
  @ApiProperty({ example: '+919876543210' }) mobile: string;
  @ApiProperty() email: string;
  @ApiProperty() registrationNumber: string;
  @ApiProperty() registrationAuthority: string;
  @ApiProperty({ enum: NmcStatus }) nmcStatus: NmcStatus;
  @ApiPropertyOptional({ nullable: true, type: String }) nmcRejectionReason: string | null;
  @ApiProperty({ format: 'date-time' }) trialStartedAt: string;
  @ApiProperty({ format: 'date-time' }) trialEndsAt: string;
  @ApiProperty({ description: 'False → the app should show the bank-details reminder (REG-04)' })
  bankDetailsProvided: boolean;
  @ApiPropertyOptional({ type: BankDetailsSummary, nullable: true }) bankDetails: BankDetailsSummary | null;
  @ApiPropertyOptional({ type: DoctorFileSummary, nullable: true, description: 'Download via GET /doctors/me/photo' })
  photo: DoctorFileSummary | null;
  @ApiPropertyOptional({ type: DoctorFileSummary, nullable: true, description: 'Download via GET /doctors/me/signature' })
  signature: DoctorFileSummary | null;
  @ApiPropertyOptional({ type: DoctorFileSummary, nullable: true, description: 'Download via GET /doctors/me/registration-certificate' })
  registrationCertificate: DoctorFileSummary | null;
  @ApiPropertyOptional({ nullable: true, type: String, example: '1980-04-23' }) dateOfBirth: string | null;
  @ApiPropertyOptional({ nullable: true, enum: ['FEMALE', 'MALE', 'OTHER', 'UNDISCLOSED'] }) gender: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) qualifications: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) clinicName: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) clinicAddress: string | null;
  @ApiPropertyOptional({ nullable: true, type: String }) clinicPhone: string | null;
  @ApiPropertyOptional({ nullable: true, type: String, description: 'Language besides English' }) additionalLanguage: string | null;
  @ApiProperty({ type: [String], example: ['signature', 'photo'], description: 'Profile items still to be uploaded' })
  pendingProfileItems: string[];
  @ApiProperty({ format: 'date-time' }) createdAt: string;
}

export class DoctorAuthResponse {
  @ApiProperty({ type: DoctorProfileResponse }) doctor: DoctorProfileResponse;
  @ApiProperty({ type: TokensResponse }) tokens: TokensResponse;
}

export class ErrorResponse {
  @ApiProperty({ example: 400 }) statusCode: number;
  @ApiProperty({ example: 'Bad Request' }) error: string;
  @ApiProperty({ example: 'Validation failed' }) message: string;
  @ApiPropertyOptional({ example: [{ field: 'mobile', errors: ['mobile must be a valid 10-digit Indian mobile number'] }] })
  details?: unknown;
  @ApiProperty({ example: '/api/v1/auth/doctor/register' }) path: string;
  @ApiProperty({ format: 'date-time' }) timestamp: string;
}
