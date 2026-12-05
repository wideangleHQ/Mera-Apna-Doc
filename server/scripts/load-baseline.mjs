#!/usr/bin/env node
/**
 * Phase 15 — performance baseline (no extra dependencies: Node's fetch + a small concurrency pool).
 *
 *   1. Start the API against a TEST database with rate limiting off, e.g.
 *        NODE_ENV=test RATE_LIMIT_ENABLED=false PORT=3999 DATABASE_URL=<test db> JOBS_WORKER_ENABLED=false node dist/main.js
 *   2. node scripts/load-baseline.mjs            (BASE_URL defaults to http://127.0.0.1:3999)
 *
 * Seeds its own data (1 owner, 1 doctor with SEED_CONSULTATIONS consultations and notifications, 1 patient) and
 * uses LOAD_DATABASE_URL (never DATABASE_URL) and refuses a database whose name does not contain "test". Prints a Markdown table: requests, concurrency,
 * mean / p50 / p95 / p99 latency, error rate and throughput per scenario, plus the server's RSS if SERVER_PID is set.
 * Never point this at production.
 */
import { PrismaClient } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3999';
const DB = process.env.LOAD_DATABASE_URL ?? 'postgresql://mad:mad_dev_password@localhost:5433/meraapnadoc_test?schema=public';
const N = Number(process.env.REQUESTS ?? 400);
const C = Number(process.env.CONCURRENCY ?? 20);
const SEED = Number(process.env.SEED_CONSULTATIONS ?? 300);
if (!/\/[^/?]*test[^/?]*(\?|$)/.test(DB)) throw new Error('Refusing to seed: LOAD_DATABASE_URL must point at a *test* database');
const api = (p) => `${BASE}/api/v1${p}`;
const prisma = new PrismaClient({ datasources: { db: { url: DB } } });
const run = Date.now().toString(36);
const block = String(Math.floor(Math.random() * 90_000) + 10_000);

async function json(method, path, body, token) {
  const res = await fetch(api(path), {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

async function seed() {
  const ownerEmail = `load-owner-${run}@test.local`;
  await prisma.staffUser.create({ data: { role: 'OWNER', name: 'Load Owner', email: ownerEmail, passwordHash: await hash('Load-Passw0rd-123') } });
  const owner = await json('POST', '/auth/staff/login', { email: ownerEmail, password: 'Load-Passw0rd-123' });
  const mobile = `+917${block}0000`.slice(0, 13);
  const reg = await json('POST', '/auth/doctor/register', {
    name: `Load Doctor ${run}`, department: 'General Medicine', mobile, email: `load${run}@example.com`,
    registrationNumber: `LOAD-${run}`, registrationAuthority: 'Test Council', password: 'Doct0rPass1', confirmPassword: 'Doct0rPass1',
  });
  const doctorId = reg.doctor.id;
  const patient = await prisma.patient.create({ data: { mobile: `+915${block}0000`.slice(0, 13), name: 'Load Patient' } });
  const now = Date.now();
  await prisma.consultation.createMany({
    data: Array.from({ length: SEED }, (_, i) => ({
      id: randomUUID(), doctorId, patientId: patient.id, publicId: `LOAD-${run}-${i}`,
      status: i % 3 ? 'CLOSED_DOCTOR' : 'ACTIVE', activatedAt: new Date(now - i * 3_600_000), closedAt: i % 3 ? new Date(now - i * 3_000_000) : null,
    })),
  });
  await prisma.notification.createMany({
    data: Array.from({ length: SEED }, (_, i) => ({ recipientRole: 'DOCTOR', recipientId: doctorId, type: 'MONTHLY_ZIP_READY', title: `n${i}`, body: 'load test' })),
  });
  return { ownerToken: owner.tokens.accessToken, doctorToken: reg.tokens.accessToken, doctorMobile: mobile };
}

async function measure(name, n, c, fn) {
  const lat = [];
  let errors = 0;
  let next = 0;
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: c }, async () => {
      while (next < n) {
        next++;
        const s = performance.now();
        try {
          const res = await fn();
          if (!res.ok) errors++;
          await res.arrayBuffer();
        } catch {
          errors++;
        }
        lat.push(performance.now() - s);
      }
    }),
  );
  const secs = (performance.now() - t0) / 1000;
  lat.sort((a, b) => a - b);
  const pct = (p) => lat[Math.min(lat.length - 1, Math.ceil((p / 100) * lat.length) - 1)];
  const mean = lat.reduce((a, b) => a + b, 0) / lat.length;
  return { name, n, c, mean, p50: pct(50), p95: pct(95), p99: pct(99), errRate: errors / n, rps: n / secs };
}

function rssMb() {
  const pid = process.env.SERVER_PID;
  if (!pid) return null;
  try {
    const out = execSync(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`).toString();
    const kb = Number(out.split('","')[4]?.replace(/[^\d]/g, ''));
    return kb ? Math.round(kb / 1024) : null;
  } catch {
    return null;
  }
}

const { ownerToken, doctorToken, doctorMobile } = await seed();
const get = (path, token) => () => fetch(api(path), { headers: { Authorization: `Bearer ${token}` } });
const scenarios = [
  ['GET /health (baseline)', N, C, () => fetch(api('/health'))],
  ['POST /auth/doctor/login (Argon2id)', Math.min(N, 100), 10, () => fetch(api('/auth/doctor/login'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mobile: doctorMobile, password: 'Doct0rPass1' }) })],
  ['GET /auth/doctor/me', N, C, get('/auth/doctor/me', doctorToken)],
  [`GET /doctors/me/consultations (${SEED} rows)`, N, C, get('/doctors/me/consultations', doctorToken)],
  ['GET /doctors/me/consultations/summary', N, C, get('/doctors/me/consultations/summary', doctorToken)],
  ['GET /doctors/me/subscription', N, C, get('/doctors/me/subscription', doctorToken)],
  [`GET /notifications (${SEED} rows)`, N, C, get('/notifications', doctorToken)],
  ['GET /notifications/unread-count', N, C, get('/notifications/unread-count', doctorToken)],
  ['GET /admin/doctors', N, C, get('/admin/doctors', ownerToken)],
  ['GET /admin/audit-logs', N, C, get('/admin/audit-logs', ownerToken)],
  ['GET /admin/jobs', N, C, get('/admin/jobs', ownerToken)],
  ['GET /admin/payments', N, C, get('/admin/payments', ownerToken)],
];
const rssBefore = rssMb();
const rows = [];
for (const [name, n, c, fn] of scenarios) {
  await measure(name, Math.min(20, n), Math.min(5, c), fn); // warm-up, not reported
  rows.push(await measure(name, n, c, fn));
}
const rssAfter = rssMb();
const f = (x) => x.toFixed(1);
console.log(`\nBase: ${BASE} · Node ${process.version} · ${new Date().toISOString()}\n`);
console.log('| Scenario | Requests | Concurrency | Mean ms | p50 ms | p95 ms | p99 ms | Errors | Req/s |');
console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const r of rows) console.log(`| ${r.name} | ${r.n} | ${r.c} | ${f(r.mean)} | ${f(r.p50)} | ${f(r.p95)} | ${f(r.p99)} | ${(r.errRate * 100).toFixed(1)}% | ${f(r.rps)} |`);
if (rssBefore) console.log(`\nServer RSS: ${rssBefore} MB before → ${rssAfter} MB after`);
await prisma.$disconnect();
