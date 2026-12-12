# API Reference

> **Summary.** No backend code exists, so **no endpoints exist and none are invented here**. This chapter lists the *operations* the requirements imply (`OP-01`…`OP-32`), so that when endpoints are designed each one can be traced to requirements. Every operation is **Specified but not implemented / not verified**.

<div class="callout pending">

HTTP methods, routes, request/response bodies and error codes are **not specified in the available source documents**. They will be added here, per operation, once the API is designed with the stack. Keep the `OP` IDs as the stable link between requirements and routes.

</div>

## How to read an operation

| Column | Meaning |
|---|---|
| Caller | Role that must be authenticated (mechanism pending) |
| Inputs | Data the requirements say is supplied |
| Effects | State changes and side effects required by the sources |
| Notifies | Notification IDs triggered |
| Entities | Conceptual entities touched |
| Reqs | Requirements served |

## Doctor account

| OP | Operation | Caller | Inputs | Effects | Notifies | Entities | Reqs |
|---|---|---|---|---|---|---|---|
| `OP-01` | Register doctor | Public | Registration fields (see [07](07_doctor_registration.md#inputs)) | Create doctor; prefix "Dr."; start trial; usable immediately | `NOT-01` | `DOCTOR`, `SUBSCRIPTION` | `REG-01`–`REG-06`, `SUB-01` |
| `OP-02` | Doctor login | Public | Mobile number, password | Session (mechanism TBD) | — | `DOCTOR` | `REG-10` |
| `OP-03` | Doctor password reset | Public | Not specified | Not specified (`HOI-08`) | — | `DOCTOR` | `REG-10` |
| `OP-04a` | View / update my profile | Doctor (own) | Department, email, date of birth, gender, qualifications, clinic name / address / phone, `additionalLanguage` (one code other than `en`, or null) (`GET` and `PATCH /doctors/me/profile`) | Clinic (name and address) or personal (date of birth and gender) details required, else 400 `CLINIC_OR_PERSONAL_REQUIRED`. Update only the fields sent; name, mobile, registration and referral code are refused; audit lists field names | — | `DOCTOR`, `AUDIT_LOG` | Phase 3 |
| `OP-04b` | Profile files | Doctor (own) | Photo, signature, registration certificate (`PUT/GET/DELETE /doctors/me/{photo,signature,registration-certificate}`) | Validate by content and size; store privately; replace removes the old file; streamed only to the owner | — | `DOCTOR`, `STORED_FILE`, `AUDIT_LOG` | Phase 3 |
| `OP-04c` | Read / save / publish letterhead | Doctor (own) | `GET /doctors/me/profile/letterhead` returns `{ saved, published }`; `PUT` takes `{ letterhead, publish? }` | Publish affects new prescriptions only; audited without values | 400 on validation | `DOCTOR` | — |
| `OP-04` | Update bank details | Doctor (own) | `PUT /doctors/me/profile/bank-details`: holder name, account number (9–18 digits, optional when one is stored), IFSC, bank name, UPI ID (optional `name@bank`; blank removes it) | Stored encrypted; returns the profile with the last four digits only; stops reminders | `ACCOUNT_NUMBER_REQUIRED` | `DOCTOR` | `REG-04` |
| `OP-05` | Record NMC result | Verifier | Doctor, result, reason (if rejected) | Verified: no change; Rejected: notify then delete account; audit | `NOT-02` | `DOCTOR`, `AUDIT_LOG` | `REG-07`, `REG-08`, `OPS-01` |

## Referral and entry

| OP | Operation | Caller | Inputs | Effects | Notifies | Entities | Reqs |
|---|---|---|---|---|---|---|---|
| `OP-06` | Invite a patient; list; revoke | Doctor (own) | `POST/GET /doctors/me/invitations`, `DELETE /doctors/me/invitations/:id`: patient name, mobile | Personal link `/i/<code>#passcode=…`; prewritten English message | — | `INVITATION` | `REF-01` |
| `OP-07` | Resolve doctor code | Public | Code from link | Returns doctor display data (name, image only) | — | `DOCTOR` | `REF-02`, `PRO-05` |
| `OP-08` | Identify patient by mobile | Public → patient | Mobile number, auth factor (pending) | Create or open profile | — | `PATIENT` | `REF-03`, `REF-07`, `PRO-01` |
| `OP-09` | Check doctor availability | Patient | Doctor | Accepting yes/no | — | `SUBSCRIPTION` | `REF-05`, `SUB-06` |
| `OP-10` | Start consultation | Patient (own) | Invitation or referral code, person (self / family member) | `NOT_ACTIVATED` consultation; refused if doctor not accepting | — | `CONSULTATION` | `REF-04`, `CON-01`, `PRO-02`, `PRO-06` |
| `OP-10a` | Read / save onboarding | Patient (own) | `GET /patients/me/consultations/:id/onboarding`; `PUT …/onboarding/details` (first name, last name, age, gender); `PUT …/onboarding/consent` (language, `acceptTerms`, `termsVersion`) | Unpaid only; errors `CONSULTATION_ALREADY_PAID`, `ONBOARDING_INCOMPLETE`, `TERMS_CHANGED`, `LANGUAGE_LOCKED` | — | `CONSULTATION`, `PATIENT`, `AUDIT_LOG` | `PRO-01`, `LANG-01` |
| `OP-10b` | Submission and documents before payment | Patient (own) | `PUT …/:id/submission`, `POST …/:id/documents` | Allowed while unpaid; duplicate file returns the existing document | — | `DOCUMENT` | `CON-02` |
| `OP-10c` | Remove an unpaid upload | Patient (own) | `DELETE …/:id/documents/:docId` | Unpaid only (`DOCUMENT_LOCKED` otherwise); file purged | — | `DOCUMENT`, `AUDIT_LOG` | — |

## Patient payment

| OP | Operation | Caller | Inputs | Effects | Notifies | Entities | Reqs |
|---|---|---|---|---|---|---|---|
| `OP-11` | Initiate ₹101 payment | Patient (own) | Consultation | Payment `INITIATED`; checkout details | — | `PAYMENT` | `PAY-01`, `BR-09` |
| `OP-12` | Receive gateway callback | Razorpay | Gateway payload, signature `[R]` | Verify server-side; idempotent; on success activate + ID + ledger | `NOT-03` / `NOT-04` | `PAYMENT`, `CONSULTATION`, `LEDGER_ENTRY` | `PAY-02`, `PAY-03`, `PAY-07`, `PAY-08`, `NFR-04` |
| `OP-13` | Get payment status | Patient (own) | Consultation / payment | Returns state mapped from gateway code (`OI-12`) | — | `PAYMENT` | `PAY-04`, `PAY-05`, `PAY-09`, `BR-07` |
| `OP-14` | Under-verification queue: list and refresh | Verifier | Payment | Fetch gateway status; resolve to `SUCCESSFUL` / `FAILED` | `NOT-03` / `NOT-04` | `PAYMENT` | `OPS-02`, `PAY-06` |

## Consultation

| OP | Operation | Caller | Inputs | Effects | Notifies | Entities | Reqs |
|---|---|---|---|---|---|---|---|
| `OP-15` | Submit problem and symptoms | Patient (own) | Problem, symptoms | Store submission | — | `SUBMISSION_AND_FILES` | `CON-02` |
| `OP-16` | Upload file | Patient (own) | File | Per-file validation; accept/reject this file only | — | `SUBMISSION_AND_FILES`, `TEST_REQUEST` | `UPL-01`–`UPL-04`, `CON-06` |
| `OP-17` | Confirm medical relevance | Patient (own) | Flagged file, yes/no | Accept or reject that file | — | `SUBMISSION_AND_FILES` | `UPL-03` |
| `OP-18` | List doctor's consultations | Doctor (own) | `state`, `q` (patient name or mobile, min 2 chars), `sort` (`newest` default, `oldest`, by creation date), `page`, `pageSize` (max 50) | Active + closed ≤ 7 days | — | `CONSULTATION` | `CON-03`, `CON-12`, `RET-02` |
| `OP-19` | Get consultation detail | Doctor / patient (own) | Consultation | Applies time rules: patient no media after closure; doctor 7 days | — | all consultation entities | `CON-04`, `RET-01`, `RET-02` |
| `OP-20` | Request tests | Doctor (own) | 1–20 items (`catalogItemId` or custom `name`, optional `notes`), `instructions` | `AWAITING_RESULTS`; no deadline; duplicates (`DUPLICATE_TEST`) and unknown catalogue ids (`TEST_NOT_IN_CATALOG`) refused | `NOT-05` | `TEST_REQUEST`, `TEST_CATALOG_ITEM` | `CON-05`, `CON-06` |
| `OP-20a` | Search test catalogue | Doctor | `q` | Up to 20 active tests, by name | — | `TEST_CATALOG_ITEM` | `CON-04` |
| `OP-18a` | Prescription history | Doctor (own) | `q` (mobile or name, min 2), `range` (`all`, `3m`, `6m`, `custom` with `from`/`to`), `sort` (`newest`, `oldest`), `page`, `pageSize` (max 50) | Issued versions of the doctor's own consultations that are still visible to them; shows patient name, mobile and issue date; read-only | — | `PRESCRIPTION` | `CON-10`, `RET-02` |
| `OP-21` | Save / edit prescription, advice, follow-up | Doctor (own) | English text, advice, follow-up | New version in same file | — | `PRESCRIPTION` | `CON-08`, `LANG-02` |
| `OP-22` | Send prescription | Doctor (own) | Prescription | Produce patient-language version; PDFs | `NOT-06` | `PRESCRIPTION` | `CON-09`, `LANG-03` |
| `OP-23` | Close consultation | Doctor (own) | Close type: end / no action | Closed; no confirmation; audit; retention starts | — | `CONSULTATION`, `AUDIT_LOG` | `CON-11`, `BR-20` |

There is deliberately **no** reject/cancel operation (`BR-02`) and **no** patient edit-prescription operation (`CON-10`).

## Patient profile

| OP | Operation | Caller | Inputs | Effects | Entities | Reqs |
|---|---|---|---|---|---|---|
| `OP-24` | Profile and family members | Patient (own) | Family member name, basic details | Create / list | `PATIENT`, `FAMILY_MEMBER` | `PRO-01`, `PRO-02` |
| `OP-25` | Consultation history | Patient (own) | — | Doctor name + image, consultation ID, status only | `CONSULTATION`, `DOCTOR` | `PRO-04`, `PRO-05` |
| `OP-26` | View / download / share prescription PDF | Patient (own) | Prescription | Allowed within 90 days (start `OI-03`) | `PRESCRIPTION` | `CON-10`, `RET-04` |
| `OP-27` | Set preferred language | Patient (own) | Language | Patient UI language | `PATIENT` | `LANG-01` |

## Subscription, notifications, operations

| OP | Operation | Caller | Effects | Entities | Reqs |
|---|---|---|---|---|---|
| `OP-28` | Subscription status and plan selection | Doctor (own) | Show state; select 3/6/12-month plan | `SUBSCRIPTION` | `SUB-03` |
| `OP-29` | Pay onboarding fee / plan | Doctor (own) | Doctor payment (gateway `OI-07`); failure + safe retry; restore service | `PAYMENT`, `SUBSCRIPTION` | `SUB-02`–`SUB-04`, `SUB-07` |
| `OP-29a` | Subscription history | Doctor (own) | `GET /doctors/me/subscription/history`: paid charges with a server-decided status (Active, Starts later, Expired, Paid) and open checkouts | Read-only | `SUBSCRIPTION`, `PAYMENT` | Phase 3 |
| `OP-30` | List / mark notifications read | Any user (own) | — | `NOTIFICATION` | `NOT-*`, `NOT-10` `[R]` |
| `OP-31` | Ledger read | Owner | Read-only | `LEDGER_ENTRY` | `OPS-03` `[R]` |
| `OP-32` | Write audit entry | System (internal) | Append | `AUDIT_LOG` | `NFR-07`, `OPS-04` |

## Scheduled jobs (not APIs)

`JOB-01`…`JOB-08` are documented in [Background Jobs](25_background_jobs_and_schedulers.md).

## Specification-to-implementation status

| Status | Count |
|---|---:|
| Specified but not implemented / not verified | 32 |
| Implemented in code without requirement mapping | 0 (no code) |
