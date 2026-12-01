import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiBearerAuth, ApiNotFoundResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';
import type { Response } from 'express';
import type { AuthUser, RequestContext } from '../auth/auth.types';
import { CurrentUser, Public, ReqContext, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { normalizeIndianMobile } from '../common/mobile';
import { DoctorFilesService } from '../doctors/doctor-files.service';
import { InvitationsService } from './invitations.service';

export class CreateInvitationDto {
  @ApiProperty({ example: 'Ravi Kumar', description: "Patient's name — its first 3 letters form part of the passcode" })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(/[A-Za-z].*[A-Za-z].*[A-Za-z]|^[A-Za-z]{1,2}$/, { message: 'patientName must contain letters' })
  patientName: string;

  @ApiProperty({ example: '9876543210', description: "Patient's mobile — only this number can sign in with the link" })
  @Transform(({ value }) => normalizeIndianMobile(value) ?? value)
  @Matches(/^\+91[6-9]\d{9}$/, { message: 'mobile must be a valid 10-digit Indian mobile number' })
  mobile: string;
}

/** The signed-in doctor's personal patient invitations (client's referral flow). */
@ApiTags('Doctor invitations')
@ApiBearerAuth()
@Roles(UserRole.DOCTOR)
@Controller('doctors/me/invitations')
export class DoctorInvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Post()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Invite a patient: enter name + mobile, get a personal link',
    description:
      'The link carries the passcode (first 3 letters of the patient name + last 4 digits of the patient mobile). ' +
      'Only that mobile number can sign in with it. A new invitation to the same number replaces the previous one.',
  })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateInvitationDto, @ReqContext() ctx: RequestContext) {
    return this.invitations.create(user.id, dto, ctx);
  }

  @Get()
  @ApiOperation({ summary: 'My invitations, newest first' })
  list(@CurrentUser() user: AuthUser) {
    return this.invitations.list(user.id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke an invitation (the link stops working)' })
  @ApiNotFoundResponse({ type: ErrorResponse })
  revoke(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ReqContext() ctx: RequestContext) {
    return this.invitations.revoke(user.id, id, ctx);
  }
}

/** Public: what an invitation link opens. */
@ApiTags('Invitation (public)')
@Public()
@Throttle({ default: { limit: 30, ttl: 60_000 } })
@Controller('invitations')
export class PublicInvitationController {
  constructor(
    private readonly invitations: InvitationsService,
    private readonly doctorFiles: DoctorFilesService,
  ) {}

  @Get(':code')
  @ApiOperation({ summary: "Resolve an invitation: patient's first name, doctor, languages, availability" })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'INVITATION_NOT_FOUND' })
  resolve(@Param('code') code: string) {
    return this.invitations.resolvePublic(code);
  }

  @Get(':code/doctor-photo')
  @ApiOperation({ summary: "The inviting doctor's photo" })
  async photo(@Param('code') code: string, @Res({ passthrough: true }) res: Response) {
    const inv = await this.invitations.resolve(code);
    const opened = await this.doctorFiles.open(inv.doctorId, 'photo');
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return new StreamableFile(opened.stream, {
      type: opened.file.mimeType,
      length: opened.sizeBytes,
      disposition: `inline; filename="doctor.${opened.extension}"`,
    });
  }
}
