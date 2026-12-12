# Known Gaps and Pending Decisions

> **Summary.** The single register of what is not settled: client decisions, technical questions, implementation gaps, documentation gaps, risks and technical recommendations. Nothing here is a requirement until it moves to the [Decision Log](33_decision_log.md) as confirmed.

## The six points flagged in the documentation brief

| # | Point | Current position | Status | ID |
|---|---|---|---|---|
| 1 | Recurring subscription payment buffer duration | S1 v1.0 confirms **1 day** for recurring renewals (`BR-14`). Whether it applies to the onboarding fee is still open. | 1 day `[C]` — confirmed current (`DL-35`); onboarding part still pending | `OI-07` |
| 2 | Final consultation closure confirmation sequence | S1 v1.0 confirms **no confirmation step** (`BR-20`); three closure paths | `[C]` — confirmed current (`DL-35`) | — |
| 3 | Under-18 media detection and enforcement | On hold; nothing defined | Pending client confirmation | `OI-02` |
| 4 | Bank debit without confirmation | S1 covers unclear status generally (Under verification + look-over); the specific debit case is unresolved | Pending client confirmation | `HOI-01` |
| 5 | Start of the 90-day document period | Undefined | Pending client confirmation | `OI-03` |
| 6 | Backup and audit retention policy | Undefined | Pending client confirmation | `OI-04` |

## Confirmed decisions

All `[C]` items in the [SRS](srs/00_srs_introduction.md) — 110 requirements. Key ones and their decision-log entries are in the [Decision Log](33_decision_log.md#client-confirmed-decisions).

## Pending client decisions

### From S1 §9 (with S2 §15 equivalents)

| ID | S2 ID | Open item | Blocks | Owner |
|---|---|---|---|---|
| `OI-01` | `OPEN-01` | Recurring-plan activation date | `SUB-08`; `JOB-05` | Client |
| `OI-02` | `OPEN-02` | Under-18 media handling (on hold) | `UPL-05`, `BR-27` | Client |
| `OI-03` | `OPEN-03` | Start of 90-day patient document period | `RET-04`, `RET-05`; `JOB-03` | Client |
| `OI-04` | `OPEN-04` | Backup and audit retention | `RET-11`; backup design | Client |
| `OI-05` | `OPEN-05` | Delivery of NMC rejection reason after account deletion | `REG-08`, `REG-09`, `NOT-02` | Client |
| `OI-06` | `OPEN-06`, `OPEN-07` | 7-day test window start; restart on additional tests | `CON-05`, `CON-07`, `CON-13`; `JOB-01` | Client |
| `OI-07` | `OPEN-08` | 1-day buffer for onboarding fee; doctor payment gateway | `SUB-04`, `SUB-09`; `OP-29` | Client |
| `OI-08` | `OPEN-09` | Day-45 reminder and unpaid-onboarding hard stop | `SUB-02`, `SUB-10` | Client |
| `OI-09` | `OPEN-10` | Does hard pause differ from buffer beyond `BR-15`? | `SUB-05`, `SUB-06` | Client |
| `OI-10` | — | Patient authentication after referral link; passkey safeguards | `REF-07`, `NFR-05`; `OP-08` | Client |
| `OI-13` | — | Allowed formats, size limits, content-check provider | `UPL-01`, `UPL-02`, `UPL-06` | Client / Technical |
| `OI-14` | — | DCE in scope? Flow diagram | `DCE-*` | Client |
| `OI-15` | — | Availability, backup, recovery targets | `NFR-12` | Client / Technical |
| `OI-16` | — | Department list, WhatsApp wording, hosting availability | `REG-01`, `REF-01` | Client |

### Added by this handbook

| ID | Open item | Why it matters | Related |
|---|---|---|---|
| `HOI-01` | Bank debited but no gateway confirmation | Patient has lost money but has no consultation; risk of double debit on retry | `PAY-05`, `EC-08` |
| `HOI-02` | ~~Re-confirm the resolution of conflicts `CF-01`–`CF-05`, `CF-07`~~ **Resolved 26 Nov 2026** — project owner confirmed SRS v1.0 / Flow v2.1 are current; brief §5 rules on these points are superseded (`DL-35`) | Closed | [Conflict register](reports/source_analysis_report.md#4-conflict-register) |
| `HOI-03` | When is the patient profile persisted — mobile entry or verified payment? | Data model and privacy | `REF-03`, `PAY-03`, `CF-08` |
| `HOI-04` | Definition of "used the application" for ZIP eligibility | Who gets a ZIP | `RET-10` |
| `HOI-05` | Payment attempts per consultation; relation of retry to the original consultation | Idempotency design, double-charge handling | `BR-09`, `BR-10`, `EC-12` |
| `HOI-06` | Do person selection and symptom submission happen before or after payment? | UX order; what data exists for unpaid consultations | `CON-01`, `CON-02` |
| `HOI-07` | Language in which patient free text is shown to the doctor | Doctor may be unable to read submissions | `LANG-01`, `LANG-02` |
| `HOI-08` | Doctor password-reset channel, given the email restriction | Account recovery | `REG-10` |

### Additional unresolved behaviours

`EC-04` (doctor never acts on a paid consultation), `EC-10` (doctor paused between availability check and payment), `EC-22` (NMC rejection with active paid consultations), `EC-20` (mistaken close — reopen?), `EC-30` (translation failure), `EC-31` (content-check outage). See [Edge Cases](26_error_handling_and_edge_cases.md).

## Technical questions

| ID | Question | Owner |
|---|---|---|
| `OI-11` | Method for producing the patient-language prescription | Technical |
| `OI-12` | Gateway status code → UI state mapping | Technical |
| — | Technology stack (to be provided by project owner) | Project owner |
| — | Session/token handling, rate limiting, malware scanning, secrets, key management | Technical |
| — | Scheduler timezone and run times | Technical / Client |
| — | Internal consultation identifier vs patient-facing unique ID ([Data Model](21_data_model.md#consultation)) | Technical |

## Implementation gaps

**All 136 requirements.** No source code exists. Every requirement is *Implementation not verified* in the [Traceability Matrix](34_requirements_traceability_table.md).

**Onboarding (12 Dec 2026):** terms text is a placeholder; unpaid consultations and their uploads are never deleted (retention period needed); medical history and current medication have no fields; no OTP on patient sign-in; the new-consultation notification is in-app only.

## Documentation gaps

| Gap | Detail |
|---|---|
| Original PDF and DOCX not in repository | Diagrams could not be visually inspected; S2 text relied on |
| Pre-Development Proposal and original brief absent | DCE and passkey rule known only via S1 |
| No entity for referral link / doctor code / invitation languages | S1 §7 omits; `REF-01`, `REF-06` need storage |
| No field for NMC result and rejection reason | S1 §7 `DOCTOR` omits; `REG-07` needs it |
| "Basic payment details" undefined | Ledger contents (`PAY-08`) |
| Family member "basic details" undefined | `PRO-02` |
| Message wordings not supplied | Clarification message, "Currently Unavailable" pop-up context, auto-close notice, flagged-image prompt |
| Final deletion of doctor-generated documents | Leave dashboard at 7 days; patient window 90 days; physical deletion date unspecified |
| Business objectives | No problem statement or success metrics in sources |

## Risks

| ID | Risk | Type | Likelihood driver | Mitigation |
|---|---|---|---|---|
| `RK-01` | Patient profile takeover via mobile number with no strong authentication | Security | `OI-10` open | Decide `OI-10`; `NFR-05` safeguards |
| `RK-02` | Duplicate activation or double charge | Data integrity / financial | Concurrency, retries | `TR-01`, `HOI-05` |
| `RK-03` | Patients debited but stuck in Under verification | Operational / reputational | No SLA on look-over | `HOI-01`, `TR-03`, monitoring |
| `RK-04` | Deleting a rejected doctor strands paid consultations | Business / legal | `BR-18` vs `BR-02` | `EC-22` decision |
| `RK-05` | Mistranslated prescription harms patient | Patient safety | `OI-11` open | Clinical review in `OI-11` decision |
| `RK-06` | Retention job deletes ledger or documents still needed | Data integrity | Shared storage paths | No cascade (`RET-06`); tests `TC-RET-06` |
| `RK-07` | Health data emailed in monthly ZIP | Privacy / security | Email is inherently exposed | Encrypt / protect ZIP — decision needed |
| `RK-08` | Building on superseded brief rules | Delivery rework | Conflicts `CF-01`–`CF-07` | Reduced — SRS confirmed current (`DL-35`); build from S1/S2 only |
| `RK-09` | Scheduler failure delays auto-close, deletion or ZIP | Operational | — | Idempotent jobs; access-time checks (`TR-05`) |
| `RK-10` | Malicious uploads served to doctors | Security | No malware scanning specified | Decide with `OI-13` |
| `RK-11` | Regulatory non-alignment (DPDP Act, Telemedicine Guidelines) | Legal | No consent step; short retention | Legal review (`NFR-06`) |
| `RK-12` | Under-18 intimate images accepted on patient confirmation | Legal / safety | `OI-02` on hold | Client decision |

## Technical recommendations

All entries: **Technical recommendation — requires review/approval.**

| ID | Recommendation | Supports |
|---|---|---|
| `TR-01` | Unique gateway reference; conditional `NOT_ACTIVATED → ACTIVE`; activation, ID, ledger and notification in one unit of work; re-check gateway before re-opening checkout | `PAY-07`, `BR-10` |
| `TR-02` | Verify gateway callback signatures | `NFR-04` |
| `TR-03` | Periodic reconciliation sweep for `INITIATED` / `UNDER_VERIFICATION` | `PAY-05`, `OPS-02` |
| `TR-04` | Keep the status-code mapping in reviewed configuration | `PAY-09` |
| `TR-05` | Idempotent scheduled jobs; time rules enforced at access time; single storage timezone | `CON-07`, `RET-*`, `SUB-05` |
| `TR-06` | Monthly ZIP keyed by (doctor, month); record before send | `RET-07`, `NFR-10` |
| `TR-07` | Short-lived, authorised file access; no public URLs | `NFR-02`, `RET-*` |
| `TR-08` | Append-only audit log | `NFR-07`, `OPS-04` |
| `TR-09` | Persist all notifications; in-app list | `NOT-10` |
| `TR-10` | Store consultation state transitions with timestamps | `CON-*`, `NFR-07` |
| `TR-11` | Adopt `NFR-05` safeguards (link expiry, binding, OTP) | `OI-10` |
| `TR-12` | Modern salted password hashing | `NFR-03` |
| `TR-13` | Rate limiting on mobile entry, login, OTP | Security gap |
| `TR-14` | Store raw gateway status code on every payment update | `PAY-06` |
| `TR-15` | Block a new checkout while a payment for the same consultation is `INITIATED` / `UNDER_VERIFICATION` | `HOI-05`, `RK-02` |
