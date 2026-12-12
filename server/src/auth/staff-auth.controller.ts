import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import type { AuthUser, RequestContext } from './auth.types';
import { CurrentUser, Public, ReqContext, Roles } from './decorators';
import { ErrorResponse } from './dto/auth-responses.dto';
import { StaffAuthResponse, StaffLoginDto, StaffProfileResponse, StaffResetConfirmDto, StaffResetRequestDto } from './dto/staff-auth.dto';
import { StaffAuthService } from './staff-auth.service';

@ApiTags('Staff auth')
@Controller('auth/staff')
export class StaffAuthController {
  constructor(private readonly staffAuth: StaffAuthService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Backend Team login' })
  @ApiOkResponse({ type: StaffAuthResponse })
  @ApiUnauthorizedResponse({ type: ErrorResponse })
  login(@Body() dto: StaffLoginDto, @ReqContext() ctx: RequestContext): Promise<StaffAuthResponse> {
    return this.staffAuth.login(dto.email, dto.password, ctx);
  }

  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({ summary: 'The signed-in staff user' })
  @ApiOkResponse({ type: StaffProfileResponse })
  me(@CurrentUser() user: AuthUser): Promise<StaffProfileResponse> {
    return this.staffAuth.me(user.id);
  }

  @Public()
  @Throttle({ default: { limit: 3, ttl: 15 * 60_000 } })
  @Post('password-reset/request')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Email a one-time reset link (always answers the same, whether or not the email matches)' })
  async requestReset(@Body() dto: StaffResetRequestDto, @ReqContext() ctx: RequestContext): Promise<void> {
    await this.staffAuth.requestReset(dto.email, ctx);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 15 * 60_000 } })
  @Post('password-reset/confirm')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Set a new password with a reset token; signs out every session' })
  @ApiUnauthorizedResponse({ type: ErrorResponse })
  async confirmReset(@Body() dto: StaffResetConfirmDto, @ReqContext() ctx: RequestContext): Promise<void> {
    await this.staffAuth.confirmReset(dto.token, dto.password, ctx);
  }
}
