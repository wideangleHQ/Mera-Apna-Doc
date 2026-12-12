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
  // "s3" = AWS S3 (production; credentials come from the SDK default chain, i.e. the EC2 instance role).
  // "local" = files on this server's disk (development only).
  STORAGE_PROVIDER: z.enum(['local', 's3'], {
    error: 'STORAGE_PROVIDER is required. Supported: "s3" (production) and "local" (development only).',
  }),
  STORAGE_LOCAL_DIR: z.string().trim().min(1).optional(),
  AWS_REGION: z.string().trim().regex(/^[a-z]{2}(-[a-z]+)+-\d$/, 'AWS_REGION must look like ap-south-1').optional().or(z.literal('').transform(() => undefined)),
  AWS_S3_BUCKET: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'AWS_S3_BUCKET is not a valid bucket name')
    .optional()
    .or(z.literal('').transform(() => undefined)),

  // Upload policies — PENDING CLIENT DECISION (OI-13 / UPL-06). No built-in defaults: a category without a
  // policy has uploads disabled. Types are comma-separated MIME types from file-types.ts.
  DOCTOR_PHOTO_ALLOWED_TYPES: optionalTypeList,
  DOCTOR_PHOTO_MAX_BYTES: optionalMaxBytes,
  DOCTOR_SIGNATURE_ALLOWED_TYPES: optionalTypeList,
  DOCTOR_SIGNATURE_MAX_BYTES: optionalMaxBytes,
  // Registration certificate: images or PDF.
  DOCTOR_CERTIFICATE_ALLOWED_TYPES: optionalTypeList,
  DOCTOR_CERTIFICATE_MAX_BYTES: optionalMaxBytes,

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

  // --- Notifications, email & audit (Phase 11) ---
  // Email transport. Per DL-13 email carries only the monthly ZIP; no operational notification uses it.
  //   none (default) — nothing is sent; queued emails are recorded as SKIPPED.
  //   log            — development only: logs recipient (masked) + subject instead of sending.
  // A real provider (SMTP / API) is pending the client's choice of email service (24_integrations.md).
  EMAIL_PROVIDER: z.enum(['none', 'log']).default('none'),
  EMAIL_FROM: z.email().optional().or(z.literal('').transform(() => undefined)),
  EMAIL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  // One structured access-log line per request (request id, method, path, status, duration — no bodies or PII).
  REQUEST_LOGGING: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  // Phase 16 operations. LOG_FORMAT=json for production log shipping; LOG_LEVEL minimum level (read in app-logger.ts).
  LOG_FORMAT: z.enum(['text', 'json']).default('text'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'log', 'debug', 'verbose']).default('log'),
  // Seconds to keep serving (readiness = 503) after SIGTERM so the load balancer stops routing first. 0 = immediate.
  SHUTDOWN_DRAIN_SECONDS: z.coerce.number().int().min(0).max(120).default(0),

  // --- Background jobs (Phase 12) — PostgreSQL-backed queue, safe across any number of instances ---
  // Worker: claims and runs due jobs. Scheduler: enqueues one job per recurring slot. Either can be switched off per
  // instance (e.g. API instances with JOBS_WORKER_ENABLED=false and a separate `npm run start:worker` process).
  JOBS_WORKER_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  JOBS_SCHEDULER_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  // Jobs run at the same time by one worker process.
  JOB_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
  // How often an idle worker looks for due jobs.
  JOB_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(300_000).default(5_000),
  // Retry backoff: base × 2^(attempt−1), capped, with jitter. Attempts per job unless the job type sets its own.
  JOB_RETRY_BASE_SECONDS: z.coerce.number().int().min(1).max(3_600).default(30),
  JOB_RETRY_MAX_SECONDS: z.coerce.number().int().min(1).max(86_400).default(3_600),
  JOB_DEFAULT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(50).default(5),
  // Seconds a worker waits for running jobs on shutdown before leaving them to lock-expiry recovery.
  JOB_SHUTDOWN_GRACE_SECONDS: z.coerce.number().int().min(0).max(600).default(25),
  // Timezone for calendar schedules (the monthly report trigger). SRS leaves it unspecified; IST assumed.
  JOBS_TIMEZONE: z
    .string()
    .default('Asia/Kolkata')
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'JOBS_TIMEZONE must be an IANA timezone, e.g. Asia/Kolkata'),
  // Recurring job types to switch off on this deployment, comma-separated (e.g. "subscription.reminders").
  JOBS_DISABLED: z
    .string()
    .trim()
    .regex(/^([a-z][a-z0-9.-]+)(,[a-z][a-z0-9.-]+)*$/, 'JOBS_DISABLED must be comma-separated job types')
    .optional()
    .or(z.literal('').transform(() => undefined))
    .transform((v) => (v ? v.split(',') : [])),
  // Monthly report trigger (JOB-04 boundary; generation is Phase 14). RET-07: the 2nd of the month; time unspecified.
  // Off until Phase 14 provides the generator.
  MONTHLY_REPORT_TRIGGER_ENABLED: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  MONTHLY_REPORT_DAY: z.coerce.number().int().min(1).max(28).default(2),
  MONTHLY_REPORT_HOUR: z.coerce.number().int().min(0).max(23).default(2),
  // Phase 14 limits per doctor archive (the archive is built in memory: the storage interface takes whole objects).
  MONTHLY_REPORT_MAX_BYTES: z.coerce.number().int().min(1_048_576).max(1_073_741_824).default(209_715_200),
  MONTHLY_REPORT_MAX_DOCUMENTS: z.coerce.number().int().min(10).max(60_000).default(5_000),
  // Days to keep COMPLETED / CANCELLED job rows. Unset = keep forever (pending OI-04 retention decision).
  JOB_HISTORY_RETENTION_DAYS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(7).max(3650).optional()),

  // --- Data retention (Phase 13) — client decisions of 2026-12-05 ---
  // Day boundary for every "N days" window (access and deletion): a window of N days after an event ends at the END
  // of the Nth calendar day after the event's date, in this timezone (client decision: calendar days).
  DAY_BOUNDARY_TIMEZONE: z
    .string()
    .default('Asia/Kolkata')
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'DAY_BOUNDARY_TIMEZONE must be an IANA timezone, e.g. Asia/Kolkata'),
  // RET-03: patient-uploaded consultation media is deleted N calendar days after the (latest) closure.
  // Activation approved by the client on 2026-12-05. false = nothing is deleted under RET-03.
  RETENTION_MEDIA_DELETION_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  RETENTION_MEDIA_DELETE_AFTER_DAYS: z.coerce.number().int().min(1).max(3650).default(7),
  // RET-04: doctor-generated documents are deleted when the patient's window (PATIENT_GENERATED_DOCUMENT_ACCESS_DAYS
  // after generation) has ended — and never before the doctor's window after closure. Client decision 2026-12-05.
  RETENTION_DOCTOR_DOCUMENT_DELETION_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  // RET-11: audit log entries older than this are removed (except those under a legal hold). Never below 365 days:
  // DPDP Rules 2025 r.8(3) — logs kept at least one year. Default 3 years (limitation period for most claims).
  AUDIT_LOG_RETENTION_DAYS: z.coerce.number().int().min(365).max(36500).default(1095),
  // Files evaluated per scan run (the scan repeats hourly).
  RETENTION_SCAN_BATCH: z.coerce.number().int().min(1).max(5000).default(500),

  // --- Doctor subscription & billing (Phase 10) ---
  // One-time onboarding fee in paise (BR-12): ₹2,000 = 200000. Plan prices live in the subscription_plans table.
  ONBOARDING_FEE_PAISE: z.coerce.number().int().min(100).max(100_000_000).default(200_000),
  // Onboarding fee due date = trial end + this many days (approved: 30, i.e. about day 60 from registration).
  // Applies to doctors registering after a change; existing due dates are stored and never moved.
  ONBOARDING_FEE_DUE_DAYS_AFTER_TRIAL: z.coerce.number().int().min(0).max(365).default(30),
  // Grace period after a missed deadline before the hard pause (BR-14, SUB-05: 1 day).
  SUBSCRIPTION_BUFFER_HOURS: z.coerce.number().int().min(0).max(24 * 30).default(24),
  // Reminder lead times in days before a due date, e.g. "7,1". PENDING CLIENT DECISION (cadence not specified,
  // JOB-06 / OI-08): unset = no reminders are sent.
  SUBSCRIPTION_REMINDER_DAYS_BEFORE: z
    .string()
    .trim()
    .regex(/^(\d{1,3})(,\d{1,3})*$/, 'SUBSCRIPTION_REMINDER_DAYS_BEFORE must be comma-separated whole days, e.g. 7,1')
    .optional()
    .or(z.literal('').transform(() => undefined))
    .transform((v) => (v ? [...new Set(v.split(',').map(Number))].filter((d) => d > 0).sort((a, b) => b - a) : [])),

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
  // Confirmed rule: a consultation waiting for test results stays open until the patient uploads them. Set to true only
  // to bring back the automatic close (and the closing of the upload window) after TEST_RESULTS_WINDOW_DAYS.
  TEST_RESULTS_TIMEOUT_ENABLED: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  // How long a closed consultation stays on the doctor's dashboard and its files stay viewable to the doctor.
  DOCTOR_CLOSED_VISIBILITY_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  // BR-19 auto-close is a recurring background job (Phase 12). false = the job is not scheduled.
  AUTO_CLOSE_JOB_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  AUTO_CLOSE_INTERVAL_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),

  // --- Patient document library (Phase 8) ---
  // Library uploads use PATIENT_DOCUMENT_ALLOWED_TYPES / _MAX_BYTES. Cap on active library documents per account.
  PATIENT_LIBRARY_MAX_DOCUMENTS: z.coerce.number().int().min(1).max(10_000).default(500),
  // RET-04/RET-05: a patient can open a doctor-generated document (prescription PDF) for this many calendar days
  // after it was generated (latest issued version). Client decision 2026-12-05: the window starts at generation.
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
  if (env.STORAGE_PROVIDER === 's3') {
    if (!env.AWS_REGION) issues.push('AWS_REGION: required when STORAGE_PROVIDER=s3');
    if (!env.AWS_S3_BUCKET) issues.push('AWS_S3_BUCKET: required when STORAGE_PROVIDER=s3');
  }
  if (env.STORAGE_PROVIDER === 'local') {
    if (!env.STORAGE_LOCAL_DIR) issues.push('STORAGE_LOCAL_DIR: required when STORAGE_PROVIDER=local');
    if (env.NODE_ENV === 'production') {
      issues.push(
        'STORAGE_PROVIDER: "local" is not allowed in production — files would live on one server\'s disk ' +
          'with no redundancy or backups. Use STORAGE_PROVIDER=s3.',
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
  for (const prefix of ['DOCTOR_PHOTO', 'DOCTOR_SIGNATURE', 'DOCTOR_CERTIFICATE', 'PATIENT_DOCUMENT'] as const) {
    const types = env[`${prefix}_ALLOWED_TYPES`];
    const max = env[`${prefix}_MAX_BYTES`];
    if ((types === undefined) !== (max === undefined)) {
      issues.push(`${prefix}_ALLOWED_TYPES and ${prefix}_MAX_BYTES must be set together (or both left unset)`);
    }
    if (prefix !== 'PATIENT_DOCUMENT' && prefix !== 'DOCTOR_CERTIFICATE' && types?.some((t) => !isImageType(t))) {
      issues.push(`${prefix}_ALLOWED_TYPES: only image types are allowed`);
    }
  }
  // Phase 15 hardening: production must keep rate limiting on and allow only exact https origins.
  if (env.NODE_ENV === 'production') {
    if (!env.RATE_LIMIT_ENABLED) issues.push('RATE_LIMIT_ENABLED: must be true in production (login and passcode brute-force protection)');
    const bad = env.CORS_ORIGINS.filter((o) => !/^https:\/\/[^/*\s]+$/.test(o));
    if (bad.length) issues.push(`CORS_ORIGINS: production allows only exact https origins (got ${bad.join(', ')})`);
  }
  if (env.NODE_ENV === 'production' && env.EMAIL_PROVIDER === 'log') {
    issues.push('EMAIL_PROVIDER: "log" is a development transport and is not allowed in production');
  }
  if (env.RETENTION_MEDIA_DELETE_AFTER_DAYS < env.DOCTOR_CLOSED_VISIBILITY_DAYS) {
    issues.push('RETENTION_MEDIA_DELETE_AFTER_DAYS must be ≥ DOCTOR_CLOSED_VISIBILITY_DAYS (a doctor must never be shown a deleted file)');
  }
  if (env.JOB_RETRY_MAX_SECONDS < env.JOB_RETRY_BASE_SECONDS) issues.push('JOB_RETRY_MAX_SECONDS must be ≥ JOB_RETRY_BASE_SECONDS');
  if (env.EMAIL_PROVIDER !== 'none' && !env.EMAIL_FROM) issues.push('EMAIL_FROM: required when EMAIL_PROVIDER is set');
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
