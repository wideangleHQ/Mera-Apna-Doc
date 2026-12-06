/**
 * Checks that the RDS PostgreSQL server is reachable over verified TLS, then prints its version.
 * Separate from the application's Prisma connection; it changes nothing in the database.
 *
 *   npm run db:check
 *
 * Reads DATABASE_HOST, DATABASE_PORT, DATABASE_NAME, DATABASE_USER, DATABASE_PASSWORD and DATABASE_SSL_CA
 * (path to the RDS CA bundle, e.g. global-bundle.pem) from the environment or .env.
 * Through an SSH tunnel, set DATABASE_HOST=127.0.0.1, the tunnel port, and DATABASE_SSL_SERVERNAME to the real RDS
 * hostname: TLS is still verified against the RDS certificate. Leave it unset when connecting directly (production).
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set. Add it to .env (see .env.example).`);
  return value;
}

function loadCa(path: string): string {
  let pem: string;
  try {
    pem = readFileSync(resolve(path), 'utf8');
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'file not found' : 'file cannot be read';
    throw new Error(`DATABASE_SSL_CA (${path}): ${reason}. Download the RDS CA bundle and point DATABASE_SSL_CA at it.`);
  }
  if (!pem.includes('-----BEGIN CERTIFICATE-----')) {
    throw new Error(`DATABASE_SSL_CA (${path}) does not contain a PEM certificate.`);
  }
  return pem;
}

async function main(): Promise<void> {
  const port = Number(process.env.DATABASE_PORT ?? 5432);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('DATABASE_PORT must be a valid port number.');

  const client = new Client({
    host: required('DATABASE_HOST'),
    port,
    database: required('DATABASE_NAME'),
    user: required('DATABASE_USER'),
    password: required('DATABASE_PASSWORD'),
    ssl: { ca: loadCa(required('DATABASE_SSL_CA')), rejectUnauthorized: true, servername: process.env.DATABASE_SSL_SERVERNAME?.trim() || undefined },
    connectionTimeoutMillis: 10_000,
  });

  try {
    await client.connect();
    const result = await client.query<{ version: string }>('SELECT version()');
    console.log(result.rows[0].version);
  } finally {
    await client.end().catch(() => undefined);
  }
}

main().catch((error: unknown) => {
  // Only the message is printed: connection settings, and so the password, are never logged.
  console.error(`Database check failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exitCode = 1;
});
