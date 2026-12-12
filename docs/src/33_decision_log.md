# Decision Log

> **Summary.** Every product and documentation decision, oldest first. Decisions are never deleted: when one changes, the old entry stays and a new entry supersedes it. Dates are recorded only where a source gives one.

Status values: **Confirmed** · **Superseded** · **Pending** · **Unconfirmed** · **Not adopted** · **Assumption**.

## Earlier decisions (date not recorded)

These come from the documentation brief (S3) or from the "earlier document" S2 mentions. They are kept for history.

### DL-01 — Doctor approves patient requests

| Field | Value |
|---|---|
| Date | Date not recorded |
| Topic | Patient referral |
| Context | Patient referral request lands in doctor's approval list |
| Decision | Doctor approves; patient then gets a payment notification |
| Affected modules | Referral, payment |
| Affected requirements | `REF-04`, `BR-02` |
| Status | **Superseded** by `DL-10` (confirmed `DL-35`) |
| Source | S3 §5.3; conflict `CF-01` |

### DL-02 — Test-requested consultation stays open indefinitely

| Field | Value |
|---|---|
| Date | Date not recorded |
| Topic | Test requests |
| Decision | No time limit for result uploads |
| Affected requirements | `CON-05`, `CON-07`, `BR-19` |
| Status | **Superseded** by `DL-15` (confirmed `DL-35`) |
| Source | S3 §5.5; `CF-02` |

### DL-03 — Two-confirmation closure rule

| Field | Value |
|---|---|
| Date | Date not recorded |
| Topic | Consultation closure |
| Decision | Closure required two confirmations (previous design); continuation unconfirmed |
| Affected requirements | `CON-11`, `BR-20` |
| Status | **Superseded** by `DL-16` |
| Source | S3 §5.5; `CF-03` |

### DL-04 — Registration email to platform owner

| Field | Value |
|---|---|
| Date | Date not recorded |
| Decision | Deepak Rohella receives an email for each new doctor |
| Affected requirements | `REG-06`, `NOT-01` |
| Status | **Superseded** by `DL-13` (confirmed `DL-35`) |
| Source | S3 §5.1; `CF-05` |

### DL-05 — NMC rejection email

| Field | Value |
|---|---|
| Date | Date not recorded |
| Decision | Rejected doctor receives notification and an email with the cause |
| Affected requirements | `REG-08`, `REG-09`, `NOT-02` |
| Status | **Superseded** by `DL-13`/`DL-14`; email remains a candidate answer to `OI-05` |
| Source | S3 §5.1; `CF-06` |

### DL-06 — 90-day document access for doctor and patient

| Field | Value |
|---|---|
| Date | Date not recorded |
| Decision | Doctor-generated documents viewable by patient and doctor for 90 days |
| Affected requirements | `RET-02`, `RET-04` |
| Status | **Superseded** by `DL-19` (doctor 7 days; confirmed `DL-35`) |
| Source | S3 §5.7; `CF-07` |

### DL-07 — Day-45 reminders and onboarding hard stop

| Field | Value |
|---|---|
| Date | Date not recorded ("earlier document") |
| Decision | Trial-end reminders from day 45; hard stop if onboarding fee unpaid |
| Affected requirements | `SUB-02`, `SUB-10` |
| Status | **Unconfirmed** — `OI-08` |
| Source | S2 §7.1–7.2 |

## Client-confirmed decisions

### DL-08 — Data Collection and Directory Engine described (18 Nov 2026)

| Field | Value |
|---|---|
| Date | 18 November 2026 (Pre-Development Proposal v1.0) |
| Decision | DCE requirements recorded |
| Affected requirements | `DCE-01`–`DCE-06` |
| Status | **Pending** — scope confirmation `OI-14` |
| Source | S1 §4.11, §12 |

Entries `DL-09`–`DL-24` share: **Date** 25 November 2026 · **Source** S1 v1.0 and S2 v2.1 · **Status** Confirmed (unless noted).

| ID | Topic | Decision | Reason (from sources) | Affected modules | Requirements | Supersedes |
|---|---|---|---|---|---|---|
| `DL-09` | Patient entry | Patients never self-register; entry via referral link | Doctor-controlled intake | Referral | `BR-01`, `REF-*` | — |
| `DL-10` | Approval list | No approval list; paid consultation must be attended | Client revision in v2.1 | Referral, consultation | `BR-02`, `REF-04` | `DL-01` |
| `DL-11` | Consent | No patient/family consent step | Client revision | Referral, profile | `BR-03` | — |
| `DL-12` | Patient payment | ₹101 via Razorpay to owner; server-side verification; Under verification + look-over; no duplicates | Payment correctness | Payment | `BR-04`, `BR-06`–`BR-10`, `PAY-*` | — |
| `DL-13` | Channels | Email only for monthly ZIP; all else in-software/browser | Communication rule | Notifications | S1 §2.4, `NOT-*` | `DL-04`, `DL-05` (channel) |
| `DL-14` | NMC rejection | Notify specific reason, then delete account; delivery channel **pending** | — | Registration | `BR-18`, `REG-08`, `REG-09` | `DL-05` |
| `DL-15` | Test window | 7-day upload window; auto-close with in-app notice | Client revision | Consultation | `BR-19`, `CON-05`, `CON-07` | `DL-02` |
| `DL-16` | Closure | No closure confirmation; doctor end / "No action needed – Close consult" / auto-close | Client revision | Consultation | `BR-20`, `CON-11` | `DL-03` |
| `DL-17` | Subscription | 30-day trial; ₹2,000 one-time; three plans; 1-day buffer then hard pause; existing consultations continue | — | Subscription | `BR-11`–`BR-15`, `SUB-*` | — |
| `DL-18` | Bank details | Missing bank details → reminders only | — | Registration | `BR-16`, `REG-04` | — |
| `DL-19` | Retention | Patient media ends at closure; doctor 7 days; patient documents 90 days; ledger kept | — | Retention | `BR-21`–`BR-23`, `RET-*` | `DL-06` |
| `DL-20` | Monthly ZIP | One ZIP per doctor on the 2nd; closed consultations of preceding month; ledger; doctor + Deepak Sir; inactive → nothing | — | ZIP | `BR-24`, `RET-07`–`RET-10` | — |
| `DL-21` | Language | Patient-side only; doctors write English; bilingual prescription | — | Multilingual | `BR-25`, `LANG-*` | — |
| `DL-22` | Uploads | Approved formats; video disabled; per-file rejection; flagged → patient confirms; no manual review | — | Uploads | `BR-26`, `UPL-01`–`UPL-04` | — |
| `DL-23` | Under-18 media | On hold | Decision deferred | Uploads | `BR-27`, `UPL-05` | — · **Status: Pending** |
| `DL-24` | Doctor login | Mobile number + password; reset available | — | Auth | `REG-10` | — |

## Engineering decisions (26 Nov 2026, this handbook)

| ID | Decision | Reason | Status |
|---|---|---|---|
| `DL-25` | Where S1/S2 (dated 25 Nov 2026) conflict with the undated brief, S1/S2 govern; each conflict is registered and flagged for re-confirmation | Brief instruction: use the latest explicitly confirmed decision; S2 states it incorporates the latest confirmed revisions | Confirmed (documentation) |
| `DL-26` | S1 requirement IDs are canonical; new prefixes only for handbook items | Preserve traceability to the client's review document | Confirmed (documentation) |
| `DL-27` | S1 §8 state names are canonical; S2 §14 names are descriptive sub-stages | S1 is the requirements authority; avoid inventing states | Confirmed (documentation) |
| `DL-28` | Technology stack left blank | Project owner instruction | Confirmed (documentation) |

## Project-owner confirmations

### DL-35 — SRS v1.0 and Flow v2.1 are current

| Field | Value |
|---|---|
| Date | 26 November 2026 |
| Topic | Source precedence |
| Context | Brief §5 rules conflicted with S1/S2 on approval list, test-result window, closure confirmation, buffer duration, registration-alert channel and doctor document window (`CF-01`–`CF-05`, `CF-07`) |
| Decision | S1 v1.0 and S2 v2.1 (25 Nov 2026) are the current requirements; the conflicting brief rules are superseded |
| Reason | Project owner confirmation |
| Affected modules | Referral, consultation, tests, subscription, notifications, retention |
| Affected requirements | `BR-02`, `BR-14`, `BR-19`, `BR-20`, `REF-04`, `REG-06`, `NOT-01`, `RET-02` |
| Status | Confirmed — closes `HOI-02`; confirms `DL-10`, `DL-13`, `DL-15`, `DL-16`, `DL-17`, `DL-19`, `DL-25` |
| Source | Project owner, in the documentation session |

Unaffected and still open: `OI-05` (NMC rejection channel; `CF-06`), `OI-07` (onboarding-fee buffer), `HOI-03` (profile persistence point; `CF-08`).

## Project-owner decisions (12 December 2026)

| ID | Decision | Supersedes |
|---|---|---|
| `DL-36` | No doctor approval. Terms must be accepted before payment (placeholder text for now) | `BR-03` for the patient |
| `DL-37` | Details, medical information and uploads come before payment; payment is last | `HOI-06` |
| `DL-38` | Entry by a personal invitation per patient; passcode filled from the link and hidden; patient types only the mobile number | General referral-link sign-in |

## Temporary assumptions

| ID | Assumption | Why | Revisit when |
|---|---|---|---|
| `DL-29` | S2's `ABANDONED` payment outcome is treated as `FAILED` | S2 §3.3 routes it down the failed branch; S1 has no separate state (`CF-13`) | `OI-12` mapping is designed |
| `DL-30` | ER diagram uses S1 §7 attribute names with no types; media lifecycle states are descriptive | No schema exists | Schema is designed |

## Rejected / not adopted alternatives

| ID | Alternative | Status | Reason | Source |
|---|---|---|---|---|
| `DL-31` | Original-brief patient passkey: first 3 letters of doctor's name + last 4 digits of doctor's mobile | **Not adopted** — under review in `OI-10` | Predictable; safeguards recommended | S1 `NFR-05` |
| `DL-32` | Automated NMC integration | **Excluded** unless client requests | Manual online verification chosen | S1 §10 |
| `DL-33` | WhatsApp notifications | **Excluded** | Manual sharing only | S1 §10 |
| `DL-34` | Video upload | **Excluded at this stage** | — | S1 §10 |
