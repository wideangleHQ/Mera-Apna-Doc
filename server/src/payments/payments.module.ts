import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env';
import { PAYMENT_GATEWAY, PaymentGateway } from './gateway/payment-gateway';
import { RazorpayGateway } from './gateway/razorpay.gateway';
import { PaymentOrderRouter } from './payment-order-router';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { PaymentSettlementService } from './payment-settlement.service';
import { PaymentWebhookService } from './payment-webhook.service';
import { AdminPaymentsController, PaymentWebhookController, PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

@Module({
  controllers: [PaymentsController, PaymentWebhookController, AdminPaymentsController],
  providers: [
    {
      provide: PAYMENT_GATEWAY,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): PaymentGateway | null => {
        const keyId = config.get('RAZORPAY_KEY_ID', { infer: true });
        const keySecret = config.get('RAZORPAY_KEY_SECRET', { infer: true });
        const webhookSecret = config.get('RAZORPAY_WEBHOOK_SECRET', { infer: true });
        if (!keyId || !keySecret || !webhookSecret) {
          new Logger('Payments').warn('Razorpay is not configured: payment endpoints return 503 PAYMENTS_NOT_CONFIGURED.');
          return null;
        }
        new Logger('Payments').log(`Razorpay ${keyId.startsWith('rzp_live_') ? 'LIVE' : 'TEST'} mode`);
        return new RazorpayGateway({
          keyId,
          keySecret,
          webhookSecret,
          previousWebhookSecret: config.get('RAZORPAY_WEBHOOK_SECRET_PREVIOUS', { infer: true }),
          timeoutMs: config.get('RAZORPAY_API_TIMEOUT_MS', { infer: true }),
        });
      },
    },
    PaymentOrderRouter,
    PaymentSettlementService,
    PaymentReconciliationService,
    PaymentWebhookService,
    PaymentsService,
  ],
  // The gateway client and order router are shared with doctor subscription billing (Phase 10): one Razorpay
  // integration, one webhook.
  exports: [PaymentReconciliationService, PaymentWebhookService, PAYMENT_GATEWAY, PaymentOrderRouter],
})
export class PaymentsModule {}
