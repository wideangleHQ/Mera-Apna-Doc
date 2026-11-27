# System Context

> **Summary.** MeraApnaDoc sits between four groups of people (patients, doctors, the backend verifier and the platform owner) and a small set of external services. Several of those services are still undecided. This chapter draws the boundary.

## Context diagram

```mermaid
{{#include diagrams/system_context.mmd}}
```

*Amber boxes are integrations whose provider or method is still pending.*

## Actors

| Actor | Inside or outside the system | Interaction |
|---|---|---|
| Patient | Outside (user) | Opens referral link, enters mobile number, pays ₹101, submits, uploads, reads prescriptions |
| Doctor | Outside (user) | Registers, shares link, handles consultations, pays onboarding fee and subscription |
| Backend verifier | Outside (operations user) | Records NMC outcome; resolves Under verification payments |
| Platform owner — Deepak Rohella | Outside (stakeholder user) | Receives in-software registration alerts, ₹101 settlements and monthly ZIP emails |
| Family member | Data subject only | Never logs in; represented as a record under the patient |

## External boundaries

| System | Direction | Data crossing the boundary | Status | Chapter |
|---|---|---|---|---|
| Razorpay | Both | Payment initiation; gateway status and status codes; settlement to owner | `[C]` | [11](11_payment_and_razorpay.md) |
| Doctor payment gateway | Both | Onboarding fee and plan payments | **Unspecified** — `OI-07` | [08](08_doctor_subscription_and_billing.md) |
| NMC online register | Verifier looks it up manually | None system-to-system | `[C]` manual | [07](07_doctor_registration.md) |
| WhatsApp | Doctor → patient, outside the system | The referral link and prewritten message | Manual share only | [09](09_patient_referral_and_registration.md) |
| Email service | Out | Monthly ZIP to doctor and owner | `[C]` ZIP only | [19](19_monthly_zip_and_reporting.md) |
| Browser notifications | Out | Operational alerts | `[C]` | [20](20_notifications_and_emails.md) |
| Content-check service | Out and back | Uploaded images; flag result | Provider TBD — `OI-13` | [17](17_media_upload_and_validation.md) |
| Patient-language capability | Out and back | English clinical text; patient-language text | Method TBD — `OI-11` | [16](16_multilingual_system.md) |

## What does not cross the boundary

- **No card data** is stored by MeraApnaDoc (`NFR-04` `[R]`).
- **No WhatsApp API** integration (S1 §10).
- **No automated NMC lookup** (S1 §10).
- **No email** except the monthly ZIP (S1 §2.4).

## Cross-flow dependencies

From S2 §16. An arrow means "depends on or leads to".

```mermaid
flowchart LR
  F01["F01 Architecture"] --> F02["F02 Referral & payment"]
  F02 --> F03["F03 Consultation"]
  F02 --> F04["F04 Dashboard"]
  F02 --> F07["F07 Profile & history"]
  F03 --> F06["F06 Retention & ZIP"]
  F04 --> F03
  F05A["F05A Registration"] --> F05B["F05B Subscription"]
  F05B --> F04
  F05B --> F02
  F07 --> F02
  F08["F08 Multilingual"] --> F02
  F08 --> F03
  F09["F09 Upload validation"] --> F03
```
