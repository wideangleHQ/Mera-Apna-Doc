import { z } from 'zod';
import { ABSOLUTE_MAX_UPLOAD_BYTES, VERIFIABLE_TYPES, VerifiableMimeType, isVerifiableType } from '../file-storage/file-types';

const optionalTypeList = z
  .string()
  .optional()
  .transform((v, ctx): VerifiableMimeType[] | undefined => {
    if (v === undefined || v.trim() === '') return undefined;
    const types = [...new Set(v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))];
    const unknown = types.filter((t) => !isVerifiableType(t));
    if (unknown.length) {
      ctx.addIssue({
        code: 'custom',
        message: `unsupported type(s) ${unknown.join(', ')}. Allowed values: ${Object.keys(VERIFIABLE_TYPES).join(', ')}`,
      });
      return z.NEVER;
    }
    return types as VerifiableMimeType[];
  });

const optionalMaxBytes = z
  .union([z.literal('').transform(() => undefined), z.coerce.number().int().min(1).max(ABSOLUTE_MAX_UPLOAD_BYTES)])
  .optional();

const bool = z
  .enum(['true', 'false'])
  .default('true')
  .transform((v) => v === 'true');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),

  DATABASE_URL: z.url(),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),

  FIELD_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'FIELD_ENCRYPTION_KEY must be 32 bytes, base64-encoded'),

  // Argon2id work factor (NFR-03). Defaults ≈150 ms/hash: comparable to bcrypt cost 12, much stronger vs GPUs.
  // OWASP minimum is 19456 KiB / 2 iterations — never configure below it.
  PASSWORD_HASH_MEMORY_KIB: z.coerce.number().int().min(19456).max(1048576).default(65536),
  PASSWORD_HASH_TIME_COST: z.coerce.number().int().min(2).max(10).default(4),
  PASSWORD_HASH_PARALLELISM: z.coerce.number().int().min(1).max(8).default(1),

  RATE_LIMIT_ENABLED: bool,

  // Business rules — kept in config, not code (SRS deployment chapter).
  DOCTOR_TRIAL_DAYS: z.coerce.number().int().positive().default(30),

  // --- File storage (Phase 3) ---
  // No storage vendor has been selected yet. "local" = files on this server's disk (development only).
  STORAGE_PROVIDER: z.enum(['local'], {
    error: 'STORAGE_PROVIDER is required. Supported: "local" (development only).',
  }),
  STORAGE_LOCAL_DIR: z.string().trim().min(1).optional(),

  // Upload policies — PENDING CLIENT DECISION (OI-13 / UPL-06). No built-in defaults: a category without a
  // policy has uploads disabled. Types are comma-separated MIME types from file-types.ts.
  DOCTOR_PHOTO_ALLOWED_TYPES: optionalTypeList,
  DOCTOR_PHOTO_MAX_BYTES: optionalMaxBytes,
  DOCTOR_SIGNATURE_ALLOWED_TYPES: optionalTypeList,
  DOCTOR_SIGNATURE_MAX_BYTES: optionalMaxBytes,

  // --- Referrals & patients (Phase 5) ---
  // Base URL of the patient web app; referral links are <PATIENT_APP_URL>/r/<code>.
  PATIENT_APP_URL: z.url().transform((u) => u.replace(/\/+$/, '')),
  // Patients sign in with the doctor's referral link (passcode embedded) + their mobile number — client's rule.
});

export type Env = z.infer<typeof envSchema>;

/** Cross-field rules that a single field schema cannot express. */
function crossFieldIssues(env: Env): string[] {
  const issues: string[] = [];
  if (env.STORAGE_PROVIDER === 'local') {
    if (!env.STORAGE_LOCAL_DIR) issues.push('STORAGE_LOCAL_DIR: required when STORAGE_PROVIDER=local');
    if (env.NODE_ENV === 'production') {
      issues.push(
        'STORAGE_PROVIDER: "local" is not allowed in production — files would live on one server\'s disk ' +
          'with no redundancy or backups. Select and configure a cloud object-storage provider first.',
      );
    }
  }
  for (const prefix of ['DOCTOR_PHOTO', 'DOCTOR_SIGNATURE'] as const) {
    const types = env[`${prefix}_ALLOWED_TYPES`];
    const max = env[`${prefix}_MAX_BYTES`];
    if ((types === undefined) !== (max === undefined)) {
      issues.push(`${prefix}_ALLOWED_TYPES and ${prefix}_MAX_BYTES must be set together (or both left unset)`);
    }
  }
  return issues;
}

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const cross = crossFieldIssues(parsed.data);
  if (cross.length) {
    throw new Error(`Invalid environment configuration:\n${cross.map((i) => `  - ${i}`).join('\n')}`);
  }
  return parsed.data;
}
