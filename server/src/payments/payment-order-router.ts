import { Injectable, Logger } from '@nestjs/common';
import type { GatewayPayment, PaymentGateway } from './gateway/payment-gateway';

/**
 * Another payment domain that owns gateway orders (Phase 10: doctor subscription billing). The single Razorpay
 * webhook first looks for a consultation payment; an order it does not know is offered to these handlers.
 * A handler returns true only when the order is one of ITS orders (it then settled it), false otherwise.
 */
export interface GatewayOrderHandler {
  readonly domain: string;
  settleGatewayOrder(orderId: string, payment: GatewayPayment, gateway: PaymentGateway): Promise<boolean>;
}

/** Routes webhook evidence for non-consultation orders. Domains register themselves at module init. */
@Injectable()
export class PaymentOrderRouter {
  private readonly logger = new Logger(PaymentOrderRouter.name);
  private readonly handlers: GatewayOrderHandler[] = [];

  register(handler: GatewayOrderHandler): void {
    if (this.handlers.some((h) => h.domain === handler.domain)) return;
    this.handlers.push(handler);
    this.logger.log(`Gateway order handler registered: ${handler.domain}`);
  }

  /** True if some domain recognised (and settled) the order. */
  async route(orderId: string, payment: GatewayPayment, gateway: PaymentGateway): Promise<boolean> {
    for (const h of this.handlers) {
      if (await h.settleGatewayOrder(orderId, payment, gateway)) return true;
    }
    return false;
  }
}
