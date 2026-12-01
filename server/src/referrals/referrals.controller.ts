import { Body, Controller, Get, Param, Patch, Post, Res, StreamableFile } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsIn, IsOptional } from 'class-validator';
import type { Response } from 'express';
import type { AuthUser, RequestContext } from '../auth/auth.types';
import { CurrentUser, Public, ReqContext, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { DoctorFilesService } from '../doctors/doctor-files.service';
import { LANGUAGE_CODES } from './languages';
import { DoctorReferralView, PublicReferralView, ReferralsService } from './referrals.service';

export class ReferralLanguagesDto {
  @ApiPropertyOptional({
    type: [String],
    example: ['hi', 'mr'],
    description: `Extra invitation languages (English is always included). Allowed: ${LANGUAGE_CODES.join(', ')}`,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(LANGUAGE_CODES.length)
  @IsIn(LANGUAGE_CODES, { each: true, message: `each language must be one of: ${LANGUAGE_CODES.join(', ')}` })
  languages: string[] = [];
}

class LanguageView {
  @ApiProperty({ example: 'hi' }) code: string;
  @ApiProperty({ example: 'Hindi (हिन्दी)' }) name: string;
}

class DoctorReferralResponse implements DoctorReferralView {
  @ApiProperty({ example: 'K7MQ2XPA' }) code: string;
  @ApiProperty({ example: 'http://localhost:5173/r/K7MQ2XPA' }) link: string;
  @ApiProperty({ type: [LanguageView] }) languages: LanguageView[];
  @ApiProperty() shareText: string;
  @ApiProperty({ description: 'Open on the phone to share manually via WhatsApp (no WhatsApp API is used)' })
  whatsappShareUrl: string;
  @ApiProperty({ format: 'date-time' }) createdAt: string;
}

class PublicDoctorView {
  @ApiProperty({ example: 'Dr. Asha Verma' }) displayName: string;
  @ApiProperty() department: string;
  @ApiProperty() hasPhoto: boolean;
}

class PublicReferralResponse implements PublicReferralView {
  @ApiProperty() code: string;
  @ApiProperty({ type: PublicDoctorView }) doctor: PublicDoctorView;
  @ApiProperty({ type: [LanguageView] }) languages: LanguageView[];
  @ApiProperty() acceptingNewConsultations: boolean;
  @ApiPropertyOptional({ nullable: true, type: String, example: 'Currently Unavailable' }) unavailableMessage: string | null;
}

/** The signed-in doctor's referral link (REF-01, REF-06). */
@ApiTags('Doctor referral')
@ApiBearerAuth()
@Roles(UserRole.DOCTOR)
@Controller('doctors/me/referral')
export class DoctorReferralController {
  constructor(private readonly referrals: ReferralsService) {}

  @Get()
  @ApiOperation({ summary: 'My current referral link and share message' })
  @ApiOkResponse({ type: DoctorReferralResponse })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'REFERRAL_NOT_CREATED' })
  get(@CurrentUser() user: AuthUser) {
    return this.referrals.getForDoctor(user.id);
  }

  @Post()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Create my referral link (or a new one)',
    description: 'Creating a new link deactivates the previous one: links already shared stop accepting patients.',
  })
  @ApiCreatedResponse({ type: DoctorReferralResponse })
  create(@CurrentUser() user: AuthUser, @Body() dto: ReferralLanguagesDto, @ReqContext() ctx: RequestContext) {
    return this.referrals.createForDoctor(user.id, dto.languages, ctx);
  }

  @Patch('languages')
  @ApiOperation({ summary: 'Change invitation languages (same link)' })
  @ApiOkResponse({ type: DoctorReferralResponse })
  updateLanguages(@CurrentUser() user: AuthUser, @Body() dto: ReferralLanguagesDto) {
    return this.referrals.updateLanguages(user.id, dto.languages);
  }
}

/** Public: what the referral link opens (REF-02). No login needed. */
@ApiTags('Referral (public)')
@Public()
@Throttle({ default: { limit: 30, ttl: 60_000 } })
@Controller('referrals')
export class PublicReferralController {
  constructor(
    private readonly referrals: ReferralsService,
    private readonly doctorFiles: DoctorFilesService,
  ) {}

  @Get(':code')
  @ApiOperation({ summary: 'Resolve a referral code: doctor name, department, languages, availability' })
  @ApiOkResponse({ type: PublicReferralResponse })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'REFERRAL_NOT_FOUND (unknown, deactivated or malformed)' })
  resolve(@Param('code') code: string) {
    return this.referrals.resolvePublic(code);
  }

  @Get(':code/doctor-photo')
  @ApiOperation({ summary: "The referring doctor's photo (PRO-04)" })
  @ApiOkResponse({ description: 'Image bytes', schema: { type: 'string', format: 'binary' } })
  @ApiNotFoundResponse({ type: ErrorResponse })
  async photo(@Param('code') code: string, @Res({ passthrough: true }) res: Response) {
    const referral = await this.referrals.resolve(code);
    const opened = await this.doctorFiles.open(referral.doctorId, 'photo');
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return new StreamableFile(opened.stream, {
      type: opened.file.mimeType,
      length: opened.sizeBytes,
      disposition: `inline; filename="doctor.${opened.extension}"`,
    });
  }
}

