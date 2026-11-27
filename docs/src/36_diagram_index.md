# Diagram Index

All diagrams are editable Mermaid sources in `src/diagrams/`. Edit the `.mmd` file; every chapter that includes it updates on the next build.

| Diagram | Type | Shows | Used in |
|---|---|---|---|
| `system_context` | Flowchart | Actors, system boundary, external services | Introduction, [03](03_system_context.md) |
| `overall_architecture` | Flowchart | Logical components and data stores | [04](04_system_architecture.md) |
| `request_lifecycle` | Sequence | Auth, authorisation, audit, notify per request | [04](04_system_architecture.md) |
| `deployment_environments` | Flowchart | Staging, production, separate DCE | [30](30_deployment_and_environment.md) |
| `doctor_onboarding` | Flowchart | Registration form, bank-detail loop, NMC branch | [07](07_doctor_registration.md) |
| `doctor_registration_sequence` | Sequence | Registration and verification | [07](07_doctor_registration.md) |
| `nmc_verification_state` | State | Doctor verification states (S2 §14.3) | [07](07_doctor_registration.md) |
| `subscription_flow` | Flowchart | Trial, onboarding fee, plans, renewal, buffer, hard pause | [08](08_doctor_subscription_and_billing.md) |
| `subscription_lifecycle` | State | Doctor account states (S1 §8.3) | [08](08_doctor_subscription_and_billing.md) |
| `patient_referral` | Flowchart | Link → code → mobile → availability → payment | [09](09_patient_referral_and_registration.md) |
| `patient_referral_sequence` | Sequence | Referral and availability | [09](09_patient_referral_and_registration.md) |
| `patient_payment` | Sequence | Razorpay payment with three outcomes | [11](11_payment_and_razorpay.md) |
| `payment_state` | State | Payment states (S1 §8.1) | [11](11_payment_and_razorpay.md) |
| `payment_reconciliation` | Sequence | Manual look-over | [11](11_payment_and_razorpay.md), [20b](20b_backend_operations.md) |
| `consultation_creation_sequence` | Sequence | Idempotent activation and submission | [12](12_consultation_lifecycle.md) |
| `consultation_flow` | Flowchart | Review, decisions, closure paths | [12](12_consultation_lifecycle.md) |
| `consultation_lifecycle` | State | Consultation states (S1 §8.2) | [12](12_consultation_lifecycle.md) |
| `test_request_loop` | Flowchart | 7-day loop and additional tests | [15](15_test_requests_and_followups.md) |
| `test_request_sequence` | Sequence | Test request, upload or expiry | [15](15_test_requests_and_followups.md) |
| `prescription_sequence` | Sequence | Prescription to bilingual PDF | [14](14_prescriptions_and_clinical_documents.md) |
| `doctor_dashboard` | Flowchart | Dashboard areas and subscription effect | [13](13_doctor_dashboard.md) |
| `patient_profile_family` | Flowchart | Profile, family, history, Consult Again | [10](10_patient_profiles_and_family.md) |
| `multilingual_workflow` | Flowchart | Patient vs doctor language responsibilities | [16](16_multilingual_system.md) |
| `media_validation` | Flowchart | Per-file validation | [17](17_media_upload_and_validation.md) |
| `document_retention` | Flowchart | Four retention categories | [18](18_document_retention_and_deletion.md) |
| `media_retention_state` | State | Media lifecycle (descriptive states) | [18](18_document_retention_and_deletion.md) |
| `monthly_zip_process` | Flowchart | Per-doctor ZIP loop | [19](19_monthly_zip_and_reporting.md) |
| `monthly_zip_sequence` | Sequence | ZIP job interactions | [19](19_monthly_zip_and_reporting.md) |
| `er_conceptual` | ER | Overview: 14 conceptual entities and relationships (S1 §7) | [21](21_data_model.md) |
| `er_consultation_detail` | ER | Doctor, patient, family, consultation and clinical entities with attributes | [21](21_data_model.md) |
| `er_billing_detail` | ER | Subscription, payment, ledger, monthly package with attributes | [21](21_data_model.md) |

Inline (not in separate files): module map ([01](01_product_overview.md)), cross-flow dependencies ([03](03_system_context.md)), DCE flow ([20a](20a_data_collection_engine.md)), traceability chain ([34](34_requirements_traceability.md)).
