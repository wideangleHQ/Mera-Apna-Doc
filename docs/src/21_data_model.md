# Data Model

> **Summary.** There is no database schema, ORM model or migration in the repository. This chapter documents the **14 conceptual entities** that S1 §7 names, with the attributes S1 lists — nothing more. Types, keys, indexes and constraints are not specified and are not invented. Where a business rule implies a constraint, it is shown as a *rule-derived constraint*, not a column definition.

<div class="callout pending">

**Conceptual model only.** Table and column names will be decided with the technology stack. Every "Field" below is an S1 §7 attribute name; "Type" is `Not specified` throughout. Implementation not verified.

</div>

## Entity relationship diagrams

### Overview — all 14 entities and their relationships

```mermaid
{{#include diagrams/er_conceptual.mmd}}
```

`NOTIFICATION`, `AUDIT_LOG` (polymorphic links to many entities) and `PROVIDER_RECORD` (separate DCE store) are shown unattached. Cardinalities are explained in [Database Relationships](22_database_relationships.md).

### Detail — consultation side

```mermaid
{{#include diagrams/er_consultation_detail.mmd}}
```

### Detail — billing and ledger side

```mermaid
{{#include diagrams/er_billing_detail.mmd}}
```

*Attribute type shown as `concept` because S1 specifies no types; attribute names are S1 §7's, not column names.*

## Business entity → data entity mapping

| Business concept | Data entity | Notes |
|---|---|---|
| Doctor account, NMC status, trial | `DOCTOR` | Status values not enumerated in S1 §7 |
| Patient profile | `PATIENT` | Keyed by mobile number (business key) |
| Family member | `FAMILY_MEMBER` | |
| Consultation | `CONSULTATION` | Unique ID per consultation |
| Patient submission and uploaded files | `SUBMISSION_AND_FILES` | S1 lists as one entity |
| Test request and results | `TEST_REQUEST` | Result files referenced here |
| Prescription, advice, follow-up | `PRESCRIPTION` | Version history required |
| ₹101 payment / doctor fee payment | `PAYMENT` | One entity, linked to consultation **or** subscription |
| Onboarding fee and recurring plan | `SUBSCRIPTION` | `fee_type` distinguishes one-time vs plan |
| Notification | `NOTIFICATION` | |
| Ledger | `LEDGER_ENTRY` | Survives media deletion |
| Monthly ZIP | `MONTHLY_PACKAGE` | |
| Audit trail | `AUDIT_LOG` | |
| DCE provider | `PROVIDER_RECORD` | Separate subsystem |
| Referral link / doctor code | — | **No entity in S1 §7.** Gap: where the doctor code and selected invitation languages are stored is not specified. |

## Data dictionary

### DOCTOR

| Field | Type | Required | Key / constraint | Description |
|---|---|---|---|---|
| ID | Not specified | Implied | Identifier | Doctor identifier |
| name | Not specified | Not specified | — | Entered without "Dr."; prefix added by system (`REG-01`) |
| department | Not specified | Not specified | From client list (`OI-16`) | |
| mobile | Not specified | Implied | Login identifier (`REG-10`) — uniqueness not specified | |
| email | Not specified | Not specified | — | Monthly ZIP recipient |
| registration number | Not specified | **Yes** (`REG-02`) | — | Medical registration number |
| state / authority | Not specified | **Yes** (`REG-02`) | — | Registration authority |
| signature | File pointer | No | Private stored file (`DOCTOR_SIGNATURE`) | Uploaded image; printed on new prescriptions |
| photo | File pointer | No | Private stored file (`DOCTOR_PHOTO`) | Shown in patient history (`PRO-04`) |
| registration certificate | File pointer | No | Private stored file (`DOCTOR_REGISTRATION_CERTIFICATE`), unique per doctor | Image or PDF; visible to the doctor and, audited, the backend team |
| date of birth, gender | Date, enum | No | — | Doctor-maintained profile (Phase 3) |
| qualifications, clinic name, clinic address, clinic phone | Text | No | — | Doctor-maintained; copied into each new prescription's header. Clinic name and address, or date of birth and gender, must be present after a profile update |
| additional language | Language code | No | — | Doctor's one extra language besides English (`doctors.additional_language`) |
| letterhead draft, letterhead | JSON | No | — | Saved and published [letterhead](14_prescriptions_and_clinical_documents.md) (`doctors.letterhead_draft`, `doctors.letterhead`); the published one is copied into each issued version header |
| bank details | Holder, encrypted account number, IFSC, bank name, UPI ID (`upi_id`, optional, plain text) | No — reminders (`REG-04`) | — | Editable in the profile; only the last four digits are ever returned |
| password hash | Not specified | Implied | Salted hash `[R]` (`NFR-03`) | |
| status | Not specified | Implied | Values not enumerated; see S1 §8.3 `TRIAL/ACTIVE/BUFFER/HARD_PAUSED/DELETED` | Account state |
| trial and plan dates | Not specified | Implied | — | |

Missing from S1 §7 but implied elsewhere: **doctor code** (`REF-01`), **NMC verification result and reason** (`REG-07`), **referral invitation languages** (`REF-06`). Specification-to-model gaps — see [Known Gaps](32_known_gaps_and_pending_decisions.md#documentation-gaps).

### PATIENT

| Field | Type | Required | Key / constraint | Description |
|---|---|---|---|---|
| ID | Not specified | Implied | Identifier | |
| mobile number | Not specified | **Yes** | One profile per number (rule-derived from `PRO-01`) | |
| preferred language | Not specified | Not specified | — | `LANG-01` |
| created date | Not specified | Implied | — | Persistence point is `HOI-03` |

### FAMILY_MEMBER

| Field | Type | Required | Key / constraint | Description |
|---|---|---|---|---|
| ID | Not specified | Implied | Identifier | |
| patient ID | Not specified | **Yes** | References `PATIENT` | Owner |
| name | Not specified | Not specified | — | |
| basic details | Not specified | Not specified | — | Not enumerated |

### CONSULTATION

| Field | Type | Required | Key / constraint | Description |
|---|---|---|---|---|
| unique ID | Not specified | **Yes** | Unique (`PAY-03`) | Generated at activation |
| doctor | Not specified | **Yes** | References `DOCTOR` | |
| patient | Not specified | **Yes** | References `PATIENT` | |
| family member | Not specified | No | References `FAMILY_MEMBER` | Null when for the patient themself |
| status | Not specified | **Yes** | S1 §8.2 states | `NOT_ACTIVATED`, `ACTIVE`, `AWAITING_RESULTS`, `CLOSED_DOCTOR`, `CLOSED_NO_ACTION`, `CLOSED_AUTO` |
| closure reason | Not specified | When closed | Doctor end / no action / auto | `BR-20` |
| created / closed dates | Not specified | Implied | — | Closed date drives retention and ZIP |
| 7-day window dates | Not specified | When awaiting results | — | Start rule pending (`OI-06`) |

<div class="callout note">

S1 says the unique ID is generated on verified success (`PAY-03`), but the payment entity references a consultation ID. A consultation record therefore exists before activation (`NOT_ACTIVATED`) and may need an internal identifier distinct from the patient-facing "unique consultation ID". Design decision — **technical recommendation — requires review/approval.**

</div>

**Onboarding columns** (migration `20261219090000_patient_onboarding`, all nullable): `patient_first_name`, `patient_last_name`, `patient_age`, `patient_gender`, `terms_version`, `terms_accepted_at`. They hold what the patient entered for this consultation. Consultations created earlier have none. No new table or status: the unpaid `NOT_ACTIVATED` consultation is the pending record. The language lock needs no column: a patient with any consultation past `NOT_ACTIVATED` is locked.

### SUBMISSION_AND_FILES

| Field | Type | Required | Description |
|---|---|---|---|
| problem | Not specified | Yes (`CON-02`) | |
| symptoms | Not specified | Yes (`CON-02`) | |
| uploaded files | Not specified | No | Storage references |
| file type | Not specified | Per file | Validation input |
| check result | Not specified | Per file | Content-check outcome; relevance confirmation not listed but implied by `UPL-03` |
| upload date | Not specified | Per file | |

### TEST_REQUEST

| Field | Type | Required | Description |
|---|---|---|---|
| consultation ID | Not specified | Yes | References `CONSULTATION` |
| requested tests | `TEST_REQUEST_ITEM` list | Yes | Name, optional note, position, and an optional link to the catalogue (`TEST_CATALOG_ITEM`); no link means a custom test |
| instructions | Text | No | Up to 1,000 characters |
| requested date | Not specified | Yes | |
| due date | Date | Yes | Stored but not enforced unless the optional timeout is on |
| result files | Not specified | No | Patient uploads |

### TEST_CATALOG_ITEM

| Field | Type | Required | Description |
|---|---|---|---|
| name | Text | Yes | Unique ignoring case; seeded by migration `20261214090000_test_catalog` with common investigations |
| active | Boolean | Yes | Inactive rows are not offered and are refused on submission |

Each `TEST_REQUEST_ITEM` may point at one catalogue row; deleting catalogue rows is blocked while items reference them.

### PRESCRIPTION

| Field | Type | Required | Description |
|---|---|---|---|
| consultation ID | Not specified | Yes | |
| English text | Not specified | Yes | `LANG-02` |
| patient-language text | Not specified | Yes once sent | Method pending `OI-11` |
| advice | Not specified | Not specified | `CON-08` |
| follow-up | Not specified | Not specified | `CON-08` |
| version history | Not specified | Yes | Edits in same file |

### PAYMENT

| Field | Type | Required | Description |
|---|---|---|---|
| consultation / subscription ID | Not specified | Yes | Exactly one of the two |
| amount | Not specified | Yes | ₹101 for consultations |
| gateway reference | Not specified | Yes | Unique per gateway payment — rule-derived from `PAY-07` |
| gateway status code | Not specified | Yes | Raw code for look-over (`PAY-06`) |
| state | Not specified | Yes | `INITIATED`, `SUCCESSFUL`, `FAILED`, `UNDER_VERIFICATION` |
| timestamps | Not specified | Yes | |

### SUBSCRIPTION

| Field | Type | Required | Description |
|---|---|---|---|
| doctor ID | Not specified | Yes | |
| fee type | Not specified | Yes | One-time onboarding **or** plan (3/6/12 months) |
| period | Not specified | For plans | |
| due date | Not specified | Yes | |
| buffer end | Not specified | When in buffer | 1 day after missed deadline |
| state | Not specified | Yes | |

### NOTIFICATION · LEDGER_ENTRY · MONTHLY_PACKAGE · AUDIT_LOG · PROVIDER_RECORD

| Entity | Fields (S1 §7) | Constraints from rules |
|---|---|---|
| `NOTIFICATION` | recipient, event, channel, sent time, read time | Channel = email only for monthly ZIP |
| `LEDGER_ENTRY` | consultation ID, payment details | **Never deleted with media** (`RET-06`); one per activated consultation (`PAY-08`) |
| `MONTHLY_PACKAGE` | doctor ID, month, file reference, emailed time | One per doctor per month (`RET-07`) |
| `AUDIT_LOG` | actor, action, target, time | Append-only recommended (`TR-08`); retention pending `OI-04` |
| `PROVIDER_RECORD` | name, address, contact, region, source, collected date, last refreshed date | Deduplicated (`DCE-02`); separate store (`NFR-13`) |

## Soft deletion, audit fields, ownership

| Topic | Status |
|---|---|
| Soft deletion | Not specified. Media deletion is a real deletion (`RET-03`); doctor account deletion (`REG-08`) type not specified. |
| Audit fields (created by / updated by) | Not specified; `AUDIT_LOG` covers sensitive actions. |
| Data ownership | Patient owns profile/family; consultation belongs to patient and doctor jointly for access purposes (`NFR-02`). |
| Data retention | See [Retention](18_document_retention_and_deletion.md). |

## Schema vs specification

There is no schema, so there are no schema-only entities to report. When a schema is added, update this chapter and the [traceability matrix](34_requirements_traceability.md).
