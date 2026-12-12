import { Body, Controller, Get, HttpCode, HttpStatus, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { DoctorPaymentPurpose, DoctorServiceStatus, PaymentStatus, SubscriptionFeeType, UserRole } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDate, IsEnum, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import type { AuthUser, RequestContext } from '../auth/auth.types';
import { CurrentUser, ReqContext, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { VerifyCheckoutDto } from '../payments/payments.controller';
import { DoctorBillingService } from './doctor-billing.service';
import { SubscriptionReportsService } from './subscription-reports.service';

const DOCTOR_REFERENCE = /^dp_[A-Za-z0-9_-]{20}$/;
/** Malformed references get the same 404 as unknown ones, without a database lookup. */
const parseReference = (ref: string) => {
  if (!DOCTOR_REFERENCE.test(ref)) throw new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Payment not found.' });
  return ref;
};
const toBool = ({ value }: { value: unknown }) => (value === true || value === 'true' ? true : value === false || value === 'false' ? false : value);

export class PageQuery {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 25, maximum: 100 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 25;
}

export class SubscriptionCheckoutDto {
  @ApiProperty({ enum: ['ONBOARDING', 'PLAN'], description: 'What to pay: the one-time onboarding fee, or a plan' })
  @IsIn(['ONBOARDING', 'PLAN'])
  kind: 'ONBOARDING' | 'PLAN';

  @ApiPropertyOptional({ example: 'QUARTERLY', description: 'Plan code (required for kind PLAN; see GET …/plans)' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z_]{2,32}$/, { message: 'planCode is invalid' })
  planCode?: string;
}

/** Doctor's own subscription and billing (OP-28, OP-29). Every record is scoped to the signed-in doctor. */
@ApiTags('Doctor subscription')
@ApiBearerAuth()
@Roles(UserRole.DOCTOR)
@Controller('doctors/me/subscription')
export class DoctorSubscriptionController {
  constructor(private readonly billing: DoctorBillingService) {}

  @Get()
  @ApiOperation({
    summary: 'My subscription: status, trial, onboarding fee, plan period, dues and deadlines',
    description: 'Status is evaluated at request time. BUFFER / HARD_PAUSED block NEW consultations only.',
  })
  overview(@CurrentUser() user: AuthUser) {
    return this.billing.overview(user.id);
  }

  @Get('plans')
  @ApiOperation({ summary: 'Available plans and the one-time onboarding fee (prices in paise, set by the server)' })
  plans() {
    return this.billing.plans();
  }

  @Post('checkout')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Start (or resume) paying the onboarding fee or a plan',
    description:
      'Returns what the Razorpay Checkout widget needs. Amount and purpose are decided by the server. Repeated calls ' +
      'within a few minutes return the same order (reused: true). Paying a plan while one is running adds the new ' +
      'period after the current one ends.',
  })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'Validation failed' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'PLAN_NOT_FOUND' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'ONBOARDING_ALREADY_PAID, PAYMENT_IN_PROGRESS' })
  @ApiServiceUnavailableResponse({ type: ErrorResponse, description: 'PAYMENTS_NOT_CONFIGURED, PAYMENT_GATEWAY_UNAVAILABLE' })
  checkout(@CurrentUser() user: AuthUser, @Body() dto: SubscriptionCheckoutDto, @ReqContext() ctx: RequestContext) {
    return this.billing.checkout(user.id, dto, ctx);
  }

  @Post('payments/:reference/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Report the checkout result (verified server-side)',
    description: 'Send the three values from the Razorpay success callback. Only Razorpay’s own answer grants anything. Safe to repeat.',
  })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'PAYMENT_SIGNATURE_INVALID' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'PAYMENT_NOT_FOUND' })
  verify(@CurrentUser() user: AuthUser, @Param('reference') reference: string, @Body() dto: VerifyCheckoutDto, @ReqContext() ctx: RequestContext) {
    return this.billing.verify(user.id, parseReference(reference), dto, ctx);
  }

  @Get('payments/:reference')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'One of my billing payments (re-checked with Razorpay while open)' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'PAYMENT_NOT_FOUND' })
  status(@CurrentUser() user: AuthUser, @Param('reference') reference: string) {
    return this.billing.status(user.id, parseReference(reference));
  }

  @Get('payments')
  @ApiOperation({ summary: 'My billing payments, newest first' })
  payments(@CurrentUser() user: AuthUser, @Query() q: PageQuery) {
    return this.billing.listPayments(user.id, q.page, q.pageSize);
  }

  @Get('history')
  @ApiOperation({ summary: 'My paid charges (onboarding, plan periods) and service-status history' })
  history(@CurrentUser() user: AuthUser, @Query() q: PageQuery) {
    return this.billing.history(user.id, q.page, q.pageSize);
  }
}

// ------------------------------------------------------------------------------------------------ owner reports

export class OwnerDoctorsQuery extends PageQuery {
  @ApiPropertyOptional({ enum: DoctorServiceStatus, description: 'Computed status' })
  @IsOptional()
  @IsEnum(DoctorServiceStatus)
  status?: DoctorServiceStatus;

  @ApiPropertyOptional({ description: 'Name, mobile or email contains' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class ExpiringQuery extends PageQuery {
  @ApiPropertyOptional({ default: 7, minimum: 1, maximum: 90 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(90)
  withinDays: number = 7;
}

export class PausedQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['BUFFER', 'HARD_PAUSED'] })
  @IsOptional()
  @IsIn(['BUFFER', 'HARD_PAUSED'])
  status?: 'BUFFER' | 'HARD_PAUSED';
}

export class DateRangeQuery {
  @ApiPropertyOptional({ format: 'date-time', description: 'Inclusive start (payment time)' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({ format: 'date-time', description: 'Exclusive end (payment time)' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;
}

export class OwnerPaymentsQuery extends PageQuery {
  @ApiPropertyOptional({ enum: PaymentStatus })
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @ApiPropertyOptional({ enum: SubscriptionFeeType })
  @IsOptional()
  @IsEnum(SubscriptionFeeType)
  feeType?: SubscriptionFeeType;

  @ApiPropertyOptional({ enum: DoctorPaymentPurpose })
  @IsOptional()
  @IsEnum(DoctorPaymentPurpose)
  purpose?: DoctorPaymentPurpose;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  requiresReview?: boolean;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;
}

/**
 * Owner reports and lists (approved scope: read-only — no manual pause/restore, no extensions, no price editing).
 * Owner only; verifiers have no access to billing.
 */
@ApiTags('Backend: subscriptions')
@ApiBearerAuth()
@Roles(UserRole.ADMIN)
@Controller('admin/subscriptions')
export class OwnerSubscriptionsController {
  constructor(private readonly reports: SubscriptionReportsService) {}

  @Get('doctors')
  @ApiOperation({ summary: 'Doctors with their subscription status (computed now), filterable, paginated' })
  doctors(@Query() q: OwnerDoctorsQuery) {
    return this.reports.listDoctors(q);
  }

  @Get('doctors/:doctorId')
  @ApiOperation({ summary: 'One doctor: status, deadlines, paid charges, payments and history' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'DOCTOR_NOT_FOUND' })
  doctor(@Param('doctorId', ParseUUIDPipe) doctorId: string) {
    return this.reports.doctorDetail(doctorId);
  }

  @Get('expiring')
  @ApiOperation({ summary: 'Doctors with a payment (plan or onboarding fee) falling due soon' })
  expiring(@Query() q: ExpiringQuery) {
    return this.reports.expiring(q);
  }

  @Get('paused')
  @ApiOperation({ summary: 'Doctors in BUFFER or HARD_PAUSED (not accepting new consultations)' })
  paused(@Query() q: PausedQuery) {
    return this.reports.paused(q);
  }

  @Get('payments')
  @ApiOperation({ summary: 'Doctor billing payments with filters (status, fee type, purpose, review, date range)' })
  payments(@Query() q: OwnerPaymentsQuery) {
    return this.reports.listPayments(q);
  }

  @Get('revenue')
  @ApiOperation({
    summary: 'Revenue from verified payments only — onboarding vs plans, by plan',
    description: 'Counts only captured payments applied to a subscription. Captured payments under review are shown separately.',
  })
  revenue(@Query() q: DateRangeQuery) {
    return this.reports.revenue(q);
  }

  @Get('plans/stats')
  @ApiOperation({ summary: 'Per-plan statistics and doctors by status' })
  planStats() {
    return this.reports.planStats();
  }
}
