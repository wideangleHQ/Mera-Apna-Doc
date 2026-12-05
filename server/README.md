# MeraApnaDoc — Backend

NestJS 11 · PostgreSQL 17 · Prisma 6 · TypeScript. Requirement IDs (REG-01, NFR-07, …) refer to the
SRS in the `wideangleHQ/Mera-Apna-Doc` docs repo.

## Status

| Phase | Scope | Status |
|---|---|---|
| 0 | Setup: skeleton, DB + migrations, config, error format, health, Swagger | ✅ |
| 1 | Core foundation: roles, JWT sessions, guards, audit log | ✅ (file storage → Phase 3) |
| 2 | Doctor registration, NMC verification, notifications (incl. live stream) | ✅ |
| 3 | File storage + doctor photo/signature uploads | ✅ (upload policy pending client approval) |
| 4 | Verification & hardening: full test pass, live checks, Zod 4 security upgrade | ✅ |
| 5 | Referrals, personal patient invitations, patient sign-in (link + mobile), profiles, family members, consultation start/history, Consult Again | ✅ |
| 6 | ₹101 Razorpay payments, webhooks, reconciliation, ledger; consultation activation | ✅ (needs Razorpay keys to take real test payments) |
| 7 | Consultation lifecycle: state machine, submission, documents, test requests/results, closure, auto-close | ✅ (upload policy + content-check vendor pending) |
| 8 | Patient document library: upload, categories, versions, logical delete, family members, sharing into consultations, doctor access rules | ✅ (file types/sizes, malware scanning, retention pending) |
| 9 | Prescriptions: versions, PDF, translated copies | ✅ (translation vendor pending) |
| 10 | Doctor subscriptions: onboarding fee, plans, buffer, hard pause | ✅ |
| 11 | Notifications & audit | ✅ (email provider pending) |
| 12 | Background jobs: queue, retries, schedules, worker | ✅ |
| 13 | Data retention & deletion, legal holds, audit retention | ✅ |
| 14 | Monthly per-doctor ZIP, payment ledger, delivery tracking | ✅ (trigger off until the time/timezone is approved) |
| 15 | Verification: API contract & RBAC sweep, security suite, performance baseline, integration guide, CI | ✅ see `docs/PHASE_15_REPORT.md` |
| 16 | Deployment readiness: liveness/readiness, draining shutdown, JSON logs, Dockerfile (API/worker/migrate), stack compose, deployment & DR runbook | ✅ repo ready — **go-live blocked** on provider decisions, see `docs/DEPLOYMENT.md` |

All paths below are under `/api/v1`.

| Endpoint | Auth | Purpose |
|---|---|---|
| `POST /auth/doctor/register` | public | Register (OP-01). Starts 30-day trial, NMC = `PENDING`, signs in immediately, alerts the owner (NOT-01) |
| `POST /auth/doctor/login` | public | Mobile + password (OP-02, REG-10). Rejected doctor + correct password → `403 NMC_REJECTED` with reason |
| `GET  /auth/doctor/me` | doctor | Own profile |
| `POST /auth/staff/login` | public | Verifier / owner login (email + password) |
| `GET  /auth/staff/me` | verifier, owner | Own staff profile |
| `POST /auth/refresh` | public | Rotate refresh token → new token pair (all roles) |
| `POST /auth/logout` | any | End the current session |
| `GET  /admin/doctors?status=PENDING&q=` | verifier, owner | NMC queue (OPS-01) — oldest pending first; search name/mobile/email/reg. no. |
| `GET  /admin/doctors/:id` | verifier, owner | Registration details for checking the NMC register |
| `POST /admin/doctors/:id/nmc/verify` | verifier, owner | Mark verified (OP-05). Final |
| `POST /admin/doctors/:id/nmc/reject` | verifier, owner | `{ reason }` → notify doctor (NOT-02), then delete account (REG-08). Final |
| `GET  /notifications?unreadOnly=&page=&pageSize=` | any | My notifications, newest first |
| `GET  /notifications/unread-count` | any | Badge count |
| `POST /notifications/:id/read` · `POST /notifications/read-all` | any | Mark read |
| `GET  /notifications/stream` | any | Live Server-Sent Events stream |
| `PUT  /doctors/me/photo` · `PUT /doctors/me/signature` | doctor | Upload or replace (multipart field `file`) |
| `GET  /doctors/me/photo` · `GET /doctors/me/signature` | doctor | Download own file (private, not cached) |
| `DELETE /doctors/me/photo` · `DELETE /doctors/me/signature` | doctor | Delete own file |
| `GET  /admin/doctors/:id/photo` · `GET /admin/doctors/:id/signature` | verifier, owner | View a doctor's file — read-only, every view audited |
| `POST /doctors/me/invitations` | doctor | **Invite a patient**: name + mobile → personal link with passcode |
| `GET  /doctors/me/invitations` · `DELETE /doctors/me/invitations/:id` | doctor | My invitations / revoke one |
| `GET  /invitations/:code` · `GET /invitations/:code/doctor-photo` | public | What an invitation link opens: patient's first name, doctor, languages, availability |
| `GET  /doctors/me/referral` · `POST /doctors/me/referral` | doctor | My doctor code + invitation languages (created automatically with the first invitation) |
| `PATCH /doctors/me/referral/languages` | doctor | Change invitation languages (same link) |
| `GET  /referrals/:code` · `GET /referrals/:code/doctor-photo` | public | What the link opens: doctor name, department, photo, languages, availability |
| `POST /auth/patient/login` | public | Patient sign-in: invitation code + passcode (from the link) + the invited mobile. Existing number → same account |
| `GET  /patients/me` · `PATCH /patients/me` | patient | My profile (name, preferred language) |
| `GET/POST /patients/me/family-members` · `GET/PATCH/DELETE /patients/me/family-members/:id` | patient | Family members |
| `GET  /patients/me/consultations` · `POST /patients/me/consultations` | patient | History (filters: `self`, `familyMemberId`) / start a consultation (`invitationCode`, or the doctor's `referralCode`) |
| `GET  /patients/me/consultations/:id` · `GET …/:id/doctor-photo` | patient | One consultation / its doctor's photo |
| `POST /patients/me/consultations/:id/consult-again` | patient | New consultation with the same doctor for the same person |
| `POST /payments/consultations/:consultationId/checkout` | patient | Start/resume paying ₹101 → Razorpay Checkout data |
| `POST /payments/:reference/verify` | patient | Report the checkout result (verified server-side with Razorpay) |
| `GET  /payments/:reference` · `GET /payments/consultations/:consultationId` | patient | Payment status / all attempts |
| `POST /payments/webhooks/razorpay` | Razorpay (signed) | Webhook receiver — not in Swagger |
| `GET  /admin/payments` · `POST /admin/payments/:reference/refresh` · `POST /admin/payments/reconcile` | verifier, owner | Look-over queue (OPS-02), re-check, reconciliation |
| `GET  /health` | public | Liveness + DB check |

## File storage (Phase 3)

- **Abstraction:** `StorageProvider` (`src/file-storage/storage-provider.ts`) — put / get / delete / exists.
  The app never talks to a vendor directly. Only adapter today: `local` (development).
- **Metadata, not binaries, in PostgreSQL:** `stored_files` (category, status, provider, private key, detected
  MIME type, size, SHA-256, owner, timestamps). Doctors point at their current files via `photo_file_id` /
  `signature_file_id`. The original filename is not stored.
- **Keys** are server-generated (`doctor-photos/2026/12/<uuid>.png`): no user input, no personal data, path-traversal checked.
- **Validation** (`file-validation.ts`): non-empty, size limit, safe filename, type detected from content (magic bytes),
  declared type and extension must match the content, header must parse (rejects truncated/fake images).
  Executables and anything unrecognised are always rejected.
- **Safe replace/delete:** new object stored → pointer swapped in one locked transaction → old object removed.
  DB failure after storing → new object removed. Old-object removal failure → row stays `PENDING_DELETION`
  and `FileStorageService.purgeAllPending()` retries it (to be scheduled in Phase 8).
- **Access:** doctors manage only their own files (routes have no doctor id). Verifier and owner can **view**
  any doctor's photo and signature (`/admin/doctors/:id/...`) — read-only, and every view is audited
  (`DOCTOR_PHOTO_VIEWED_BY_STAFF` / `DOCTOR_SIGNATURE_VIEWED_BY_STAFF`); if the audit entry cannot be written, access
  is denied. The NMC queue shows which files each doctor has uploaded. Patients have no access yet.
- **Account deletion:** NMC rejection also erases the doctor's photo and signature.

### Before production
1. **Client must approve the upload policy (OI-13):** allowed types and maximum size, separately for photo and signature.
   The values in `.env.example` are development placeholders. Unset = uploads disabled (503 `UPLOAD_POLICY_NOT_CONFIGURED`).
2. **Choose a storage provider** and add its adapter (one class implementing `StorageProvider` + one `case` in
   `file-storage.module.ts`). `STORAGE_PROVIDER=local` is refused when `NODE_ENV=production`.
3. Malware scanning is not included (not specified); uploads are limited to verified image formats meanwhile.

## Referrals & patients (Phase 5)

- **Referral code:** 8 characters, unambiguous alphabet (no 0/O/1/I/L), ~40 bits of randomness — not guessable.
  A code belongs to its doctor forever; creating a new link deactivates the old one (it then resolves as not found).
  Link: `<PATIENT_APP_URL>/r/<code>`. Sharing is manual: the API returns the message and a `wa.me` share URL —
  **no WhatsApp API is used**.
- **Invitation languages:** English always, plus the doctor's choices (13 Indian languages, `src/referrals/languages.ts`).
- **Resolution** (public): only the doctor's display name, department, photo, languages and availability — never the
  full profile. Unknown, malformed, deactivated codes and deleted doctors all return the same 404 `REFERRAL_NOT_FOUND`.
- **Personal invitations (client's rule):** the doctor enters the patient's **name and mobile** and gets a link
  for that patient: `<PATIENT_APP_URL>/i/<code>?passcode=RAV3210`.
  **Passcode** = first 3 letters of the **patient's** name + last 4 digits of the **patient's** mobile
  (Ravi Kumar, …3210 → `RAV3210`). The patient app fills in the code and passcode from the URL; the patient types
  only their mobile number.
- **Bound to one patient:** only the invited mobile can sign in (`401 MOBILE_MISMATCH` otherwise), so a forwarded
  link is useless to anyone else. A new invitation to the same number replaces the previous one; the doctor can
  revoke any invitation. The doctor's list shows whether each link has been opened.
- **Patient sign-in:** `POST /auth/patient/login { invitationCode, passcode, mobile }`. The mobile number identifies
  the patient: an existing profile is reused — also when another doctor invites the same number — otherwise a profile
  is created with the name the doctor entered (no self-registration, BR-01). Simultaneous first logins with one number
  produce exactly one account. No SMS/OTP is used.
- **Doctor code:** each doctor still has a referral (doctor) code holding their invitation languages; it is created
  automatically with the first invitation. Invitations inherit its languages.
- **Family members** are records owned by one patient, not accounts. Removal is soft so history stays correct;
  a removed member cannot get new consultations.
- **Consultations** are created `NOT_ACTIVATED` (awaiting payment). Every consultation stores the initiating patient,
  also for family members. Repeated starts for the same doctor and person reuse the unpaid one (no duplicates).
  **Consult Again** creates a new consultation linked via `consultAgainOf`; the earlier one is never changed.
- **Availability:** `doctors.service_status` — TRIAL/ACTIVE accept new consultations; BUFFER/HARD_PAUSED return
  409 `DOCTOR_UNAVAILABLE` "Currently Unavailable". Existing consultations are unaffected. Transitions come with the
  subscription phase.
- **Ownership:** every patient query is scoped to the signed-in patient; another patient's records return 404.

### Security note (Phase 5)
The passcode on its own is guessable (name + mobile digits), but sign-in also requires the invited mobile number,
so someone who obtains a link cannot use it with their own number. What it does not prove is that the person typing
the number actually owns that phone (that would need an OTP — not used, by client decision). Mitigations: login
rate limit (10/min per IP), every sign-in and failure audited, invitations revocable.

### To confirm with the client (Phase 5)
- Language list and WhatsApp message wording (OI-16); family-member fields (name, relationship, optional date of
  birth and gender — the SRS says only "basic details").

## Payments (Phase 6)

### Architecture
`src/payments/` — business logic depends only on the `PaymentGateway` interface; everything Razorpay-specific is in
`gateway/razorpay.gateway.ts` (REST API over HTTPS, **no SDK**, strict timeouts). Adding another gateway = one adapter.

| Piece | Job |
|---|---|
| `PaymentsService` | Checkout (order creation), checkout verification, status |
| `PaymentSettlementService` | **The only code that changes a payment's state or activates a consultation** |
| `PaymentWebhookService` | Signed webhook intake: verify → record once → process idempotently |
| `PaymentReconciliationService` | Compares our records with Razorpay and repairs them (missed webhooks, stuck payments) |

### Flow
1. App → `POST /payments/consultations/:id/checkout` → server creates a ₹101 order (amount from config, never from
   the client) → returns `{ keyId, orderId, amountPaise, currency, paymentReference, … }`.
2. App opens Razorpay Checkout with those values.
3. On success, app → `POST /payments/:reference/verify` with `razorpay_order_id`, `razorpay_payment_id`,
   `razorpay_signature` (as `gatewayOrderId`, `gatewayPaymentId`, `signature`). The server checks the signature
   against **its own stored order**, then **asks Razorpay** for the payment; only Razorpay's answer counts.
4. In parallel Razorpay calls the webhook. Whichever arrives first activates the consultation; the other is a no-op.
5. App polls `GET /payments/:reference` until `CAPTURED` (or `FAILED`). Open payments are re-checked with Razorpay.

On activation, in **one database transaction**: consultation `NOT_ACTIVATED → ACTIVE`, patient-facing ID
`MAD-XXXXX-XXXXX` assigned, one ledger entry written, doctor notified in-app (NOT-03). On failure the patient gets
the clarification message (NOT-04) and can retry.

### Payment states
| State | Meaning | Can become |
|---|---|---|
| `CREATED` | order created, awaiting checkout | AUTHORIZED, CAPTURED, FAILED, UNDER_VERIFICATION, EXPIRED |
| `AUTHORIZED` | bank approved; the server captures it | CAPTURED, FAILED, UNDER_VERIFICATION |
| `UNDER_VERIFICATION` | unclear (Razorpay unreachable, mismatch) — never activates | AUTHORIZED, CAPTURED, FAILED |
| `FAILED` | declined/abandoned | AUTHORIZED, CAPTURED *(Razorpay evidence only — documented UPI retry case)* |
| `EXPIRED` | superseded/abandoned attempt | AUTHORIZED, CAPTURED *(late payment)* |
| **`CAPTURED`** | **paid — terminal, can never be downgraded** | — |

### Security & integrity
- **Never trusts the browser:** amounts are server-side (integer paise, ₹101 = 10100); success requires a valid
  HMAC-SHA256 signature for *our* order **and** Razorpay's own confirmation; amount, currency and order must match
  what we charged, otherwise `UNDER_VERIFICATION` + staff review — never activation.
- **Webhooks:** HMAC-SHA256 over the **raw** body (constant-time compare), unsigned/tampered requests rejected before
  any work and never stored; previous secret accepted only during rotation (`RAZORPAY_WEBHOOK_SECRET_PREVIOUS`).
- **Exactly once:** each Razorpay event stored once (`provider + event id` unique) before processing; consultation
  row locked during settlement; activation is a conditional update in the same transaction as the ledger insert;
  ledger is unique per consultation and per payment. Tested with concurrent webhooks + verification.
- **No double charges:** one open attempt per consultation (row lock); a new checkout first re-checks older attempts
  with Razorpay; a second captured payment is kept, **flagged for staff review and never auto-refunded**.
- **Append-only money records:** `ledger_entries` and `payment_events` reject UPDATE/DELETE via **database triggers**;
  CHECK constraints forbid non-positive amounts and non-INR currency.
- **Privacy:** no card, bank, email or contact data stored — webhook payloads are reduced to ids, status, amount, codes.
- **Secrets:** only the public key id reaches clients; key secret and webhook secret stay in `.env` (git-ignored);
  production refuses to start without **live** keys, and the webhook secret must differ from the key secret.
- Ownership checked on every patient call (others' payments → 404); rate limits on checkout/verify/status;
  every state change, signature failure and review flag is audited.

### Set up Razorpay (test mode)
1. Razorpay Dashboard → **Test Mode** → Settings → API Keys → generate. Put them in `.env` yourself:
   `RAZORPAY_KEY_ID=rzp_test_…`, `RAZORPAY_KEY_SECRET=…`.
2. Settings → Webhooks → add `https://<public-host>/api/v1/payments/webhooks/razorpay`, choose your own secret
   (put it in `RAZORPAY_WEBHOOK_SECRET`), events: **payment.authorized, payment.captured, payment.failed, order.paid**.
   Locally Razorpay cannot reach `localhost` — use a tunnel (ngrok / Cloudflare Tunnel) or rely on verify + status
   checks + reconciliation, which work without webhooks.
3. Recommended: enable automatic capture in Razorpay settings (the server also captures authorised payments itself).
4. Restart the API. Without keys, payment endpoints return 503 `PAYMENTS_NOT_CONFIGURED`.

### Go-live checklist
- [ ] Client (Deepak Rohella) completes Razorpay **KYC**; live keys generated by the account owner.
- [ ] Live keys + webhook secret in the production secret store (never in git); `NODE_ENV=production`.
- [ ] Public **HTTPS** webhook URL registered with the four events above.
- [ ] Reconciliation scheduled (Phase 9) — until then staff run `POST /admin/payments/reconcile`.
- [ ] Client approves: refund rules, wording of the failure/clarification message, handling of double payments (HOI-05).

### Pending decisions (not built)
Refunds (no approved rules — nothing is ever refunded automatically) · doctor onboarding/subscription payments and
their gateway (OI-07, Phase 8) · exact gateway-status → UI mapping sign-off (PAY-09).

## Consultation lifecycle (Phase 7)

### State machine — the only way a status changes
`src/consultations/consultation-lifecycle.service.ts` holds the transition table. Every status change (including
payment activation) goes through `ConsultationLifecycleService.transition()` inside a transaction, after
`lock()` (`SELECT … FOR UPDATE`), with a conditional update on the expected status. Each change writes a
`consultation_events` row (append-only, enforced by a DB trigger) and an audit entry. Clients never send a status.

| From | To | Actor | Trigger / preconditions | Side effects | Notification |
|---|---|---|---|---|---|
| NOT_ACTIVATED | ACTIVE | SYSTEM | verified payment captured | public ID, ledger entry | doctor: CONSULTATION_ACTIVATED |
| ACTIVE | AWAITING_RESULTS | DOCTOR | doctor requests tests (1–20 items) | test request, due in 7 days | patient: TESTS_REQUESTED |
| AWAITING_RESULTS | ACTIVE | PATIENT | results submitted (≥1 visible file) and no other request open | request → RESULTS_SUBMITTED | doctor: TEST_RESULTS_SUBMITTED |
| AWAITING_RESULTS | ACTIVE | DOCTOR | doctor cancels the last open request | request → CANCELLED | — |
| ACTIVE / AWAITING_RESULTS | CLOSED_DOCTOR | DOCTOR | "End consultation" (no confirmation) | open requests cancelled | patient: CONSULTATION_CLOSED |
| ACTIVE / AWAITING_RESULTS | CLOSED_NO_ACTION | DOCTOR | "No action needed – Close consult" | open requests cancelled | patient: CONSULTATION_CLOSED |
| AWAITING_RESULTS | CLOSED_AUTO | SYSTEM | every open request past its due date | requests cancelled (NO_RESULTS_WITHIN_WINDOW) | patient + doctor: CONSULTATION_AUTO_CLOSED |
| CLOSED_* | — | — | terminal — no reopening | | |

Audit events: `CONSULTATION_STATUS_CHANGED`, `CONSULTATION_SUBMISSION_UPDATED` (never the medical text),
`CONSULTATION_DOCUMENT_UPLOADED`, `PATIENT_DOCUMENT_RELEVANCE_CONFIRMED`, `TEST_REQUEST_CREATED`,
`TEST_REQUEST_CANCELLED`, `TEST_RESULTS_SUBMITTED`, `TEST_RESULTS_REVIEWED`, `CONSULTATION_CLOSED`,
`DOCTOR_VIEWED_PATIENT_DOCUMENT`.

### Endpoints
| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /patients/me/consultations?state=pending\|active\|closed` | patient | History with state filter |
| `GET /patients/me/consultations/:id` | patient | Summary + submission, tests, documents, payment, closure, allowed actions |
| `PUT /patients/me/consultations/:id/submission` | patient | Problem + symptoms; editable until the doctor's first test request |
| `POST /patients/me/consultations/:id/documents` | patient | Supporting file (multipart `file`) |
| `GET /patients/me/consultations/:id/documents/:docId` | patient | Own file — not after closure |
| `POST …/documents/:docId/confirm-relevance` | patient | Confirm a flagged file (then the doctor sees it) |
| `GET /patients/me/consultations/:id/timeline` · `/test-requests` | patient | History · requests |
| `POST …/test-requests/:rid/results` · `/submit` | patient | Upload result file(s) before the due date · submit them |
| `GET /doctors/me/consultations/summary` · `GET /doctors/me/consultations?state=` | doctor | Dashboard counts · list (paid only; closed for 7 days) |
| `GET /doctors/me/consultations/:id` · `/timeline` | doctor | Detail · history |
| `GET /doctors/me/consultations/:id/documents/:docId` | doctor | View a patient file (audited; until the end of calendar day 7 after closure) |
| `POST /doctors/me/consultations/:id/test-requests` | doctor | Request tests |
| `POST …/test-requests/:rid/review` · `/cancel` | doctor | Mark reviewed · cancel |
| `POST /doctors/me/consultations/:id/close` `{type: END\|NO_ACTION, reason?}` | doctor | Close |

Other patients' and other doctors' consultations return `404 CONSULTATION_NOT_FOUND` (never 403), so IDs cannot be probed.
Error codes: `CONSULTATION_NOT_ACTIVE`, `CONSULTATION_CLOSED`, `INVALID_TRANSITION`, `CONCURRENT_MODIFICATION`,
`SUBMISSION_LOCKED`, `TEST_REQUEST_NOT_FOUND`, `TEST_REQUEST_NOT_OPEN`, `RESULTS_WINDOW_EXPIRED`, `RESULTS_REQUIRED`,
`RESULTS_NOT_SUBMITTED`, `DOCUMENT_NOT_FOUND`, `DOCUMENT_NOT_FLAGGED`, `DOCUMENT_LIMIT_REACHED`, plus the upload codes
(`UNSUPPORTED_FILE_TYPE`, `FILE_TYPE_MISMATCH`, `MALFORMED_FILE`, `ACTIVE_CONTENT_NOT_ALLOWED`, `FILE_TOO_LARGE`).

### Files
Patient documents accept JPEG, PNG and PDF (dev policy; **OI-13 pending**). PDFs are checked from content: header,
`%%EOF`, no encryption, no scripts/actions/embedded files; they are served as downloads (`attachment`).
`CONTENT_CHECK_PROVIDER=none` stores files as `NOT_CHECKED` and is **refused in production** until a vendor is chosen
(UPL-02). A `FLAGGED` file stays hidden from the doctor until the patient confirms it (UPL-03).

### Auto-close
The background job `consultation.auto-close` (Phase 12; `AUTO_CLOSE_JOB_ENABLED`, every `AUTO_CLOSE_INTERVAL_MINUTES`)
closes AWAITING_RESULTS consultations whose open requests are all past due. Each one is re-checked under its row
lock, so a last-moment submission and the sweep cannot both win. Safe with any number of instances.

### Decisions applied (flag to client if they disagree)
D1 submission after payment, editable until the doctor's first test request · D2 7-day window per request, a new
request has its own window · D3 results need ≥1 file + submit · D4 closing cancels open requests · D5 no prescription
needed to close (prescriptions = Phase 9) · D6 no doctor notes · D9 auto-close job built now · D12 a doctor sees only
their own consultations. Out of scope, flagged: EC-22 (rejected doctor with open consultations), EC-04.

## Patient documents (Phase 8)

### Model
- `patient_documents` — one row per document in the patient's library: owner (`patient_id`), optional
  `family_member_id`, `category` (MEDICAL_REPORT, DIAGNOSTIC_REPORT, LAB_REPORT, PRESCRIPTION_DOCUMENT, MEDICAL_IMAGE,
  DISCHARGE_SUMMARY, PREVIOUS_MEDICAL_RECORD, OTHER), `title`, `source` (PATIENT_UPLOAD / DOCTOR_GENERATED for Phase 9),
  `status` (ACTIVE / DELETED) and the deletion record.
- `patient_document_versions` — every file a document ever had (append-only, DB trigger). Replacing adds a version.
- Files stay in `stored_files` (private, server-generated keys, `original_name` kept for display only).
- **Sharing** a version into a consultation creates a Phase 7 `consultation_documents` row pointing at the SAME stored
  file (`library_version_id`) — no copy. Phase 7 test results keep their own model and endpoints unchanged.
- DB checks: deleted ⇔ deletion time set; doctor-generated ⇔ consultation set; version numbers ≥ 1; one share per
  (consultation, version).

### Access rules (`src/documents/document-access.policy.ts`, computed on the server)
| Document | Patient | Doctor |
|---|---|---|
| Library document | always, until they delete it | never directly — only copies shared into their consultation |
| Consultation upload / test result | until the consultation closes | consulting doctor only, until the end of calendar day 7 after closure |
| Doctor-generated (Phase 9) | 90 calendar days from generation (latest version), then deleted (RET-04) | until the end of calendar day 7 after closure |

Refused doctor requests are audited (`DOCUMENT_ACCESS_DENIED`, or `DOCUMENT_ACCESS_EXPIRED` for their own
consultation past the window) and answered with 404.

### Endpoints (patient only)
| Endpoint | Purpose |
|---|---|
| `POST /patients/me/documents` (multipart: `file`, `category`, `title?`, `familyMemberId?`, `consultationId?`) | Upload (optionally straight into a consultation) |
| `GET /patients/me/documents?category&familyMemberId&self&consultationId&from&to&q&sort&page&pageSize` | List / filter / search |
| `GET /patients/me/documents/:id` | Details, version history, consultations it was shared to |
| `GET /patients/me/documents/:id/file` · `/versions/:n/file` | Download current / earlier version |
| `PUT /patients/me/documents/:id/file` (multipart: `file`, `expectedVersion?`) | Replace (new version; `VERSION_CONFLICT` if stale) |
| `PATCH /patients/me/documents/:id` | Rename / recategorise |
| `DELETE /patients/me/documents/:id` | Logical delete — files kept for the retention engine (Phase 13) |
| `POST /patients/me/documents/:id/share` `{consultationId}` | Attach the current version to an in-progress consultation for the same person |
| `GET /doctors/me/consultations/:id/documents` (doctor) | Documents of that consultation + when the doctor's access ends |

Errors: `DOCUMENT_NOT_FOUND`, `DOCUMENT_VERSION_NOT_FOUND`, `DOCUMENT_DELETED`, `DOCUMENT_ALREADY_DELETED`,
`DOCUMENT_NOT_REPLACEABLE`, `DOCUMENT_NOT_DELETABLE`, `DUPLICATE_DOCUMENT`, `DOCUMENT_LIMIT_REACHED`, `VERSION_CONFLICT`,
`ALREADY_SHARED`, `PERSON_MISMATCH`, `FAMILY_MEMBER_NOT_FOUND`, `DOCUMENT_ACCESS_EXPIRED`, `STORAGE_UNAVAILABLE`, plus the
upload codes.

### Consistency
Upload/replace: validate → store object → one transaction (row locks) → on any failure the new object is deleted, so
there are no orphans and a failed replace never changes the current version. Duplicate files (same content, same person)
are refused; concurrent duplicates are serialised per account.

### Pending client decisions
Allowed types / max size (dev: JPEG, PNG, PDF ≤ 10 MB — OI-13) · production storage provider · malware / content
scanning vendor (`CONTENT_CHECK_PROVIDER`; production refuses `none`) · retention and physical deletion (Phase 13) ·
whether family members' documents need extra consent rules · 90-day patient access to doctor-generated documents.

## Prescriptions (Phase 9)

### Model
- One `Prescription` per consultation. The doctor edits a private **draft** (JSON, normalised, `draftRevision` for
  optimistic concurrency). **Issuing** freezes it into a `PrescriptionVersion` (content, SHA-256 of the content, the
  doctor/patient header as printed, issue time, amendment reason) — append-only by DB trigger, like the ledger.
- Amendments are new versions (v2, v3 …) and **require a reason**; nothing issued is ever changed or deleted.
- Each version's PDF is filed in the patient's library as one `DOCTOR_GENERATED` / `PRESCRIPTION_DOCUMENT` document
  (Phase 8 versioning), so the patient cannot delete or replace it and access follows the Phase 8 policy
  (patient: `PATIENT_GENERATED_DOCUMENT_ACCESS_DAYS` calendar days from generation; doctor: 7 calendar days after closure).
- Issuing needs: own, open consultation · NMC `VERIFIED` (`PRESCRIPTION_REQUIRES_NMC_VERIFIED`) · a signature on file
  (`PRESCRIPTION_REQUIRES_SIGNATURE`) · a non-empty draft (a medicine, investigation or advice).

### PDF
- Generated in-process by `src/prescriptions/pdf/` (no new dependency): A4, Helvetica, doctor header with registration,
  patient, consultation ID, IST date, version + amendment note, diagnosis, Rx, investigations, advice, follow-up,
  embedded signature (PNG/JPEG), and a footer with the record hash and page numbers. Long prescriptions flow onto more pages.
- Characters outside Latin-1/WinAnsi cannot be printed with the built-in fonts; they show as `?` and the issue
  response carries `UNPRINTABLE_CHARACTERS:n` (also `NO_SIGNATURE_ON_FILE`, `SIGNATURE_FORMAT_NOT_EMBEDDABLE`).

### Multilingual (pending — see decisions)
The English PDF is the authoritative prescription. The patient's `preferredLanguage` is recorded on every version with a
translation status: `NOT_NEEDED` (English), `RENDERED` (a renderer for that language exists), or `UNAVAILABLE` (with a
note). No language other than English is rendered today: Indic scripts need embedded Unicode fonts with shaping, and a
translated medical document needs a reviewed translation source. Renderers plug in through `PRESCRIPTION_RENDERERS`.

### Endpoints
| Method | Path | Who |
|---|---|---|
| GET | `/doctors/me/consultations/:id/prescription` | doctor — draft, revision, versions, `canEdit` |
| PUT | `/doctors/me/consultations/:id/prescription/draft` | doctor — `{ content, expectedRevision? }` |
| DELETE | `/doctors/me/consultations/:id/prescription/draft` | doctor |
| POST | `/doctors/me/consultations/:id/prescription/issue` | doctor — `{ expectedRevision?, amendmentReason? }` |
| GET | `/doctors/me/consultations/:id/prescription/versions/:n/pdf` | doctor |
| GET | `/patients/me/consultations/:id/prescription` | patient — latest content + versions |
| GET | `/patients/me/consultations/:id/prescription/versions/:n/pdf` | patient |

Errors: `NO_DRAFT`, `DRAFT_CHANGED` (with current `draftRevision`), `EMPTY_PRESCRIPTION`, `AMENDMENT_REASON_REQUIRED`,
`NMC_VERIFICATION_REQUIRED`, `SIGNATURE_REQUIRED`, `CONSULTATION_CLOSED`, `PRESCRIPTION_NOT_FOUND`,
`PRESCRIPTION_VERSION_NOT_FOUND`, `DOCUMENT_ACCESS_EXPIRED`, `STORAGE_UNAVAILABLE`.

### Consistency
Render → store PDF → one transaction under the consultation lock that re-checks the draft revision and version count
→ on any failure the PDF is deleted and the draft is kept. A double-click or two tabs issue exactly one version.
The audit log records hashes and counts, never the clinical text.

### Pending client decisions
Languages + font licensing + translation source/review for patient-language PDFs · whether NMC verification and a
signature are mandatory to prescribe (both on by default) · amendments after closure (currently only while open) ·
letterhead/clinic details and any regulatory footer text · 90-day patient access window.

## Doctor subscriptions & billing (Phase 10)

### Approved rules
30-day trial → the **first plan is due at trial end** · plans ₹1,500 / 3 months, ₹3,000 / 6 months, ₹6,000 / 12
months, in **calendar months** (IST calendar, month-end clamped: 31 Jan + 1 month = 28/29 Feb) · paying while a
period (or the trial) is running **adds the new period after it ends**; after a lapse the period starts at payment ·
**one-time ₹2,000 onboarding fee**, separate from plans, due **30 days after trial end**, charged once per doctor ever ·
a missed plan **or** onboarding deadline → **1-day BUFFER → HARD_PAUSED**. Both block **new** consultations only
(patients see "Currently Unavailable"); existing consultations always continue. Paying restores service at once.
Bank details, NMC status and account deletion are never changed by billing.

### Model (`prisma/migrations/20261207090000_doctor_subscriptions`)
| Table | Purpose |
|---|---|
| `subscription_plans` | Plan catalogue (code, months, paise). Seeded by the migration; purchases snapshot price + months. |
| `doctor_payments` | Gateway attempts for doctor charges (`dp_…` reference, purpose ONBOARDING / SUBSCRIPTION_PURCHASE / SUBSCRIPTION_RENEWAL). **Separate from consultation `payments`.** |
| `doctor_payment_events` | Append-only status history (DB trigger). |
| `doctor_subscriptions` | One row per **granted** charge (onboarding, or a plan period). Unique per payment → a payment can never extend twice; partial unique index → one onboarding per doctor. Append-only. |
| `subscription_events` | Append-only service-state history (transitions, grants, reminders; `dedupe_key` makes reminders idempotent). |
| `doctors` (+4 columns) | `onboarding_due_at`, `onboarding_paid_at`, `plan_paid_through`, `service_status_changed_at`. |

CHECK constraints keep onboarding and plans apart, money positive INR, and a trigger refuses to record one gateway
order in both the consultation and the doctor domain.

### How it works
- **Policy** (`src/subscriptions/subscription-policy.ts`) is pure: status = f(stored deadlines, now). The central
  availability check (`isAcceptingNewConsultations`) uses it at request time, so a lapse blocks new consultations
  **at the deadline itself**, even before any evaluator run (no scheduler needed for correctness).
- **Payments** reuse the Phase 6 Razorpay client and the **same webhook**: an order not found among consultation
  payments is routed (`PaymentOrderRouter`) to doctor billing. Same verification as patients: signature against
  OUR order, then the gateway's own answer; amount/currency/order must match or the payment goes to review.
- **Settlement** (`DoctorPaymentSettlementService`) is the only writer: doctor row lock → payment row lock, no
  gateway calls inside, grant + state re-evaluation + notification in one transaction.
- **For Phase 12** (no timer started here): `SubscriptionStateService.evaluateAll()` (JOB-05),
  `SubscriptionStateService.sendDueReminders()` (JOB-06), `DoctorBillingService.reconcileOpen()`. All idempotent.

### Endpoints
Doctor (`doctors/me/subscription`): `GET /` (status, trial, dues, deadlines) · `GET /plans` · `POST /checkout`
`{kind: ONBOARDING|PLAN, planCode?}` · `POST /payments/:reference/verify` · `GET /payments/:reference` ·
`GET /payments` · `GET /history`.
Owner only (`admin/subscriptions`, read-only by decision): `GET /doctors` (computed status filter, search) ·
`GET /doctors/:doctorId` · `GET /expiring?withinDays=` · `GET /paused` · `GET /payments` · `GET /revenue?from&to`
(granted payments only; captured-under-review shown separately) · `GET /plans/stats`.
No manual pause/restore, extension or price-editing endpoints (not approved).

### Pending client decisions
Reminder cadence (`SUBSCRIPTION_REMINDER_DAYS_BEFORE`, off by default) · whether a plan paid **during the trial**
should start at trial end (implemented, as "extend from end") · refunds for doctor fees · plan changes / proration ·
distinct HARD_PAUSED experience beyond blocking new consultations (OI-09) · deadline time of day (currently the exact
instant: trial end = registration + 30 days).

## Notifications & audit (Phase 11)

### Notifications
- **One service, one catalogue.** `NotificationsService` is the only way to create a notification;
  `src/notifications/notification-catalogue.ts` lists every type with its category, audience, email policy and spec ref.
  Outside production a type sent to the wrong role (or an unknown type) throws; in production it is logged.
- **Created in the business transaction** (`create(tx, …)`), pushed live after commit (`publish`). Live delivery never
  throws and never blocks the request; `live_delivered_at` records that it reached an open stream.
- **No duplicates.** Every producer passes a `dedupeKey` (e.g. `payment-failed:<paymentId>`); a retried webhook,
  job or request cannot create a second notification for the same recipient (unique index + `ON CONFLICT DO NOTHING`).
- **History is permanent** (NOT-10): preferences never stop the in-app record.

### Preferences
`GET/PUT /notifications/preferences` — per type for the caller's role: `browserPush` (live alert on/off, default on) and
`email` (only for types whose policy is `optional`; none today). `MONTHLY_ZIP_READY` email is `required`. Changes are audited.

### Email (DL-13: monthly ZIP only)
Transactional outbox `email_outbox`: queued in the producer's transaction, sent by `EmailOutboxService.processOutbox()`
(rows claimed with `FOR UPDATE SKIP LOCKED`, so parallel workers never double-send). Retries: 1 m, 5 m, 30 m, 2 h, 6 h up
to `EMAIL_MAX_ATTEMPTS`; permanent provider errors fail at once. Failures are audited; the owner can re-queue.
Providers: `none` (default — rows recorded as SKIPPED) and `log` (dev only, logs masked address + subject).
**A real provider (SMTP / API) is pending the client's choice.** Only `MONTHLY_ZIP_READY` can email; its producer
arrives with the monthly ZIP feature.

### Audit
- Every entry carries `request_id`, IP, user agent and `outcome` (SUCCESS / FAILURE / DENIED). Metadata is redacted
  (passwords, tokens, signatures, account numbers…) and size-capped. `audit_logs` is append-only **in the database**
  (trigger rejects UPDATE/DELETE).
- Every role refusal (403) is recorded as `ACCESS_DENIED`.
- Each response has an `X-Request-Id` header (a valid incoming one is reused) — quote it in bug reports; one JSON access
  log line per request (`REQUEST_LOGGING`).

### Endpoints
User (any signed-in role): `GET /notifications?unreadOnly&type&category&from&to&page&pageSize` · `GET /notifications/:id` ·
`GET /notifications/unread-count` → `{ unread, byCategory }` · `POST /notifications/:id/read` ·
`POST /notifications/read { ids }` · `POST /notifications/read-all?category=` · `GET|PUT /notifications/preferences` ·
`GET /notifications/stream` (SSE).
Owner: `GET /admin/audit-logs?action&actorRole&actorId&targetType&targetId&outcome&requestId&from&to&before&limit`
(newest first, cursor `nextCursor`) · `GET /admin/audit-logs/actions` · `GET /admin/audit-logs/:id` (every view is
itself audited) · `GET /admin/notifications/catalogue` · `GET /admin/notifications/emails?status` (no bodies, masked
addresses) · `POST /admin/notifications/emails/:id/retry`.

### Scheduled by Phase 12 (see Background jobs)
`EmailOutboxService.processOutbox(limit)` · `SubscriptionStateService.evaluateAll()` / `sendDueReminders()` ·
`DoctorBillingService.reconcileOpen()` · `PaymentReconciliationService.reconcileOpenPayments()`. All are idempotent and safe to run on several instances at once.

### Pending client decisions
Audit retention period (OI-04) · email provider and sender address · notification language (Hindi?) ·
whether verifiers should see audit history (owner-only for now).

## Background jobs (Phase 12)

### Design
- **PostgreSQL-backed queue** (`background_jobs`, `job_executions`) — no Redis or extra service. Workers claim rows with
  `FOR UPDATE SKIP LOCKED`, so any number of API / worker instances can run together and a job runs on one worker.
- **Scheduler**: every 30 s each instance computes the current slot of every recurring job and inserts
  `"<type>@<slot>"`; the unique key means one job per slot however many instances tick. Timers only decide *when to
  look* — jobs live in the database, so restarts and crashes lose nothing.
- **Jobs call existing services** (`src/jobs/job-handlers.ts`); no business rule is duplicated. Those services already
  lock rows, check the current state and de-duplicate notifications, so a repeated run has no extra effect.
- **Reliability**: per-type timeout; retries with exponential backoff + jitter (`JOB_RETRY_BASE_SECONDS` …
  `JOB_RETRY_MAX_SECONDS`); bounded attempts, then `DEAD_LETTER` (kept, audited, owner can retry). A crashed worker's
  job is recovered when its lock expires (attempt recorded `LOST`). Results are written only by the claim holder
  (worker id + attempt), so a stale worker can never overwrite a newer state. Errors are stored sanitized.
- **Correlation**: every audit entry written by a job carries the job's correlation id.

### Job catalogue
| Type | Purpose (SRS) | Schedule | Notes |
|---|---|---|---|
| `consultation.auto-close` | JOB-01 / BR-19 test-window expiry | every `AUTO_CLOSE_INTERVAL_MINUTES` (15) | Phase 7 workflow; only from AWAITING_RESULTS |
| `subscription.evaluate` | JOB-05 trial/active → buffer → hard pause (and back) | 15 min | Phase 10 state service |
| `subscription.reminders` | JOB-06 fee / renewal reminders | 60 min | no-op until `SUBSCRIPTION_REMINDER_DAYS_BEFORE` is approved |
| `email.outbox` | send queued email (monthly ZIP only) | 1 min | Phase 11 outbox, own per-email retries |
| `payments.reconcile` | JOB-07 consultation payments + failed webhooks | 10 min | Phase 6 reconciliation (gateway-verified) |
| `doctor-payments.reconcile` | JOB-07 doctor fee / plan payments | 10 min | Phase 10 billing |
| `files.purge-pending` | finish deletions already decided | 60 min | storage two-step delete |
| `reports.monthly-trigger` | JOB-04 / RET-07 monthly ZIP for the previous month | 2nd of month, 02:00 `JOBS_TIMEZONE` | **off** until `MONTHLY_REPORT_TRIGGER_ENABLED=true` (time needs approval) |
| `reports.doctor-generate` | build one doctor's monthly ZIP | on demand (from the trigger / regenerate) | Phase 14; fenced, idempotent, 5 attempts |
| `reports.delivery-sync` | follow the email outbox for ZIP notifications | 10 min | Phase 14; DELIVERED / PARTIAL / FAILED / SKIPPED |
| `retention.scan` | JOB-02 / RET-03 / RET-04 find files past their deadline | 60 min | runs while a file deletion policy is on (Phase 13) |
| `audit.prune` | RET-11 remove audit rows past `AUDIT_LOG_RETENTION_DAYS` | daily | legal holds respected; DB enforces the 365-day floor |
| `files.retention-delete` | delete one file under a retention policy | on demand (from the scan) | Phase 13 engine re-checks eligibility under the row lock |
| `jobs.prune-history` | drop old finished job rows | daily | **off** unless `JOB_HISTORY_RETENTION_DAYS` is set |

### Owner endpoints
`GET /admin/jobs?type&status&from&to&page&pageSize` · `GET /admin/jobs/stats` · `GET /admin/jobs/schedules` ·
`GET /admin/jobs/:id` (with attempts) · `POST /admin/jobs/schedules/:type/run` · `POST /admin/jobs/:id/retry` (dead
letters only) · `POST /admin/jobs/:id/cancel` (pending only). Payloads are never shown or editable; actions are audited.

### Deployment
Single instance: nothing to do (API runs worker + scheduler). Scaled: API instances `JOBS_WORKER_ENABLED=false`, one
or more `npm run start:worker` processes (no HTTP server). Scheduler may stay on everywhere. SIGTERM stops claiming and
waits `JOB_SHUTDOWN_GRACE_SECONDS` for running jobs.

### Monthly reports
Phase 14 registers the generator (`MonthlyReportService`). Turn the trigger on with
`MONTHLY_REPORT_TRIGGER_ENABLED=true` once the client approves the time. New job types: `JobRegistry.register(handler)`.

### Pending client decisions
Monthly trigger time and timezone (RET-07 says the 2nd; 02:00 IST assumed) · run frequencies (SRS: not specified) ·
job-history retention · bank-details reminders · DCE collection (JOB-08, OI-14).

## Data retention & deletion (Phase 13)

Code: `src/retention/`. Migrations: `20261210090000_data_retention`, `20261211090000_audit_retention`.
Client decisions of **2026-12-05** are applied below.

### Three separate concepts
- **Access expiry**: who may still open a file. Computed per request in `documents/document-access.policy.ts`
  (TR-07); expired access is refused, and nothing is deleted by it.
- **Retention**: how long data is kept. This is the policy catalogue in `retention-policies.ts`, the single source of truth.
- **Deletion**: removal of storage objects (or old audit rows). Only an approved policy that is switched on can
  delete; startup refuses anything else.

### Day rule (client decision)
"N days after X" means **until the end of the Nth calendar day after X's date** in `DAY_BOUNDARY_TIMEZONE`
(Asia/Kolkata). For example, closed on 1 Dec at 18:30 with 7 days → open until 8 Dec 23:59:59 IST, deletable from
9 Dec 00:00 IST. The same rule is used for access windows and for deletion deadlines.

### Policy catalogue (`GET /admin/retention/policies`)
| Id | Data | Access | Deletion | Status |
|---|---|---|---|---|
| RET-03 | Patient media in consultations (supporting files, test results) | patient until closure; doctor 7 calendar days after closure | file deleted after 7 calendar days from the **latest** closure of every consultation using it | **ON** (client approved) |
| RET-04 | Doctor-generated documents (prescription PDFs) | patient 90 calendar days from **generation** (latest issued version; a re-issue restarts it); doctor 7 days after closure | files deleted when the patient window ends, never before the consultation is closed and past the doctor's 7 days | **ON** (client decision) |
| PRS-01 | Prescription content and versions | — | **kept** (only the PDF files are deleted under RET-04) | — |
| LIB-01 | Patient library | patient always | patient-controlled; a library file shared into a consultation is **protected** from RET-03 | — |
| DOC-01 / DOC-02 | Doctor photo and signature | — | account assets, not automatic | — |
| CON-01 | Consultation records and file metadata | — | kept (deleted files stay as tombstones) | — |
| RET-06 / SUB-RET | Payments, ledger, doctor billing | — | kept (append-only) | — |
| RET-11 | Audit log | owner | rows older than `AUDIT_LOG_RETENTION_DAYS` (**3 years**) removed daily; rows about a held record are kept | **ON** (delegated) |
| BKP-01 | Backups | — | infrastructure: encrypted, in India, rolling **30 days** | delegated, ops |

Policies are deployment-controlled (code plus validated env), not editable through the API. Each deletion record
stores the policy id, version and parameters that applied to it.

### Legal basis for the delegated choices (RET-11 / BKP-01) — to be confirmed by the client's legal adviser
- **Audit log, 3 years.** Floor is 1 year: DPDP Rules 2025, r.8(3), which require logs to be kept at least one year
  and, from about May 2027, also enforced by the database. CERT-In Directions 2022 require ICT logs for 180 days.
  3 years matches the general limitation period for claims (Limitation Act 1963). Configurable (`AUDIT_LOG_RETENTION_DAYS`, 365–36500).
- **Backups, 30 days rolling.** Deleted files then disappear from backups within 30 days. After any restore, run
  `retention.scan` (`POST /admin/jobs/schedules/retention.scan/run`) before reopening the system.
- **Medical records.** The Telemedicine Practice Guidelines 2020 require the doctor (RMP) to keep the records used
  in a consultation and prescription records for the period prescribed from time to time. RET-03 / RET-04 delete the
  **platform's** copies. Prescription content (PRS-01), consultation records and audit are kept. Doctors should
  download what they must keep within their 7-day window. **The client should confirm this split with their lawyer.**

### How deletion runs
1. `retention.scan` runs hourly while a file policy is on. It finds candidate files. Per file, under its row lock,
   it evaluates eligibility, writes a `retention_deletions` record and enqueues `files.retention-delete` in the
   **same transaction**.
2. Eligibility is re-checked from the database right before deletion, under the row lock. The checks are:
   - the policy is on;
   - the file category is covered;
   - the file is not a protected library file or a doctor photo/signature;
   - every consultation involved is closed and past its deadline;
   - there is no active legal hold on the file, consultation, patient or doctor.
3. The record moves to **PROCESSING** (the recorded intent). The storage object is then deleted and checked to be
   gone. Finally the file becomes a **tombstone** (`DELETED`) and the record becomes **COMPLETED**. Downloads of a
   deleted file return **410 FILE_DELETED**.
4. Failures:
   - A storage failure is retried with backoff; on the last attempt the record becomes **FAILED** (audited) and the
     owner can retry.
   - A lost database update after storage succeeded is finalized on the next attempt.
   - An object that is already missing counts as deleted.
   - Concurrent attempts finalize once.
5. A block (hold, open consultation, policy off) leaves the record **BLOCKED** with a reason. It is re-checked after 6 h.
6. `audit.prune` runs daily. The database allows an audit DELETE only inside its guarded transaction and only for
   rows at least 365 days old. UPDATE is never allowed.

### Owner endpoints (OWNER only, audited)
- `GET /admin/retention/policies`
- `GET /admin/retention/policies/:id/preview` (read-only impact)
- `GET /admin/retention/files/:fileId/eligibility?policyId=`
- `GET /admin/retention/deletions?status&policyId&page&pageSize`
- `GET /admin/retention/deletions/:id`
- `POST /admin/retention/deletions/:id/retry` (FAILED or BLOCKED only)
- `GET /admin/retention/holds?active&targetType`
- `POST /admin/retention/holds {targetType, targetId, reason}`
- `POST /admin/retention/holds/:id/release {reason}`

There is deliberately no "delete this file now" endpoint. Holds and deletion records cannot be deleted (database
triggers), and a hold can only be released once.

### Known limits
- A hold placed in the moment between the final eligibility check and the storage call cannot stop that one
  deletion, because storage cannot join a database transaction. The audit trail shows the order.
- **Phase 14 link:** prescription PDFs are deleted 90 days after generation. When `MONTHLY_REPORT_TRIGGER_ENABLED`
  is true, RET-04 also waits until the doctor's monthly ZIP for the closure month is GENERATED (reason
  `AWAITING_MONTHLY_REPORT`), so a document is never deleted before it is archived. With the trigger off, there is no
  wait and no ZIP copy.

## Monthly ZIP & reporting (Phase 14)

On the 2nd of each month (RET-07) every eligible doctor gets one ZIP for the previous calendar month (IST, from
`JOBS_TIMEZONE`). Built on the Phase 12 jobs; nothing runs inside an HTTP request.

### Flow
1. `reports.monthly-trigger` → `generate(period)`: pages through eligible doctors, creates one `MonthlyReport` per
   doctor + month (unique) and one `reports.doctor-generate` job each. Re-running creates nothing new.
2. `reports.doctor-generate` → claims the report under a row lock (attempt counter fences stale workers; a stuck
   GENERATING is taken over after 25 min), builds the archive in memory, validates it (re-reads every entry, CRC, sizes,
   manifest hashes), records the storage key *before* upload (so a crash leaves a known orphan that the next attempt
   removes), uploads to private storage, reads it back and compares SHA-256, then in **one transaction**: creates the
   `StoredFile` (`MONTHLY_REPORT_ARCHIVE`, owner = doctor), marks GENERATED, queues the notifications, writes audit.
3. Failure: retried with backoff; after the last attempt (or a permanent error) → FAILED with a reason. The owner can
   regenerate a FAILED report.
4. `reports.delivery-sync` maps the email outbox to delivery status: DELIVERED (all sent), PARTIAL, FAILED, SKIPPED (no
   provider configured).

**Eligible doctor (interpretation of HOI-04 — confirm):** at least one consultation **closed** in the month; not
deleted; not NMC-rejected.

### Archive structure
```
MeraApnaDoc_Doctor_<REF>_<YYYY-MM>.zip
├── README.pdf                                    summary: period, counts, totals, what is not included
├── Consultation_Reports/Consultation_<publicId>/
│   ├── Prescription_v<n>.pdf                     every issued version
│   └── Prescription_v<n>_<lang>.pdf              translated copies
├── Payment_Reports/
│   ├── Payment_Ledger.csv                        verified ledger entries only, amounts from integer paise
│   └── Consultations.csv                         one row per consultation, incl. test-request count
└── Metadata/Report_Manifest.json                 schema, counts, SHA-256 of every file, notIncluded list
```
- Doctor-generated documents only; patient uploads are never included. Patient names are not included (consultation
  reference only).
- A document that cannot be included is **listed, never silently dropped**: `DELETED`, `MISSING_OBJECT`,
  `CORRUPT_SOURCE` (hash mismatch), `WITHHELD_LEGAL_HOLD`, `NOT_OWNED`.
- CSV cells that start with `= + - @ TAB CR` are prefixed with `'` (spreadsheet formula injection).
- Entry names are sanitised (no `..`, absolute paths or control characters). Limits: `MONTHLY_REPORT_MAX_BYTES`
  (200 MB) and `MONTHLY_REPORT_MAX_DOCUMENTS` (5000) — over the limit the report FAILS with a clear reason.
- The ZIP writer/reader is in-house (`src/reports/zip-archive.ts`, Node `zlib`) — no new dependency.

### Endpoints
| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /doctors/me/monthly-reports` | doctor | Own reports (no storage keys) |
| `GET /doctors/me/monthly-reports/:id` | doctor | One own report (404 for anyone else's) |
| `GET /doctors/me/monthly-reports/:id/download` | doctor | Stream the ZIP (`no-store`, audited) |
| `GET /admin/monthly-reports?period&status&doctorId` | owner | All reports |
| `GET /admin/monthly-reports/:id` | owner | Detail + deliveries (audited) |
| `GET /admin/monthly-reports/:id/download` | owner | Stream the ZIP (audited) |
| `POST /admin/monthly-reports/:id/regenerate` | owner | FAILED reports only |
| `POST /admin/monthly-reports/runs` `{period}` | owner | Backfill a finished month through the trigger job (202) |

Verifiers have no access. A deleted archive answers `410`.

### Notifications
`MONTHLY_ZIP_READY` to the doctor and to every **active OWNER** staff account (the admin recipient is configured by
staff role, not a hard-coded address). The email carries a link to sign in, **not the attachment** (RK-07: patient data
should not travel by email). One notification per recipient per report (`dedupeKey`), queued in the same transaction
as GENERATED.

### Integrity & history
`monthly_reports` rows cannot be deleted and delivery rows are append-only (database triggers). CHECK constraints:
period format, window, non-negative counts, GENERATED requires an archive, currency INR. Audit actions:
`MONTHLY_REPORT_RUN`, `_RUN_REQUESTED`, `_GENERATION_STARTED`, `_GENERATED`, `_GENERATION_FAILED`,
`_VALIDATION_FAILED`, `_REGENERATE_REQUESTED`, `_DELIVERED`, `_DELIVERY_FAILED`, `_VIEWED`, `_DOWNLOADED`.

### Pending client decisions
- Trigger time and timezone (RET-07 gives only the day) — the trigger stays **off** until approved.
- How long monthly ZIPs are kept (RPT-01: kept, no deletion).
- HOI-04 eligibility interpretation (above); whether rejected/deleted doctors should still get a final ZIP.
- Email with link vs. attachment (link chosen for RK-07).
- Admin recipient = all active owners ("Deepak Sir" is not hard-coded).
- Legally held documents are withheld and listed — confirm.
- No refunds column (refunds are not built); test requests appear as a count (no doctor-generated test PDFs exist).
- The Phase 14 brief was received truncated at section 18 (API design); anything after that was not seen.

## Staff accounts

There is no public sign-up for the backend team. Create accounts from the command line:

```powershell
npm run staff:create -- --role OWNER --email owner@example.com --name "Deepak Rohella"
npm run staff:create -- --role VERIFIER --email verifier@example.com --name "Verifier 1"
```

A strong password is generated and printed once (or set `STAFF_PASSWORD` first). Re-running for the same
email resets the password and re-activates the account. Every active `OWNER` receives the new-registration alert.

Interactive docs: **http://localhost:3000/api/docs** · OpenAPI JSON: `/api/docs/openapi.json` (share this with the frontend).

## Deploying

See **[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)**: readiness audit, production blockers, environments, reference
architecture, secrets, release / migration / rollback procedure, smoke test, backups & DR, monitoring and runbooks.
Images: `docker build -t meraapnadoc-backend server/` (API; `node dist/worker.js` for the worker) and
`docker build --target migrate server/` (runs `prisma migrate deploy`). Health: `/api/v1/health/live`,
`/api/v1/health/ready`.

## Run locally

```powershell
npm install
copy .env.example .env      # then fill JWT_ACCESS_SECRET and FIELD_ENCRYPTION_KEY (commands are in the file)
npm run db:dev              # terminal 1 — local Postgres on :5433 (or: docker compose up -d)
npx prisma migrate deploy   # create tables
npm run start:dev           # terminal 2 — API on :3000
```

`npm run db:dev` needs no Docker or Postgres install: it runs the Postgres binaries from the
`embedded-postgres` npm package, kept under `%LOCALAPPDATA%\meraapnadoc-dev` (Windows can't launch
executables from very long paths). It creates the `meraapnadoc` and `meraapnadoc_test` databases.

## Tests

```powershell
npm test            # unit tests
npm run test:e2e    # end-to-end against meraapnadoc_test (db:dev must be running)
```

- `test/api-contract.e2e-spec.ts` discovers **every** route from Nest metadata and proves: 401 (standard body) without /
  with a garbage / forged token, 403 for every wrong role, the public surface equals the reviewed snapshot
  (`test/__snapshots__`), every protected route declares `@Roles` (or is on the reviewed own-data allowlist), and the
  OpenAPI document covers every route and leaks no secrets. A new controller is covered automatically.
- `test/security.e2e-spec.ts` runs with rate limiting **on**: login / register / passcode throttles, webhook not
  throttled, logout revokes immediately, forged and `alg: none` tokens, headers, CORS, mass assignment, injection-shaped
  input, 413 / malformed bodies, page-size bounds, notification isolation, no hashes or storage keys in responses.
- **CI:** `.github/workflows/backend-ci.yml` — install, Prisma validate/generate, TypeScript, migrations on an empty
  Postgres 17, drift check, unit, e2e (`--ci`), build, `npm audit` (production deps, critical gate). Every step must pass.

### Performance baseline
`scripts/load-baseline.mjs` (no extra dependencies). Start the built API against the **test** database with rate
limiting off, then run it with `LOAD_DATABASE_URL` pointing at that test database (it refuses any database whose name
does not contain `test`, and never reads `DATABASE_URL`):
```powershell
$env:LOAD_DATABASE_URL = 'postgresql://mad:mad_dev_password@localhost:5433/meraapnadoc_test?schema=public'
node scripts/load-baseline.mjs
```
Results from Phase 15 are in `docs/PHASE_15_REPORT.md`. Sizing note: each Argon2id hash uses 64 MiB; Node's thread pool
runs at most 4 at once, so plan ≥ 512 MB per API instance; one instance handles ≈ 17 logins/s at the default cost.

## Frontend contract (for the frontend teammate)

**Full guide (Phase 15): [`docs/API_INTEGRATION_GUIDE.md`](docs/API_INTEGRATION_GUIDE.md)** — auth, workflows, payments, errors,
pagination, files, every endpoint with its roles, and real recorded responses. The notes below are the short version.

- **Errors** always look like:
  `{ statusCode, error, message, details?, path, timestamp }`.
  Validation errors: `message: "Validation failed"`, `details: [{ field: "bankDetails.ifsc", errors: ["..."] }]`.
- **Tokens:** register/login return `{ doctor, tokens }`.
  Send `Authorization: Bearer <accessToken>` (valid 15 min). On a 401, call `/auth/refresh` with
  the `refreshToken` once; store the **new** refresh token — the old one is dead. If refresh fails, send the
  user to login.
- **Mobile numbers** are accepted in any common format (`98765 43210`, `+91…`, `0…`) and returned as `+919876543210`.
- **Name:** the doctor types it without "Dr." — use `displayName` ("Dr. Asha Verma") for display.
- **`pendingProfileItems`** lists what is still missing (`signature`, `photo`, `bankDetails`) — drive reminders from it.
- **Rate limits:** register 5/min, login 10/min, refresh 30/min per IP → HTTP 429.
- **Some errors carry a machine-readable `code`.** Today: `403 { code: "NMC_REJECTED", details: { reason, rejectedAt } }`
  on doctor login — show the reason and explain the account was deleted.
- **Notifications:** load `GET /notifications` on login (catches anything missed while offline), then open
  `GET /notifications/stream`. The browser's `EventSource` cannot send the `Authorization` header, so use a
  fetch-based SSE client such as `@microsoft/fetch-event-source`. Events:
  - `notification` — data is the notification object (`id, type, title, body, data, createdAt, readAt`).
    Show it in the list and, if the user granted permission, as a browser notification (`new Notification(title, { body })`).
  - `ping` every 25 s — ignore. The server closes the stream when the session ends; reconnect after refreshing the token.
- **Notification types:** see `GET /admin/notifications/catalogue` or `notification-catalogue.ts`; each view carries `category`.
- **`X-Request-Id`** is on every response (exposed via CORS) — show it on error screens.

## Security design

| Concern | Implementation |
|---|---|
| Passwords | Argon2id, 64 MiB / 4 iterations (≈150 ms, comparable to bcrypt cost 12) — NFR-03. Unique random 16-byte salt per password, stored inside the hash. Cost set via `PASSWORD_HASH_*` env vars; weaker hashes are upgraded automatically on the user's next successful login |
| Login enumeration | Same message and similar timing for unknown number vs wrong password |
| Access tokens | HS256 JWT, 15 min, issuer/audience checked, carries session id |
| Refresh tokens | Opaque 384-bit, stored as SHA-256 only, rotated on use; reuse ⇒ whole family revoked |
| Instant revocation | Every request checks the session is live (logout / deletion apply immediately) |
| Bank account number | AES-256-GCM field encryption; API only ever returns the last 4 digits |
| Audit (NFR-07) | `audit_logs` append-only (DB trigger); request id, IP, user agent, outcome; secrets redacted; access denials recorded; owner-only search API |
| Transport/headers | Helmet, CORS allow-list, `trust proxy` for real client IPs |

## Decisions made here (flag to client if they disagree)

- Doctor mobile numbers are **unique among live accounts** (SRS EC-21 silent; a login id must be unique).
- Refresh-session expiry is **sliding 30 days**.
- Bank details sub-fields: holder name, account number, IFSC, bank name (SRS doesn't list them).
- **OI-05 / REG-09 (proposal):** a rejected doctor learns the reason (a) live, if signed in, via the `NMC_REJECTED`
  notification, and (b) afterwards by signing in with their correct password → `403 NMC_REJECTED` + reason.
  No email is used. Needs client confirmation.
- **What "account deleted" means:** cannot sign in, all sessions end, bank details erased, mobile number freed so a
  corrected re-registration is possible. The record itself is kept for the audit trail and the future ledger (RET-06).
- NMC decisions are **final** (PENDING → VERIFIED or REJECTED, once). Both verifier and owner may decide; the audit log records who.
- Staff (verifier/owner) sign in with **email + password**; accounts are created by script only.

## Known limits

- Live notification delivery is in-process: with more than one API instance, add a shared bus (Redis pub/sub).
  Stored notifications are unaffected.
- Email: no real provider is wired (pending choice). The outbox is processed every minute by the `email.outbox` job.
- Browser push while the app is closed (Web Push / service worker) is not built — the stream works while a tab is open.
- **EC-22** (a rejected doctor with open paid consultations) — the `doctor.nmc_rejected` event is emitted for the
  consultation module; the behaviour itself is a pending client decision.

## Not built yet (blocked or next phase)

- **Password reset** — blocked on HOI-08: email is ZIP-only, so the reset channel (SMS OTP?) needs a client decision.
- **Doctor bank-details update endpoint** — not in the Phase 3 scope; the profile’s `pendingProfileItems` already flags missing bank details.
- **Department list** — free text until the client supplies the list (OI-16).
- **Reminders (NOT-08)** — onboarding fee / renewal reminders are built (Phase 10, off until the cadence is approved) and
  run as the `subscription.reminders` job; bank-details reminders are not built (cadence unspecified, JOB-06).
- Patient login — added with the patient module (auth method pending, OI-10); `refresh` already dispatches by role.
