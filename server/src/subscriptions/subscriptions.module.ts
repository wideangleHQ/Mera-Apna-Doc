import { Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module';
import { DoctorBillingService } from './doctor-billing.service';
import { DoctorPaymentSettlementService } from './doctor-payment-settlement.service';
import { SubscriptionReportsService } from './subscription-reports.service';
import { SubscriptionStateService } from './subscription-state.service';
import { DoctorSubscriptionController, OwnerSubscriptionsController } from './subscriptions.controller';

/**
 * Phase 10 — doctor subscription & billing. Reuses the Phase 6 Razorpay client and webhook (via PaymentsModule's
 * exported gateway and order router); stores everything in its own tables, never in consultation payments.
 * SubscriptionStateService.evaluateAll / sendDueReminders and DoctorBillingService.reconcileOpen are the entry
 * points for the Phase 12 scheduler; no timer is started here.
 */
@Module({
  imports: [PaymentsModule],
  controllers: [DoctorSubscriptionController, OwnerSubscriptionsController],
  providers: [SubscriptionStateService, DoctorPaymentSettlementService, DoctorBillingService, SubscriptionReportsService],
  exports: [SubscriptionStateService, DoctorBillingService],
})
export class SubscriptionsModule {}
