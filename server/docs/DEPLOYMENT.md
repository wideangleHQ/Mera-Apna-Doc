# MeraApnaDoc — Production Deployment & Operations (Phase 16)

Status: **repository is deployment-ready; production cannot go live until the blockers in §2 are resolved.**
Nothing has been provisioned or paid for. The cloud provider is not yet confirmed (AWS is under consideration because
legacy data lives there), so §4 gives an AWS reference design and the rest of this document is provider-neutral.

## 1. Readiness audit (2026-12-05)

| Area | Found | Verdict |
|---|---|---|
| Bootstrap | `main.ts` (API) and `worker.ts` (jobs, no HTTP) from one codebase; env validated at start-up (`config/env.ts`, refuses unsafe production settings) | ✅ |
| Database | Prisma 6 / PostgreSQL 17, 17 committed migrations, drift-free, integrity triggers & CHECKs | ✅ |
| Jobs | Postgres-backed queue; any number of workers (row locks); scheduler safe on every replica (unique slot keys) | ✅ |
| Health | Phase 16: `/health/live` (process only) and `/health/ready` (not draining + DB within 2 s) | ✅ |
| Shutdown | SIGTERM → readiness 503 → drain `SHUTDOWN_DRAIN_SECONDS` → close HTTP → worker finishes jobs (`JOB_SHUTDOWN_GRACE_SECONDS`) | ✅ |
| Logging | Phase 16: `LOG_FORMAT=json` structured logs; access log without bodies/PII; X-Request-Id correlation | ✅ |
| Errors | One error shape; 5xx are generic, stack only in logs | ✅ (no external error tracker yet — §9) |
| Container | Phase 16: multi-stage `Dockerfile` (API / worker / migrate targets), non-root, `.dockerignore` | ✅ written, **not built here** (Docker is not installed on the dev machine) |
| CI | `.github/workflows/backend-ci.yml` (Phase 15) | ✅ written, not yet run on GitHub |
| CD | none | ⏳ depends on the provider (§6) |
| Object storage | only `local` provider exists | ❌ **blocker** |
| Upload content check | only `none` exists | ❌ **blocker** (production refuses `none`, UPL-02) |
| Email | `none` / `log` only | ⚠️ app runs; no email is sent (monthly ZIP notice is in-app only) |
| Payments | Razorpay integration complete; production requires `rzp_live_` keys | ⚠️ keys + webhook URL needed |
| Backups / DR | not configured (platform responsibility) | ⏳ §8 |
| Monitoring / alerts | none | ⏳ §9 |

## 2. Production blockers (need a decision or input)

1. **Cloud provider** — confirm AWS (or another). Everything in §4–§6 follows from it.
2. **Object storage provider** — S3 (if AWS). Implementing it needs the AWS SDK package (`@aws-sdk/client-s3`), which
   requires approval to add a dependency. The storage abstraction (`file-storage/storage-provider.ts`) is ready for it.
3. **Upload content-check vendor** (malware / content scanning, UPL-02) — or an explicit, documented client decision to
   launch without it (that would need a code change to the production rule, which we will not make unilaterally).
4. **Email provider** (SES / SendGrid / …) — needed for the monthly ZIP email (DL-13).
5. **Razorpay live keys** + webhook secret + the production webhook URL registered in the Razorpay dashboard.
6. **Domains** — API host (e.g. `api.<domain>`) and patient/doctor app origins for `CORS_ORIGINS` / `PATIENT_APP_URL`.
7. **Prisma 7 upgrade approval** (Phase 15 S-1: 4 HIGH advisories in CLI tooling).
8. Pending business values used at runtime: monthly ZIP trigger time, upload types/sizes, ZIP retention.

## 3. Environments

| | Local dev | Automated test / CI | Staging | Production |
|---|---|---|---|---|
| `NODE_ENV` | development | test | staging | production |
| Database | embedded PG (`npm run db:dev`) | `meraapnadoc_test` / CI service container | own managed instance | own managed instance (Multi-AZ) |
| Storage | local dir | temp dir | object storage (separate bucket) | object storage (separate bucket) |
| Razorpay | test keys | fake keys + simulated gateway | **test** keys | **live** keys only (enforced) |
| Swagger | on | on | on | off (enforced) |
| Secrets | `.env` (git-ignored) | throwaway CI values | secret manager | secret manager |

Never share a database, bucket, JWT secret, encryption key or Razorpay key between environments.

## 4. Reference architecture (AWS, if confirmed)

```text
 Internet ── Route 53 (DNS) ── ACM certificate
                │
        Application Load Balancer (public subnets, HTTPS 443 only; HTTP → HTTPS redirect)
                │  target health = GET /api/v1/health/ready
        ┌───────┴────────┐
        │ ECS Fargate    │  "api" service, ≥2 tasks across 2 AZs (private subnets)
        │ node dist/main │  JOBS_WORKER_ENABLED=false, JOBS_SCHEDULER_ENABLED=true
        └───────┬────────┘
        ┌───────┴────────┐
        │ ECS Fargate    │  "worker" service, 1–2 tasks (private subnets, no inbound)
        │ node dist/worker│ JOBS_WORKER_ENABLED=true, JOBS_SCHEDULER_ENABLED=false
        └───────┬────────┘
   ┌────────────┼──────────────────────────────┬──────────────────────┐
 RDS PostgreSQL 17 (private, Multi-AZ,     S3 private bucket            Secrets Manager
 TLS required, encrypted, PITR)            (Block Public Access, SSE,   (DATABASE_URL, JWT, field key,
                                           versioning, no public URLs)   Razorpay, email)
   Egress via NAT → Razorpay API, email provider.   Razorpay → ALB → /api/v1/payments/webhooks/razorpay
   Logs → CloudWatch Logs (JSON); alarms → SNS → on-call email/SMS.
```

- **Boundaries:** only the ALB is public. Tasks and RDS sit in private subnets; RDS security group accepts 5432 only
  from the api/worker security groups. S3 is reached with the task IAM role (no access keys), bucket policy denies
  non-TLS access. No SSH; use ECS Exec if needed.
- **Why Fargate + RDS:** no servers to patch, rolling deploys with health gates, managed backups. A smaller alternative
  for very low traffic is one EC2 / Lightsail instance running `docker-compose.stack.yml`-style containers **with RDS and
  S3** (never the bundled Postgres) — cheaper, but single point of failure and more manual patching.
- **Sizing (start):** api 2 × (0.5 vCPU, 1 GB) — Argon2id login needs ≈ 256 MB headroom (Phase 15 measurement);
  worker 1 × (0.5 vCPU, 1 GB; monthly ZIP is built in memory, capped by `MONTHLY_REPORT_MAX_BYTES` = 200 MB);
  RDS db.t4g.small-class, 20–50 GB gp3, Multi-AZ. Scale api on CPU / p95 latency.
- **Cost:** not estimated here — we have no verified current price list. Use the AWS Pricing Calculator for region
  ap-south-1 (Mumbai) with the sizes above before approving spend. Data residency: keep everything in an Indian region.
- **Connection pool:** Prisma's default pool is `num_cpus × 2 + 1` per process. Keep (api tasks + worker tasks) × pool
  well under RDS `max_connections`; set `?connection_limit=` on `DATABASE_URL` explicitly (e.g. 10) and `sslmode=require`.

## 5. Configuration and secrets

72 variables, all validated at start-up (`src/config/env.ts`; documented in `.env.example`). Secrets (store only in the
secret manager, inject as environment variables, never in the image, never logged):

| Secret | Notes / rotation |
|---|---|
| `DATABASE_URL` | per environment; `sslmode=require`; rotate via RDS + redeploy |
| `JWT_ACCESS_SECRET` (≥ 32 chars) | rotating signs everyone out once (access tokens are 15 min; refresh tokens are opaque and hashed in the DB — there is no refresh-token secret) |
| `FIELD_ENCRYPTION_KEY` (32 bytes, base64) | encrypts doctors' bank details. **Losing or changing it makes stored bank details unreadable** — back it up separately; rotation needs a re-encryption migration |
| `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | live keys only in production (enforced); rotate the webhook secret with `RAZORPAY_WEBHOOK_SECRET_PREVIOUS` for zero-downtime overlap |
| Email provider credentials | when chosen |

Production-only rules already enforced at start-up: Razorpay live keys, no local storage, no `log` email, content-check
provider required, rate limiting on, CORS exact https origins, Swagger off. Required non-secret production settings:
`NODE_ENV=production`, `CORS_ORIGINS`, `PATIENT_APP_URL`, `LOG_FORMAT=json`, `SHUTDOWN_DRAIN_SECONDS` (≈ 15 with an ALB),
`JOBS_*` per role (§4), and the approved business values.

Generate secrets on a trusted machine, e.g. `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
(JWT) and `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` (field key) — paste straight
into the secret manager, never into chat, tickets or git.

## 6. Build and release

**Image:** `docker build -t meraapnadoc-backend:<git-sha> server/` (runtime target) and
`docker build --target migrate -t meraapnadoc-migrate:<git-sha> server/`. Tag by commit SHA; never deploy `latest`.

**Release procedure (every deploy):**
1. CI green on the commit (`backend-ci`).
2. Build and push both images to the registry (ECR).
3. If the release contains a migration: confirm a recent automated backup exists; for risky changes take a manual
   snapshot first.
4. Run the **migrate** image once as a one-off task: `prisma migrate deploy` (never `migrate dev`, never `db push`).
   If it fails, stop — the old version keeps running on the old schema.
5. Roll out the **api** service (rolling, min healthy 100 %, health gate `/health/ready`), then the **worker** service.
6. Smoke test (§7). Watch error rate and p95 for 15 minutes.

**Migrations must be backward compatible with the previous app version** (expand → migrate → contract): add columns
nullable or with defaults, deploy code that writes both, remove old columns only in a later release. Never edit an
applied migration.

**Rollback:** redeploy the previous image SHA (step 5 with the old tag). Because migrations are expand-only, the old code
runs on the new schema. If a migration itself is wrong, ship a **forward fix** migration; restore from backup (§8) only
for data loss, as it discards writes since the restore point.

CD automation (GitHub Actions → ECR → ECS with OIDC, no long-lived keys) will be added once the provider is confirmed.

## 7. Post-deploy verification (smoke test)

1. `GET /api/v1/health/ready` → 200 `{ status: "ready" }` on every task; `/health/live` → 200.
2. `GET /api/docs` → 404 in production (Swagger off).
3. Doctor login with a known staging/prod test account → 200; wrong password → 401; 11 rapid attempts → 429.
4. Owner: `GET /api/v1/admin/jobs/schedules` → schedules listed; `GET /admin/jobs/stats` → no growing dead letters.
5. Razorpay: dashboard "send test webhook" → our endpoint answers 200/ignored (signature verified).
6. Logs: JSON lines with `X-Request-Id`, no bodies or tokens.

## 8. Backups and disaster recovery

| Item | Policy (proposed — confirm) |
|---|---|
| Database | automated daily snapshots + point-in-time recovery, retention **30 days** (BKP-01, Phase 13 decision); Multi-AZ for failover |
| Pre-migration | manual snapshot before risky schema changes, kept until the next release |
| Object storage | bucket versioning on; delete markers expire with lifecycle rules aligned to Phase 13 retention (deleted medical files must not linger in old versions longer than the backup window) |
| Secrets | `FIELD_ENCRYPTION_KEY` and JWT secret also kept in an offline, access-controlled vault |
| Targets | RPO ≤ 5 minutes (PITR); RTO ≤ 4 hours |
| Restore drill | restore the latest snapshot into an isolated instance **quarterly**, run `prisma migrate status` and the smoke test against it, record the time taken |

**Restore procedure:** restore snapshot / PITR into a *new* instance → verify (`migrate status`, row counts, smoke test
against a staging deployment pointed at it) → switch `DATABASE_URL` in the secret manager → redeploy api + worker →
reconcile payments (`POST /admin/payments/reconcile`) so Razorpay captures made after the restore point are re-applied.

## 9. Monitoring, logging and alerting

- **Logs:** stdout JSON (`LOG_FORMAT=json`) → CloudWatch Logs (or the platform equivalent), 90-day retention for
  application logs (audit trail is in the database, kept per RET-11). Search by `X-Request-Id`.
- **Health:** ALB target health on `/health/ready`; container liveness on `/health/live` (api only).
- **Alarms (minimum):** 5xx rate > 1 % for 5 min; p95 latency > 1 s for 10 min; zero healthy api targets; RDS CPU > 80 %,
  free storage < 20 %, connections > 80 % of max; worker not running; job dead letters increasing
  (`GET /admin/jobs/stats`); payments stuck in `UNDER_VERIFICATION` > 1 h; monthly report FAILED.
- **Error tracking:** not integrated (would add a dependency, e.g. Sentry — needs approval and a data-processing review,
  because error events can contain request context from a healthcare app). Until then, alarm on `"level":"error"`
  log lines.

## 10. Security hardening checklist

- [x] HTTPS only at the load balancer; HSTS sent by the app (helmet); `trust proxy` = 1 hop.
- [x] Non-root container, no secrets in image or build context, production dependencies only.
- [x] Swagger off, rate limiting on, exact CORS origins, live Razorpay keys — enforced at start-up.
- [x] Database and storage private; least-privilege IAM task roles; no public object URLs (authenticated streaming).
- [ ] WAF in front of the ALB (AWS managed rule sets) — recommended.
- [ ] Shared rate-limit store when running > 1 api task (current counters are per task; limits are effectively × tasks).
- [ ] Prisma 7 upgrade (S-1).
- [ ] Penetration test by an independent party before public launch.

## 11. Runbooks

| Situation | Action |
|---|---|
| `/health/ready` 503 `DATABASE_UNAVAILABLE` | check RDS status/connections; app recovers automatically when the DB returns (liveness stays green, no restart storm) |
| Dead-letter jobs | `GET /admin/jobs?status=DEAD_LETTER` → read the error → fix cause → `POST /admin/jobs/:id/retry` |
| Payment stuck | `POST /admin/payments/:reference/refresh` or `POST /admin/payments/reconcile` (asks Razorpay; never trusts the client) |
| Monthly report FAILED | `GET /admin/monthly-reports?status=FAILED` → reason → `POST /admin/monthly-reports/:id/regenerate` |
| Webhook secret rotation | set new secret in Razorpay + `RAZORPAY_WEBHOOK_SECRET`, old one in `RAZORPAY_WEBHOOK_SECRET_PREVIOUS`; deploy; remove the old one after 24 h |
| Suspected token theft | rotate `JWT_ACCESS_SECRET` and redeploy (all users sign in again); refresh-token reuse already revokes the session family |
| Staff account | `npm run admin:bootstrap` once, from a one-off task with `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD`; exactly one account; remove the password afterwards |
| Legal hold before deletion | `POST /admin/retention/holds` (Phase 13) |

## S3 document storage

Set `STORAGE_PROVIDER=s3`, `AWS_REGION=ap-south-1`, `AWS_S3_BUCKET=meraapnadoc-documents-prod`. Do not set AWS keys: the SDK
uses the EC2 instance role. Give that role only `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` and `s3:ListBucket` on
`arn:aws:s3:::meraapnadoc-documents-prod` and `/*`. On the bucket keep Block Public Access on, ACLs disabled, default
encryption SSE-S3, and a policy denying requests where `aws:SecureTransport` is false. Do not add lifecycle rules that
delete doctor-generated documents: their final deletion date is pending client confirmation (the app's retention
jobs apply the current rules and can be switched off with `RETENTION_DOCTOR_DOCUMENT_DELETION_ENABLED=false`).
