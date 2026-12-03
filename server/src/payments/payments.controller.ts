import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiExcludeEndpoint,
  ApiNotFoundResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { PaymentStatus, UserRole } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import type { Request } from 'express';
import type { AuthUser, RequestContext } from '../auth/auth.types';
import { CurrentUser, Public, ReqContext, Roles } from '../auth/decorators';
import { ErrorResponse } from '../auth/dto/auth-responses.dto';
import { PrismaService } from '../prisma/prisma.service';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { PaymentWebhookService } from './payment-webhook.service';
import { PaymentsService } from './payments.service';

const REFERENCE = /^mp_[A-Za-z0-9_-]{20}$/;

export class VerifyCheckoutDto {
  @ApiProperty({ example: 'order_N8fJ3kLm2pQr4s', description: 'razorpay_order_id from the checkout success callback' })
  @Matches(/^order_[A-Za-z0-9]{6,40}$/, { message: 'gatewayOrderId is invalid' })
  gatewayOrderId: string;

  @ApiProperty({ example: 'pay_N8fJ9xYz1aBc2d', description: 'razorpay_payment_id from the checkout success callback' })
  @Matches(/^pay_[A-Za-z0-9]{6,40}$/, { message: 'gatewayPaymentId is invalid' })
  gatewayPaymentId: string;

  @ApiProperty({ description: 'razorpay_signature from the checkout success callback (64 hex chars)' })
  @Matches(/^[0-9a-f]{64}$/, { message: 'signature is invalid' })
  signature: string;
}

export class ListPaymentsQuery {
  @ApiPropertyOptional({ enum: PaymentStatus })
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @ApiPropertyOptional({ description: 'Only payments flagged for staff review' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  requiresReview?: boolean;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 25 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 25;
}

const paymentNotFound = () => new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Payment not found.' });
/** Malformed references get the same 404 as unknown ones, without a database lookup. */
const parseReference = (ref: string) => {
  if (!REFERENCE.test(ref)) throw paymentNotFound();
  return ref;
};

/** Patient payment endpoints. Patients only; every payment is scoped to the signed-in patient. */
@ApiTags('Payments')
@ApiBearerAuth()
@Roles(UserRole.PATIENT)
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('consultations/:consultationId/checkout')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Start (or resume) paying ₹101 for one of my consultations',
    description:
      'Returns what the Razorpay Checkout widget needs. The amount is set by the server. Repeated calls within ' +
      'a few minutes return the same order (reused: true) instead of creating a new one.',
  })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'CONSULTATION_NOT_FOUND' })
  @ApiConflictResponse({ type: ErrorResponse, description: 'CONSULTATION_ALREADY_PAID, PAYMENT_IN_PROGRESS, DOCTOR_UNAVAILABLE' })
  @ApiServiceUnavailableResponse({ type: ErrorResponse, description: 'PAYMENTS_NOT_CONFIGURED, PAYMENT_GATEWAY_UNAVAILABLE' })
  checkout(
    @CurrentUser() user: AuthUser,
    @Param('consultationId', ParseUUIDPipe) consultationId: string,
    @ReqContext() ctx: RequestContext,
  ) {
    return this.payments.initiate(user.id, consultationId, ctx);
  }

  @Post(':reference/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Report the checkout result (verified server-side)',
    description:
      'Send the three values from the Razorpay success callback. The server checks the signature against the order it ' +
      'created, then asks Razorpay directly; only Razorpay’s answer activates the consultation. Safe to repeat.',
  })
  @ApiBadRequestResponse({ type: ErrorResponse, description: 'PAYMENT_SIGNATURE_INVALID' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'PAYMENT_NOT_FOUND' })
  verify(@CurrentUser() user: AuthUser, @Param('reference') reference: string, @Body() dto: VerifyCheckoutDto, @ReqContext() ctx: RequestContext) {
    return this.payments.verifyCheckout(user.id, parseReference(reference), dto, ctx);
  }

  @Get(':reference')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Payment status (re-checked with Razorpay while open)' })
  @ApiNotFoundResponse({ type: ErrorResponse, description: 'PAYMENT_NOT_FOUND' })
  status(@CurrentUser() user: AuthUser, @Param('reference') reference: string) {
    return this.payments.status(user.id, parseReference(reference));
  }

  @Get('consultations/:consultationId')
  @ApiOperation({ summary: 'All payment attempts for one of my consultations' })
  list(@CurrentUser() user: AuthUser, @Param('consultationId', ParseUUIDPipe) consultationId: string) {
    return this.payments.listForConsultation(user.id, consultationId);
  }
}

/**
 * Razorpay webhook receiver. Public (Razorpay cannot log in) but authenticated by HMAC over the raw body.
 * Not rate-limited: retries and bursts are legitimate, and unsigned requests are rejected before any work.
 */
@ApiTags('Payments')
@Public()
@SkipThrottle()
@Controller('payments/webhooks')
export class PaymentWebhookController {
  constructor(private readonly webhooks: PaymentWebhookService) {}

  @Post('razorpay')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint() // server-to-server; not for app developers
  async razorpay(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers('x-razorpay-signature') signature: string | undefined,
    @Headers('x-razorpay-event-id') eventId: string | undefined,
  ) {
    const outcome = await this.webhooks.handle(req.rawBody, signature, eventId, req.ip ?? null);
    return { status: outcome };
  }
}

/** Backend operations: payment look-over queue (OPS-02) and reconciliation. Verifier and owner only. */
@ApiTags('Backend: payments')
@ApiBearerAuth()
@Roles(UserRole.VERIFIER, UserRole.OWNER)
@Controller('admin/payments')
export class AdminPaymentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reconciliation: PaymentReconciliationService,
    private readonly webhooks: PaymentWebhookService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Payments by status — default: UNDER_VERIFICATION, plus anything flagged for review' })
  async list(@Query() q: ListPaymentsQuery) {
    const where = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.requiresReview !== undefined ? { requiresReview: q.requiresReview } : {}),
      ...(!q.status && q.requiresReview === undefined
        ? { OR: [{ status: PaymentStatus.UNDER_VERIFICATION }, { requiresReview: true }] }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { consultation: { select: { publicId: true, status: true } }, events: { orderBy: { id: 'asc' } } },
      }),
      this.prisma.payment.count({ where }),
    ]);
    return {
      items: items.map((p) => ({
        reference: p.reference,
        status: p.status,
        amountPaise: p.amountPaise,
        currency: p.currency,
        gateway: p.gateway,
        gatewayOrderId: p.gatewayOrderId,
        gatewayPaymentId: p.gatewayPaymentId,
        gatewayStatus: p.gatewayStatus,
        failureCode: p.failureCode,
        failureReason: p.failureReason,
        requiresReview: p.requiresReview,
        reviewReason: p.reviewReason,
        consultation: { id: p.consultationId, consultationId: p.consultation.publicId, status: p.consultation.status },
        history: p.events.map((e) => ({ from: e.fromStatus, to: e.toStatus, source: e.source, note: e.note, at: e.createdAt.toISOString() })),
        createdAt: p.createdAt.toISOString(),
        paidAt: p.paidAt?.toISOString() ?? null,
        lastCheckedAt: p.lastCheckedAt?.toISOString() ?? null,
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  @Post(':reference/refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Re-check one payment with Razorpay now (manual look-over, PAY-06)' })
  async refresh(@Param('reference') reference: string) {
    const p = await this.prisma.payment.findUnique({ where: { reference: parseReference(reference) }, select: { id: true } });
    if (!p) throw paymentNotFound();
    const r = await this.reconciliation.reconcileOne(p.id, 'RECONCILIATION');
    return { reference, status: r.payment.status, changed: r.changed, activated: r.activated };
  }

  @Post('reconcile')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Reconcile all open payments and re-run failed webhook deliveries' })
  async reconcile() {
    const report = await this.reconciliation.reconcileOpenPayments();
    report.webhooksReprocessed = await this.webhooks.reprocessFailed();
    return report;
  }
}
