# Software Requirements Specification

> **Summary.** This section restates the SRS (S1) in a consistent, testable format and merges in workflow detail from the flow diagrams (S2). It does not replace S1, which remains the client's review document. Where this section and S1 differ, S1 wins and the difference is a documentation bug.

## 1. Introduction

### 1.1 Purpose

Define the functional and non-functional requirements of MeraApnaDoc so that the platform can be designed, built and tested, and so that every pending decision is visible.

### 1.2 Product scope

See [Product Overview](../01_product_overview.md#product-capabilities) and [Scope and Stakeholders](../02_scope_and_stakeholders.md).

### 1.3 Intended audience

Developers, technical leads, QA engineers, the client and WideAngle project management.

### 1.4 Definitions and abbreviations

| Term | Meaning |
|---|---|
| NMC | National Medical Commission — the register used for doctor verification |
| DCE | Data Collection and Directory Engine |
| DPDP Act | Digital Personal Data Protection Act, 2023 |
| `[C]` / `[P]` / `[R]` | Confirmed / Pending / Recommended (see [Conventions](../00_conventions.md#status-labels)) |

The full glossary is in [Glossary](../35_glossary.md).

### 1.5 Reference documents

| Document | Status in repository |
|---|---|
| S1 — SRS v1.0 (Markdown of `MeraApnaDoc.docx`) | Present |
| S2 — Flow Diagrams v2.1 (Markdown of *Mera Apna Doc Final Flow.pdf*) | Present |
| Pre-Development Proposal v1.0 (18 Nov 2026) | Not present |
| Original client brief (DCE, passkey rule) | Not present |

## 2. Overall description

### 2.1 Product perspective

A new, self-contained web application with patient, doctor and backend interfaces; backend services; Razorpay for patient payments; a notification service; email for monthly ZIPs; database and file storage; a content-check service; and a patient-language capability (S1 §2.1). The technology stack is to be provided ([System Architecture](../04_system_architecture.md#technology-stack)).

### 2.2 Product functions

| Function group | Requirement IDs |
|---|---|
| Doctor registration and verification | `REG-01`–`REG-10` |
| Doctor subscription | `SUB-01`–`SUB-10` |
| Referral and entry | `REF-01`–`REF-07` |
| Patient payment | `PAY-01`–`PAY-09` |
| Consultation | `CON-01`–`CON-13` |
| Patient profile | `PRO-01`–`PRO-06` |
| Multilingual | `LANG-01`–`LANG-04` |
| Upload validation | `UPL-01`–`UPL-06` |
| Notifications | `NOT-01`–`NOT-10` |
| Retention and ZIP | `RET-01`–`RET-11` |
| Data Collection Engine | `DCE-01`–`DCE-06` |
| Backend operations | `OPS-01`–`OPS-04` |

### 2.3 User classes

See [User Roles and Permissions](../05_user_roles_and_permissions.md).

### 2.4 Operating environment

- Modern mobile and desktop browsers (S1 §2.3).
- In-browser / browser notifications.
- Patient interface in English and additional languages; doctor interface in English.
- Hosting: technology stack to be provided.

### 2.5 Constraints

From S1 §2.4:

1. Client direction governs the final product.
2. Patients never self-register; access begins from a doctor referral link.
3. Email is only for monthly ZIP delivery.
4. All other notifications are in-software or browser notifications.
5. Video upload is disabled at this stage.

### 2.6 Assumptions and dependencies

See [Scope and Stakeholders §External dependencies](../02_scope_and_stakeholders.md#external-dependencies-supplied-by-the-client).

## 3. Requirement format

Each requirement in the following pages has:

| Field | Meaning |
|---|---|
| ID | S1 identifier (canonical) |
| Requirement | The behaviour, in S1's words or a faithful condensation |
| Actor | Who triggers or experiences it |
| Acceptance criteria | Testable condition derived from S1 §14 and S2 §17. For `[P]` items: *Blocked* |
| Source | S1 / S2 reference |
| Status | Source status; implementation status is **Not verified** for all and is not repeated per row |

**Priority** is not specified in the available source documents and is therefore not assigned. Preconditions are stated once per group.

## 4. Requirement counts

| Status | Count |
|---|---:|
| `[C]` Confirmed | 110 |
| `[P]` Pending | 15 |
| `[R]` Recommended | 11 |
| **Total** | **136** |

Continue to [Business Rules](01_business_rules.md).
