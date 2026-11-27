# Product Overview

> **Summary.** MeraApnaDoc lets a doctor run paid remote consultations with patients the doctor personally invites. Patients never self-register; each consultation is paid separately (₹101), activates only after verified payment, and follows strict document-retention rules. Doctors pay the platform a one-time onboarding fee and a recurring subscription.

## Product purpose

From S1 §1.1: a responsive, mobile-first doctor consultation web application. Doctors register, provide medical registration details and undergo online NMC verification. Doctors share referral links. Patients enter through those links, pay for each new consultation, submit symptoms and supporting files, and receive prescriptions and advice.

## Business problem

Not specified in the available source documents. The sources describe *what* the platform does, not the market problem it solves. The design choices imply these goals:

- Doctor-controlled patient intake (referral links only, `BR-01`).
- Guaranteed doctor engagement for paid patients (no rejection after payment, `BR-02`).
- Centralised payment collection by the platform owner (`BR-04`).
- Minimal data retention for media (`BR-21`, `BR-22`).

These are inferences from rules, not stated objectives.

## Intended users

| User | Description | Chapter |
|---|---|---|
| Doctor | Registered, NMC-checked practitioner | [Roles](05_user_roles_and_permissions.md) |
| Patient | Mobile-number-identified person invited by a doctor | [Roles](05_user_roles_and_permissions.md) |
| Family member | Person under a patient's profile; not a login role | [Profiles](10_patient_profiles_and_family.md) |
| Backend verifier | Operations staff: NMC checks, unclear payments | [Backend Operations](20b_backend_operations.md) |
| Platform owner (Deepak Rohella) | Receives payments, registration alerts, monthly ZIPs | [Scope and Stakeholders](02_scope_and_stakeholders.md) |

## Product capabilities

From S1 §1.2:

1. Doctor registration and login.
2. Online NMC verification workflow.
3. Referral-link generation and sharing.
4. Patient entry through referral link.
5. Mobile-number-based patient profile.
6. ₹101 patient consultation payment through Razorpay.
7. Server-side payment verification and manual look-over of unclear payments.
8. Consultation lifecycle: test requests, prescriptions, advice, closure.
9. Family-member consultations.
10. Doctor subscription, buffer and hard-pause controls.
11. Patient and doctor notifications.
12. Multilingual patient experience and prescription output.
13. Document and image upload validation.
14. Separate doctor and patient retention windows.
15. Monthly ZIP package generation and email delivery.
16. Backend ledger and audit.
17. A separately scoped Data Collection and Directory Engine (scope pending, `OI-14`).

## High-level modules

```mermaid
flowchart LR
  subgraph Doctor["Doctor-facing"]
    REG["Registration & NMC"]
    SUB["Subscription & billing"]
    DASH["Dashboard"]
    RX["Prescriptions & tests"]
  end
  subgraph Patient["Patient-facing"]
    REF["Referral entry"]
    PRO["Profile & family"]
    PAY["₹101 payment"]
    UPL["Uploads"]
  end
  subgraph Platform["Platform"]
    CON["Consultation engine"]
    NOT["Notifications"]
    RET["Retention & ZIP"]
    LNG["Multilingual"]
    OPS["Backend operations"]
  end
  REG --> SUB --> DASH
  REF --> PRO --> PAY --> CON
  UPL --> CON
  DASH --> CON --> RX
  RX --> LNG
  CON --> RET
  CON --> NOT
  PAY --> OPS
  REG --> OPS
```

## Main business lifecycle

Two lifecycles run side by side and must never be merged (S1 §15 item 7):

| Lifecycle | Unit | Starts | Ends | Chapter |
|---|---|---|---|---|
| Consultation | One paid consultation | Patient starts from referral link | Closed by doctor, no-action, or 7-day auto-close | [12](12_consultation_lifecycle.md) |
| Doctor account | One doctor | Registration | Never (or deletion on NMC rejection) | [08](08_doctor_subscription_and_billing.md) |

The doctor-account state decides whether *new* consultations can start. It never stops an *existing* paid consultation (`BR-15`).

## Scope boundaries

Out of scope or excluded (S1 §1.3, §10):

- Video upload.
- Patient self-registration, patient approval list, consent steps.
- Automated NMC integration.
- WhatsApp notifications (WhatsApp is only used manually to share links).
- Email for anything except the monthly ZIP.
- Under-18 media detection (on hold).
- Minor add-ons (to be estimated separately).

## Terminology

Key terms are defined in the [Glossary](35_glossary.md). The most-confused pairs are:

| Term | Not the same as |
|---|---|
| Onboarding fee (₹2,000, once) | Recurring subscription (₹1,500 / ₹3,000 / ₹6,000) |
| NMC verification | Admin approval (does not exist) |
| Patient-uploaded media | Doctor-generated documents |
| Buffer (1 day) | Hard pause |
| Under verification | Failed |
| Patient profile (permanent) | Consultation (one per payment) |
