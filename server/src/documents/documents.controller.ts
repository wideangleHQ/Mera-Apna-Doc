import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { DocumentCategory, UserRole } from '@prisma/client';
import type { Response } from 'express';
import type { AuthUser, RequestContext } from '../auth/auth.types';
import { CurrentUser, ReqContext, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import {
  DocumentDetailDto,
  DocumentListDto,
  ListDocumentsQuery,
  ReplaceDocumentDto,
  ShareDocumentDto,
  ShareResultDto,
  UpdateDocumentDto,
  UploadDocumentDto,
} from './documents.dto';
import { PatientDocumentsService } from './patient-documents.service';

const uploadBody = {
  schema: {
    type: 'object',
    required: ['file', 'category'],
    properties: {
      file: { type: 'string', format: 'binary' },
      category: { type: 'string', enum: Object.values(DocumentCategory) },
      title: { type: 'string', maxLength: 200 },
      familyMemberId: { type: 'string', format: 'uuid' },
      consultationId: { type: 'string', format: 'uuid' },
    },
  },
};
const replaceBody = {
  schema: {
    type: 'object',
    required: ['file'],
    properties: { file: { type: 'string', format: 'binary' }, expectedVersion: { type: 'integer', minimum: 1 } },
  },
};

/**
 * The signed-in patient's document library. Every route works only on the caller's own documents — another
 * patient's document id gives 404. Doctors cannot use these routes; they see only what is shared into their
 * consultation (GET /doctors/me/consultations/:id/documents).
 */
@ApiTags('Patient: documents')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponse, description: 'Not a patient' })
@Roles(UserRole.PATIENT)
@Controller('patients/me/documents')
export class PatientDocumentsController {
  constructor(private readonly documents: PatientDocumentsService) {}

  @Post()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody(uploadBody)
  @ApiOperation({ summary: 'Upload a document (optionally for a family member and/or straight into a consultation)' })
  @ApiCreatedResponse({ type: DocumentDetailDto })
  @ApiConflictResponse({ type: ErrorResponse, description: 'DUPLICATE_DOCUMENT, DOCUMENT_LIMIT_REACHED, PERSON_MISMATCH, CONSULTATION_CLOSED' })
  @ApiPayloadTooLargeResponse({ type: ErrorResponse })
  @ApiServiceUnavailableResponse({ type: ErrorResponse, description: 'STORAGE_UNAVAILABLE or UPLOAD_POLICY_NOT_CONFIGURED' })
  upload(
    @CurrentUser() u: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: UploadDocumentDto,
    @ReqContext() ctx: RequestContext,
  ) {
    return this.documents.upload(u.id, file, dto, ctx);
  }

  @Get()
  @ApiOperation({ summary: 'My documents — filter, search, sort, paginate' })
  @ApiOkResponse({ type: DocumentListDto })
  list(@CurrentUser() u: AuthUser, @Query() q: ListDocumentsQuery) {
    return this.documents.list(u.id, q);
  }

  @Get(':id')
  @ApiOkResponse({ type: DocumentDetailDto })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'DOCUMENT_NOT_FOUND' })
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.documents.get(u.id, id);
  }

  @Get(':id/file')
  @ApiOperation({ summary: 'Download the current version' })
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async file(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext, @Res({ passthrough: true }) res: Response) {
    return toFileResponse(await this.documents.openFile(u.id, id, undefined, ctx), res);
  }

  @Get(':id/versions/:versionNo/file')
  @ApiOperation({ summary: 'Download an earlier version' })
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async versionFile(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('versionNo', ParseIntPipe) versionNo: number,
    @ReqContext() ctx: RequestContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    return toFileResponse(await this.documents.openFile(u.id, id, versionNo, ctx), res);
  }

  @Put(':id/file')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody(replaceBody)
  @ApiOperation({ summary: 'Replace the file (keeps the previous versions)' })
  @ApiOkResponse({ type: DocumentDetailDto })
  @ApiConflictResponse({ type: ErrorResponse, description: 'VERSION_CONFLICT, DOCUMENT_DELETED, DOCUMENT_NOT_REPLACEABLE' })
  replace(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: ReplaceDocumentDto,
    @ReqContext() ctx: RequestContext,
  ) {
    return this.documents.replace(u.id, id, file, dto.expectedVersion, ctx);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Rename or recategorise' })
  @ApiOkResponse({ type: DocumentDetailDto })
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDocumentDto, @ReqContext() ctx: RequestContext) {
    return this.documents.updateMetadata(u.id, id, dto, ctx);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete from my library (files kept until the retention policy removes them)' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ type: ErrorResponse, description: 'DOCUMENT_ALREADY_DELETED' })
  remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) {
    return this.documents.remove(u.id, id, ctx);
  }

  @Post(':id/share')
  @ApiOperation({ summary: 'Attach the current version to one of my in-progress consultations' })
  @ApiCreatedResponse({ type: ShareResultDto })
  @ApiConflictResponse({ type: ErrorResponse, description: 'ALREADY_SHARED, PERSON_MISMATCH, CONSULTATION_CLOSED, CONSULTATION_NOT_ACTIVE' })
  share(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ShareDocumentDto, @ReqContext() ctx: RequestContext) {
    return this.documents.share(u.id, id, dto.consultationId, ctx);
  }
}

function toFileResponse(opened: { stream: import('node:stream').Readable; sizeBytes: number; mimeType: string; fileName: string }, res: Response) {
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  return new StreamableFile(opened.stream, {
    type: opened.mimeType,
    length: opened.sizeBytes,
    disposition: `${opened.mimeType === 'application/pdf' ? 'attachment' : 'inline'}; filename="${opened.fileName}"`,
  });
}
