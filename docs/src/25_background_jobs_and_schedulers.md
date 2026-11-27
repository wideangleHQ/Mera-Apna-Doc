# Background Jobs and Schedulers

> **Summary.** The sources imply eight scheduled processes. Only the monthly ZIP has a stated schedule (the 2nd of each month). The others are timer-driven by business rules (7 days, 90 days, 1-day buffer) with no stated run frequency, time or timezone — those values must not be invented.

Implementation not verified. Execution times, timezone and run frequency are **not specified in the available source documents** unless stated.

## Job catalogue

| Job | Purpose | Trigger | Requirements |
|---|---|---|---|
| `JOB-01` | Test-window expiry → auto-close | 7 days after window start (start pending) | `CON-07`, `BR-19`, `NOT-07` |
| `JOB-02` | Post-closure doctor window → delete media, hide documents | Closure + 7 days | `RET-02`, `RET-03`, `RET-06` |
| `JOB-03` | Patient document window expiry | 90 days after start (start pending) | `RET-04`, `RET-05` |
| `JOB-04` | Monthly ZIP | 2nd of every month | `RET-07`–`RET-10`, `NOT-09` |
| `JOB-05` | Subscription state evaluator (renewal → buffer → hard pause) | Renewal deadline; buffer end (+1 day) | `SUB-05`–`SUB-07`, `BR-14` |
| `JOB-06` | Reminders: bank details, onboarding fee, renewal | Schedule not specified | `REG-04`, `SUB-02`, `NOT-08` |
| `JOB-07` | Payment reconciliation sweep | Not specified | `PAY-05` support — **`TR-03` recommendation** |
| `JOB-08` | DCE collection runs | Not specified | `DCE-01`–`DCE-04` (scope pending) |

## Job details

### JOB-01 — Test-window expiry

| Field | Value |
|---|---|
| Schedule | Evaluated against each consultation's 7-day window; run frequency not specified |
| Timezone | Not specified |
| Inputs | Consultations in `AWAITING_RESULTS` with window end ≤ now and no upload |
| Outputs | `CLOSED_AUTO`; `NOT-07`; audit entry |
| Eligibility | No results uploaded in window (partial upload semantics not specified) |
| Failure handling | Re-evaluate on next run |
| Idempotency | Only transition if still `AWAITING_RESULTS` |
| Logging | Closure is a sensitive action (`NFR-07`) |
| Pending | `OI-06` start/restart |

### JOB-02 — Post-closure retention

| Field | Value |
|---|---|
| Inputs | Consultations with closed date + 7 days ≤ now and media not yet deleted |
| Outputs | Media deleted; documents removed from doctor dashboard; audit entry |
| Must not | Delete ledger entries (`RET-06`); delete documents still needed for patient 90 days or the next ZIP |
| Idempotency | Deleting an already-deleted file is a no-op |
| Pending | Backup copies (`OI-04`) |

### JOB-03 — Patient document expiry

| Field | Value |
|---|---|
| Inputs | Doctor-generated documents whose 90-day patient window has ended |
| Outputs | Patient access ends |
| Pending | Start point (`OI-03`); whether files are physically deleted then |
| Note | Access must also be checked at request time, so this job is housekeeping, not the control |

### JOB-04 — Monthly ZIP

| Field | Value |
|---|---|
| Schedule | 2nd of every month (`RET-07`); **time not specified** |
| Timezone | Not specified |
| Inputs | Doctors; preceding-month activity; consultations closed in preceding month; documents; ledger |
| Outputs | One ZIP per eligible doctor; `MONTHLY_PACKAGE`; email to doctor and Deepak Sir |
| Eligibility | Doctor used the application in the preceding month (definition `HOI-04`) |
| Failure handling | Retry and log (`NFR-10` `[R]`); one doctor's failure isolated |
| Idempotency | Keyed by (doctor, month) — `TR-06` |
| Logging | Each package and send recorded |

Flow: [Monthly ZIP](19_monthly_zip_and_reporting.md).

### JOB-05 — Subscription state evaluator

| Field | Value |
|---|---|
| Inputs | Subscriptions with due dates and buffer ends |
| Outputs | `ACTIVE → BUFFER` at missed deadline; `BUFFER → HARD_PAUSED` after 1 day; availability flag |
| Pending | Activation date (`OI-01`); onboarding-fee buffer (`OI-07`); onboarding hard stop (`OI-08`) |
| Idempotency | Transition only from expected prior state |
| Note | Availability should also be computed at request time so a late job never lets a paused doctor accept consultations |

### JOB-06 — Reminders

Bank details until provided; onboarding fee before due (`SUB-02`); renewal (`NOT-08`). Cadence and count: not specified. Day-45 reminder: unconfirmed (`OI-08`). Must not send for anything else by email.

### JOB-07 — Payment reconciliation sweep

**Technical recommendation — requires review/approval (`TR-03`).** Periodically query the gateway for payments stuck in `INITIATED` or `UNDER_VERIFICATION` and resolve or surface them to the `OPS-02` queue. Thresholds are not specified.

### JOB-08 — DCE collection

Separate runtime (`NFR-13`); checkpoint/resume (`DCE-01`). Scope pending (`OI-14`).

## Cross-cutting scheduler rules

<div class="callout rec">

**Technical recommendation — requires review/approval (`TR-05`).**

1. Every job is idempotent and safe to re-run.
2. Time-based **access** rules are enforced at request time; jobs only clean up.
3. All timestamps stored in one reference timezone; display timezone separate. (Which timezone is "the 2nd" — not specified.)
4. Each job run logs start, end, items processed, failures.
5. Jobs never send email except `JOB-04`.

</div>
