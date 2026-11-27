# MeraApnaDoc — Technical Documentation

MeraApnaDoc is a **mobile-first, responsive doctor-consultation web application**. A doctor registers, shares a referral link, and patients who open that link pay **₹101 per consultation** through Razorpay, submit their problem and supporting files, and receive a prescription in English and their own language.

This handbook explains what the system does, why each module exists, how the workflows run, which rules are confirmed and which are still open. It is written for developers, technical leads, QA engineers and project stakeholders.

<div class="callout pending">

**Current state of the project (26 November 2026).** The repository contains requirements only — the SRS v1.0 draft and the System Flow Diagrams v2.1, both dated 25 November 2026. **There is no application source code yet.** Every chapter therefore describes *specified* behaviour, and every requirement carries implementation status **Implementation not verified**. The technology stack is intentionally blank until the project owner supplies it.

</div>

## The platform in one diagram

```mermaid
{{#include diagrams/system_context.mmd}}
```

## The core lifecycle

1. A doctor [registers](07_doctor_registration.md) with a mandatory medical registration number and state authority, and can use the app at once while a backend verifier checks NMC online.
2. The doctor [shares a referral link](09_patient_referral_and_registration.md) — usually on WhatsApp — with the doctor code embedded and locked.
3. The patient enters a mobile number and starts a consultation. There is **no approval list and no consent step**.
4. The patient [pays ₹101](11_payment_and_razorpay.md). The consultation activates **only after server-side verified payment**.
5. The doctor [reviews, requests tests, prescribes and advises](12_consultation_lifecycle.md). A paid consultation **cannot be rejected or cancelled**.
6. The consultation closes. [Retention rules](18_document_retention_and_deletion.md) then run separately for doctor access, patient documents, patient media and the ledger.
7. On the 2nd of every month a [per-doctor ZIP](19_monthly_zip_and_reporting.md) is emailed to the doctor and the platform owner.
8. In parallel, the doctor's [subscription state](08_doctor_subscription_and_billing.md) controls whether *new* consultations can start.

## Where to start

| You are… | Read first |
|---|---|
| New to the project | [Product Overview](01_product_overview.md) → [System Context](03_system_context.md) → [Consultation Lifecycle](12_consultation_lifecycle.md) |
| A developer about to build a module | The module chapter → [Data Model](21_data_model.md) → [API Reference](23_api_reference.md) → [Edge Cases](26_error_handling_and_edge_cases.md) |
| A QA engineer | [Testing and QA](29_testing_and_quality_assurance.md) → [Traceability Matrix](34_requirements_traceability_table.md) |
| A stakeholder deciding open items | [Known Gaps and Pending Decisions](32_known_gaps_and_pending_decisions.md) → [Decision Log](33_decision_log.md) |
| Checking where a fact came from | [Source Analysis Report](reports/source_analysis_report.md) |

## Building this book

```powershell
mdbook build C:\WideAngle\Meraapnadoc\docs
```

Requires `mdbook` and `mdbook-mermaid`. See [Deployment and Environment](30_deployment_and_environment.md#building-the-documentation).
