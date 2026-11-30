import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import type { AuthUser, RequestContext } from './auth.types';
import { CurrentUser, Public, ReqContext, Roles } from './decorators';
import { ErrorResponse } from './dto/auth-responses.dto';
import { StaffAuthResponse, StaffLoginDto, StaffProfileResponse } from './dto/staff-auth.dto';
import { StaffAuthService } from './staff-auth.service';

@ApiTags('Staff auth')
@Controller('auth/staff')
export class StaffAuthController {
  constructor(private readonly staffAuth: StaffAuthService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Backend verifier / platform owner login' })
  @ApiOkResponse({ type: StaffAuthResponse })
  @ApiUnauthorizedResponse({ type: ErrorResponse })
  login(@Body() dto: StaffLoginDto, @ReqContext() ctx: RequestContext): Promise<StaffAuthResponse> {
    return this.staffAuth.login(dto.email, dto.password, ctx);
  }

  @Roles(UserRole.VERIFIER, UserRole.OWNER)
  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({ summary: 'The signed-in staff user' })
  @ApiOkResponse({ type: StaffProfileResponse })
  me(@CurrentUser() user: AuthUser): Promise<StaffProfileResponse> {
    return this.staffAuth.me(user.id);
  }
}
