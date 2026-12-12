import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Put,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import type { Response } from 'express';
import type { AuthUser, RequestContext } from '../auth/auth.types';
import { CurrentUser, ReqContext, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { DoctorFileKind, DoctorFilesService } from './doctor-files.service';

class UploadedDoctorFileResponse {
  @ApiProperty({ enum: ['photo', 'signature', 'certificate'] }) kind: DoctorFileKind;
  @ApiProperty({ example: 'image/png', description: 'Type detected from the file content' }) mimeType: string;
  @ApiProperty({ example: 48213 }) sizeBytes: number;
  @ApiProperty({ format: 'date-time' }) uploadedAt: string;
  @ApiProperty({ description: 'True if this replaced an existing file' }) replaced: boolean;
}

const uploadBody = {
  schema: {
    type: 'object',
    required: ['file'],
    properties: { file: { type: 'string', format: 'binary' } },
  },
};

const UPLOAD_DESCRIPTION =
  'multipart/form-data with one field "file". Allowed types and maximum size come from server configuration ' +
  '(pending client decision OI-13); if not configured, returns 503 UPLOAD_POLICY_NOT_CONFIGURED. ' +
  'The file type is detected from its content; the extension and declared type must match it. ' +
  'Errors carry a code: FILE_REQUIRED, EMPTY_FILE, FILE_TOO_LARGE, INVALID_FILENAME, UNSUPPORTED_FILE_TYPE, ' +
  'FILE_TYPE_MISMATCH, MALFORMED_FILE, STORAGE_UNAVAILABLE.';

const imageResponse = { description: 'The image bytes', schema: { type: 'string', format: 'binary' } };

/**
 * The signed-in doctor's own photo and signature. Doctor-only: staff and patients get 403.
 * There is no doctor id in these routes — the doctor is always the caller.
 */
@ApiTags('Doctor files')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponse, description: 'Not a doctor' })
@Roles(UserRole.DOCTOR)
@Controller('doctors/me')
export class DoctorFilesController {
  constructor(private readonly files: DoctorFilesService) {}

  // ---------- photo ----------

  @Put('photo')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody(uploadBody)
  @ApiOperation({ summary: 'Upload or replace my profile photo', description: UPLOAD_DESCRIPTION })
  @ApiOkResponse({ type: UploadedDoctorFileResponse })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiPayloadTooLargeResponse({ type: ErrorResponse })
  @ApiServiceUnavailableResponse({ type: ErrorResponse })
  uploadPhoto(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @ReqContext() ctx: RequestContext) {
    return this.files.upload(user.id, 'photo', file, ctx);
  }

  @Get('photo')
  @ApiProduces('image/jpeg', 'image/png', 'image/webp')
  @ApiOperation({ summary: 'Download my profile photo' })
  @ApiOkResponse(imageResponse)
  @ApiNotFoundResponse({ type: ErrorResponse })
  getPhoto(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    return this.stream(user.id, 'photo', res);
  }

  @Delete('photo')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete my profile photo' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  deletePhoto(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestContext) {
    return this.files.remove(user.id, 'photo', ctx);
  }

  // ---------- signature ----------

  @Put('signature')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody(uploadBody)
  @ApiOperation({ summary: 'Upload or replace my signature image', description: UPLOAD_DESCRIPTION })
  @ApiOkResponse({ type: UploadedDoctorFileResponse })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiPayloadTooLargeResponse({ type: ErrorResponse })
  @ApiServiceUnavailableResponse({ type: ErrorResponse })
  uploadSignature(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @ReqContext() ctx: RequestContext,
  ) {
    return this.files.upload(user.id, 'signature', file, ctx);
  }

  @Get('signature')
  @ApiProduces('image/jpeg', 'image/png', 'image/webp')
  @ApiOperation({ summary: 'Download my signature image' })
  @ApiOkResponse(imageResponse)
  @ApiNotFoundResponse({ type: ErrorResponse })
  getSignature(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    return this.stream(user.id, 'signature', res);
  }

  @Delete('signature')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete my signature image' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  deleteSignature(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestContext) {
    return this.files.remove(user.id, 'signature', ctx);
  }

  // ---------- registration certificate ----------

  @Put('registration-certificate')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiBody(uploadBody)
  @ApiOperation({ summary: 'Upload or replace my medical registration certificate (image or PDF)', description: UPLOAD_DESCRIPTION })
  @ApiOkResponse({ type: UploadedDoctorFileResponse })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiPayloadTooLargeResponse({ type: ErrorResponse })
  @ApiServiceUnavailableResponse({ type: ErrorResponse })
  uploadCertificate(@CurrentUser() user: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @ReqContext() ctx: RequestContext) {
    return this.files.upload(user.id, 'certificate', file, ctx);
  }

  @Get('registration-certificate')
  @ApiProduces('image/jpeg', 'image/png', 'application/pdf')
  @ApiOperation({ summary: 'View my registration certificate (private; streamed after the ownership check)' })
  @ApiOkResponse(imageResponse)
  @ApiNotFoundResponse({ type: ErrorResponse })
  getCertificate(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    return this.stream(user.id, 'certificate', res);
  }

  @Delete('registration-certificate')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete my registration certificate' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponse })
  deleteCertificate(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestContext) {
    return this.files.remove(user.id, 'certificate', ctx);
  }

  private async stream(doctorId: string, kind: DoctorFileKind, res: Response): Promise<StreamableFile> {
    return toPrivateFileResponse(await this.files.open(doctorId, kind), kind, res);
  }
}

/** Stream a private file: correct type/length, shown inline, never cached by browsers or proxies. */
function toPrivateFileResponse(
  opened: Awaited<ReturnType<DoctorFilesService['open']>>,
  kind: DoctorFileKind,
  res: Response,
): StreamableFile {
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  return new StreamableFile(opened.stream, {
    type: opened.file.mimeType,
    length: opened.sizeBytes,
    disposition: `inline; filename="${kind}.${opened.extension}"`,
  });
}

/**
 * Backend team (verifier / owner): read-only view of a doctor's photo and signature, e.g. while checking the NMC
 * register. Every view is audited. Staff cannot upload, replace or delete doctor files.
 */
@ApiTags('Backend: doctor files')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponse, description: 'Not a verifier or owner' })
@Roles(UserRole.ADMIN)
@Controller('admin/doctors/:id')
export class AdminDoctorFilesController {
  constructor(private readonly files: DoctorFilesService) {}

  @Get('photo')
  @ApiProduces('image/jpeg', 'image/png', 'image/webp')
  @ApiOperation({ summary: "View a doctor's profile photo (audited)" })
  @ApiOkResponse(imageResponse)
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'Unknown/deleted doctor, or no photo uploaded' })
  async photo(
    @Param('id', ParseUUIDPipe) doctorId: string,
    @CurrentUser() user: AuthUser,
    @ReqContext() ctx: RequestContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    return toPrivateFileResponse(await this.files.openForStaff(doctorId, 'photo', user, ctx), 'photo', res);
  }

  @Get('signature')
  @ApiProduces('image/jpeg', 'image/png', 'image/webp')
  @ApiOperation({ summary: "View a doctor's signature image (audited)" })
  @ApiOkResponse(imageResponse)
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'Unknown/deleted doctor, or no signature uploaded' })
  async signature(
    @Param('id', ParseUUIDPipe) doctorId: string,
    @CurrentUser() user: AuthUser,
    @ReqContext() ctx: RequestContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    return toPrivateFileResponse(await this.files.openForStaff(doctorId, 'signature', user, ctx), 'signature', res);
  }

  @Get('registration-certificate')
  @ApiProduces('image/jpeg', 'image/png', 'application/pdf')
  @ApiOperation({ summary: "View a doctor's registration certificate (audited)" })
  @ApiOkResponse(imageResponse)
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'Unknown/deleted doctor, or no certificate uploaded' })
  async certificate(
    @Param('id', ParseUUIDPipe) doctorId: string,
    @CurrentUser() user: AuthUser,
    @ReqContext() ctx: RequestContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    return toPrivateFileResponse(await this.files.openForStaff(doctorId, 'certificate', user, ctx), 'certificate', res);
  }
}
