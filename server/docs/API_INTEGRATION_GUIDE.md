# MeraApnaDoc API — Frontend Integration Guide

> Generated in Phase 15 from the running code: the route list and roles come from the server's own route metadata,
> request/response types from the OpenAPI document, and every example below is a **real response recorded from a local
> test server** (tokens redacted). Live, always-current reference: **Swagger UI at `/api/docs`** (JSON:
> `/api/docs/openapi.json`) — available on every environment except production.

Base URL: `https://<host>/api/v1`. All bodies are JSON (`Content-Type: application/json`) unless stated. Timestamps are
ISO-8601 UTC. Money is always **integer paise** (`amountPaise: 10100` = ₹101.00) — never do arithmetic on rupee floats.
Mobile numbers are accepted as `98765 43210`, `+91…` or `0…` and always returned as `+919876543210`.

## A. Authentication

| Who | Sign in | Notes |
|---|---|---|
| Doctor | `POST /auth/doctor/register` (201) or `POST /auth/doctor/login` `{ mobile, password }` | returns `{ doctor, tokens }`. A rejected doctor gets `403 { code: "NMC_REJECTED", details: { reason, rejectedAt } }` |
| Patient | `POST /auth/patient/login` `{ invitationCode, passcode, mobile }` | code + passcode come from the doctor's invitation link (`/i/<code>?passcode=…`); the patient types only the invited mobile. Returns `{ patient, tokens, isNewPatient }`. Errors: `404 INVITATION_NOT_FOUND`, `401 MOBILE_MISMATCH`, `401 PASSCODE_INVALID` |
| Verifier / Owner | `POST /auth/staff/login` `{ email, password }` | staff accounts are created by script only |

**Tokens** — `tokens = { tokenType: "Bearer", accessToken, accessTokenExpiresIn: 900, refreshToken, refreshTokenExpiresAt }`.

1. Send `Authorization: Bearer <accessToken>` on every protected call. Access tokens live **15 minutes** (`JWT_ACCESS_TTL_SECONDS`).
2. On a `401`, call `POST /auth/refresh` `{ refreshToken }` **once**, replace **both** tokens, retry the original request.
   Refresh tokens rotate: the old one is dead the moment it is used. Re-using an old refresh token is treated as theft and
   **ends that sign-in (every token descended from it)** — so never refresh twice in parallel (queue concurrent 401s behind one refresh).
3. If refresh fails (401), clear storage and send the user to sign-in. Refresh tokens live 30 days (`REFRESH_TOKEN_TTL_DAYS`).
4. `POST /auth/logout` (204) revokes the session immediately — the access token stops working at once, not at expiry.
5. Profile: `GET /auth/doctor/me`, `GET /patients/me`, `GET /auth/staff/me`.

## B. Doctor workflows

| Step | Endpoint(s) |
|---|---|
| Register → trial starts (30 days), NMC status `PENDING` | `POST /auth/doctor/register` |
| Profile completeness (drive reminders from `pendingProfileItems`: `signature`, `photo`, `bankDetails`) | `GET /auth/doctor/me` |
| Photo / signature (multipart field `file`) | `PUT /doctors/me/photo`, `PUT /doctors/me/signature`, `GET …` to view, `DELETE …` |
| Referral link (patients find the doctor) | `POST /doctors/me/referral`, `GET /doctors/me/referral` (404 `REFERRAL_NOT_CREATED` until created), `PATCH /doctors/me/referral/languages` |
| Invite one patient (name + mobile → personal link + WhatsApp URL) | `POST /doctors/me/invitations`, `GET /doctors/me/invitations`, `DELETE /doctors/me/invitations/{id}` (revoke) |
| Dashboard counts | `GET /doctors/me/consultations/summary` |
| Consultations | `GET /doctors/me/consultations?status&page&pageSize`, `GET …/{id}`, `GET …/{id}/timeline`, `GET …/{id}/documents` |
| Test requests | `POST …/{id}/test-requests`, `POST …/test-requests/{rid}/review`, `POST …/test-requests/{rid}/cancel` |
| Prescription | `GET …/{id}/prescription`, `PUT …/{id}/prescription/draft`, `DELETE …/prescription/draft`, `POST …/{id}/prescription/issue`, `GET …/prescription/versions/{n}/pdf` |
| Close | `POST /doctors/me/consultations/{id}/close` |
| Subscription & billing | `GET /doctors/me/subscription` (status + `acceptingNewConsultations`), `GET …/plans`, `POST …/checkout`, `POST …/payments/{reference}/verify`, `GET …/payments`, `GET …/history` |
| Monthly ZIP | `GET /doctors/me/monthly-reports`, `GET …/{id}`, `GET …/{id}/download` |

Issuing a prescription requires the doctor to be **NMC-verified** (else 403 `NMC_VERIFICATION_REQUIRED`) and to have a **signature** on file (else 409 `SIGNATURE_REQUIRED`).
A doctor in hard pause (`acceptingNewConsultations: false`) cannot receive new consultations; existing ones continue.

## C. Patient workflows

| Step | Endpoint(s) |
|---|---|
| Open invitation link (no login) → doctor card, patient first name, languages | `GET /invitations/{code}`, `GET /invitations/{code}/doctor-photo` |
| Referral link (no login) | `GET /referrals/{code}`, `GET /referrals/{code}/doctor-photo` |
| Sign in | `POST /auth/patient/login` |
| Profile & language | `GET /patients/me`, `PATCH /patients/me` |
| Family members (max 20; relationship ∈ SPOUSE, CHILD, PARENT, SIBLING, GRANDPARENT, GRANDCHILD, OTHER) | `GET/POST /patients/me/family-members`, `GET/PATCH/DELETE …/{id}` |
| Start a consultation (self or family member) — returns `NOT_ACTIVATED` until paid; an unpaid one is reused (`reused: true`) | `POST /patients/me/consultations` |
| Pay ₹101 → see section D | `POST /payments/consultations/{consultationId}/checkout` |
| Submit symptoms + documents | `PUT /patients/me/consultations/{id}/submission`, `POST …/{id}/documents` (multipart), `POST …/documents/{docId}/confirm-relevance` |
| Test results | `GET …/{id}/test-requests`, `POST …/test-requests/{rid}/results` (multipart), `POST …/test-requests/{rid}/submit` |
| History / timeline / Consult Again | `GET /patients/me/consultations`, `GET …/{id}`, `GET …/{id}/timeline`, `POST …/{id}/consult-again` |
| Prescription | `GET /patients/me/consultations/{id}/prescription`, `GET …/prescription/versions/{n}/pdf` |
| Document library | `GET/POST /patients/me/documents`, `GET/PATCH/DELETE …/{id}`, `GET/PUT …/{id}/file` (new version), `GET …/{id}/versions/{n}/file`, `POST …/{id}/share` (into a consultation) |

Access windows (server-enforced; answer `409 DOCUMENT_ACCESS_EXPIRED` when over): the patient sees doctor-generated
documents for **90 days from generation**; the doctor sees a closed consultation for **7 days**. "N days" means until the
end of the Nth calendar day in IST.

## D. Payments (Razorpay)

1. `POST /payments/consultations/{consultationId}/checkout` → `{ keyId, orderId, amountPaise, currency, paymentReference, … }`.
   The **server** sets the amount (₹101 = 10100 paise). Never send an amount.
2. Open Razorpay Checkout with `keyId`, `orderId`, `amount = amountPaise`, `currency`.
3. On Checkout success → `POST /payments/{paymentReference}/verify` with `{ gatewayOrderId, gatewayPaymentId, signature }`
   (= `razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature`).
4. **Do not treat the Checkout callback as success.** Poll `GET /payments/{paymentReference}` until `status` is `CAPTURED`
   (consultation becomes `ACTIVE`) or `FAILED`. `UNDER_VERIFICATION` means "still checking with Razorpay" — keep polling
   with back-off and show a neutral message; the server's reconciliation job settles it.
5. Doctor fees/plans use the same pattern under `/doctors/me/subscription/checkout` and `…/payments/{reference}/verify`.

A repeated checkout for the same consultation reuses the open order (no double charge). Activation happens exactly once
whether the verify call or Razorpay's webhook arrives first.

## E. Errors

Every error has one shape: `{ statusCode, error, code?, message, details?, path, timestamp }`, plus an `X-Request-Id`
response header (show it on error screens; you may also send your own `X-Request-Id`, 8–64 chars `[A-Za-z0-9._:-]`).

| Status | Meaning | What the app should do |
|---|---|---|
| 400 | `message: "Validation failed"` + `details: [{ field, errors[] }]`; `code: "MALFORMED_BODY"`; upload codes `FILE_REQUIRED`, `EMPTY_FILE`, `INVALID_FILENAME`, `UNSUPPORTED_FILE_TYPE` (checked from the file content, not its name) | show field errors next to inputs; unknown fields are rejected, so send only documented fields |
| 401 | missing / invalid / expired / revoked token; or wrong credentials on login | refresh once (A.2), else sign-in screen |
| 403 | signed in but not allowed (wrong role, NMC rejected, …) | show "not allowed"; do not retry |
| 404 | not found **or not yours** (other users' records always look like 404) | show "not found" |
| 409 | state conflict — e.g. `DOCUMENT_ACCESS_EXPIRED`, wrong consultation state, duplicate | read `code`, refresh the screen's data |
| 410 | the file existed but was deleted under the retention policy | explain it is no longer available |
| 413 | body or file too large (`FILE_TOO_LARGE`, `BODY_TOO_LARGE`) | tell the user the limit |
| 429 | rate limited: register 5/min, logins 10/min, refresh 30/min, uploads 20–30/min per IP | wait ~60 s; disable the button |
| 503 | `DATABASE_UNAVAILABLE` | retry with back-off |
| 500 | unexpected; generic message, details are only in server logs | show the request id |

## F. Pagination

Most lists: `?page=1&pageSize=25` (page ≥ 1, pageSize 1–100; larger → 400) → `{ items, page, pageSize, total }`.
Notifications add `unread`. The audit log uses keyset paging: `?limit=50&before=<nextCursor>` → `{ items, nextCursor, limit }`
(`nextCursor: null` = last page). Lists are newest first unless documented otherwise.

## G. Files

| Upload | Field | Allowed types (env) | Max size (env) |
|---|---|---|---|
| Doctor photo | `file` | `DOCTOR_PHOTO_ALLOWED_TYPES` (example config: JPEG, PNG, WebP) | `DOCTOR_PHOTO_MAX_BYTES` (example: 5 MB) |
| Doctor signature | `file` | `DOCTOR_SIGNATURE_ALLOWED_TYPES` (images only; example: PNG, JPEG) | `DOCTOR_SIGNATURE_MAX_BYTES` (example: 2 MB) |
| Patient documents / test results / library | `file` | `PATIENT_DOCUMENT_ALLOWED_TYPES` (example: JPEG, PNG, PDF) | `PATIENT_DOCUMENT_MAX_BYTES` (example: 10 MB); `PATIENT_DOCUMENTS_PER_CONSULTATION` per consultation |

The **values are deployment configuration pending client approval** — the table shows `.env.example`, not a promise.
There is currently no endpoint that tells the app the limits; validate loosely and rely on the server 413 `FILE_TOO_LARGE` / 400 `UNSUPPORTED_FILE_TYPE` answers.
Types are verified from file content (a renamed `.exe` is refused), scripted PDFs are refused.

**Downloads** (PDFs, images, ZIPs) are authenticated `GET`s that stream the file with `Cache-Control: no-store` and a
`Content-Disposition` header (exposed via CORS). Fetch with the Bearer header and save/open the blob — there are no
public or pre-signed URLs. Images for `<img>` tags must likewise be fetched and turned into object URLs.

## H. Notifications

Load `GET /notifications` after sign-in, then open `GET /notifications/stream` (Server-Sent Events). `EventSource` cannot
send headers, so use a fetch-based SSE client (e.g. `@microsoft/fetch-event-source`). Events: `notification` (the object)
and `ping` every 25 s. Mark read: `POST /notifications/{id}/read`, `POST /notifications/read` `{ ids }`, `POST /notifications/read-all`.
Preferences: `GET/PUT /notifications/preferences`.

## I. Backend environment variables (names only — never commit values)

| Category | Variables |
|---|---|
| Core | `NODE_ENV`, `PORT`, `CORS_ORIGINS` (production: exact https origins only), `DATABASE_URL`, `RATE_LIMIT_ENABLED` (must be true in production), `REQUEST_LOGGING` |
| Auth | `JWT_ACCESS_SECRET`, `JWT_ACCESS_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS`, `PASSWORD_HASH_MEMORY_KIB`, `PASSWORD_HASH_TIME_COST`, `PASSWORD_HASH_PARALLELISM`, `FIELD_ENCRYPTION_KEY` |
| Doctors | `DOCTOR_TRIAL_DAYS`, `DOCTOR_PHOTO_*`, `DOCTOR_SIGNATURE_*` |
| Patients & links | `PATIENT_APP_URL`, `PATIENT_DOCUMENT_*`, `PATIENT_DOCUMENTS_PER_CONSULTATION`, `PATIENT_LIBRARY_MAX_DOCUMENTS` |
| Storage | `STORAGE_PROVIDER` (local is refused in production), `STORAGE_LOCAL_DIR` |
| Payments | `CONSULTATION_FEE_PAISE`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_SECRET_PREVIOUS`, `RAZORPAY_API_TIMEOUT_MS`, `PAYMENT_ORDER_REUSE_MINUTES` |
| Subscriptions | `ONBOARDING_FEE_PAISE`, `ONBOARDING_FEE_DUE_DAYS_AFTER_TRIAL`, `SUBSCRIPTION_BUFFER_HOURS`, `SUBSCRIPTION_REMINDER_DAYS_BEFORE` |
| Consultations & documents | `CONTENT_CHECK_PROVIDER`, `TEST_RESULTS_WINDOW_DAYS`, `DOCTOR_CLOSED_VISIBILITY_DAYS`, `PATIENT_GENERATED_DOCUMENT_ACCESS_DAYS`, `PRESCRIPTION_REQUIRES_*` |
| Email | `EMAIL_PROVIDER`, `EMAIL_FROM`, `EMAIL_MAX_ATTEMPTS` |
| Jobs | `JOBS_WORKER_ENABLED`, `JOBS_SCHEDULER_ENABLED`, `JOBS_TIMEZONE`, `JOBS_DISABLED`, `JOB_*`, `MONTHLY_REPORT_*` |
| Retention | `DAY_BOUNDARY_TIMEZONE`, `RETENTION_*`, `AUDIT_LOG_RETENTION_DAYS` |

See `server/.env.example` for every variable with comments. The server refuses to start on an invalid configuration.

## J. Endpoint reference (all routes)

137 documented operations. "Auth" comes from the server's guards; the Razorpay webhook is
server-to-server and intentionally not listed. Path parameters named `id`, `rid`, `docId`, `consultationId`, `fileId`,
`doctorId` are UUIDs; `reference` is a payment reference; `code` an 8-character invitation/referral code.

### Health

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/health` | public | Liveness + database connectivity |  |  | 200 (shape: see examples / Swagger UI) |

### Backend: audit

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/admin/audit-logs` | owner | Search the audit log (filters, newest first, keyset pagination via before / nextCursor) | action, actorRole (DOCTOR|PATIENT|VERIFIER|OWNER), actorId, targetType, targetId, outcome (SUCCESS|FAILURE|DENIED), requestId, from, to, before, limit (≤200) |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/audit-logs/actions` | owner | Known audit actions (for the filter dropdown) |  |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/audit-logs/{id}` | owner | One audit entry |  |  | — |

### Doctor auth

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| POST | `/auth/doctor/register` | public | Register a doctor (OP-01) |  | `RegisterDoctorDto` | 201 `DoctorAuthResponse` |
| POST | `/auth/doctor/login` | public | Doctor login with mobile number and password (OP-02) |  | `DoctorLoginDto` | 200 `DoctorAuthResponse` |
| GET | `/auth/doctor/me` | doctor | The signed-in doctor’s profile |  |  | 200 `DoctorProfileResponse` |

### Staff auth

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| POST | `/auth/staff/login` | public | Backend verifier / platform owner login |  | `StaffLoginDto` | 200 `StaffAuthResponse` |
| GET | `/auth/staff/me` | verifier, owner | The signed-in staff user |  |  | 200 `StaffProfileResponse` |

### Auth sessions

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| POST | `/auth/refresh` | public | Exchange a refresh token for a new token pair |  | `RefreshTokenDto` | 200 `TokensResponse` |
| POST | `/auth/logout` | any signed-in user (own data only) | Sign out the current session |  |  | 204 (no body) |

### Notifications

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/notifications` | any signed-in user (own data only) | List my notifications, newest first | unreadOnly, page, pageSize (≤50), type, category, from, to |  | 200 `NotificationPage` |
| GET | `/notifications/unread-count` | any signed-in user (own data only) | Badge count (total and per category) |  |  | 200 (shape: see examples / Swagger UI) |
| POST | `/notifications/read-all` | any signed-in user (own data only) | Mark all my notifications as read (optionally one category) | category |  | 200 (shape: see examples / Swagger UI) |
| POST | `/notifications/read` | any signed-in user (own data only) | Mark several of my notifications as read (ids that are not mine are ignored) |  | `MarkManyReadDto` | 200 (shape: see examples / Swagger UI) |
| GET | `/notifications/preferences` | any signed-in user (own data only) | My notification settings |  |  | 200 (shape: see examples / Swagger UI) |
| PUT | `/notifications/preferences` | any signed-in user (own data only) | Change my notification settings |  | `UpdatePreferencesDto` | 200 (shape: see examples / Swagger UI) |
| POST | `/notifications/{id}/read` | any signed-in user (own data only) | Mark one notification as read |  |  | 200 `NotificationResponse` |
| GET | `/notifications/stream` | any signed-in user (own data only) | Live notification stream (SSE) |  |  | 200 (shape: see examples / Swagger UI) |
| GET | `/notifications/{id}` | any signed-in user (own data only) | One of my notifications |  |  | 200 `NotificationResponse` |

### Backend: notifications

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/admin/notifications/catalogue` | owner | Every notification type: audience, category and channels (DL-13: email only for the monthly ZIP) |  |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/notifications/emails` | owner | Email outbox: delivery status, attempts and errors (bodies never shown; addresses masked) | status (PENDING|SENDING|SENT|FAILED|SKIPPED|CANCELLED), page, pageSize (≤100) |  | 200 (shape: see examples / Swagger UI) |
| POST | `/admin/notifications/emails/{id}/retry` | owner | Queue a FAILED email again (audited) |  |  | — |

### Backend: NMC verification

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/admin/doctors` | verifier, owner | Registrations by NMC status (default: PENDING, oldest first) | status (PENDING|VERIFIED|REJECTED), q, page, pageSize (≤100) |  | 200 `NmcReviewPage` |
| GET | `/admin/doctors/{id}` | verifier, owner | One registration, with the details needed to check the NMC register |  |  | 200 `NmcReviewItem` |
| POST | `/admin/doctors/{id}/nmc/verify` | verifier, owner | Record NMC verification as successful (OP-05) |  |  | 200 `NmcReviewItem` |
| POST | `/admin/doctors/{id}/nmc/reject` | verifier, owner | Reject NMC verification with a reason (OP-05) |  | `RejectNmcDto` | 200 `NmcReviewItem` |

### Doctor files

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| PUT | `/doctors/me/photo` | doctor | Upload or replace my profile photo |  | multipart: `file` | 200 `UploadedDoctorFileResponse` |
| GET | `/doctors/me/photo` | doctor | Download my profile photo |  |  | 200 file |
| DELETE | `/doctors/me/photo` | doctor | Delete my profile photo |  |  | 204 (no body) |
| PUT | `/doctors/me/signature` | doctor | Upload or replace my signature image |  | multipart: `file` | 200 `UploadedDoctorFileResponse` |
| GET | `/doctors/me/signature` | doctor | Download my signature image |  |  | 200 file |
| DELETE | `/doctors/me/signature` | doctor | Delete my signature image |  |  | 204 (no body) |

### Backend: doctor files

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/admin/doctors/{id}/photo` | verifier, owner | View a doctor's profile photo (audited) |  |  | 200 file |
| GET | `/admin/doctors/{id}/signature` | verifier, owner | View a doctor's signature image (audited) |  |  | 200 file |

### Doctor referral

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/doctors/me/referral` | doctor | My current referral link and share message |  |  | 200 `DoctorReferralResponse` |
| POST | `/doctors/me/referral` | doctor | Create my referral link (or a new one) |  | `ReferralLanguagesDto` | 201 `DoctorReferralResponse` |
| PATCH | `/doctors/me/referral/languages` | doctor | Change invitation languages (same link) |  | `ReferralLanguagesDto` | 200 `DoctorReferralResponse` |

### Referral (public)

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/referrals/{code}` | public | Resolve a referral code: doctor name, department, languages, availability |  |  | 200 `PublicReferralResponse` |
| GET | `/referrals/{code}/doctor-photo` | public | The referring doctor's photo (PRO-04) |  |  | 200 file |

### Doctor invitations

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| POST | `/doctors/me/invitations` | doctor | Invite a patient: enter name + mobile, get a personal link |  | `CreateInvitationDto` | 201 (shape: see examples / Swagger UI) |
| GET | `/doctors/me/invitations` | doctor | My invitations, newest first |  |  | 200 (shape: see examples / Swagger UI) |
| DELETE | `/doctors/me/invitations/{id}` | doctor | Revoke an invitation (the link stops working) |  |  | — |

### Invitation (public)

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/invitations/{code}` | public | Resolve an invitation: patient's first name, doctor, languages, availability |  |  | — |
| GET | `/invitations/{code}/doctor-photo` | public | The inviting doctor's photo |  |  | 200 (shape: see examples / Swagger UI) |

### Patient auth

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| POST | `/auth/patient/login` | public | Sign in with the doctor’s invitation link + mobile number |  | `PatientLoginDto` | — |

### Patient

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/patients/me` | patient | My profile |  |  | 200 (shape: see examples / Swagger UI) |
| PATCH | `/patients/me` | patient | Update my name or preferred language |  | `UpdatePatientProfileDto` | 200 (shape: see examples / Swagger UI) |
| GET | `/patients/me/family-members` | patient | My family members |  |  | 200 (shape: see examples / Swagger UI) |
| POST | `/patients/me/family-members` | patient | Add a family member |  | `CreateFamilyMemberDto` | — |
| GET | `/patients/me/family-members/{id}` | patient |  |  |  | — |
| PATCH | `/patients/me/family-members/{id}` | patient |  |  | `UpdateFamilyMemberDto` | — |
| DELETE | `/patients/me/family-members/{id}` | patient | Remove a family member (past consultations keep their record) |  |  | — |
| GET | `/patients/me/consultations` | patient | My consultation history (all, mine only, or one family member) | familyMemberId, self, state (pending|active|closed), page, pageSize (≤50) |  | 200 (shape: see examples / Swagger UI) |
| POST | `/patients/me/consultations` | patient | Start a new consultation (with the invitation code, or the doctor’s referral code) |  | `StartConsultationDto` | — |
| GET | `/patients/me/consultations/{id}` | patient |  |  |  | — |
| POST | `/patients/me/consultations/{id}/consult-again` | patient | Consult Again: a new consultation with the same doctor for the same person |  |  | — |
| GET | `/patients/me/consultations/{id}/doctor-photo` | patient | The consulting doctor's photo |  |  | 200 file |

### Patient: consultation

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| PUT | `/patients/me/consultations/{id}/submission` | patient | Describe the problem and symptoms (editable until the doctor starts) |  | `UpdateSubmissionDto` | — |
| POST | `/patients/me/consultations/{id}/documents` | patient | Upload a supporting document (image or PDF) |  | multipart: `file` | — |
| GET | `/patients/me/consultations/{id}/documents/{docId}` | patient | Download one of my documents (not after closure) |  |  | 200 file |
| POST | `/patients/me/consultations/{id}/documents/{docId}/confirm-relevance` | patient | Confirm a flagged file is medically relevant (then the doctor can see it) |  |  | 200 (shape: see examples / Swagger UI) |
| GET | `/patients/me/consultations/{id}/timeline` | patient | Consultation history (status changes and actions) |  |  | 200 (shape: see examples / Swagger UI) |
| GET | `/patients/me/consultations/{id}/test-requests` | patient | Tests requested by the doctor |  |  | 200 (shape: see examples / Swagger UI) |
| POST | `/patients/me/consultations/{id}/test-requests/{rid}/results` | patient | Upload a result file for a test request (before its due date) |  | multipart: `file` | — |
| POST | `/patients/me/consultations/{id}/test-requests/{rid}/submit` | patient | Submit the uploaded results to the doctor |  |  | — |

### Doctor: consultations

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/doctors/me/consultations/summary` | doctor | Dashboard counters |  |  | 200 (shape: see examples / Swagger UI) |
| GET | `/doctors/me/consultations` | doctor | My consultations (paid only; closed ones for a limited time) | state (open|active|awaiting_results|closed), page, pageSize (≤50) |  | 200 (shape: see examples / Swagger UI) |
| GET | `/doctors/me/consultations/{id}` | doctor |  |  |  | — |
| GET | `/doctors/me/consultations/{id}/timeline` | doctor |  |  |  | 200 (shape: see examples / Swagger UI) |
| GET | `/doctors/me/consultations/{id}/documents` | doctor | Documents attached to this consultation (not the patient’s whole library) |  |  | 200 (shape: see examples / Swagger UI) |
| GET | `/doctors/me/consultations/{id}/documents/{docId}` | doctor | View a patient document (audited) |  |  | 200 file |
| POST | `/doctors/me/consultations/{id}/test-requests` | doctor | Request tests (consultation moves to AWAITING_RESULTS) |  | `CreateTestRequestDto` | — |
| POST | `/doctors/me/consultations/{id}/test-requests/{rid}/review` | doctor | Mark submitted results as reviewed |  |  | 200 (shape: see examples / Swagger UI) |
| POST | `/doctors/me/consultations/{id}/test-requests/{rid}/cancel` | doctor | Cancel an open test request |  | `CancelTestRequestDto` | 200 (shape: see examples / Swagger UI) |
| POST | `/doctors/me/consultations/{id}/close` | doctor | Close: END ("End consultation") or NO_ACTION ("No action needed – Close consult") |  | `CloseConsultationDto` | — |

### Payments

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| POST | `/payments/consultations/{consultationId}/checkout` | patient | Start (or resume) paying ₹101 for one of my consultations |  |  | — |
| POST | `/payments/{reference}/verify` | patient | Report the checkout result (verified server-side) |  | `VerifyCheckoutDto` | — |
| GET | `/payments/{reference}` | patient | Payment status (re-checked with Razorpay while open) |  |  | — |
| GET | `/payments/consultations/{consultationId}` | patient | All payment attempts for one of my consultations |  |  | 200 (shape: see examples / Swagger UI) |

### Backend: payments

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/admin/payments` | verifier, owner | Payments by status — default: UNDER_VERIFICATION, plus anything flagged for review | status (CREATED|AUTHORIZED|CAPTURED|FAILED|UNDER_VERIFICATION|EXPIRED), requiresReview, page, pageSize |  | 200 (shape: see examples / Swagger UI) |
| POST | `/admin/payments/{reference}/refresh` | verifier, owner | Re-check one payment with Razorpay now (manual look-over, PAY-06) |  |  | 200 (shape: see examples / Swagger UI) |
| POST | `/admin/payments/reconcile` | verifier, owner | Reconcile all open payments and re-run failed webhook deliveries |  |  | 200 (shape: see examples / Swagger UI) |

### Patient: documents

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| POST | `/patients/me/documents` | patient | Upload a document (optionally for a family member and/or straight into a consultation) |  | multipart: `file` | 201 `DocumentDetailDto` |
| GET | `/patients/me/documents` | patient | My documents — filter, search, sort, paginate | category, familyMemberId, self, consultationId, from, to, q, sort (newest|oldest|title_asc|title_desc), page, pageSize (≤50) |  | 200 `DocumentListDto` |
| GET | `/patients/me/documents/{id}` | patient |  |  |  | 200 `DocumentDetailDto` |
| PATCH | `/patients/me/documents/{id}` | patient | Rename or recategorise |  | `UpdateDocumentDto` | 200 `DocumentDetailDto` |
| DELETE | `/patients/me/documents/{id}` | patient | Delete from my library (files kept until the retention policy removes them) |  |  | 204 (no body) |
| GET | `/patients/me/documents/{id}/file` | patient | Download the current version |  |  | 200 file |
| PUT | `/patients/me/documents/{id}/file` | patient | Replace the file (keeps the previous versions) |  | multipart: `file` | 200 `DocumentDetailDto` |
| GET | `/patients/me/documents/{id}/versions/{versionNo}/file` | patient | Download an earlier version |  |  | 200 file |
| POST | `/patients/me/documents/{id}/share` | patient | Attach the current version to one of my in-progress consultations |  | `ShareDocumentDto` | 201 `ShareResultDto` |

### Doctor: prescriptions

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/doctors/me/consultations/{id}/prescription` | doctor | Draft and issued versions |  |  | 200 (shape: see examples / Swagger UI) |
| PUT | `/doctors/me/consultations/{id}/prescription/draft` | doctor | Save the draft (private to the doctor until issued) |  | `SaveDraftDto` | — |
| DELETE | `/doctors/me/consultations/{id}/prescription/draft` | doctor |  |  |  | 204 (no body) |
| POST | `/doctors/me/consultations/{id}/prescription/issue` | doctor | Issue the draft as the next version (PDF generated, patient notified) |  | `IssuePrescriptionDto` | — |
| GET | `/doctors/me/consultations/{id}/prescription/versions/{versionNo}/pdf` | doctor |  |  |  | 200 file |

### Patient: prescriptions

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/patients/me/consultations/{id}/prescription` | patient | Latest issued prescription and its version history |  |  | — |
| GET | `/patients/me/consultations/{id}/prescription/versions/{versionNo}/pdf` | patient |  |  |  | 200 file |

### Doctor subscription

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/doctors/me/subscription` | doctor | My subscription: status, trial, onboarding fee, plan period, dues and deadlines |  |  | 200 (shape: see examples / Swagger UI) |
| GET | `/doctors/me/subscription/plans` | doctor | Available plans and the one-time onboarding fee (prices in paise, set by the server) |  |  | 200 (shape: see examples / Swagger UI) |
| POST | `/doctors/me/subscription/checkout` | doctor | Start (or resume) paying the onboarding fee or a plan |  | `SubscriptionCheckoutDto` | — |
| POST | `/doctors/me/subscription/payments/{reference}/verify` | doctor | Report the checkout result (verified server-side) |  | `VerifyCheckoutDto` | — |
| GET | `/doctors/me/subscription/payments/{reference}` | doctor | One of my billing payments (re-checked with Razorpay while open) |  |  | — |
| GET | `/doctors/me/subscription/payments` | doctor | My billing payments, newest first | page, pageSize (≤100) |  | 200 (shape: see examples / Swagger UI) |
| GET | `/doctors/me/subscription/history` | doctor | My paid charges (onboarding, plan periods) and service-status history | page, pageSize (≤100) |  | 200 (shape: see examples / Swagger UI) |

### Backend: subscriptions

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/admin/subscriptions/doctors` | owner | Doctors with their subscription status (computed now), filterable, paginated | page, pageSize (≤100), status (TRIAL|ACTIVE|BUFFER|HARD_PAUSED), search |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/subscriptions/doctors/{doctorId}` | owner | One doctor: status, deadlines, paid charges, payments and history |  |  | — |
| GET | `/admin/subscriptions/expiring` | owner | Doctors with a payment (plan or onboarding fee) falling due soon | page, pageSize (≤100), withinDays (≤90) |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/subscriptions/paused` | owner | Doctors in BUFFER or HARD_PAUSED (not accepting new consultations) | page, pageSize (≤100), status (BUFFER|HARD_PAUSED) |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/subscriptions/payments` | owner | Doctor billing payments with filters (status, fee type, purpose, review, date range) | page, pageSize (≤100), status (CREATED|AUTHORIZED|CAPTURED|FAILED|UNDER_VERIFICATION|EXPIRED), feeType (ONBOARDING|PLAN), purpose (ONBOARDING|SUBSCRIPTION_PURCHASE|SUBSCRIPTION_RENEWAL), requiresReview, from, to |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/subscriptions/revenue` | owner | Revenue from verified payments only — onboarding vs plans, by plan | from, to |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/subscriptions/plans/stats` | owner | Per-plan statistics and doctors by status |  |  | 200 (shape: see examples / Swagger UI) |

### Backend: jobs

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/admin/jobs` | owner | Job history, newest first (filter by type, status, created date) | type, status (PENDING|PROCESSING|RETRY_PENDING|COMPLETED|DEAD_LETTER|CANCELLED), from, to, page, pageSize (≤100) |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/jobs/stats` | owner | Counts by status, backlog, oldest waiting job, last-24h runs / failures / durations per type |  |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/jobs/schedules` | owner | Recurring jobs: schedule, enabled, last run, last success, next run |  |  | 200 (shape: see examples / Swagger UI) |
| POST | `/admin/jobs/schedules/{type}/run` | owner | Run a recurring job now (one request per minute per type; audited) |  |  | — |
| GET | `/admin/jobs/{id}` | owner | One job with its attempts (worker, duration, outcome, sanitized error) |  |  | — |
| POST | `/admin/jobs/{id}/retry` | owner | Re-queue a DEAD_LETTER job with a fresh set of attempts (audited) |  |  | — |
| POST | `/admin/jobs/{id}/cancel` | owner | Cancel a PENDING / RETRY_PENDING job (audited). Running jobs cannot be cancelled. |  |  | — |

### Backend: retention

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/admin/retention/policies` | owner | Every data class: access rule, retention / deletion rule, approval status, whether deletion is enabled |  |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/retention/policies/{id}/preview` | owner | Impact preview: files due now / within 7 days, held, protected (read-only, also while disabled) |  |  | — |
| GET | `/admin/retention/files/{fileId}/eligibility` | owner | Why a file is or is not deletable under a policy (read-only) | policyId |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/retention/deletions` | owner | Deletion history and queue (filter by status / policy) | page, pageSize (≤100), status (SCHEDULED|PROCESSING|COMPLETED|BLOCKED|FAILED), policyId |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/retention/deletions/{id}` | owner |  |  |  | — |
| POST | `/admin/retention/deletions/{id}/retry` | owner | Re-queue a FAILED or BLOCKED deletion (eligibility is re-checked when it runs; audited) |  |  | — |
| GET | `/admin/retention/holds` | owner | Legal holds (active / released) | page, pageSize (≤100), active, targetType (STORED_FILE|CONSULTATION|PATIENT|DOCTOR) |  | 200 (shape: see examples / Swagger UI) |
| POST | `/admin/retention/holds` | owner | Place a legal hold on a file, consultation, patient or doctor — blocks all automatic deletion (audited) |  | `ApplyHoldDto` | — |
| POST | `/admin/retention/holds/{id}/release` | owner | Release a legal hold (once; audited) |  | `ReleaseHoldDto` | — |

### Doctor: monthly reports

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/doctors/me/monthly-reports` | doctor | My monthly reports (newest first) | page, pageSize (≤100) |  | 200 (shape: see examples / Swagger UI) |
| GET | `/doctors/me/monthly-reports/{id}` | doctor |  |  |  | — |
| GET | `/doctors/me/monthly-reports/{id}/download` | doctor | Download my monthly ZIP (audited) |  |  | — |

### Backend: monthly reports

| Method | Path | Auth | Purpose | Query | Body | Success |
|---|---|---|---|---|---|---|
| GET | `/admin/monthly-reports` | owner |  | page, pageSize (≤100), period, status (PENDING|GENERATING|GENERATED|FAILED|CANCELLED), doctorId |  | 200 (shape: see examples / Swagger UI) |
| POST | `/admin/monthly-reports/runs` | owner | Generate reports for an ended month now (idempotent per doctor + month; audited) |  | `RunMonthlyReportsDto` | — |
| GET | `/admin/monthly-reports/{id}` | owner |  |  |  | 200 (shape: see examples / Swagger UI) |
| GET | `/admin/monthly-reports/{id}/download` | owner | Download a doctor’s monthly ZIP (audited) |  |  | 200 (shape: see examples / Swagger UI) |
| POST | `/admin/monthly-reports/{id}/regenerate` | owner |  |  |  | — |

## K. Recorded examples

Real responses from a local test server (Phase 15). IDs, dates and names are test data; tokens are redacted.

#### Staff login — `POST /auth/staff/login` → 200

```json
{
  "email": "guide-owner-3wz8v@test.local",
  "password": "Guide-Passw0rd-123"
}
```

```json
{
  "staff": {
    "id": "1260db90-172a-406e-aef1-5e2812c86c6e",
    "name": "Guide Owner",
    "email": "guide-owner-3wz8v@test.local",
    "role": "OWNER"
  },
  "tokens": {
    "tokenType": "Bearer",
    "accessToken": "<redacted>",
    "accessTokenExpiresIn": 900,
    "refreshToken": "<redacted>",
    "refreshTokenExpiresAt": "2027-01-04T07:44:26.901Z"
  }
}
```

#### Doctor registration — `POST /auth/doctor/register` → 201

```json
{
  "name": "Asha Verma",
  "department": "General Medicine",
  "mobile": "9833068123",
  "email": "asha.3wz8v@example.com",
  "registrationNumber": "MCI-3wz8v",
  "registrationAuthority": "Delhi Medical Council",
  "password": "Doct0rPass1",
  "confirmPassword": "Doct0rPass1"
}
```

```json
{
  "doctor": {
    "id": "0f31af04-c69f-4d52-acc1-c273f62d5fb7",
    "displayName": "Dr. Asha Verma",
    "name": "Asha Verma",
    "department": "General Medicine",
    "mobile": "+919833068123",
    "email": "asha.3wz8v@example.com",
    "registrationNumber": "MCI-3wz8v",
    "registrationAuthority": "Delhi Medical Council",
    "nmcStatus": "PENDING",
    "nmcRejectionReason": null,
    "trialStartedAt": "2026-12-05T07:44:27.093Z",
    "trialEndsAt": "2027-01-04T07:44:27.093Z",
    "bankDetailsProvided": false,
    "bankDetails": null,
    "photo": null,
    "signature": null,
    "pendingProfileItems": [
      "signature",
      "photo",
      "bankDetails"
    ],
    "createdAt": "2026-12-05T07:44:27.096Z"
  },
  "tokens": {
    "tokenType": "Bearer",
    "accessToken": "<redacted>",
    "accessTokenExpiresIn": 900,
    "refreshToken": "<redacted>",
    "refreshTokenExpiresAt": "2027-01-04T07:44:27.472Z"
  }
}
```

#### Doctor login (wrong password) — `POST /auth/doctor/login` → 401

```json
{
  "mobile": "9833068123",
  "password": "Wrong-Pass1"
}
```

```json
{
  "statusCode": 401,
  "error": "Unauthorized",
  "message": "Invalid mobile number or password",
  "path": "/api/v1/auth/doctor/login",
  "timestamp": "2026-12-05T07:44:27.640Z"
}
```

#### Doctor login — `POST /auth/doctor/login` → 200

```json
{
  "mobile": "9833068123",
  "password": "Doct0rPass1"
}
```

```json
{
  "doctor": {
    "id": "0f31af04-c69f-4d52-acc1-c273f62d5fb7",
    "displayName": "Dr. Asha Verma",
    "name": "Asha Verma",
    "department": "General Medicine",
    "mobile": "+919833068123",
    "email": "asha.3wz8v@example.com",
    "registrationNumber": "MCI-3wz8v",
    "registrationAuthority": "Delhi Medical Council",
    "nmcStatus": "PENDING",
    "nmcRejectionReason": null,
    "trialStartedAt": "2026-12-05T07:44:27.093Z",
    "trialEndsAt": "2027-01-04T07:44:27.093Z",
    "bankDetailsProvided": false,
    "bankDetails": null,
    "photo": null,
    "signature": null,
    "pendingProfileItems": [
      "signature",
      "photo",
      "bankDetails"
    ],
    "createdAt": "2026-12-05T07:44:27.096Z"
  },
  "tokens": {
    "tokenType": "Bearer",
    "accessToken": "<redacted>",
    "accessTokenExpiresIn": 900,
    "refreshToken": "<redacted>",
    "refreshTokenExpiresAt": "2027-01-04T07:44:27.799Z"
  }
}
```

#### Refresh tokens — `POST /auth/refresh` → 200

```json
{
  "refreshToken": "<refreshToken>"
}
```

```json
{
  "tokenType": "Bearer",
  "accessToken": "<redacted>",
  "accessTokenExpiresIn": 900,
  "refreshToken": "<redacted>",
  "refreshTokenExpiresAt": "2027-01-04T07:44:27.819Z"
}
```

#### Validation error — `POST /auth/doctor/register` → 400

```json
{
  "name": "",
  "mobile": "abc",
  "extra": 1
}
```

```json
{
  "statusCode": 400,
  "error": "Bad Request",
  "message": "Validation failed",
  "details": [
    {
      "field": "extra",
      "errors": [
        "property extra should not exist"
      ]
    },
    {
      "field": "name",
      "errors": [
        "name must be longer than or equal to 2 characters"
      ]
    },
    {
      "field": "department",
      "errors": [
        "department must be shorter than or equal to 100 characters",
        "department should not be empty",
        "department must be a string"
      ]
    },
    {
      "field": "mobile",
      "errors": [
        "mobile must be a valid 10-digit Indian mobile number"
      ]
    },
    {
      "field": "email",
      "errors": [
        "email must be shorter than or equal to 254 characters",
        "email must be an email"
      ]
    },
    {
      "field": "registrationNumber",
      "errors": [
        "registrationNumber must be shorter than or equal to 50 characters",
        "registrationNumber should not be empty",
        "registrationNumber must be a string"
      ]
    },
    {
      "field": "registrationAuthority",
      "errors": [
        "registrationAuthority must be shorter than or equal to 120 characters",
        "registrationAuthority should not be empty",
        "registrationAuthority must be a string"
      ]
    },
    {
      "field": "password",
      "errors": [
        "password must be 8–128 characters and contain at least one letter and one number",
        "password must be a string"
      ]
  …
```

#### Doctor profile — `GET /auth/doctor/me` → 200

```json
{
  "id": "0f31af04-c69f-4d52-acc1-c273f62d5fb7",
  "displayName": "Dr. Asha Verma",
  "name": "Asha Verma",
  "department": "General Medicine",
  "mobile": "+919833068123",
  "email": "asha.3wz8v@example.com",
  "registrationNumber": "MCI-3wz8v",
  "registrationAuthority": "Delhi Medical Council",
  "nmcStatus": "PENDING",
  "nmcRejectionReason": null,
  "trialStartedAt": "2026-12-05T07:44:27.093Z",
  "trialEndsAt": "2027-01-04T07:44:27.093Z",
  "bankDetailsProvided": false,
  "bankDetails": null,
  "photo": null,
  "signature": null,
  "pendingProfileItems": [
    "signature",
    "photo",
    "bankDetails"
  ],
  "createdAt": "2026-12-05T07:44:27.096Z"
}
```

#### Missing token — `GET /auth/doctor/me` → 401

```json
{
  "statusCode": 401,
  "error": "Unauthorized",
  "message": "Missing access token",
  "path": "/api/v1/auth/doctor/me",
  "timestamp": "2026-12-05T07:44:27.838Z"
}
```

#### Wrong role — `GET /admin/jobs` → 403

```json
{
  "statusCode": 403,
  "error": "Forbidden",
  "message": "You do not have access to this resource",
  "path": "/api/v1/admin/jobs",
  "timestamp": "2026-12-05T07:44:27.844Z"
}
```

#### Doctor subscription status — `GET /doctors/me/subscription` → 200

```json
{
  "status": "TRIAL",
  "message": "You are on the free trial. New patients can start consultations with you.",
  "acceptingNewConsultations": true,
  "statusChangedAt": null,
  "bufferHours": 24,
  "trial": {
    "startedAt": "2026-12-05T07:44:27.093Z",
    "endsAt": "2027-01-04T07:44:27.093Z",
    "active": true
  },
  "onboarding": {
    "amountPaise": 200000,
    "currency": "INR",
    "dueAt": "2027-02-03T07:44:27.093Z",
    "paid": false,
    "paidAt": null,
    "overdue": false,
    "bufferEndsAt": "2027-02-04T07:44:27.093Z"
  },
  "plan": {
    "paidThrough": null,
    "currentPeriod": null,
    "nextDueAt": "2027-01-04T07:44:27.093Z",
    "overdue": false,
    "bufferEndsAt": "2027-01-05T07:44:27.093Z"
  },
  "dues": [],
  "openPayments": []
}
```

#### Subscription plans — `GET /doctors/me/subscription/plans` → 200

```json
{
  "onboardingFee": {
    "amountPaise": 200000,
    "currency": "INR",
    "oneTime": true
  },
  "plans": [
    {
      "code": "QUARTERLY",
      "name": "Quarterly (3 months)",
      "durationMonths": 3,
      "amountPaise": 150000,
      "currency": "INR"
    },
    {
      "code": "HALF_YEARLY",
      "name": "Half-yearly (6 months)",
      "durationMonths": 6,
      "amountPaise": 300000,
      "currency": "INR"
    },
    {
      "code": "ANNUAL",
      "name": "Annual (12 months)",
      "durationMonths": 12,
      "amountPaise": 600000,
      "currency": "INR"
    }
  ]
}
```

#### Doctor referral — `GET /doctors/me/referral` → 404

```json
{
  "statusCode": 404,
  "error": "Not Found",
  "code": "REFERRAL_NOT_CREATED",
  "message": "You have not created a referral link yet.",
  "path": "/api/v1/doctors/me/referral",
  "timestamp": "2026-12-05T07:44:27.875Z"
}
```

#### Consultation summary — `GET /doctors/me/consultations/summary` → 200

```json
{
  "active": 0,
  "awaitingResults": 0,
  "recentlyClosed": 0,
  "needsReview": 0
}
```

#### Doctor consultations — `GET /doctors/me/consultations?page=1&pageSize=10` → 200

```json
{
  "items": [],
  "page": 1,
  "pageSize": 10,
  "total": 0
}
```

#### Verifier queue (owner) — `GET /admin/doctors?status=PENDING&page=1&pageSize=2` → 200

```json
{
  "items": [
    {
      "id": "d930432b-ad73-498d-abf1-310b8d82eefe",
      "displayName": "Dr. Asha Verma",
      "department": "General Medicine",
      "mobile": "+919123456780",
      "email": "asha.verma@example.com",
      "registrationNumber": "MMC/2015/12345",
      "registrationAuthority": "Maharashtra Medical Council",
      "nmcStatus": "PENDING",
      "nmcRejectionReason": null,
      "nmcReviewedAt": null,
      "nmcReviewedById": null,
      "registeredAt": "2026-11-29T19:37:39.254Z",
      "accountDeleted": false,
      "photo": null,
      "signature": null
    },
    {
      "id": "efbb87df-c378-48b0-a207-2f1176034ab9",
      "displayName": "Dr. Asha Verma",
      "department": "General Medicine",
      "mobile": "+916384490002",
      "email": "asha.verma@example.com",
      "registrationNumber": "MMC/2015/12345",
      "registrationAuthority": "Maharashtra Medical Council",
      "nmcStatus": "PENDING",
      "nmcRejectionReason": null,
      "nmcReviewedAt": null,
      "nmcReviewedById": null,
      "registeredAt": "2026-11-29T19:37:39.394Z",
      "accountDeleted": false,
      "photo": null,
      "signature": null
    }
  ],
  "page": 1,
  "pageSize": 2,
  "total": 3193
}
```

#### NMC verify — `POST /admin/doctors/0f31af04-c69f-4d52-acc1-c273f62d5fb7/nmc/verify` → 200

```json
{}
```

```json
{
  "id": "0f31af04-c69f-4d52-acc1-c273f62d5fb7",
  "displayName": "Dr. Asha Verma",
  "department": "General Medicine",
  "mobile": "+919833068123",
  "email": "asha.3wz8v@example.com",
  "registrationNumber": "MCI-3wz8v",
  "registrationAuthority": "Delhi Medical Council",
  "nmcStatus": "VERIFIED",
  "nmcRejectionReason": null,
  "nmcReviewedAt": "2026-12-05T07:44:27.907Z",
  "nmcReviewedById": "1260db90-172a-406e-aef1-5e2812c86c6e",
  "registeredAt": "2026-12-05T07:44:27.096Z",
  "accountDeleted": false,
  "photo": null,
  "signature": null
}
```

#### Create patient invitation — `POST /doctors/me/invitations` → 201

```json
{
  "patientName": "Ravi Kumar",
  "mobile": "9733068456"
}
```

```json
{
  "id": "f6e3f8cf-4617-4ca9-8b55-f4d029ee83e4",
  "code": "83JF8TRV",
  "patientName": "Ravi Kumar",
  "mobile": "+919733068456",
  "passcode": "RAV8456",
  "link": "http://localhost:5173/i/83JF8TRV?passcode=RAV8456",
  "shareText": "Hello Ravi, Dr. Asha Verma has invited you to an online consultation on MeraApnaDoc. Open this link and enter your mobile number: http://localhost:5173/i/83JF8TRV?passcode=RAV8456",
  "whatsappShareUrl": "https://wa.me/919733068456?text=Hello%20Ravi%2C%20Dr.%20Asha%20Verma%20has%20invited%20you%20to%20an%20online%20consultation%20on%20MeraApnaDoc.%20Open%20this%20link%20and%20enter%20your%20mobile%20number%3A%20http%3A%2F%2Flocalhost%3A5173%2Fi%2F83JF8TRV%3Fpasscode%3DRAV8456",
  "status": "ACTIVE",
  "firstUsedAt": null,
  "createdAt": "2026-12-05T07:44:27.947Z"
}
```

#### Doctor invitations — `GET /doctors/me/invitations` → 200

```json
[
  {
    "id": "f6e3f8cf-4617-4ca9-8b55-f4d029ee83e4",
    "code": "83JF8TRV",
    "patientName": "Ravi Kumar",
    "mobile": "+919733068456",
    "passcode": "RAV8456",
    "link": "http://localhost:5173/i/83JF8TRV?passcode=RAV8456",
    "shareText": "Hello Ravi, Dr. Asha Verma has invited you to an online consultation on MeraApnaDoc. Open this link and enter your mobile number: http://localhost:5173/i/83JF8TRV?passcode=RAV8456",
    "whatsappShareUrl": "https://wa.me/919733068456?text=Hello%20Ravi%2C%20Dr.%20Asha%20Verma%20has%20invited%20you%20to%20an%20online%20consultation%20on%20MeraApnaDoc.%20Open%20this%20link%20and%20enter%20your%20mobile%20number%3A%20http%3A%2F%2Flocalhost%3A5173%2Fi%2F83JF8TRV%3Fpasscode%3DRAV8456",
    "status": "ACTIVE",
    "firstUsedAt": null,
    "createdAt": "2026-12-05T07:44:27.947Z"
  }
]
```

#### Public invitation (link opened) — `GET /invitations/83JF8TRV` → 200

```json
{
  "code": "83JF8TRV",
  "patientFirstName": "Ravi",
  "doctor": {
    "displayName": "Dr. Asha Verma",
    "department": "General Medicine",
    "hasPhoto": false
  },
  "languages": [
    {
      "code": "en",
      "name": "English"
    }
  ],
  "acceptingNewConsultations": true,
  "unavailableMessage": null
}
```

#### Patient login via invitation — `POST /auth/patient/login` → 200

```json
{
  "invitationCode": "83JF8TRV",
  "passcode": "RAV8456",
  "mobile": "9733068456"
}
```

```json
{
  "patient": {
    "id": "6d46925c-a150-43d1-bbfe-b94e73fa190a",
    "mobile": "+919733068456",
    "name": "Ravi Kumar",
    "preferredLanguage": {
      "code": "en",
      "name": "English"
    },
    "createdAt": "2026-12-05T07:44:27.976Z"
  },
  "tokens": {
    "tokenType": "Bearer",
    "accessToken": "<redacted>",
    "accessTokenExpiresIn": 900,
    "refreshToken": "<redacted>",
    "refreshTokenExpiresAt": "2027-01-04T07:44:27.984Z"
  },
  "isNewPatient": true
}
```

#### Patient profile — `GET /patients/me` → 200

```json
{
  "id": "6d46925c-a150-43d1-bbfe-b94e73fa190a",
  "mobile": "+919733068456",
  "name": "Ravi Kumar",
  "preferredLanguage": {
    "code": "en",
    "name": "English"
  },
  "createdAt": "2026-12-05T07:44:27.976Z"
}
```

#### Add family member — `POST /patients/me/family-members` → 201

```json
{
  "name": "Meena Kumar",
  "relationship": "PARENT",
  "dateOfBirth": "1965-04-12",
  "gender": "FEMALE"
}
```

```json
{
  "id": "e02723fc-d17c-410d-922c-64222267a41f",
  "name": "Meena Kumar",
  "relationship": "PARENT",
  "dateOfBirth": "1965-04-12",
  "gender": "FEMALE",
  "createdAt": "2026-12-05T07:44:28.013Z"
}
```

#### Family members — `GET /patients/me/family-members` → 200

```json
[
  {
    "id": "e02723fc-d17c-410d-922c-64222267a41f",
    "name": "Meena Kumar",
    "relationship": "PARENT",
    "dateOfBirth": "1965-04-12",
    "gender": "FEMALE",
    "createdAt": "2026-12-05T07:44:28.013Z"
  }
]
```

#### Start consultation — `POST /patients/me/consultations` → 201

```json
{
  "invitationCode": "83JF8TRV"
}
```

```json
{
  "id": "a82c9e11-68dc-4c62-b7b5-9335c10e347d",
  "consultationId": null,
  "status": "NOT_ACTIVATED",
  "person": {
    "type": "SELF",
    "familyMemberId": null,
    "name": null
  },
  "doctor": {
    "displayName": "Dr. Asha Verma",
    "department": "General Medicine",
    "hasPhoto": false
  },
  "consultAgainOf": null,
  "canConsultAgain": false,
  "createdAt": "2026-12-05T07:44:28.044Z",
  "activatedAt": null,
  "closedAt": null,
  "reused": false
}
```

#### Patient consultations — `GET /patients/me/consultations` → 200

```json
{
  "items": [
    {
      "id": "a82c9e11-68dc-4c62-b7b5-9335c10e347d",
      "consultationId": null,
      "status": "NOT_ACTIVATED",
      "person": {
        "type": "SELF",
        "familyMemberId": null,
        "name": null
      },
      "doctor": {
        "displayName": "Dr. Asha Verma",
        "department": "General Medicine",
        "hasPhoto": false
      },
      "consultAgainOf": null,
      "canConsultAgain": false,
      "createdAt": "2026-12-05T07:44:28.044Z",
      "activatedAt": null,
      "closedAt": null
    }
  ],
  "page": 1,
  "pageSize": 20,
  "total": 1
}
```

#### Patient consultation detail — `GET /patients/me/consultations/a82c9e11-68dc-4c62-b7b5-9335c10e347d` → 200

```json
{
  "id": "a82c9e11-68dc-4c62-b7b5-9335c10e347d",
  "consultationId": null,
  "status": "NOT_ACTIVATED",
  "person": {
    "type": "SELF",
    "familyMemberId": null,
    "name": null
  },
  "doctor": {
    "displayName": "Dr. Asha Verma",
    "department": "General Medicine",
    "hasPhoto": false
  },
  "consultAgainOf": null,
  "canConsultAgain": false,
  "createdAt": "2026-12-05T07:44:28.044Z",
  "activatedAt": null,
  "closedAt": null,
  "submission": {
    "problem": null,
    "symptoms": null,
    "submittedAt": null
  },
  "testRequests": [],
  "documents": [],
  "payment": {
    "status": "UNPAID",
    "amountPaise": null,
    "currency": null,
    "paidAt": null
  },
  "closure": null,
  "prescription": {
    "currentVersion": 0
  },
  "actions": {
    "canEditSubmission": false,
    "canUploadDocuments": false,
    "canPay": true,
    "filesAvailable": true
  }
}
```

#### Patient documents — `GET /patients/me/documents` → 200

```json
{
  "items": [],
  "page": 1,
  "pageSize": 20,
  "total": 0
}
```

#### Not found — `GET /patients/me/consultations/00000000-0000-4000-8000-000000000000` → 404

```json
{
  "statusCode": 404,
  "error": "Not Found",
  "code": "CONSULTATION_NOT_FOUND",
  "message": "Consultation not found.",
  "path": "/api/v1/patients/me/consultations/00000000-0000-4000-8000-000000000000",
  "timestamp": "2026-12-05T07:44:28.125Z"
}
```

#### Notifications — `GET /notifications?page=1&pageSize=5` → 200

```json
{
  "items": [],
  "page": 1,
  "pageSize": 5,
  "total": 0,
  "unread": 0
}
```

#### Unread count — `GET /notifications/unread-count` → 200

```json
{
  "unread": 0,
  "byCategory": {}
}
```

#### Notification preferences — `GET /notifications/preferences` → 200

```json
{
  "inApp": "Every notification is always kept in your notification list; settings below only control alerts.",
  "items": [
    {
      "type": "NMC_REJECTED",
      "category": "ACCOUNT",
      "description": "NMC verification was rejected",
      "inApp": true,
      "browserPush": true,
      "email": false,
      "emailAvailable": false,
      "emailChangeable": false
    },
    {
      "type": "CONSULTATION_ACTIVATED",
      "category": "CONSULTATION",
      "description": "A new paid consultation",
      "inApp": true,
      "browserPush": true,
      "email": false,
      "emailAvailable": false,
      "emailChangeable": false
    },
    {
      "type": "TEST_RESULTS_SUBMITTED",
      "category": "CLINICAL",
      "description": "The patient submitted test results",
      "inApp": true,
      "browserPush": true,
      "email": false,
      "emailAvailable": false,
      "emailChangeable": false
    },
    {
      "type": "CONSULTATION_AUTO_CLOSED",
      "category": "CONSULTATION",
      "description": "Closed automatically (no results in time)",
      "inApp": true,
      "browserPush": true,
      "email": false,
      "emailAvailable": false,
      "emailChangeable": false
    },
    {
      "type": "CONSULTATION_DOCUMENTS_ADDED",
      "category": "CLINICAL",
      "description": "The patient shared documents",
      "inApp": true,
      "browserPush": true,
      "email": false,
      "emailAvailable": false,
      "emailChangeable": false
    },
    {
      "type": "SUBSCRIPTION_PAYMENT_SUCCEEDED",
      "category": "BILLING",
      "description": "A subscription payment succeeded",
      "inApp": true,
      "browserPush": true,
      "email": false,
  …
```

#### Monthly reports (doctor) — `GET /doctors/me/monthly-reports` → 200

```json
{
  "total": 0,
  "page": 1,
  "pageSize": 24,
  "items": []
}
```

#### Audit log (owner) — `GET /admin/audit-logs?limit=2` → 200

```json
{
  "items": [
    {
      "id": "28587",
      "action": "CONSULTATION_STARTED",
      "outcome": "SUCCESS",
      "actor": {
        "role": "PATIENT",
        "id": "6d46925c-a150-43d1-bbfe-b94e73fa190a"
      },
      "target": {
        "type": "Consultation",
        "id": "a82c9e11-68dc-4c62-b7b5-9335c10e347d"
      },
      "metadata": {
        "doctorId": "0f31af04-c69f-4d52-acc1-c273f62d5fb7",
        "referralId": "26ab266c-3c47-47b4-997a-c3a25c9d0b03",
        "familyMemberId": null,
        "consultAgainOfId": null
      },
      "ipAddress": "::ffff:127.0.0.1",
      "userAgent": "node",
      "requestId": "cf95029b-bf18-4656-919d-7b2d9d43605f",
      "createdAt": "2026-12-05T07:44:28.050Z"
    },
    {
      "id": "28586",
      "action": "FAMILY_MEMBER_ADDED",
      "outcome": "SUCCESS",
      "actor": {
        "role": "PATIENT",
        "id": "6d46925c-a150-43d1-bbfe-b94e73fa190a"
      },
      "target": {
        "type": "FamilyMember",
        "id": "e02723fc-d17c-410d-922c-64222267a41f"
      },
      "metadata": null,
      "ipAddress": "::ffff:127.0.0.1",
      "userAgent": "node",
      "requestId": "4eabeb8f-b484-4335-94b1-13b417cf5283",
      "createdAt": "2026-12-05T07:44:28.017Z"
    }
  ],
  "nextCursor": "28586",
  "limit": 2
}
```

#### Jobs (owner) — `GET /admin/jobs?page=1&pageSize=2` → 200

```json
{
  "total": 686,
  "page": 1,
  "pageSize": 2,
  "items": [
    {
      "id": "00866096-2245-45e8-a62e-51dc7603c959",
      "type": "files.retention-delete",
      "status": "COMPLETED",
      "priority": 0,
      "runAt": "2026-12-05T07:17:23.774Z",
      "attempts": 1,
      "maxAttempts": 5,
      "idempotencyKey": "retention-delete:5cdbc5b0-ca61-4dfd-bc13-01f35ea76afb:r1",
      "correlationId": "b4b79c21-af0c-4a29-abc3-05014493b054",
      "createdBy": "RETENTION",
      "lockedBy": null,
      "startedAt": "2026-12-05T07:17:23.930Z",
      "finishedAt": "2026-12-05T07:17:23.965Z",
      "lastError": null,
      "result": {
        "fileId": "f194f140-aa90-42f8-9e6b-2fd604ce35d6",
        "policy": "RET-04",
        "deleted": true,
        "outcome": "DONE",
        "category": "DOCTOR_GENERATED_DOCUMENT"
      },
      "createdAt": "2026-12-05T07:17:23.775Z"
    },
    {
      "id": "eff5dbc4-fced-485d-a17c-12af1a057e03",
      "type": "files.retention-delete",
      "status": "COMPLETED",
      "priority": 0,
      "runAt": "2026-12-05T07:17:23.741Z",
      "attempts": 1,
      "maxAttempts": 5,
      "idempotencyKey": "retention-delete:1e43db40-0c81-497b-bc95-0d7234bf4138:r1",
      "correlationId": "e6a8559f-b29b-40a0-a4bc-adc5ef629c19",
      "createdBy": "RETENTION",
      "lockedBy": null,
      "startedAt": "2026-12-05T07:17:23.882Z",
      "finishedAt": "2026-12-05T07:17:23.920Z",
      "lastError": null,
      "result": {
        "fileId": "2ad5a9ea-e7d3-4921-a086-8e2b90fbafab",
        "policy": "RET-04",
        "deleted": true,
        "outcome": "DONE",
        "category": "DOCTOR_GENERATED_DOCUMENT"
      },
      "createdAt": "2026-12-05T07:17:23.742Z"
    }
  ]
}
```

#### Logout — `POST /auth/logout` → 204

```json
null
```
