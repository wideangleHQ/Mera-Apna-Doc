# Functional Requirements

> **Summary.** All 103 functional requirements from S1 §4, with actor, acceptance criteria, source and status. Implementation status for every row is **Not verified** (no code exists). Priority: not specified in the available source documents.

## REG — Doctor registration and verification

**Preconditions:** none for `REG-01`–`REG-03`; a submitted registration for `REG-04`–`REG-09`; an existing account for `REG-10`.
**Module chapter:** [07 Doctor Registration](../07_doctor_registration.md) · **Source:** S1 §4.1 (pp. 3–5), S2 F05A (p. 7)

| ID | Requirement | Actor | Acceptance criteria | Status |
|---|---|---|---|---|
| `REG-01` | Registration form with the listed doctor fields; "Dr." added automatically to the name. | Doctor | Form captures name (without prefix), department, mobile, email, signature, profile photo, registration number, state/authority, password, confirm password, bank details. Saved/displayed name carries "Dr." exactly once. Department list blocked on `OI-16`. | `[C]` |
| `REG-02` | Registration number and state/authority mandatory. | Doctor | Submission without either field is refused. | `[C]` |
| `REG-03` | Doctor can review and edit the form before submitting. | Doctor | A review step shows all entries; doctor can return and edit without losing data. | `[C]` |
| `REG-04` | Collect bank details; if missing, send reminders until provided; no hard pause due only to missing bank details. | Doctor, system | Registration can complete without bank details; reminders repeat until provided; account state unaffected. Reminder frequency: not specified. | `[C]` |
| `REG-05` | Doctor can use the app immediately after submission; no separate admin approval. | Doctor | After submit, doctor reaches the dashboard and can share links while NMC is unverified. | `[C]` |
| `REG-06` | Notify Deepak Rohella in software/browser for every new registration. | System → owner | One in-software notification per registration; no email. | `[C]` |
| `REG-07` | Backend verifier verifies NMC registration online and records the result. | Verifier | Verifier can record Verified or Rejected (+ reason); the record is audited (`NFR-07`). | `[C]` |
| `REG-08` | If rejected, notify doctor with the specific reason and then delete the account. | System | Reason is delivered before deletion; account no longer usable after deletion. | `[C]` — test blocked on `OI-05` |
| `REG-09` | Define delivery of rejection reason after account deletion; email is month-end only. | Client | **Blocked** — `OI-05`. | `[P]` |
| `REG-10` | Doctor logs in with mobile number and password; password-reset option available. | Doctor | Valid mobile + password logs in; invalid fails; password reset can be initiated. Reset mechanism: not specified. | `[C]` |

## SUB — Doctor subscription and account status

**Preconditions:** registered doctor account.
**Module chapter:** [08 Subscription and Billing](../08_doctor_subscription_and_billing.md) · **Source:** S1 §4.2 (pp. 6–7), S2 F05B (p. 8)

| ID | Requirement | Actor | Acceptance criteria | Status |
|---|---|---|---|---|
| `SUB-01` | Start 30-day free trial at registration. | System | Trial start = registration; trial length = 30 days. | `[C]` |
| `SUB-02` | Send reminders before the one-time ₹2,000 onboarding fee, due on day 30 after the trial ends. | System → doctor | At least one in-software reminder before the due date. Exact reminder schedule: pending (`OI-08`). | `[C]` |
| `SUB-03` | Offer 3-, 6- and 12-month plans at ₹1,500, ₹3,000, ₹6,000, separate from the onboarding fee. | Doctor | Exactly three plans with these amounts/durations; onboarding fee is never a plan. | `[C]` |
| `SUB-04` | Payment failure shows a clear status and allows safe retry. | Doctor | Failed doctor payment shows failure; retry does not double-charge. Gateway pending (`OI-07`). | `[C]` |
| `SUB-05` | Missed renewal triggers a 1-day buffer, then hard pause if unpaid. | System | Unpaid at deadline → buffer; unpaid after 1 day → hard pause. | `[C]` |
| `SUB-06` | During buffer/hard pause block new consultations, allow existing ones to finish, show "Currently Unavailable". | System, patient | New start attempt shows "Currently Unavailable"; existing consultations fully usable. | `[C]` |
| `SUB-07` | Restore normal service when dues are paid. | System | Verified payment of dues returns doctor to accepting new consultations. | `[C]` |
| `SUB-08` | Define recurring-plan activation date. | Client | **Blocked** — `OI-01`. | `[P]` |
| `SUB-09` | Define whether the 1-day buffer applies to the onboarding fee and which gateway collects doctor payments. | Client | **Blocked** — `OI-07`. | `[P]` |
| `SUB-10` | Unpaid onboarding-fee hard pause and day-45 reminder carried from the earlier document need confirmation. | Client | **Blocked** — `OI-08`. | `[P]` |

## REF — Referral link and patient entry

**Preconditions:** doctor account exists; doctor code assigned.
**Module chapter:** [09 Patient Referral](../09_patient_referral_and_registration.md) · **Source:** S1 §4.3 (pp. 6–7), S2 F02 (p. 3)

| ID | Requirement | Actor | Acceptance criteria | Status |
|---|---|---|---|---|
| `REF-01` | Doctor generates a referral link with the doctor code and shares it, usually via a prewritten WhatsApp message. | Doctor | Link embeds the doctor's code; share action opens a prewritten message. Wording pending (`OI-16`). | `[C]` |
| `REF-02` | Doctor code autofills from the link and is not editable. | Patient | Code field prefilled and read-only; tampering does not change the doctor. | `[C]` |
| `REF-03` | Patient enters mobile number, creating or opening the profile. | Patient | New number creates a profile; known number opens the existing one. | `[C]` |
| `REF-04` | Patient starts a new consultation directly, without an approval list. | Patient | No doctor-approval step between entry and payment. | `[C]` |
| `REF-05` | Buffer/hard pause displays "Currently Unavailable" and blocks consultation start. | Patient | Message shown; no payment screen reachable. | `[C]` |
| `REF-06` | Referral invitation supports English and additional doctor-selected languages. | Doctor | Doctor can select extra languages; English always included. | `[C]` |
| `REF-07` | Patient authentication method after link opening (e.g. OTP) must be defined. | Client | **Blocked** — `OI-10`. | `[P]` |

## PAY — Payment and consultation activation

**Preconditions:** consultation started; doctor accepting new consultations.
**Module chapter:** [11 Payment and Razorpay](../11_payment_and_razorpay.md) · **Source:** S1 §4.4 (pp. 6–7), S2 F02 (p. 3)

| ID | Requirement | Actor | Acceptance criteria | Status |
|---|---|---|---|---|
| `PAY-01` | Charge ₹101 per new consultation through Razorpay. | Patient | Amount is exactly ₹101; gateway is Razorpay; settlement to platform owner. | `[C]` |
| `PAY-02` | Verify payment server-side using the gateway status code before activation. | System | A client-side success alone never activates. | `[C]` |
| `PAY-03` | On verified success: activate consultation, generate unique ID, create/link profile, notify doctor. | System | All four effects happen exactly once. | `[C]` |
| `PAY-04` | On failure: show failure status, send prebuilt clarification message, allow safe retry. | System, patient | Failure visible; message delivered in-software; retry possible without duplicate charge/consultation. | `[C]` |
| `PAY-05` | Delayed/unclear status becomes Under verification; hold activation; route to manual look-over. | System | Under verification shown distinctly; consultation inactive; item in look-over queue (`OPS-02`). | `[C]` |
| `PAY-06` | After look-over, move to Successful or Failed and update UI from the gateway status code. | Verifier, system | Outcome taken from gateway status, not verifier judgement alone. | `[C]` |
| `PAY-07` | Idempotent gateway callback handling prevents duplicate payment/consultation processing. | System | Replaying a callback creates no second payment record, consultation or notification. | `[C]` |
| `PAY-08` | Record consultation ID and basic payment details in the ledger. | System | One ledger entry per activated consultation. | `[C]` |
| `PAY-09` | Document gateway status-code-to-UI-state mapping in technical design. | Technical | **Blocked** — `OI-12`. | `[P]` |

## CON — Consultation workflow

**Preconditions:** consultation activated by verified payment (except `CON-01`/`CON-02`, whose timing relative to payment is `HOI-06`).
**Module chapters:** [12](../12_consultation_lifecycle.md), [13](../13_doctor_dashboard.md), [14](../14_prescriptions_and_clinical_documents.md), [15](../15_test_requests_and_followups.md) · **Source:** S1 §4.5 (pp. 8–9), S2 F03 (pp. 4–5)

| ID | Requirement | Actor | Acceptance criteria | Status |
|---|---|---|---|---|
| `CON-01` | Patient selects/adds the person the consultation is for. | Patient | Self or family member selectable; new family member can be added. | `[C]` |
| `CON-02` | Patient submits problem, symptoms and supporting documents. | Patient | All three captured; files pass [upload validation](../17_media_upload_and_validation.md). | `[C]` |
| `CON-03` | Paid consultations appear directly as active on the doctor dashboard. | Doctor | No approval step; appears on verified payment. | `[C]` |
| `CON-04` | Doctor reviews and chooses prescribe, request tests, or both. | Doctor | All three paths available. | `[C]` |
| `CON-05` | Test request notifies patient and opens a 7-day upload window. | System | Notification sent; window recorded. Start point blocked on `OI-06`. | `[C]` |
| `CON-06` | Uploaded results are reviewed; additional tests may be requested in the same consultation/file. | Doctor | Additional request stays in the same consultation ID. | `[C]` |
| `CON-07` | No upload within 7 days auto-closes and notifies the patient in app. | System | Consultation closed with reason auto; in-app notification. | `[C]` — timer tests blocked on `OI-06` |
| `CON-08` | Doctor adds advice/follow-up and may review/edit the prescription in the same file. | Doctor | Edits keep version history (S1 §7). | `[C]` |
| `CON-09` | Prescription delivered in English and selected language with in-software notification. | System | Both versions available; notification sent. Method blocked on `OI-11`. | `[C]` |
| `CON-10` | Patient views/downloads/shares PDF but cannot edit it. | Patient | No edit control exists; server rejects edits. | `[C]` |
| `CON-11` | Doctor closes by ending or "No action needed – Close consult", without confirmation. | Doctor | Single action closes; no confirmation dialog. | `[C]` |
| `CON-12` | Doctor handles multiple consultations simultaneously, each with a separate record/status. | Doctor | Actions on one consultation never alter another. | `[C]` |
| `CON-13` | Define 7-day window start and restart behaviour for additional tests. | Client | **Blocked** — `OI-06`. | `[P]` |

## PRO — Patient profile, family members and history

**Preconditions:** patient has entered via a referral link at least once.
**Module chapter:** [10 Profiles and Family](../10_patient_profiles_and_family.md) · **Source:** S1 §4.6 (pp. 8–9), S2 F07 (p. 10)

| ID | Requirement | Actor | Acceptance criteria | Status |
|---|---|---|---|---|
| `PRO-01` | Permanent mobile-number-based patient profile. | Patient | One profile per mobile number; never auto-deleted (no deletion rule specified). | `[C]` |
| `PRO-02` | Patient can add/select family members; each family consultation is separate and paid. | Patient | Each costs ₹101 and gets its own ID. | `[C]` |
| `PRO-03` | Patient can consult several doctors, each separately. | Patient | Concurrent consultations with different doctors do not mix. | `[C]` |
| `PRO-04` | History shows doctor's name/profile image, consultation ID, status. | Patient | Exactly these fields shown per consultation. | `[C]` |
| `PRO-05` | Patient cannot see the doctor's full profile. | Patient | No navigation or API path returns full doctor profile to a patient. | `[C]` |
| `PRO-06` | "Consult Again" starts a fresh paid consultation. | Patient | New ID; ₹101 charged; availability check applies. | `[C]` |

## LANG — Multilingual system

**Module chapter:** [16 Multilingual](../16_multilingual_system.md) · **Source:** S1 §4.7 (pp. 8–9), S2 F08 (p. 11)

| ID | Requirement | Actor | Acceptance criteria | Status |
|---|---|---|---|---|
| `LANG-01` | Patient selects preferred language; it appears on the patient side only. | Patient | Patient UI switches; doctor UI unaffected. | `[C]` |
| `LANG-02` | Doctors write clinical content in English and do not select/write in patient language. | Doctor | Doctor UI has no language selector for clinical content. | `[C]` |
| `LANG-03` | Patient receives prescription in English and selected language. | Patient | Both versions accessible. | `[C]` — blocked on `OI-11` |
| `LANG-04` | Method for producing the patient-language prescription decided in technical design. | Technical | **Blocked** — `OI-11`. | `[P]` |

## UPL — Upload validation

**Preconditions:** patient is uploading files to an active consultation.
**Module chapter:** [17 Media Upload](../17_media_upload_and_validation.md) · **Source:** S1 §4.8 (pp. 8–9), S2 F09 (p. 12)

| ID | Requirement | Actor | Acceptance criteria | Status |
|---|---|---|---|---|
| `UPL-01` | Accept approved document/image formats only; disable video upload. | Patient | Video rejected; unapproved format rejected. Format list blocked on `OI-13`. | `[C]` |
| `UPL-02` | Run automated pornographic-content check. | System | Every approved-format file is checked. Provider blocked on `OI-13`. | `[C]` |
| `UPL-03` | If an adult clinical image is flagged, ask the patient to confirm medical relevance; no manual review. | Patient | Confirm → accepted; decline → that file rejected; no human queue. | `[C]` |
| `UPL-04` | Reject inappropriate file individually; other valid files proceed. | System | Batch of N with 1 bad → N−1 accepted. | `[C]` |
| `UPL-05` | Do not build under-18 media detection/enforcement until the client decides. | — | **Blocked** — `OI-02`. | `[P]` |
| `UPL-06` | Client must list allowed formats and file-size limits. | Client | **Blocked** — `OI-13`. | `[P]` |

## NOT — Notifications

**Module chapter:** [20 Notifications](../20_notifications_and_emails.md) · **Source:** S1 §4.9 (pp. 9–10)

| ID | Event → recipient | Channel | Acceptance criteria | Status |
|---|---|---|---|---|
| `NOT-01` | New doctor registered → Deepak Rohella | In-software/browser | One per registration | `[C]` |
| `NOT-02` | NMC verification rejected with reason → doctor | In-software/browser; after-deletion delivery pending | **Blocked** — `OI-05` | `[C]/[P]` |
| `NOT-03` | Consultation activated → doctor | In-software/browser | Exactly once per activation | `[C]` |
| `NOT-04` | Payment failed, prebuilt clarification message → patient | In-software/browser | Sent on Failed | `[C]` |
| `NOT-05` | Test requested → patient | In-software/browser | Sent on each test request | `[C]` |
| `NOT-06` | Prescription available → patient | In-software/browser | Sent when prescription sent | `[C]` |
| `NOT-07` | Auto-close after 7 days without upload → patient | In-app | Sent on auto-close | `[C]` |
| `NOT-08` | Bank details, onboarding fee, renewal reminders → doctor | In-software/browser | Sent per schedule (schedule partly pending) | `[C]` |
| `NOT-09` | Monthly ZIP → doctor and Deepak Sir | **Email** | Only email in the system | `[C]` |
| `NOT-10` | In-app list showing missed browser notifications at next login → all users | In-software | Provisional | `[R]` |

## RET — Retention, monthly ZIP and ledger

**Preconditions:** consultation closed (for `RET-01`–`RET-05`).
**Module chapters:** [18 Retention](../18_document_retention_and_deletion.md), [19 Monthly ZIP](../19_monthly_zip_and_reporting.md) · **Source:** S1 §4.10 (pp. 10–11), S2 F06 (p. 9)

| ID | Requirement | Actor | Acceptance criteria | Status |
|---|---|---|---|---|
| `RET-01` | Patient media access ends at closure. | Patient | After closure, patient cannot open uploaded media. | `[C]` |
| `RET-02` | Doctor views media and doctor-generated documents for 7 days after closure. | Doctor | Accessible at day 6; not on dashboard after day 7. | `[C]` |
| `RET-03` | Media deleted after the 7-day period. | System | Media unrecoverable from application storage after day 7 (backup policy `OI-04`). | `[C]` |
| `RET-04` | Patient views/forwards/downloads doctor-generated PDF documents for 90 days; only doctor-generated documents. | Patient | Accessible within 90 days; not after. **Blocked** on start point `OI-03`. | `[C]` |
| `RET-05` | Define 90-day period start point. | Client | **Blocked** — `OI-03`. | `[P]` |
| `RET-06` | Consultation ID and basic payment details remain in the backend ledger; media deletion does not delete the ledger. | System | Ledger entry present after media deletion. | `[C]` |
| `RET-07` | Generate separate one-ZIP-per-doctor packages on the 2nd of every month. | System | N active doctors → N ZIPs. | `[C]` |
| `RET-08` | ZIP contains doctor-generated documents from preceding-month closed consultations plus consultation/payment ledger. | System | Only closed-in-preceding-month consultations; ledger included. | `[C]` |
| `RET-09` | Email ZIP to the respective doctor and Deepak Sir. | System | Two recipients per ZIP. | `[C]` |
| `RET-10` | No ZIP/email/reminder if the doctor did not use the application in the preceding month. | System | Inactive doctor receives nothing. Definition of "used" is `HOI-04`. | `[C]` |
| `RET-11` | Define backup and audit retention policy. | Client | **Blocked** — `OI-04`. | `[P]` |

## DCE — Data Collection and Directory Engine

**Scope pending (`OI-14`).** Not part of the core consultation release gates.
**Module chapter:** [20a DCE](../20a_data_collection_engine.md) · **Source:** S1 §4.11 (pp. 10–11)

| ID | Requirement | Acceptance criteria | Status |
|---|---|---|---|
| `DCE-01` | If collection stops partway, resume from the last saved checkpoint without restarting or losing data. | Interrupted run resumes; no record lost or duplicated. | `[C]` |
| `DCE-02` | A provider found in several searches is stored once; repeat finds update the existing record. | Second find updates, does not insert. | `[C]` |
| `DCE-03` | Searches for different regions/dates accumulate without overwriting earlier records. | Earlier records still present after new search. | `[C]` |
| `DCE-04` | Every record retains source and collection date. | Both fields populated on every record. | `[C]` |
| `DCE-05` | Duplicate matching key uses normalised name, address and contact details. | Provisional. | `[R]` |
| `DCE-06` | Collection uses only sources permitted under their terms of use. | Provisional; legal review. | `[R]` |

## OPS — Backend operations

**Module chapter:** [20b Backend Operations](../20b_backend_operations.md) · **Source:** S1 §4.12 (pp. 12–13)

| ID | Requirement | Acceptance criteria | Status |
|---|---|---|---|
| `OPS-01` | Backend verifier has a new-registration list with NMC status and can mark verified/rejected with reason. | Provisional. | `[R]` |
| `OPS-02` | Backend queue of Under verification payments for manual look-over. | Every Under verification payment appears until resolved. | `[C]` |
| `OPS-03` | Backend provides ledger read access to the platform owner. | Provisional. | `[R]` |
| `OPS-04` | Sensitive backend actions written to an audit log. | Provisional (but see `NFR-07` `[C]`). | `[R]` |
