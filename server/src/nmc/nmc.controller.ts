import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { AuthUser, RequestContext } from '../auth/auth.types';
import { CurrentUser, ReqContext, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { ListNmcQuery, NmcReviewItem, NmcReviewPage, RejectNmcDto } from './nmc.dto';
import { NmcService } from './nmc.service';

/** Backend operations: NMC verification queue (OPS-01). Verifier and platform owner only. */
@ApiTags('Backend: NMC verification')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponse, description: 'Not a verifier or owner' })
@Roles(UserRole.VERIFIER, UserRole.OWNER)
@Controller('admin/doctors')
export class NmcController {
  constructor(private readonly nmc: NmcService) {}

  @Get()
  @ApiOperation({ summary: 'Registrations by NMC status (default: PENDING, oldest first)' })
  @ApiOkResponse({ type: NmcReviewPage })
  list(@Query() query: ListNmcQuery): Promise<NmcReviewPage> {
    return this.nmc.list(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One registration, with the details needed to check the NMC register' })
  @ApiOkResponse({ type: NmcReviewItem })
  @ApiNotFoundResponse({ type: ErrorResponse })
  get(@Param('id', ParseUUIDPipe) id: string): Promise<NmcReviewItem> {
    return this.nmc.get(id);
  }

  @Post(':id/nmc/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record NMC verification as successful (OP-05)' })
  @ApiOkResponse({ type: NmcReviewItem })
  @ApiConflictResponse({ type: ErrorResponse, description: 'Already decided or deleted' })
  verify(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @ReqContext() ctx: RequestContext,
  ): Promise<NmcReviewItem> {
    return this.nmc.verify(id, user, ctx);
  }

  @Post(':id/nmc/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reject NMC verification with a reason (OP-05)',
    description: 'Notifies the doctor with the reason, then deletes the account and ends all its sessions. Final.',
  })
  @ApiOkResponse({ type: NmcReviewItem })
  @ApiConflictResponse({ type: ErrorResponse, description: 'Already decided or deleted' })
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectNmcDto,
    @CurrentUser() user: AuthUser,
    @ReqContext() ctx: RequestContext,
  ): Promise<NmcReviewItem> {
    return this.nmc.reject(id, dto.reason, user, ctx);
  }
}
