import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import { AuditAction, AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser, RequestContext } from './auth.types';
import { CurrentUser, Public, ReqContext } from './decorators';
import { DoctorAuthService } from './doctor-auth.service';
import { ErrorResponse, TokensResponse } from './dto/auth-responses.dto';
import { RefreshTokenDto } from './dto/doctor-auth.dto';
import { StaffAuthService } from './staff-auth.service';
import { TokenService } from './token.service';

/** Session endpoints shared by every role. */
@ApiTags('Auth sessions')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly tokens: TokenService,
    private readonly doctorAuth: DoctorAuthService,
    private readonly staffAuth: StaffAuthService,
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Exchange a refresh token for a new token pair',
    description: 'The old refresh token stops working. Re-using an old token signs out every device in that login.',
  })
  @ApiOkResponse({ type: TokensResponse })
  @ApiUnauthorizedResponse({ type: ErrorResponse })
  refresh(@Body() dto: RefreshTokenDto, @ReqContext() ctx: RequestContext): Promise<TokensResponse> {
    return this.tokens.refresh(dto.refreshToken, ctx, async (role, subjectId) => {
      switch (role) {
        case UserRole.DOCTOR:
          return this.doctorAuth.isActiveDoctor(subjectId);
        case UserRole.VERIFIER:
        case UserRole.OWNER:
          return this.staffAuth.isActiveStaff(role, subjectId);
        case UserRole.PATIENT:
          return !!(await this.prisma.patient.findUnique({ where: { id: subjectId }, select: { id: true } }));
        default:
          return false; // other roles are added with their modules
      }
    });
  }

  @ApiBearerAuth()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Sign out the current session' })
  @ApiNoContentResponse()
  @ApiUnauthorizedResponse({ type: ErrorResponse })
  async logout(@CurrentUser() user: AuthUser, @ReqContext() ctx: RequestContext): Promise<void> {
    await this.tokens.revokeSession(user.sessionId);
    await this.audit.recordSafely({
      action: AuditAction.SESSION_LOGGED_OUT,
      actorRole: user.role,
      actorId: user.id,
      targetType: 'AuthSession',
      targetId: user.sessionId,
      ipAddress: ctx.ipAddress,
    });
  }
}
