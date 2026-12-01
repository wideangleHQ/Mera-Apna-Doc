import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import type { Response } from 'express';
import type { AuthUser, RequestContext } from '../auth/auth.types';
import { CurrentUser, Public, ReqContext, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { PatientAuthService } from './patient-auth.service';
import { PatientConsultationsService } from './patient-consultations.service';
import { PatientsService } from './patients.service';
import {
  CreateFamilyMemberDto,
  ListConsultationsQuery,
  PatientLoginDto,
  StartConsultationDto,
  UpdateFamilyMemberDto,
  UpdatePatientProfileDto,
} from './patients.dto';

/**
 * Patient sign-in through the doctor's personal invitation: the link fills in the invitation code and passcode; the
 * patient types only their mobile number (the invited one). An existing number continues with the same account.
 */
@ApiTags('Patient auth')
@Public()
@Controller('auth/patient')
export class PatientAuthController {
  constructor(private readonly auth: PatientAuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Sign in with the doctor’s invitation link + mobile number',
    description:
      'invitationCode and passcode come from the link (the app fills them in). The mobile must be the invited number. ' +
      'If it already has a profile — even from another doctor — the patient continues with it (isNewPatient: false).',
  })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'INVITATION_NOT_FOUND' })
  @ApiUnauthorizedResponse({ type: ErrorResponse, description: 'MOBILE_MISMATCH or PASSCODE_INVALID' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse })
  login(@Body() dto: PatientLoginDto, @ReqContext() ctx: RequestContext) {
    return this.auth.login(dto, ctx);
  }
}

/** The signed-in patient's own profile, family members and consultations. Patients only. */
@ApiTags('Patient')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponse, description: 'Not a patient' })
@Roles(UserRole.PATIENT)
@Controller('patients/me')
export class PatientsController {
  constructor(
    private readonly patients: PatientsService,
    private readonly consultations: PatientConsultationsService,
  ) {}

  // ---------- profile ----------

  @Get()
  @ApiOperation({ summary: 'My profile' })
  profile(@CurrentUser() user: AuthUser) {
    return this.patients.getProfile(user.id);
  }

  @Patch()
  @ApiOperation({ summary: 'Update my name or preferred language' })
  updateProfile(@CurrentUser() user: AuthUser, @Body() dto: UpdatePatientProfileDto, @ReqContext() ctx: RequestContext) {
    return this.patients.updateProfile(user.id, dto, ctx);
  }

  // ---------- family members ----------

  @Get('family-members')
  @ApiOperation({ summary: 'My family members' })
  listFamily(@CurrentUser() user: AuthUser) {
    return this.patients.listFamily(user.id);
  }

  @Post('family-members')
  @ApiOperation({ summary: 'Add a family member' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'FAMILY_MEMBER_LIMIT' })
  addFamily(@CurrentUser() user: AuthUser, @Body() dto: CreateFamilyMemberDto, @ReqContext() ctx: RequestContext) {
    return this.patients.addFamilyMember(user.id, dto, ctx);
  }

  @Get('family-members/:id')
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'FAMILY_MEMBER_NOT_FOUND' })
  getFamily(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.patients.getFamilyMember(user.id, id);
  }

  @Patch('family-members/:id')
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'FAMILY_MEMBER_NOT_FOUND' })
  updateFamily(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFamilyMemberDto,
    @ReqContext() ctx: RequestContext,
  ) {
    return this.patients.updateFamilyMember(user.id, id, dto, ctx);
  }

  @Delete('family-members/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a family member (past consultations keep their record)' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'FAMILY_MEMBER_NOT_FOUND' })
  removeFamily(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) {
    return this.patients.removeFamilyMember(user.id, id, ctx);
  }

  // ---------- consultations ----------

  @Get('consultations')
  @ApiOperation({ summary: 'My consultation history (all, mine only, or one family member)' })
  listConsultations(@CurrentUser() user: AuthUser, @Query() q: ListConsultationsQuery) {
    return this.consultations.list(user.id, q);
  }

  @Post('consultations')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Start a new consultation (with the invitation code, or the doctor’s referral code)',
    description:
      'Created as NOT_ACTIVATED (awaiting the ₹101 payment, Phase 6). Repeating the call for the same doctor and ' +
      'person reuses the unpaid consultation (reused: true) instead of creating a duplicate.',
  })
  @ApiConflictResponse({ type: ErrorResponse, description: 'DOCTOR_UNAVAILABLE — "Currently Unavailable"' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'INVITATION_NOT_FOUND, REFERRAL_NOT_FOUND or FAMILY_MEMBER_NOT_FOUND' })
  start(@CurrentUser() user: AuthUser, @Body() dto: StartConsultationDto, @ReqContext() ctx: RequestContext) {
    return this.consultations.start(user.id, dto, ctx);
  }

  @Get('consultations/:id')
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'CONSULTATION_NOT_FOUND' })
  getConsultation(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.consultations.get(user.id, id);
  }

  @Post('consultations/:id/consult-again')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Consult Again: a new consultation with the same doctor for the same person',
    description: 'Creates a separate consultation (new payment needed). The earlier consultation is not changed.',
  })
  @ApiConflictResponse({ type: ErrorResponse, description: 'DOCTOR_UNAVAILABLE or CONSULTATION_NOT_STARTED' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'CONSULTATION_NOT_FOUND or FAMILY_MEMBER_NOT_FOUND' })
  consultAgain(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) {
    return this.consultations.consultAgain(user.id, id, ctx);
  }

  @Get('consultations/:id/doctor-photo')
  @ApiOperation({ summary: "The consulting doctor's photo" })
  @ApiOkResponse({ description: 'Image bytes', schema: { type: 'string', format: 'binary' } })
  async doctorPhoto(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const opened = await this.consultations.doctorPhoto(user.id, id);
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return new StreamableFile(opened.stream, {
      type: opened.file.mimeType,
      length: opened.sizeBytes,
      disposition: `inline; filename="doctor.${opened.extension}"`,
    });
  }
}
