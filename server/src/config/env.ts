import { z } from 'zod';
import { ABSOLUTE_MAX_UPLOAD_BYTES, VERIFIABLE_TYPES, VerifiableMimeType, isImageType, isVerifiableType } from '../file-storage/file-types';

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

  // --- Payments (Phase 6) ---
  // Consultation fee in paise (integer): ₹101 = 10100 (BR-04, PAY-01). Server-side only; never taken from clients.
  CONSULTATION_FEE_PAISE: z.coerce.number().int().min(100).max(10_000_000).default(10100),
  // Razorpay credentials. Optional in development (payments then return 503 PAYMENTS_NOT_CONFIGURED); required —
  // and must be LIVE keys — in production. Never commit real values.
  RAZORPAY_KEY_ID: z
    .string()
    .trim()
    .regex(/^rzp_(test|live)_[A-Za-z0-9]+$/, 'RAZORPAY_KEY_ID must look like rzp_test_… or rzp_live_…')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  RAZORPAY_KEY_SECRET: z.string().trim().min(8).optional().or(z.literal('').transform(() => undefined)),
  RAZORPAY_WEBHOOK_SECRET: z.string().trim().min(8).optional().or(z.literal('').transform(() => undefined)),
  // During webhook-secret rotation Razorpay may retry older events signed with the previous secret.
  RAZORPAY_WEBHOOK_SECRET_PREVIOUS: z.string().trim().min(8).optional().or(z.literal('').transform(() => undefined)),
  RAZORPAY_API_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30_000).default(10_000),
  // An unpaid checkout order is reused for this long (double clicks, reloads); after that a fresh order is created.
  PAYMENT_ORDER_REUSE_MINUTES: z.coerce.number().int().min(1).max(120).default(15),

  // --- Consultation lifecycle (Phase 7) ---
  // Patient documents (supporting files + test results). PENDING CLIENT DECISION (OI-13): unset = uploads disabled.
  PATIENT_DOCUMENT_ALLOWED_TYPES: optionalTypeList,
  PATIENT_DOCUMENT_MAX_BYTES: optionalMaxBytes,
  // Max files a patient may attach to one consultation (supporting + results), to bound storage abuse.
  PATIENT_DOCUMENTS_PER_CONSULTATION: z.coerce.number().int().min(1).max(200).default(30),
  // Automated content check (UPL-02). No vendor selected yet: "none" stores files as NOT_CHECKED.
  // Not allowed in production — choose and configure a provider first.
  CONTENT_CHECK_PROVIDER: z.enum(['none']).default('none'),
  // BR-19: days a patient has to submit results for a test request before the consultation auto-closes.
  TEST_RESULTS_WINDOW_DAYS: z.coerce.number().int().min(1).max(60).default(7),
  // How long a closed consultation stays on the doctor's dashboard and its files stay viewable to the doctor.
  DOCTOR_CLOSED_VISIBILITY_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  // In-process auto-close sweep. Disable on all but one instance if you run several.
  AUTO_CLOSE_JOB_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  AUTO_CLOSE_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),

  // --- Patient document library (Phase 8) ---
  // Library uploads use PATIENT_DOCUMENT_ALLOWED_TYPES / _MAX_BYTES. Cap on active library documents per account.
  PATIENT_LIBRARY_MAX_DOCUMENTS: z.coerce.number().int().min(1).max(10_000).default(500),
  // Days after closure a patient can still open doctor-generated documents (prescriptions, Phase 9). Starting point
  // agreed earlier (90); confirm against the final SRS.
  PATIENT_GENERATED_DOCUMENT_ACCESS_DAYS: z.coerce.number().int().min(1).max(3650).default(90),

  // --- Prescriptions (Phase 9) — safety defaults, PENDING CLIENT CONFIRMATION ---
  // Only NMC-verified doctors may issue prescriptions.
  PRESCRIPTION_REQUIRES_NMC_VERIFIED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  // A prescription must carry the doctor's signature image.
  PRESCRIPTION_REQUIRES_SIGNATURE: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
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
  const rzp = [env.RAZORPAY_KEY_ID, env.RAZORPAY_KEY_SECRET, env.RAZORPAY_WEBHOOK_SECRET];
  if (rzp.some(Boolean) && !rzp.every(Boolean)) {
    issues.push('RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET must be set together');
  }
  if (env.NODE_ENV === 'production') {
    if (!rzp.every(Boolean)) issues.push('Razorpay credentials are required in production');
    else if (!env.RAZORPAY_KEY_ID!.startsWith('rzp_live_')) issues.push('RAZORPAY_KEY_ID: production must use live keys (rzp_live_…)');
  }
  if (env.RAZORPAY_KEY_SECRET && env.RAZORPAY_KEY_SECRET === env.RAZORPAY_WEBHOOK_SECRET) {
    issues.push('RAZORPAY_WEBHOOK_SECRET must differ from RAZORPAY_KEY_SECRET');
  }
  for (const prefix of ['DOCTOR_PHOTO', 'DOCTOR_SIGNATURE', 'PATIENT_DOCUMENT'] as const) {
    const types = env[`${prefix}_ALLOWED_TYPES`];
    const max = env[`${prefix}_MAX_BYTES`];
    if ((types === undefined) !== (max === undefined)) {
      issues.push(`${prefix}_ALLOWED_TYPES and ${prefix}_MAX_BYTES must be set together (or both left unset)`);
    }
    if (prefix !== 'PATIENT_DOCUMENT' && types?.some((t) => !isImageType(t))) {
      issues.push(`${prefix}_ALLOWED_TYPES: only image types are allowed`);
    }
  }
  if (env.NODE_ENV === 'production' && env.CONTENT_CHECK_PROVIDER === 'none') {
    issues.push('CONTENT_CHECK_PROVIDER: "none" is not allowed in production — patient uploads must be content-checked (UPL-02)');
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
