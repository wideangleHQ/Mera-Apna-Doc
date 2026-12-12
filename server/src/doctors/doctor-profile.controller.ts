import { Body, Controller, Get, Patch, Put } from '@nestjs/common';
import { ApiBadRequestResponse, ApiBearerAuth, ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import type { AuthUser, RequestContext } from '../auth/auth.types';
import { CurrentUser, ReqContext, Roles } from '../auth/decorators';
import { DoctorProfileResponse, ErrorResponse } from '../auth/dto/auth-responses.dto';
import { UpdateBankDetailsDto, UpdateDoctorProfileDto } from './doctor-profile.dto';
import { SaveLetterheadDto } from './letterhead.dto';
import { DoctorProfileService } from './doctor-profile.service';

/** The signed-in doctor's own profile. There is no doctor id in the route: the caller is always the doctor. */
@ApiTags('Doctor profile')
@ApiBearerAuth()
@ApiForbiddenResponse({ type: ErrorResponse, description: 'Not a doctor' })
@Roles(UserRole.DOCTOR)
@Controller('doctors/me/profile')
export class DoctorProfileController {
  constructor(private readonly profile: DoctorProfileService) {}

  @Get()
  @ApiOperation({ summary: 'My profile' })
  @ApiOkResponse({ type: DoctorProfileResponse })
  get(@CurrentUser() u: AuthUser) {
    return this.profile.get(u.id);
  }

  @Patch()
  @ApiOperation({
    summary: 'Update my profile details',
    description: 'Name, mobile number, registration number, council and referral code cannot be changed here.',
  })
  @ApiOkResponse({ type: DoctorProfileResponse })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Validation failed, or INVALID_DATE_OF_BIRTH' })
  update(@CurrentUser() u: AuthUser, @Body() dto: UpdateDoctorProfileDto, @ReqContext() ctx: RequestContext) {
    return this.profile.update(u.id, dto, ctx);
  }

  @Get('letterhead')
  @ApiOperation({ summary: 'My prescription letterhead: the saved copy and the published one (null until created)' })
  getLetterhead(@CurrentUser() u: AuthUser) {
    return this.profile.getLetterhead(u.id);
  }

  @Put('letterhead')
  @ApiOperation({ summary: 'Save my letterhead; publish=true uses it for new prescriptions. Issued ones never change.' })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Validation failed' })
  saveLetterhead(@CurrentUser() u: AuthUser, @Body() dto: SaveLetterheadDto, @ReqContext() ctx: RequestContext) {
    return this.profile.saveLetterhead(u.id, dto, ctx);
  }

  @Put('bank-details')
  @ApiOperation({ summary: 'Add or change my bank details', description: 'Responds with the profile; the account number is masked to its last four digits.' })
  @ApiOkResponse({ type: DoctorProfileResponse })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Validation failed, or ACCOUNT_NUMBER_REQUIRED' })
  updateBank(@CurrentUser() u: AuthUser, @Body() dto: UpdateBankDetailsDto, @ReqContext() ctx: RequestContext) {
    return this.profile.updateBankDetails(u.id, dto, ctx);
  }
}
