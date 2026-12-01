import { randomInt } from 'node:crypto';

// No 0/O, 1/I/L: codes are read aloud and typed from WhatsApp messages.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const REFERRAL_CODE_LENGTH = 8; // 31^8 ≈ 8.5 × 10^11 combinations (~40 bits) — not guessable in practice

/** A new random referral code from a cryptographically secure source. */
export function generateReferralCode(): string {
  let code = '';
  for (let i = 0; i < REFERRAL_CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

/**
 * Normalise what a patient or link supplies: trim, upper-case, drop spaces and dashes.
 * Returns null if it cannot be a valid code (wrong length or characters) — no database lookup needed.
 */
export function normaliseReferralCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const code = input.trim().toUpperCase().replace(/[\s-]/g, '');
  if (code.length !== REFERRAL_CODE_LENGTH) return null;
  for (const ch of code) if (!ALPHABET.includes(ch)) return null;
  return code;
}
