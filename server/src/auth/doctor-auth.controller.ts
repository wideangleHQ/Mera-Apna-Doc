import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import type { AuthUser, RequestContext } from './auth.types';
import { CurrentUser, Public, ReqContext, Roles } from './decorators';
import { DoctorAuthService } from './doctor-auth.service';
import { DoctorAuthResponse, DoctorProfileResponse, ErrorResponse } from './dto/auth-responses.dto';
import { DoctorLoginDto, RegisterDoctorDto } from './dto/doctor-auth.dto';

@ApiTags('Doctor auth')
@Controller('auth/doctor')
export class DoctorAuthController {
  constructor(private readonly doctorAuth: DoctorAuthService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  @ApiOperation({
    summary: 'Register a doctor (OP-01)',
    description:
      'Creates the account, starts the 30-day free trial and signs the doctor in. ' +
      'No admin approval: the doctor can use the app while NMC verification is PENDING. ' +
      'Signature and photo are uploaded later via the file-upload endpoints.',
  })
  @ApiCreatedResponse({ type: DoctorAuthResponse })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiConflictResponse({ type: ErrorResponse, description: 'Mobile number already registered' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse })
  register(@Body() dto: RegisterDoctorDto, @ReqContext() ctx: RequestContext): Promise<DoctorAuthResponse> {
    return this.doctorAuth.register(dto, ctx);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Doctor login with mobile number and password (OP-02)' })
  @ApiOkResponse({ type: DoctorAuthResponse })
  @ApiBadRequestResponse({ type: ErrorResponse })
  @ApiUnauthorizedResponse({ type: ErrorResponse, description: 'Invalid mobile number or password' })
  @ApiTooManyRequestsResponse({ type: ErrorResponse })
  login(@Body() dto: DoctorLoginDto, @ReqContext() ctx: RequestContext): Promise<DoctorAuthResponse> {
    return this.doctorAuth.login(dto, ctx);
  }

  @Roles(UserRole.DOCTOR)
  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({ summary: 'The signed-in doctor’s profile' })
  @ApiOkResponse({ type: DoctorProfileResponse })
  @ApiUnauthorizedResponse({ type: ErrorResponse })
  me(@CurrentUser() user: AuthUser): Promise<DoctorProfileResponse> {
    return this.doctorAuth.me(user.id);
  }
}
