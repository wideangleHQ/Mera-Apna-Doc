import { execSync } from 'node:child_process';

/**
 * Apply any pending migrations to the test database. Non-destructive: existing rows are kept,
 * and the tests generate unique data per run instead of wiping tables.
 */
export default function globalSetup(): void {
  const url =
    process.env.TEST_DATABASE_URL ?? 'postgresql://mad:mad_dev_password@localhost:5433/meraapnadoc_test?schema=public';
  execSync('npx prisma migrate deploy', { stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } });
}
