import { Body, Controller, Query, Delete, Get, HttpCode, HttpStatus, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Res, StreamableFile } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import type { Response } from 'express';
import type { Readable } from 'node:stream';
import type { AuthUser, RequestContext } from '../auth/auth.types';
import { CurrentUser, ReqContext, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { IssuePrescriptionDto, PrescriptionHistoryQuery, SaveDraftDto } from './prescriptions.dto';
import { PrescriptionsService } from './prescriptions.service';

function pdfResponse(opened: { stream: Readable; sizeBytes: number; fileName: string }, res: Response) {
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  return new StreamableFile(opened.stream, { type: 'application/pdf', length: opened.sizeBytes, disposition: `attachment; filename="${opened.fileName}"` });
}

/** The doctor's issued prescriptions across their own consultations. */
@ApiTags('Doctor: prescriptions')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponse, description: 'Not a doctor' })
@Roles(UserRole.DOCTOR)
@Controller('doctors/me/prescriptions')
export class DoctorPrescriptionHistoryController {
  constructor(private readonly prescriptions: PrescriptionsService) {}

  @Get()
  @ApiOperation({ summary: 'Prescription history: search by patient mobile or name, date range, sort' })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'INVALID_DATE_RANGE' })
  history(@CurrentUser() u: AuthUser, @Query() q: PrescriptionHistoryQuery) {
    return this.prescriptions.historyForDoctor(u.id, q);
  }
}

/** The consulting doctor writes, issues and amends the prescription. Other doctors get 404. */
@ApiTags('Doctor: prescriptions')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponse, description: 'Not a doctor, or NMC_VERIFICATION_REQUIRED' })
@ApiNotFoundResponse({ type: ErrorResponse, description: 'CONSULTATION_NOT_FOUND' })
@Roles(UserRole.DOCTOR)
@Controller('doctors/me/consultations/:id/prescription')
export class DoctorPrescriptionsController {
  constructor(private readonly prescriptions: PrescriptionsService) {}

  @Get()
  @ApiOperation({ summary: 'Draft and issued versions' })
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.prescriptions.getForDoctor(u.id, id);
  }

  @Put('draft')
  @ApiOperation({ summary: 'Save the draft (private to the doctor until issued)' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'CONSULTATION_CLOSED or DRAFT_CHANGED' })
  saveDraft(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveDraftDto, @ReqContext() ctx: RequestContext) {
    return this.prescriptions.saveDraft(u.id, id, dto.content, dto.expectedRevision, ctx);
  }

  @Delete('draft')
  @HttpCode(HttpStatus.NO_CONTENT)
  discardDraft(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) {
    return this.prescriptions.discardDraft(u.id, id, ctx);
  }

  @Post('issue')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Issue the draft as the next version (PDF generated, patient notified)' })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'EMPTY_PRESCRIPTION or AMENDMENT_REASON_REQUIRED' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'NO_DRAFT, DRAFT_CHANGED, SIGNATURE_REQUIRED, CONSULTATION_CLOSED' })
  issue(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: IssuePrescriptionDto, @ReqContext() ctx: RequestContext) {
    return this.prescriptions.issue(u.id, id, dto, ctx);
  }

  @Get('versions/:versionNo/pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async pdf(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('versionNo', ParseIntPipe) versionNo: number,
    @ReqContext() ctx: RequestContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    return pdfResponse(await this.prescriptions.pdfForDoctor(u.id, id, versionNo, ctx), res);
  }
}

/** The patient's issued prescription (never drafts). Available until 90 days after closure (configurable). */
@ApiTags('Patient: prescriptions')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponse, description: 'Not a patient' })
@ApiNotFoundResponse({ type: ErrorResponse, description: 'CONSULTATION_NOT_FOUND or PRESCRIPTION_NOT_FOUND' })
@Roles(UserRole.PATIENT)
@Controller('patients/me/consultations/:id/prescription')
export class PatientPrescriptionsController {
  constructor(private readonly prescriptions: PrescriptionsService) {}

  @Get()
  @ApiOperation({ summary: 'Latest issued prescription and its version history' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'DOCUMENT_ACCESS_EXPIRED' })
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.prescriptions.getForPatient(u.id, id);
  }

  @Get('versions/:versionNo/pdf')
  @ApiProduces('application/pdf')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async pdf(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('versionNo', ParseIntPipe) versionNo: number,
    @ReqContext() ctx: RequestContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    return pdfResponse(await this.prescriptions.pdfForPatient(u.id, id, versionNo, ctx), res);
  }
}
