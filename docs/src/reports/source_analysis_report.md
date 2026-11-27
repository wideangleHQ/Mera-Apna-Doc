# Source Analysis Report

> **Prepared:** 26 November 2026 · **Scope:** `C:\WideAngle\Meraapnadoc` (repository root and `docs/`)
>
> This report is the Phase 1–2 output that every other chapter of the handbook builds on. It records what was analysed, what could not be analysed, what conflicts were found and how each was handled.

## 1. Source inventory

The repository was inspected recursively. It contains **two** source files and **no application source code**.

| # | File | Type | Size | Sections / pages | Main subject | Role | Contains |
|---|---|---|---|---|---|---|---|
| S1 | `docs/MeraApnaDoc_SRS.md` | Markdown | 1,131 lines | 17 sections; maps to 17 SRS pages (§17 page index) | Software Requirements Specification v1.0, "Draft for Client Review", 25 Nov 2026, WideAngle Media & Technologies | **Primary requirement source** | Requirement tables with IDs and `[C]/[P]/[R]` status, business rules, NFRs, conceptual entities, ASCII state models, open items, QA matrix |
| S2 | `docs/Meraapnadoc flow digram.md` | Markdown | 1,421 lines | 23 sections; maps to 13 PDF pages (§22 page index) | Structured interpretation of *Mera Apna Doc Final Flow.pdf* — Updated System Flow Diagrams v2.1, 25 Nov 2026 | **Primary workflow source** | Step-by-step flows 01–09, decision branches, ASCII state models, open decisions `OPEN-01…12`, cross-flow dependencies |
| S3 | Client-confirmed rules supplied in the documentation brief (§5 of the task prompt) | Brief text | 10 rule groups | — | Business rules "from previous project discussions" | Supporting / to be reconciled | Rules on onboarding, subscription, referral, payment, consultation, retention, ZIP, language, uploads. **No date recorded.** |

### 1.1 Files referenced but not available

| Referenced file | Referenced by | Status |
|---|---|---|
| `MeraApnaDoc.docx` (original SRS, 17 pages) | S1 header | **Not present.** S1 is a Markdown conversion. Page references in this handbook use S1's own page index (S1 §17). |
| `Mera Apna Doc Final Flow.pdf` (13 pages) | S2 header | **Not present.** The diagrams could **not be visually inspected**. All flow analysis relies on S2's textual reconstruction. Visual details (box colours, amber dashed "open decision" boxes, arrow placement) are known only as S2 describes them. |
| Pre-Development Proposal v1.0 (18 Nov 2026) | S1 header, revision history | **Not present.** DCE requirements trace to it indirectly via S1 §4.11. |
| Earlier flow-diagram document (pre-v2.1) | S2 §7.2, §7.7 | **Not present.** Items "carried from the earlier document" (day-45 reminder, onboarding hard stop) cannot be checked. |

### 1.2 Source code

No application code, database schema, ORM model, migration, route, controller, configuration file or package manifest exists in the repository. Consequences applied throughout the handbook:

- Every requirement has implementation status **Implementation not verified** (nothing to verify against).
- The [API Reference](../23_api_reference.md) contains **no endpoints**; it records the API surface the requirements imply, marked *Specified but not implemented / not verified*.
- The [Data Model](../21_data_model.md) documents the **conceptual** entities from S1 §7 only. No table or column names are invented.
- The technology stack is **left blank by instruction of the project owner** (to be supplied later). See [System Architecture §Technology stack](../04_system_architecture.md#technology-stack).

## 2. System understanding

### 2.1 Actors (source-evidenced only)

| Actor | Evidence | Notes |
|---|---|---|
| Doctor | S1 §2.2, S2 §1.2 | Registered practitioner; NMC verification runs in parallel with use. |
| Patient | S1 §2.2, S2 §1.2 | Enters only via doctor referral link; identified by mobile number. |
| Family member | S1 §7, S2 §1.2 | A person under a patient's profile for whom a separate consultation is started. Not a login role. |
| Backend verifier | S1 §2.2 ("Backend verifier"), S2 §1.2 ("Backend verification person/team") | Verifies NMC online; performs manual look-over of unclear payments. |
| Platform owner — Deepak Rohella ("Deepak Sir") | S1 §2.2 | Receives ₹101 settlements, new-registration notifications and monthly ZIPs. |
| MeraApnaDoc platform / backend | S2 §1.2 | Owns referrals, consultations, records, payment status, subscription status, retention. |
| Razorpay | S1 §6 | ₹101 patient payments only. |
| Doctor payment gateway | S1 §6 | **Unspecified** (`SUB-09`). |
| Notification system | S1 §4.9 | In-software/browser notifications. |
| Email service | S1 §6 | Monthly ZIP only. |
| Content-check service | S1 §6 | Pornographic-content check; provider unselected. |
| Translation capability | S1 §6 | Method undecided (`LANG-04`). |
| Document and ZIP generation | S2 §1.2 | Prescriptions, test documents, monthly ZIPs. |
| NMC (National Medical Commission) register | S1 §2.5 | Consulted **manually online**; no automated integration. |

No additional roles (e.g. "admin", "super-admin", "support") were introduced. A generic administrator role is **not** in the sources.

### 2.2 Functional decomposition

| Module | Source IDs | Handbook chapter |
|---|---|---|
| Doctor registration & NMC verification | `REG-01…10`, `BR-17`, `BR-18` | [07](../07_doctor_registration.md) |
| Doctor subscription & billing | `SUB-01…10`, `BR-11…16` | [08](../08_doctor_subscription_and_billing.md) |
| Referral & patient entry | `REF-01…07`, `BR-01…03` | [09](../09_patient_referral_and_registration.md) |
| Patient profile, family, history | `PRO-01…06`, `BR-05` | [10](../10_patient_profiles_and_family.md) |
| Patient payment (Razorpay) | `PAY-01…09`, `BR-04`, `BR-06…10` | [11](../11_payment_and_razorpay.md) |
| Consultation lifecycle | `CON-01…13`, `BR-02`, `BR-19`, `BR-20` | [12](../12_consultation_lifecycle.md) |
| Doctor dashboard | `CON-03`, `CON-12`, `SUB-05/06` | [13](../13_doctor_dashboard.md) |
| Prescriptions & clinical documents | `CON-08…10`, `LANG-03` | [14](../14_prescriptions_and_clinical_documents.md) |
| Test requests & follow-ups | `CON-05…07`, `CON-13` | [15](../15_test_requests_and_followups.md) |
| Multilingual | `LANG-01…04`, `BR-25`, `REF-06` | [16](../16_multilingual_system.md) |
| Upload validation | `UPL-01…06`, `BR-26`, `BR-27` | [17](../17_media_upload_and_validation.md) |
| Retention & deletion | `RET-01…06`, `RET-11`, `BR-21…23` | [18](../18_document_retention_and_deletion.md) |
| Monthly ZIP | `RET-07…10`, `BR-24` | [19](../19_monthly_zip_and_reporting.md) |
| Notifications | `NOT-01…10` | [20](../20_notifications_and_emails.md) |
| Backend operations | `OPS-01…04` | [20b](../20b_backend_operations.md) |
| Data Collection & Directory Engine | `DCE-01…06` | [20a](../20a_data_collection_engine.md) |

### 2.3 Requirement counts (from S1)

| Group | Count | `[C]` | `[P]` | `[R]` |
|---|---:|---:|---:|---:|
| Business rules `BR` | 27 | 26 | 1 | 0 |
| `REG` | 10 | 9 | 1 | 0 |
| `SUB` | 10 | 7 | 3 | 0 |
| `REF` | 7 | 6 | 1 | 0 |
| `PAY` | 9 | 8 | 1 | 0 |
| `CON` | 13 | 12 | 1 | 0 |
| `PRO` | 6 | 6 | 0 | 0 |
| `LANG` | 4 | 3 | 1 | 0 |
| `UPL` | 6 | 4 | 2 | 0 |
| `NOT` | 10 | 8 | 1 (`NOT-02` is `[C]/[P]`) | 1 |
| `RET` | 11 | 9 | 2 | 0 |
| `DCE` | 6 | 4 | 0 | 2 |
| `OPS` | 4 | 1 | 0 | 3 |
| `NFR` | 13 | 7 | 1 | 5 |
| **Total** | **136** | **110** | **15** | **11** |

`NOT-02` is counted once under `[P]` because its delivery-after-deletion aspect is pending.

## 3. Workflow analysis summary

All nine flows in S2 were reconstructed. Each is redrawn as Mermaid in the handbook.

| Flow | Start | End states | Decisions | Loops | External | Gaps found |
|---|---|---|---|---|---|---|
| 01 Architecture | — | — | — | — | Razorpay, NMC (manual), notification, email | Internal services/deployment not defined |
| 02 Referral & payment | Doctor shares link | Consultation active · blocked "Currently Unavailable" · payment failed (retry) | Doctor accepting? · payment outcome · look-over outcome | Failed → retry | Razorpay | Status-code mapping (`PAY-09`); timeout/retry limit/refund undefined |
| 03A Consultation pt 1 | Consultation active | Prescription path · auto-close | Tests needed? · results uploaded in 7 days? · more tests? | Test → result → more tests | — | 7-day start/restart (`CON-13`) |
| 03B Consultation pt 2 | Final prescription | Closed (doctor end / no-action / auto) | Closure path | Edit in same file | Translation | Translation method (`LANG-04`) |
| 04 Dashboard | Doctor login | — | Subscription state | — | — | Hard-pause behaviour beyond buffer (`OI-09`) |
| 05A Registration | Open registration | Active · deleted | Edits needed? · bank details? · NMC result | Edit loop · bank reminder loop | NMC register (manual) | Rejection-reason delivery (`REG-09`) |
| 05B Subscription | Trial start | Active · hard pause | Onboarding paid? · plan payment ok? · paid by deadline? · paid in buffer? | Renewal cycle · retry | Doctor gateway (unspecified) | Activation date, onboarding buffer, day-45 |
| 06 Retention & ZIP | Consultation closed | Media deleted · ZIP emailed · no ZIP | Doctor active last month? | Monthly | Email | 90-day start, backup/audit |
| 07 Profile & family | Patient login | New consultation · unavailable | Doctor paused? | Consult Again | — | Patient auth method (`REF-07`) |
| 08 Multilingual | Referral invitation | Bilingual prescription | — | — | Translation | Method undecided |
| 09 Upload validation | File uploaded | Accepted · rejected (single file) | Video? · approved format? · flagged? · relevance confirmed? | Per file | Content-check | Formats/sizes/provider, under-18 on hold |

## 4. Conflict register

**Resolution policy (applied as instructed):** where sources disagree, the *latest explicitly confirmed decision* is used as the current requirement and the conflict is recorded. S1 and S2 are dated 25 Nov 2026 and S2 states it "incorporates the latest confirmed revisions". The brief's rules (S3) carry no date and several of them describe what S1/S2 call the "earlier document". Therefore **S1/S2 govern** where they mark a rule `[C]`; the S3 position is kept on record and every resolved conflict is flagged **for client re-confirmation**, because the brief describes its rules as client-confirmed too.

**Update 26 Nov 2026:** the project owner confirmed that S1/S2 are current (`DL-35`). `CF-01`–`CF-05` and `CF-07` are closed in favour of S1/S2.

| ID | Topic | Source A | Source B | Conflict | Classification | Resolution status |
|---|---|---|---|---|---|---|
| `CF-01` | Doctor approval of patient requests | S3 §5.3: request lands in doctor's approval list; doctor approves; patient then gets payment notification | S1 `BR-02` `[C]`, `REF-04` `[C]`; S2 §3.6: **no** approval list; patient starts consultation directly | Opposite rules | Contradictory source information | S1/S2 applied (no approval list). **Closed** — `DL-35`. |
| `CF-02` | Test-result upload window | S3 §5.5: consultation stays open **indefinitely**; no time limit | S1 `BR-19`, `CON-05`, `CON-07` `[C]`: **7-day** window, then auto-close | Opposite rules | Confirmed client revision (S1/S2) | 7-day auto-close applied; start/restart pending (`OI-06`). **Closed** — `DL-35`. |
| `CF-03` | Closure confirmation | S3 §5.5: two-confirmation sequence unresolved — pending | S1 `BR-20`, `CON-11` `[C]`: **no** confirmation step | S3 says pending; S1 says decided | Confirmed client revision (S1) | "No confirmation" applied. Prior two-confirmation rule logged as superseded (`DL-03` → `DL-16`). |
| `CF-04` | Subscription buffer duration | S3 §5.2: buffer duration **not confirmed**; "do not invent" | S1 `BR-14`, `SUB-05` `[C]`; S2 §7.5: **1-day** buffer | S3 pending vs S1 confirmed | Confirmed client revision (S1) | 1-day applied for recurring renewals. Onboarding-fee buffer still pending (`OI-07`). |
| `CF-05` | New-registration alert channel | S3 §5.1: Deepak receives an **email** | S1 `REG-06`, `NOT-01` `[C]`: **in-software/browser**; email is ZIP-only (S1 §2.4) | Channel differs | Contradictory source information | In-software applied. **Closed** — `DL-35`. |
| `CF-06` | NMC rejection handling | S3 §5.1: doctor gets profile-rejection notification **and an email** with cause; account not stated as deleted | S1 `BR-18`, `REG-08` `[C]`: notify with reason, then **delete account**; `REG-09` `[P]`: delivery after deletion unresolved; email restricted | Email vs no email; deletion | Contradictory + pending | Deletion applied; channel remains `OI-05`. S3's email is a candidate answer to `OI-05`, not adopted. |
| `CF-07` | Doctor access to generated documents | S3 §5.7: prescriptions/test docs viewable by **patient and doctor for 90 days** | S1 `RET-02` `[C]`; S2 §8.2: **doctor 7 days** after closure; patient 90 days | Doctor period differs | Contradictory source information | Doctor 7 days applied. **Closed** — `DL-35`. |
| `CF-08` | Patient profile creation timing | S3 §5.3: profile created **after successful payment** | S1 `REF-03`: mobile number **creates/opens** profile on entry; `PAY-03`: verified payment "create/link" profile | Ambiguous point of creation | Contradictory/ambiguous | Documented as both; exact persistence point is `HOI-03`. |
| `CF-09` | Monthly ZIP scope | S3 §5.8: preceding month's **doctor-generated documents** | S1 `RET-08`, S2 §8.4: documents of preceding month's **closed consultations** | Selection key (document date vs closure date) | Clarification | S1 applied (closed-consultation basis). |
| `CF-10` | Under-18 media | S3 §5.10: on hold | S1 `BR-27`, `UPL-05` `[P]` | None — agree | Pending client decision | `OI-02`. |
| `CF-11` | Bank-debit-without-confirmation | S3 §5.4: pending technical clarification | S1 `PAY-05`: unclear status → Under verification + manual look-over | S1 covers the general case; S3 asks about the specific case | Pending technical decision | `HOI-01`. |
| `CF-12` | Onboarding fee schedule vs day-45 reminders | S2 §7.1: reminders from **day 45** after trial start (earlier doc) | S1 `SUB-02` `[C]`: reminders **before** fee due on day 30 after trial end (≈ day 60); `SUB-10` `[P]` | Reminder timing unconfirmed | Pending client decision | `OI-08`. |
| `CF-13` | Payment state names | S1 `BR-07`: Successful / Failed / Under verification (+ `Initiated` in §8.1) | S2 §3.3: adds `ABANDONED`, `CONFIRMED PAID`, `CONFIRMED FAILED` | Naming/granularity | Documentation gap | Canonical set = S1 §8.1. "Abandoned" treated as a cause of `Failed` (S2 §3.3 says it follows the failed branch). |
| `CF-14` | Doctor account state "Trial → Active" | S1 §8.3: trigger "onboarding fee paid and plan selected" | S1 `SUB-08` `[P]`: activation date pending | Model implies a rule that is pending | Internal ambiguity | Transition drawn; trigger timing marked pending. |
| `CF-15` | "Doctor code" vs "passcode" | S1 `REF-02`: doctor code | S2 §3.1: doctor code/passcode; S1 `NFR-05` `[R]`: original-brief passkey rule is predictable | Terminology + security | Documentation gap / recommendation | Term "doctor code" used. Passkey rule not adopted (`OI-10`). |
| `CF-16` | Compliance | Brief §15: do not claim compliance without evidence | S1 `NFR-06` `[C]`: **align with** DPDP Act 2023 and Telemedicine Practice Guidelines 2020 | None — S1 states a requirement, not achieved compliance | Confirmed requirement | Recorded as a requirement; **compliance not verified**. |

## 5. Missing requirements (not specified in the available sources)

- Patient authentication after the referral link (`REF-07` / `OI-10`).
- Doctor password-reset mechanism details (`REG-10` says only "available").
- Payment timeout, retry limit, refund/cancellation policy, reconciliation frequency (S2 §3.7).
- Allowed file formats, size and count limits, malware scanning (`UPL-06`).
- Gateway status-code → UI-state mapping (`PAY-09`).
- Doctor-payment gateway (`SUB-09`).
- Department list, WhatsApp message wording (`OI-16`).
- Availability, RPO/RTO, backup frequency (`NFR-12`).
- Monthly ZIP execution time and timezone; ZIP retry policy (only recommended in `NFR-10`).
- What "used the application in the preceding month" means for ZIP eligibility (`HOI-04`).
- Session handling, token handling, rate limiting.
- Hard-pause messaging distinct from buffer messaging (`OI-09`).
- Whether a doctor can see the patient's mobile number or other identity data.

## 6. Pending client decisions (consolidated)

The SRS items `OI-01`…`OI-16` are carried unchanged. Handbook-added items use `HOI-`:

| ID | Item | Origin |
|---|---|---|
| `HOI-01` | Handling when a bank debit occurs but no gateway confirmation is received | Brief §5.4, §17 |
| `HOI-02` | Re-confirmation of conflicts `CF-01`–`CF-05`, `CF-07` — **resolved 26 Nov 2026** (`DL-35`) | This analysis |
| `HOI-03` | Exact point at which a patient profile is persisted (entry vs verified payment) | `CF-08` |
| `HOI-04` | Definition of "used the application" for monthly ZIP eligibility | `RET-10` |
| `HOI-05` | Number of payment attempts per consultation and how a retry relates to the original consultation record | `BR-09`, `BR-10` |
| `HOI-06` | Ordering of person selection and symptom submission relative to payment (S2 Flow 03 places them after activation; S1 `CON-01/02` lists them before activation) | `CON-01`, `CON-02` |
| `HOI-07` | Language in which patient-entered free text (problem, symptoms) is shown to the English-only doctor | `LANG-01`, `LANG-02` |
| `HOI-08` | Delivery channel for doctor password reset, given email is reserved for the monthly ZIP | `REG-10` |

Full register: [Known Gaps and Pending Decisions](../32_known_gaps_and_pending_decisions.md).

## 7. Implementation gaps

Because there is no code, **all 136 requirements are implementation gaps**. Nothing is reported as implemented.

## 8. Important technical observations

1. **Payment correctness is the highest-risk area.** `BR-06`, `BR-10`, `PAY-02`, `PAY-07` together demand server-side verification and idempotency. The status-code mapping is still pending.
2. **The NMC rejection path is unresolved by design.** The account is deleted, but the reason must reach the doctor, and email is reserved. This blocks the end of the registration flow (`REG-09`).
3. **Two timers drive consultation state:** the 7-day test window (start/restart pending) and the 7-day post-closure doctor window. A third, the 90-day patient window, has no start point. All three need a scheduler.
4. **Retention has four separate categories** (doctor access, patient document access, patient media access, ledger). Media deletion must never cascade to the ledger (`RET-06`).
5. **Email is a single-purpose channel.** Several brief rules (S3) assume email; S1 forbids it. This is the most frequent conflict cause.
6. **DCE is a separate subsystem** with unconfirmed scope (`OI-14`) and must run separately from the application layer (`NFR-13`).
