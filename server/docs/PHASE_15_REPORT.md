# Phase 15 — Comprehensive Testing, API Validation & Frontend Integration Readiness

Date: 2026-12-05 · Branch: `main` (Phase 0–14 committed as `99543d5`; Phase 15 changes uncommitted) · Environment:
Windows 11, Node 24.16, embedded PostgreSQL 17 (local), test databases `meraapnadoc_test` and a fresh `meraapnadoc_ci`.

## 1. Executive Summary

The backend is functionally complete for Phases 0–14 and **ready for frontend integration**. Every one of the 138 routes
was discovered from the running app and machine-checked for authentication (401), role enforcement (403) and Swagger
coverage. All 536 automated tests pass, including on an empty database migrated from scratch. Phase 15 found and fixed
two defects (oversized bodies answered 500; malformed-JSON errors echoed parser internals) and added production
start-up guards for rate limiting and CORS. Remaining items are documentation depth (95 of 137 Swagger operations have
no typed success schema), one dependency upgrade that needs approval (Prisma 7, 4 HIGH advisories in CLI tooling), and
the business decisions already pending from earlier phases. No critical or high issue remains in application code.

## 2. Phase Verification Matrix

| Phase | Expected functionality | Implementation found | Tests found | Status |
|---|---|---|---|---|
| 0 | Skeleton, config validation, error format, health, Swagger | `app.setup.ts`, `config/env.ts`, `http-exception.filter.ts`, `health` | api-contract, security, file-storage (env) | VERIFIED |
| 1 | Roles, JWT sessions, refresh rotation, guards, audit | `auth/*`, global `JwtAuthGuard` + `RolesGuard`, `audit/*` | doctor-auth, api-contract, security, auth-units | VERIFIED |
| 2 | Doctor registration, NMC verify/reject, notifications | `auth/doctor-auth*`, `nmc/*`, `notifications/*` | doctor-auth, nmc-notifications | VERIFIED |
| 3 | Photo/signature upload, private storage | `doctors/doctor-files*`, `file-storage/*` | doctor-files, file-storage | VERIFIED |
| 4 | Hardening | helmet, throttling, content-based file checks | security, doctor-files | VERIFIED |
| 5 | Referrals, invitations, patient sign-in, family, consultations | `referrals/*`, `patients/*` | patients, referrals | VERIFIED |
| 6 | Razorpay checkout, verify, webhooks, reconciliation, ledger | `payments/*` | payments (e2e + unit) with simulated gateway | PARTIALLY VERIFIED — real Razorpay sandbox not exercised (keys pending) |
| 7 | Consultation state machine, tests, closure, auto-close | `consultations/*` | consultations, consultation-lifecycle | VERIFIED |
| 8 | Patient documents, versions, sharing, access windows | `documents/*` | documents (e2e + unit) | VERIFIED |
| 9 | Prescriptions, PDF, translations | `prescriptions/*` | prescriptions (e2e + unit) | VERIFIED (translation vendor pending) |
| 10 | Subscriptions, billing, buffer, pause | `subscriptions/*` | subscriptions (e2e + unit) | VERIFIED |
| 11 | Notifications, preferences, email outbox, audit API | `notifications/*`, `audit/*` | notifications-audit, notifications | PARTIALLY VERIFIED — no real email provider chosen |
| 12 | Jobs: queue, retries, schedules, worker | `jobs/*`, `worker.ts` | jobs (e2e + unit) | VERIFIED |
| 13 | Retention, legal holds, audit pruning | `retention/*` | retention (e2e + unit) | VERIFIED |
| 14 | Monthly ZIP, ledger, delivery | `reports/*` | monthly-reports, reports | VERIFIED (trigger off until time approved) |

## 3. Testing Infrastructure

- **Jest 29 + ts-jest**. Unit: `jest.config.js` (`src/**/*.spec.ts`). E2E: `test/jest-e2e.config.js`, run in band, full
  Nest app over real HTTP (supertest) against PostgreSQL 17.
- **Database:** dedicated test databases. `test/global-setup.ts` applies migrations (non-destructive); tests create unique
  data per run, so nothing is wiped and production data is never touched.
- **Config isolation:** `test/test-env.ts` sets every test value explicitly (fake Razorpay secrets, local temp storage,
  email off, jobs driven manually).
- **Mocks:** `SimulatedRazorpay` replaces the gateway's HTTP calls (signatures use the fake secrets); a fake email
  transport where delivery is tested. No real payments or emails are made.
- **New in Phase 15:** route-discovery contract suite, security suite (rate limiting ON), performance script, CI workflow.

## 4. Test Execution Summary (executed 2026-12-05, fresh database `meraapnadoc_ci`)

| | Count |
|---|---:|
| Total tests | **536** |
| Passed | 536 |
| Failed | 0 |
| Skipped | 0 |
| Unit tests (12 suites) | 243 |
| E2E / integration tests (15 suites, real HTTP + DB) | 293 |
| Newly added in Phase 15 | 29 (8 API-contract, 18 security, 3 config unit) |
| Existing regression tests | 507 (all still pass; none removed or weakened) |
| Snapshots | 1 (reviewed public surface) |

Also: `tsc` clean, `nest build` OK, `prisma validate` OK, 17 migrations applied to an empty database, drift check 0.
Note: the API-contract suite alone performs ~414 unauthenticated and ~330 wrong-role requests.

## 5. API Inventory

138 routes (137 in Swagger + the Razorpay webhook, deliberately hidden). Full table with roles, query parameters, bodies
and success types: [`API_INTEGRATION_GUIDE.md` §J](API_INTEGRATION_GUIDE.md#j-endpoint-reference-all-routes).

| Access | Routes |
|---|---:|
| Public (reviewed snapshot) | 11 — health, doctor/staff/patient login, doctor register, refresh, invitation & referral resolve + doctor photo, Razorpay webhook |
| Any signed-in user, own data only | 10 — logout and the 9 `/notifications*` routes (queries scoped to the caller; cross-user access tested → 404) |
| Role-restricted (`@Roles`) | 117 — doctor, patient, verifier, owner combinations |

## 6. Authentication and Authorization Results

- Every protected route: 401 with the standard body for no token, a garbage token, and a forged-signature token.
- Every role-restricted route: 403 for each of the other roles (doctor, patient, verifier, owner).
- Every protected route declares `@Roles` or is on a reviewed own-data allowlist — enforced by test, so a new route
  without roles fails CI.
- `alg: none` and wrong-key tokens refused; logout revokes the access token immediately and the refresh token with it;
  refresh rotation and reuse detection (session-family revocation) covered in `doctor-auth`.
- IDOR: cross-doctor and cross-patient access covered in patients, consultations, documents, prescriptions,
  subscriptions, monthly-reports; notifications isolation added in `security`.
- Mass assignment: unknown fields (`nmcStatus`, `role`, `trialEndsAt`, `id`) rejected with 400 (`forbidNonWhitelisted`).

## 7. Business Workflow Results

Covered end-to-end by the existing suites (all passing): doctor registration → NMC verify/reject (rejected doctor
refused, mobile reuse rules); referral/invitation → patient sign-in (wrong mobile, wrong passcode, revoked) → family
members → consultation start (reuse of an unpaid one) → payment → submission → test requests/results → closure /
auto-close → Consult Again; prescription draft → issue → versions → PDF and translated copy, access windows;
subscription trial → buffer → hard pause → payment → reactivation, reminders; monthly ZIP generation and delivery.
Real responses for the main flows are recorded in the integration guide §K.

## 8. Payment Testing Results

Server-controlled amounts in integer paise; checkout signature verification (valid / invalid / tampered); the server
re-asks the gateway before activating; webhook HMAC over the raw body, duplicate and out-of-order events, unknown
events; single activation under concurrent verify + webhook; separate consultation and subscription payment purposes;
reconciliation of stuck payments. Phase 15 added: the webhook is never rate-limited and unsigned calls are refused
consistently (25-request burst). **Not exercised:** real Razorpay sandbox (the account keys still need correcting).

## 9. Storage and Document Testing

Content-based type detection (renamed executable refused), scripted-PDF refusal, size limits (413), empty files,
unsafe filenames, path-traversal-safe keys, private storage with authenticated streaming (`no-store`), deleted-file 410,
missing-object handling, storage failure recovery in retention and monthly reports, ownership checks. No public or
pre-signed URLs exist. Gap: there is no endpoint that tells the app the configured upload limits.

## 10. Background Job Testing

Covered by `jobs` and the feature suites: persistent queue, claim with lock, retry with back-off, max attempts → dead
letter, owner retry/cancel, timeout, lost-worker recovery, idempotency keys, concurrent claim, schedule catch-up,
execution history; real handlers (auto-close, subscription evaluate/reminders, email outbox, reconciliation, retention
scan/delete, audit prune, monthly trigger/generate/delivery-sync) driven through the actual worker. No critical path
depends on an in-memory timer.

## 11. Security Assessment

| # | Severity | Finding | Status |
|---|---|---|---|
| S-1 | HIGH (tooling) | `npm audit --omit=dev`: 4 HIGH advisories, all in the Prisma CLI chain (`prisma` → `@prisma/config` → `effect` ReDoS GHSA-7589-6fvf-x4pw, `deepmerge-ts` GHSA-ggr8-5vv4-36mx). Used for migrations/config loading, not request handling; inputs are our own config. | **BLOCKED — needs approval** for the Prisma 7 major upgrade. CI gates on critical until then. |
| S-2 | MEDIUM | Oversized JSON bodies returned **500** (body-parser error not mapped). | **FIXED** → 413 `BODY_TOO_LARGE`; test added |
| S-3 | LOW | Malformed JSON 400 echoed the parser message (quotes body/position). | **FIXED** → generic `MALFORMED_BODY`; test added |
| S-4 | MEDIUM | Nothing stopped production from running with `RATE_LIMIT_ENABLED=false` or wildcard/http CORS origins. | **FIXED** — start-up refuses both in production; unit tests added |
| S-5 | MEDIUM (design, client rule) | Patient passcode = first 3 letters of name + last 4 digits of mobile — derivable by anyone who knows both. Mitigated: 40-bit random invitation code also required, only the invited mobile works, 10 attempts/min/IP, failures audited. No per-invitation lockout. | OPEN — client decision (consider per-invitation attempt limit) |
| S-6 | LOW | Patient login answers `MOBILE_MISMATCH` vs `PASSCODE_INVALID` separately, which confirms whether a mobile is the invited one for a known code. | OPEN — changing it changes UX copy; needs approval |
| S-7 | LOW | Rate limiting is per IP and in-memory: with several API instances each has its own counters. | OPEN — Phase 16 (shared store, e.g. Redis) |
| S-8 | INFO | Swagger is served on every non-production environment (staging included); no secrets in the document (tested). | Accepted |
| S-9 | INFO | Validation messages for a missing field list every rule (e.g. "must be shorter than 100 characters"). | Cosmetic |

Verified OK: helmet headers (HSTS, CSP, nosniff, frame options, no `x-powered-by`), CORS allow-list, request-id
sanitising, no stack traces/SQL/paths in errors, no password/refresh hashes or storage keys in responses, injection-
shaped input never causes a 5xx (Prisma parameterises; raw SQL uses tagged templates), page sizes bounded, audit tables
append-only by database triggers. This is an automated, OWASP-aligned assessment — **not** a penetration test or a
compliance certification.

## 12. Performance Assessment

Environment: one API process (`node dist/main.js`, NODE_ENV development, rate limiting off) and the load client on the
same Windows 11 laptop, embedded PostgreSQL 17, test database seeded with 300 consultations and 300 notifications for
the doctor. Tool: `scripts/load-baseline.mjs` (Node fetch + concurrency pool, no new dependency). Warm-up excluded.

| Scenario | Requests | Concurrency | Mean ms | p50 | p95 | p99 | Errors | Req/s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| GET /health | 400 | 20 | 19.9 | 18.8 | 29.2 | 45.4 | 0% | 983.5 |
| POST /auth/doctor/login (Argon2id) | 100 | 10 | 558.2 | 487.1 | 694.9 | 705.4 | 0% | 17.3 |
| GET /auth/doctor/me | 400 | 20 | 36.2 | 34.6 | 45.4 | 53.7 | 0% | 545.9 |
| GET /doctors/me/consultations (300 rows) | 400 | 20 | 66.9 | 66.6 | 76.3 | 78.8 | 0% | 295.2 |
| GET /doctors/me/consultations/summary | 400 | 20 | 87.9 | 85.2 | 116.8 | 124.4 | 0% | 225.0 |
| GET /doctors/me/subscription | 400 | 20 | 84.8 | 83.3 | 100.5 | 119.5 | 0% | 231.9 |
| GET /notifications (300 rows) | 400 | 20 | 41.6 | 40.5 | 49.9 | 55.0 | 0% | 475.5 |
| GET /notifications/unread-count | 400 | 20 | 30.3 | 29.8 | 38.4 | 43.0 | 0% | 652.9 |
| GET /admin/doctors | 400 | 20 | 44.4 | 43.1 | 57.8 | 64.2 | 0% | 445.7 |
| GET /admin/audit-logs | 400 | 20 | 52.6 | 52.2 | 62.4 | 63.6 | 0% | 377.1 |
| GET /admin/jobs | 400 | 20 | 50.9 | 49.5 | 65.5 | 68.9 | 0% | 388.4 |
| GET /admin/payments | 400 | 20 | 57.9 | 55.9 | 71.2 | 76.2 | 0% | 341.2 |

Memory: RSS 167 MB idle → 561 MB peak during the run → ~400 MB steady; three further rounds of 100 concurrent logins
moved it only 401 → 413 MB (no leak). Argon2id uses 64 MiB per hash and Node's thread pool caps concurrent hashes at 4,
so login is CPU/memory-bound by design: ≈17 logins/s per instance. Recommendations: ≥ 512 MB per instance; scale login
throughput horizontally. All list endpoints are paginated (max 100) and indexed; no unbounded list was found.
Limitations: single machine, client and server co-located, local database — production numbers will differ; this is a
baseline for regression comparison, not a capacity guarantee.

## 13. Database and Migration Results

`prisma validate` OK; 17 migrations apply cleanly to an empty PostgreSQL 17 database; migrate-diff drift 0 on dev, test
and the fresh CI database; history untouched (no migration rewritten). Integrity is enforced in the database where it
matters: foreign keys, unique constraints (one report per doctor+month, idempotency keys, ledger uniqueness), CHECK
constraints (amounts, periods, statuses), and append-only / no-delete triggers on audit logs, ledger, prescription
versions, retention and report history. Multi-step operations (payment activation, deletion finalise, report
completion) run in single transactions with row locks — covered by the concurrency tests. Test setup never deletes data.

## 14. Frontend Integration Documentation

- **Created** `server/docs/API_INTEGRATION_GUIDE.md` — auth & token refresh, doctor / patient / payment workflows,
  error handling per status, pagination, files, notifications (SSE), environment variables by category, the full
  endpoint reference (method, path, roles, query, body, success type) and 35 real recorded request/response examples.
- **Updated** `server/README.md` — Phase 15 status, test suites, CI, performance script, link to the guide.
- Live reference remains Swagger UI at `/api/docs` (non-production).

## 15. Defects Fixed

| Ref | Module | Severity | Reproduction | Root cause | Fix | Regression test |
|---|---|---|---|---|---|---|
| D-1 | common/http-exception.filter | MEDIUM | POST a 2 MB JSON body → 500 | body-parser `entity.too.large` is not an `HttpException` | map body-parser errors by `type` → 413 `BODY_TOO_LARGE` | security: "oversized JSON bodies are refused (413)" |
| D-2 | common/http-exception.filter | LOW | POST `{"email": "a@b.c", ` → 400 with parser text | Nest's `mapExternalException` re-wraps the SyntaxError with its message | recognise that origin → generic 400 `MALFORMED_BODY` | security: "malformed JSON is a 400…" |
| D-3 | config/env | MEDIUM | `NODE_ENV=production RATE_LIMIT_ENABLED=false` started fine | no cross-field check | refuse at start-up; same for non-https / wildcard CORS origins | file-storage.spec: 3 new cases |
| D-4 | test/jobs.e2e (Phase 14 follow-up) | — | Phase 12 test assumed no report generator | Phase 14 registers one | test detaches/restores the real generator | jobs.e2e |

## 16. Remaining Risks and Blockers

Engineering:
1. Swagger: 95 of 137 operations have no typed success-response schema and 14 lack a summary — the guide's recorded
   examples cover the main flows; typed response DTOs should be added module by module.
2. No endpoint exposes upload limits to the app.
3. Prisma 7 upgrade (S-1) — needs approval to change packages.
4. Several modules define their own pagination query class (duplicated, same rules) — consolidate when touched.
5. No lint/format tooling is configured (only `tsc`); CI therefore has no lint step.
6. Rate-limit counters are per instance (S-7).
7. CI workflow written and simulated locally (fresh DB, same commands) but **not yet run on GitHub** (needs a push).

Business approval (unchanged from earlier phases): Razorpay keys for a sandbox check; email provider; monthly ZIP
trigger time; upload type/size policy; content-check vendor; translation vendor; ZIP retention; passcode/lockout policy
(S-5, S-6); AWS database decision and legacy data import.

## 17. Files Changed

Created: `.github/workflows/backend-ci.yml`, `server/test/api-contract.e2e-spec.ts`, `server/test/security.e2e-spec.ts`,
`server/test/__snapshots__/api-contract.e2e-spec.ts.snap`, `server/scripts/load-baseline.mjs`,
`server/docs/API_INTEGRATION_GUIDE.md`, `server/docs/PHASE_15_REPORT.md`.
Modified: `server/src/common/http-exception.filter.ts`, `server/src/config/env.ts`,
`server/src/file-storage/file-storage.spec.ts`, `server/README.md`. Deleted: none.

## 18. Final Status

**PARTIALLY COMPLETE.** Every acceptance item that can be proven in code is done and evidenced (audit, inventory,
RBAC, workflows, payments with a simulated gateway, storage, prescriptions, subscriptions, notifications, jobs,
retention, ZIP, migrations, build, 536/536 tests, performance baseline, integration guide, CI). Not complete:
Swagger response typing (95 operations), one HIGH dependency group awaiting upgrade approval, and the two integrations
that cannot be verified without client inputs (Razorpay sandbox, email provider). No unresolved critical issue or data-
integrity problem remains.

## 19. Phase 16 Readiness

Ready to start **Phase 16 – Production Deployment, Infrastructure, Monitoring & Operational Readiness**, with these
inputs needed first: cloud/database decision (AWS RDS PostgreSQL + S3 under discussion), object-storage provider
(local storage is refused in production), email provider, Razorpay live keys and webhook URL, content-check vendor,
production CORS origins, a shared rate-limit store for multiple instances, secrets management, backups (BKP-01), and
approval of the Prisma 7 upgrade. Phase 16 should also run the CI workflow on GitHub and repeat the performance baseline
on the target infrastructure.
