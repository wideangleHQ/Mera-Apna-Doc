import { Delete,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import type { Response } from 'express';
import type { AuthUser, RequestContext } from '../auth/auth.types';
import { CurrentUser, ReqContext, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { ConsultationQueriesService } from './consultation-queries.service';
import { ConsultationWorkflowService, OpenedDocument } from './consultation-workflow.service';
import {
  CancelTestRequestDto,
  CloseConsultationDto,
  CreateTestRequestDto,
  DoctorConsultationsQuery,
  TestCatalogQuery,
  UpdateSubmissionDto,
} from './consultations.dto';

const fileBody = {
  schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] },
};

function toFileResponse(opened: OpenedDocument, res: Response): StreamableFile {
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  return new StreamableFile(opened.stream, {
    type: opened.mimeType,
    length: opened.sizeBytes,
    // PDFs are downloaded, not rendered inline in our origin.
    disposition: `${opened.mimeType === 'application/pdf' ? 'attachment' : 'inline'}; filename="${opened.fileName}"`,
  });
}

/**
 * Patient actions inside their own consultation. Patients never change a status directly — submitting results is
 * an action that may move the consultation back to ACTIVE through the central state machine.
 */
@ApiTags('Patient: consultation')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponse, description: 'Not a patient' })
@ApiNotFoundResponse({ type: ErrorResponse, description: 'CONSULTATION_NOT_FOUND (also for other patients’ consultations)' })
@Roles(UserRole.PATIENT)
@Controller('patients/me/consultations/:id')
export class PatientConsultationLifecycleController {
  constructor(
    private readonly workflow: ConsultationWorkflowService,
    private readonly queries: ConsultationQueriesService,
  ) {}

  @Put('submission')
  @ApiOperation({ summary: 'Describe the problem and symptoms (editable until the doctor starts)' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'CONSULTATION_NOT_ACTIVE, CONSULTATION_CLOSED or SUBMISSION_LOCKED' })
  submission(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSubmissionDto, @ReqContext() ctx: RequestContext) {
    return this.workflow.updateSubmission(u.id, id, dto, ctx);
  }

  @Post('documents')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody(fileBody)
  @ApiOperation({ summary: 'Upload a supporting document (image or PDF)' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'CONSULTATION_NOT_ACTIVE, CONSULTATION_CLOSED or DOCUMENT_LIMIT_REACHED' })
  upload(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @ReqContext() ctx: RequestContext,
  ) {
    return this.workflow.uploadDocument(u.id, id, file, ctx);
  }

  @Get('documents/:docId')
  @ApiOperation({ summary: 'Download one of my documents (not after closure)' })
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async document(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @ReqContext() ctx: RequestContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    return toFileResponse(await this.workflow.openDocumentForPatient(u.id, id, docId, ctx), res);
  }

  @Delete('documents/:docId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a file before payment' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'DOCUMENT_LOCKED (already paid)' })
  remove(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @ReqContext() ctx: RequestContext,
  ) {
    return this.workflow.removePendingDocument(u.id, id, docId, ctx);
  }

  @Post('documents/:docId/confirm-relevance')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm a flagged file is medically relevant (then the doctor can see it)' })
  confirm(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @ReqContext() ctx: RequestContext,
  ) {
    return this.workflow.confirmDocumentRelevance(u.id, id, docId, ctx);
  }

  @Get('timeline')
  @ApiOperation({ summary: 'Consultation history (status changes and actions)' })
  timeline(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.queries.timelineForPatient(u.id, id);
  }

  @Get('test-requests')
  @ApiOperation({ summary: 'Tests requested by the doctor' })
  testRequests(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.queries.testRequestsForPatient(u.id, id);
  }

  @Post('test-requests/:rid/results')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody(fileBody)
  @ApiOperation({ summary: 'Upload a result file for a test request (before its due date)' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'TEST_REQUEST_NOT_OPEN, RESULTS_WINDOW_EXPIRED, DOCUMENT_LIMIT_REACHED' })
  uploadResult(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('rid', ParseUUIDPipe) rid: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @ReqContext() ctx: RequestContext,
  ) {
    return this.workflow.uploadDocument(u.id, id, file, ctx, rid);
  }

  @Post('test-requests/:rid/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit the uploaded results to the doctor' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'RESULTS_REQUIRED, TEST_REQUEST_NOT_OPEN, RESULTS_WINDOW_EXPIRED' })
  submit(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('rid', ParseUUIDPipe) rid: string,
    @ReqContext() ctx: RequestContext,
  ) {
    return this.workflow.submitResults(u.id, id, rid, ctx);
  }
}

/** The doctor's consultation dashboard and actions. A doctor only ever sees their own, paid consultations. */
@ApiTags('Doctor: consultations')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponse, description: 'Not a doctor' })
@Roles(UserRole.DOCTOR)
@Controller('doctors/me/consultations')
export class DoctorConsultationsController {
  constructor(
    private readonly workflow: ConsultationWorkflowService,
    private readonly queries: ConsultationQueriesService,
  ) {}

  @Get('test-catalog')
  @ApiOperation({ summary: 'Search the investigation catalogue used when ordering tests' })
  testCatalog(@Query() q: TestCatalogQuery) {
    return this.workflow.searchTestCatalog(q.q);
  }

  @Get('summary')
  @ApiOperation({ summary: 'Dashboard counters' })
  summary(@CurrentUser() u: AuthUser) {
    return this.queries.doctorSummary(u.id);
  }

  @Get()
  @ApiOperation({ summary: 'My consultations (paid only; closed ones for a limited time)' })
  list(@CurrentUser() u: AuthUser, @Query() q: DoctorConsultationsQuery) {
    return this.queries.doctorList(u.id, q);
  }

  @Get(':id')
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'CONSULTATION_NOT_FOUND' })
  detail(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.queries.doctorDetail(u.id, id);
  }

  @Get(':id/timeline')
  timeline(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.queries.timelineForDoctor(u.id, id);
  }

  @Get(':id/documents')
  @ApiOperation({ summary: 'Documents attached to this consultation (not the patient’s whole library)' })
  documents(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.queries.doctorDocuments(u.id, id);
  }

  @Get(':id/documents/:docId')
  @ApiOperation({ summary: 'View a patient document (audited)' })
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async document(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @ReqContext() ctx: RequestContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    return toFileResponse(await this.workflow.openDocumentForDoctor(u.id, id, docId, ctx), res);
  }

  @Post(':id/test-requests')
  @ApiOperation({ summary: 'Request tests (consultation moves to AWAITING_RESULTS)' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'CONSULTATION_CLOSED' })
  requestTests(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateTestRequestDto, @ReqContext() ctx: RequestContext) {
    return this.workflow.requestTests(u.id, id, dto, ctx);
  }

  @Post(':id/test-requests/:rid/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark submitted results as reviewed' })
  review(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('rid', ParseUUIDPipe) rid: string,
    @ReqContext() ctx: RequestContext,
  ) {
    return this.workflow.reviewResults(u.id, id, rid, ctx);
  }

  @Post(':id/test-requests/:rid/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel an open test request' })
  cancel(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('rid', ParseUUIDPipe) rid: string,
    @Body() dto: CancelTestRequestDto,
    @ReqContext() ctx: RequestContext,
  ) {
    return this.workflow.cancelTestRequest(u.id, id, rid, dto.reason ?? null, ctx);
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Close: END ("End consultation") or NO_ACTION ("No action needed – Close consult")' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'CONSULTATION_CLOSED' })
  close(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseConsultationDto, @ReqContext() ctx: RequestContext) {
    return this.workflow.close(u.id, id, dto, ctx);
  }
}
