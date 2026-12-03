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
| 7 | Consultation workflow: submission, tests, prescriptions, closure | Planned |
| 8 | Doctor subscriptions: onboarding fee, plans, buffer, hard pause | Planned |
| 9 | Scheduled jobs: auto-close, retention, reminders, monthly ZIP | Planned |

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

## Staff accounts

There is no public sign-up for the backend team. Create accounts from the command line:

```powershell
npm run staff:create -- --role OWNER --email owner@example.com --name "Deepak Rohella"
npm run staff:create -- --role VERIFIER --email verifier@example.com --name "Verifier 1"
```

A strong password is generated and printed once (or set `STAFF_PASSWORD` first). Re-running for the same
email resets the password and re-activates the account. Every active `OWNER` receives the new-registration alert.

Interactive docs: **http://localhost:3000/api/docs** · OpenAPI JSON: `/api/docs/openapi.json` (share this with the frontend).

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

## Frontend contract (for the frontend teammate)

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
- **Notification types so far:** `DOCTOR_REGISTERED` (owner; `data.doctorId`), `NMC_REJECTED` (doctor; `data.reason`).

## Security design

| Concern | Implementation |
|---|---|
| Passwords | Argon2id, 64 MiB / 4 iterations (≈150 ms, comparable to bcrypt cost 12) — NFR-03. Unique random 16-byte salt per password, stored inside the hash. Cost set via `PASSWORD_HASH_*` env vars; weaker hashes are upgraded automatically on the user's next successful login |
| Login enumeration | Same message and similar timing for unknown number vs wrong password |
| Access tokens | HS256 JWT, 15 min, issuer/audience checked, carries session id |
| Refresh tokens | Opaque 384-bit, stored as SHA-256 only, rotated on use; reuse ⇒ whole family revoked |
| Instant revocation | Every request checks the session is live (logout / deletion apply immediately) |
| Bank account number | AES-256-GCM field encryption; API only ever returns the last 4 digits |
| Audit (NFR-07) | Append-only `audit_logs`: registration, login success/failure, logout, token reuse |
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
- Browser push while the app is closed (Web Push / service worker) is not built — the stream works while a tab is open.
- **EC-22** (a rejected doctor with open paid consultations) — the `doctor.nmc_rejected` event is emitted for the
  consultation module; the behaviour itself is a pending client decision.

## Not built yet (blocked or next phase)

- **Password reset** — blocked on HOI-08: email is ZIP-only, so the reset channel (SMS OTP?) needs a client decision.
- **Doctor bank-details update endpoint** — not in the Phase 3 scope; the profile’s `pendingProfileItems` already flags missing bank details.
- **Department list** — free text until the client supplies the list (OI-16).
- **Reminders (NOT-08)** — bank details / onboarding fee / renewal; come with the scheduler + subscription phase.
- Patient login — added with the patient module (auth method pending, OI-10); `refresh` already dispatches by role.
