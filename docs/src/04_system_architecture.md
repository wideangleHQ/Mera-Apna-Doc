# System Architecture

> **Summary.** The *logical* architecture implied by the requirements: three client interfaces, a set of backend services, a database, file storage and a scheduler. The *physical* architecture — languages, frameworks, database engine, hosting — is not yet decided and is left blank until the project owner provides it.

<div class="callout pending">

**Technology stack: to be provided.** No source code or configuration exists in the repository, and the project owner has asked for the stack to be left empty for now. Nothing in this chapter should be read as a technology choice.

</div>

## Technology stack

| Layer | Technology | Version | Notes |
|---|---|---|---|
| Patient frontend | _To be provided_ | | Must be mobile-first responsive (`NFR-11`) and multilingual |
| Doctor frontend | _To be provided_ | | English only |
| Backend operations UI | _To be provided_ | | Verifier and owner functions (`OPS`) |
| Backend runtime / framework | _To be provided_ | | |
| Database | _To be provided_ | | Encrypted at rest (`NFR-01`) |
| File / object storage | _To be provided_ | | Encrypted at rest (`NFR-01`) |
| Scheduler / job runner | _To be provided_ | | Needed for timers, retention and monthly ZIP |
| Notification delivery (browser) | _To be provided_ | | |
| Email delivery | _To be provided_ | | Monthly ZIP only |
| PDF generation | _To be provided_ | | Prescriptions in two languages |
| Content-check service | _To be provided_ | | `OI-13` |
| Patient-language method | _To be provided_ | | `OI-11` |
| Payment gateway (patients) | Razorpay | | Confirmed `[C]` by S1 — a business requirement, not a stack choice |
| Payment gateway (doctors) | _To be provided_ | | `OI-07` |
| Hosting / cloud | _To be provided_ | | |
| CI/CD | _To be provided_ | | |

## Logical component architecture

```mermaid
{{#include diagrams/overall_architecture.mmd}}
```

### Components

| Component | Responsibility | Key requirements | Chapter |
|---|---|---|---|
| Patient interface | Referral entry, language selection, payment, submission, history, prescriptions | `REF`, `PRO`, `LANG-01` | [09](09_patient_referral_and_registration.md), [10](10_patient_profiles_and_family.md) |
| Doctor interface | Registration, dashboard, consultation handling, subscription | `REG`, `CON`, `SUB` | [07](07_doctor_registration.md), [13](13_doctor_dashboard.md) |
| Backend operations interface | NMC result recording, payment look-over, ledger read | `OPS-01`–`OPS-03` | [20b](20b_backend_operations.md) |
| Referral & patient entry | Resolve doctor code; identify patient by mobile number | `REF-01`–`REF-07` | [09](09_patient_referral_and_registration.md) |
| Subscription & availability | Trial, fees, plans, buffer, hard pause; answers "is this doctor accepting new consultations?" | `SUB`, `BR-15` | [08](08_doctor_subscription_and_billing.md) |
| Payment verification & look-over | Razorpay integration, server-side verification, idempotency, Under verification queue | `PAY`, `OPS-02` | [11](11_payment_and_razorpay.md) |
| Consultation engine | Consultation state, submissions, tests, prescriptions, closure | `CON` | [12](12_consultation_lifecycle.md) |
| Upload validation | Per-file format and content checks | `UPL` | [17](17_media_upload_and_validation.md) |
| Document generation | Prescription PDFs | `CON-09`, `CON-10` | [14](14_prescriptions_and_clinical_documents.md) |
| Patient-language output | Selected-language version of prescription | `LANG-03`, `LANG-04` | [16](16_multilingual_system.md) |
| Notification service | In-software/browser notifications | `NOT-01`–`NOT-08` | [20](20_notifications_and_emails.md) |
| Scheduler | Test-window expiry, retention, subscription transitions, reminders, monthly ZIP | `CON-07`, `RET`, `SUB-05` | [25](25_background_jobs_and_schedulers.md) |
| Ledger | Consultation ID + basic payment details, kept after media deletion | `PAY-08`, `RET-06` | [18](18_document_retention_and_deletion.md) |
| Audit log | Sensitive action log | `NFR-07`, `OPS-04` | [28](28_security_and_privacy.md) |
| DCE | Provider-directory collection, separate from the application layer | `DCE`, `NFR-13` | [20a](20a_data_collection_engine.md) |

Component boundaries are a documentation device — whether they are separate services or modules of one application is part of the stack decision.

## Request lifecycle

Every user request follows the same guard sequence. The authentication mechanism for patients is pending (`OI-10`).

```mermaid
{{#include diagrams/request_lifecycle.mmd}}
```

## Data movement between components

| Flow | From → To | Data | Trigger |
|---|---|---|---|
| Availability check | Referral → Subscription | Doctor ID → accepting yes/no | Patient starts consultation |
| Payment initiation | Payment → Razorpay | ₹101, consultation reference | Patient pays |
| Payment status | Razorpay → Payment | Gateway status code | Callback / server verification |
| Activation | Payment → Consultation | Verified payment | `SUCCESSFUL` only |
| Ledger write | Payment → Ledger | Consultation ID, basic payment details | Activation |
| File intake | Patient UI → Upload validation → Storage | File, check result | Submission / result upload |
| Prescription | Consultation → Document generation → Language → Storage | English text → PDFs | Doctor sends |
| Notifications | Any → Notification service | Event, recipient | See [notification matrix](20_notifications_and_emails.md) |
| Retention | Scheduler → Storage | Delete media; hide documents | Closure + 7 days |
| ZIP | Scheduler → Storage → Email | Documents + ledger | 2nd of month |

## Architectural invariants

These hold regardless of the stack chosen:

1. Payment verification precedes consultation activation; a UI state never establishes payment (`BR-06`, S2 §2.4).
2. Patient-payment and doctor-payment flows are separate (S1 §4.4 invariants).
3. Media deletion never deletes ledger entries (`RET-06`).
4. Email is used only for the monthly ZIP (S1 §2.4).
5. The DCE runs separately from the application layer (`NFR-13`).
6. Every consultation is an isolated record (`CON-12`, `NFR-09`).

## Deployment architecture

See [Deployment and Environment](30_deployment_and_environment.md). Only the staging/production split and DCE separation are specified.
