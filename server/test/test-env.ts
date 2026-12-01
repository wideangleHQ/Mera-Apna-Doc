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
process.env.PATIENT_APP_URL = 'http://localhost:5173';
