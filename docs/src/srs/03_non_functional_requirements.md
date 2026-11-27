# Non-Functional Requirements

> **Summary.** The 13 NFRs from S1 §5 (pp. 12–13). Seven are confirmed, five are recommendations and one is pending. No measurable target exists unless S1 gives one; where it does not, the cell says **Not specified**.

| ID | Area | Requirement | Measurable target | Acceptance criteria | Status |
|---|---|---|---|---|---|
| `NFR-01` | Security | All traffic uses HTTPS/TLS; stored data and uploaded files encrypted at rest. | Not specified (TLS version, cipher, key management) | No plain-HTTP endpoint; storage encryption enabled for database and files. | `[C]` |
| `NFR-02` | Security | Role-based access: doctors see only their own patients/consultations; patients see only their own records. | — | Cross-doctor and cross-patient access attempts are refused. | `[C]` |
| `NFR-03` | Security | Passwords stored using a modern salted hashing algorithm. | Not specified | Provisional. | `[R]` |
| `NFR-04` | Security | Payment callbacks authenticated using the gateway signature; MeraApnaDoc never stores card data. | — | Provisional. | `[R]` |
| `NFR-05` | Security | The original brief's patient passkey rule (first 3 letters of doctor's name + last 4 digits of doctor's mobile) is predictable; link expiry, single-patient binding and patient-mobile OTP are recommended safeguards. | — | **Blocked** — `OI-10`. | `[R]` |
| `NFR-06` | Compliance | Align with the Digital Personal Data Protection Act, 2023 and Telemedicine Practice Guidelines, 2020. | — | Requires legal review; no compliance is claimed. | `[C]` |
| `NFR-07` | Audit | Sensitive actions (payments, verification, deletion, closure) logged. | — | Each listed action produces an audit entry with actor, action, target, time. | `[C]` |
| `NFR-08` | Performance | Typical pages should load within about 3 seconds on a normal mobile connection. | ~3 s (recommendation; "normal mobile connection" undefined) | Provisional. | `[R]` |
| `NFR-09` | Scalability | One doctor can handle many simultaneous consultations and one patient can consult many doctors without records mixing. | Not specified (no volume figures) | Concurrency tests show isolation. | `[C]` |
| `NFR-10` | Reliability | Payment handling and ZIP generation retry-safe/idempotent; failed ZIP job retried and logged. | Not specified | Provisional (payment idempotency is separately confirmed by `PAY-07`). | `[R]` |
| `NFR-11` | Usability | Mobile-first responsive design; patient interface supports English and additional languages. | — | Usable at mobile widths; language switch works. | `[C]` |
| `NFR-12` | Availability | Availability target, backup frequency and recovery objectives to be agreed with the client. | **Not specified** | **Blocked** — `OI-15`. | `[P]` |
| `NFR-13` | Maintainability | Separate staging and production environments; the data engine runs separately from the application layer. | — | Two environments exist; DCE deployable independently. | `[C]` |

## Areas requested but not covered by S1

| Area | Status |
|---|---|
| Accessibility (e.g. WCAG level) | Not specified in the available source documents. |
| Auditability beyond `NFR-07` | Not specified. |
| Data retention for backups and audit logs | Pending — `OI-04`. |
| Backup and recovery (RPO/RTO) | Pending — `OI-15`. |
| Maintainability beyond environment separation | Not specified. |
| Privacy beyond `NFR-02` and `NFR-06` | Not specified. |

The engineering interpretation of these NFRs is in [Non-Functional Requirements (Engineering View)](../27_non_functional_requirements.md).
