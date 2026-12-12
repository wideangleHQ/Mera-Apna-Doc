// Applied before any app module is imported. Real env vars win over .env in @nestjs/config.
process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_ENABLED = 'false';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://mad:mad_dev_password@localhost:5433/meraapnadoc_test?schema=public';

// File storage: a throwaway directory per test run; explicit upload policies (not inherited from .env).
process.env.STORAGE_PROVIDER = 'local';
process.env.STORAGE_LOCAL_DIR = require('node:path').join(require('node:os').tmpdir(), `mad-test-storage-${process.pid}`);
process.env.DOCTOR_PHOTO_ALLOWED_TYPES = 'image/jpeg,image/png,image/webp';
process.env.DOCTOR_PHOTO_MAX_BYTES = String(200 * 1024);
process.env.DOCTOR_SIGNATURE_ALLOWED_TYPES = 'image/png';
process.env.DOCTOR_SIGNATURE_MAX_BYTES = String(100 * 1024);
process.env.DOCTOR_CERTIFICATE_ALLOWED_TYPES = 'image/jpeg,image/png,application/pdf';
process.env.DOCTOR_CERTIFICATE_MAX_BYTES = String(300 * 1024);
process.env.PATIENT_APP_URL = 'http://localhost:5173';
// Payments: fake test credentials (the e2e suite replaces Razorpay's HTTP calls; signatures use these secrets).
process.env.CONSULTATION_FEE_PAISE = '10100';
process.env.RAZORPAY_KEY_ID = 'rzp_test_E2EFAKEKEY0001';
process.env.RAZORPAY_KEY_SECRET = 'e2e_fake_key_secret_not_real';
process.env.RAZORPAY_WEBHOOK_SECRET = 'e2e_fake_webhook_secret_not_real';
// Consultation lifecycle (Phase 7): explicit document policy; the auto-close timer is off (tests call the sweep).
process.env.PATIENT_DOCUMENT_ALLOWED_TYPES = 'image/jpeg,image/png,application/pdf';
process.env.PATIENT_DOCUMENT_MAX_BYTES = String(300 * 1024);
process.env.PATIENT_DOCUMENTS_PER_CONSULTATION = '5';
process.env.CONTENT_CHECK_PROVIDER = 'none';
process.env.AUTO_CLOSE_JOB_ENABLED = 'false';
process.env.TEST_RESULTS_TIMEOUT_ENABLED = 'true'; // the timeout logic itself is still covered; production default is off
// Prescriptions (Phase 9): explicit safety settings.
process.env.PRESCRIPTION_REQUIRES_NMC_VERIFIED = 'true';
process.env.PRESCRIPTION_REQUIRES_SIGNATURE = 'true';
// Doctor subscriptions (Phase 10): approved values made explicit; reminders enabled so the reminder job can be tested.
process.env.ONBOARDING_FEE_PAISE = '200000';
process.env.ONBOARDING_FEE_DUE_DAYS_AFTER_TRIAL = '30';
process.env.SUBSCRIPTION_BUFFER_HOURS = '24';
process.env.SUBSCRIPTION_REMINDER_DAYS_BEFORE = '7,1';
// Notifications & audit (Phase 11): email off by default (DL-13: monthly ZIP only); the notifications suite swaps
// in a fake transport. Access logging off to keep test output readable.
process.env.EMAIL_PROVIDER = 'none';
process.env.EMAIL_FROM = 'noreply@meraapnadoc.test';
process.env.EMAIL_MAX_ATTEMPTS = '3';
process.env.REQUEST_LOGGING = 'false';
// Background jobs (Phase 12): no timers in tests — suites drive the scheduler and worker explicitly.
process.env.JOBS_WORKER_ENABLED = 'false';
process.env.JOBS_SCHEDULER_ENABLED = 'false';
process.env.JOB_RETRY_BASE_SECONDS = '30';
