import { Logger } from '@nestjs/common';

/** One outgoing email. Plain text only (no tracking pixels, no remote content). */
export interface OutgoingEmail {
  from: string;
  to: string;
  subject: string;
  text: string;
  /** Stable id for provider-side idempotency where supported (the outbox row id). */
  idempotencyKey: string;
}

/**
 * Pluggable email provider. Implementations must throw EmailTransientError for retryable failures (timeouts,
 * 429, 5xx) and EmailPermanentError for ones that will never succeed (invalid address, rejected sender).
 */
export interface EmailTransport {
  readonly name: string;
  send(email: OutgoingEmail): Promise<{ messageId: string }>;
}

export const EMAIL_TRANSPORT = Symbol('EMAIL_TRANSPORT');

export class EmailTransientError extends Error {}
export class EmailPermanentError extends Error {}

/** Mask an address for logs: a****@example.com. */
export const maskEmail = (addr: string) => addr.replace(/^(.)[^@]*(@.*)$/, '$1****$2');

/**
 * Development transport: logs the masked recipient and subject — never the body — and reports success.
 * Refused in production by environment validation.
 */
export class LogEmailTransport implements EmailTransport {
  readonly name = 'log';
  private readonly logger = new Logger('Email');

  async send(email: OutgoingEmail): Promise<{ messageId: string }> {
    this.logger.log(`[dev email] to=${maskEmail(email.to)} subject="${email.subject}"`);
    return { messageId: `log-${email.idempotencyKey}` };
  }
}
