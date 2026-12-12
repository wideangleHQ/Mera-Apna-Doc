# Non-Functional Requirements (Engineering View)

> **Summary.** How each NFR from S1 §5 affects design and testing. The requirement text itself is in [SRS — Non-Functional Requirements](srs/03_non_functional_requirements.md). Where no target exists, this chapter says **Not specified** and does not invent one.

## By quality attribute

| Attribute | Requirement(s) | Target | Design impact | Verification |
|---|---|---|---|---|
| Security | `NFR-01` `[C]`, `NFR-02` `[C]`, `NFR-03`–`NFR-05` `[R]` | Not specified | TLS everywhere; encryption at rest; server-side ownership checks on every read | [Security and Privacy](28_security_and_privacy.md) |
| Privacy | `NFR-02`, `NFR-06` `[C]` | Not specified | Data minimisation via retention rules; legal review for DPDP Act | Legal review |
| Reliability | `PAY-07` `[C]`, `NFR-10` `[R]` | Not specified | Idempotent payments and jobs | Replay tests |
| Availability | `NFR-12` `[P]` | **Not specified** (`OI-15`) | — | Blocked |
| Performance | `NFR-08` `[R]` | ~3 s typical page on "normal mobile connection" — recommendation only | Mobile-weight pages | Provisional |
| Scalability | `NFR-09` `[C]` | Not specified (no volumes) | Per-consultation isolation; no global locks on consultation work | Concurrency tests |
| Maintainability | `NFR-13` `[C]` | — | Staging + production; DCE separate | Environment checklist |
| Usability | `NFR-11` `[C]` | — | Mobile-first; patient multilingual | UX review |
| Accessibility | — | **Not specified** | — | — |
| Auditability | `NFR-07` `[C]`, `OPS-04` `[R]` | Not specified | Audit payments, verification, deletion, closure | Audit tests |
| Data retention | `RET-*` | 7 days / 90 days / ledger retained | Scheduler + access-time checks | Retention tests |
| Backup and recovery | `NFR-12`, `RET-11` `[P]` | **Not specified** (`OI-04`, `OI-15`) | — | Blocked |

## Volumes and capacity

Not specified in the available source documents: number of doctors, consultations per doctor, file sizes, peak load, storage growth. Capacity planning cannot start until the client supplies estimates.

## Recommended defaults to propose to the client

<div class="callout rec">

**Technical recommendation — requires review/approval.** Proposals only — not targets:

- An availability target and RPO/RTO to discuss under `OI-15`.
- A WCAG conformance level for the patient UI.
- A measurable definition of "normal mobile connection" for `NFR-08`.

</div>

## Interface design and responsive rules

Implemented in the web app; the values live in `client/src/app/globals.css`.

| Element | Rule |
|---|---|
| Colours | Teal `#33A8B0` (primary actions, active navigation), burgundy `#6C2539` (secondary accent, unread counts), soft neutral canvas with white surfaces; matching dark theme. Status is always written out, never colour alone |
| Type | Manrope. Inputs use 16 px text |
| Surfaces | One `card` utility (20 px radius, hairline border, soft shadow); two shadow levels |
| Controls | Shared `Button`, `Input`, `Select`, `Textarea`, `Badge`, `Alert` in `components/ui.tsx`; touch targets at least 44 px; visible focus |
| Phones | Single column, 320 px upwards, no horizontal page scrolling; bottom bar respects the safe area and sticky action bars sit above it |
| Navigation | Doctor and backend team: sidebar from 1024 px, bottom bar below. Patient: top navigation from 768 px, bottom bar below. Each role sees only its own destinations |
| Motion | Short colour and shadow transitions only; off when reduced motion is requested |
