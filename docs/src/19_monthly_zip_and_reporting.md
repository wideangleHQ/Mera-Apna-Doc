# Monthly ZIP and Reporting

> **Summary.** On the 2nd of every month, for each doctor who used the app in the preceding month, the system builds **one ZIP for that doctor alone** containing the doctor-generated documents of consultations closed in the preceding month plus the consultation/payment ledger, and emails it to the doctor and Deepak Sir. Doctors with no activity get nothing — no ZIP, no email, no reminder. This is the only email the system sends.

**Requirements:** `RET-07`–`RET-10`, `BR-24`, `NOT-09`, `NFR-10` · **Sources:** S1 §4.10 (pp. 10–11), S2 F06 (p. 9) · **Implementation not verified.**

## Module purpose

Give each doctor (and the platform owner) a monthly archive of the doctor's clinical output and its payment trail, before documents age out.

## Actors

Scheduler · Monthly ZIP job · Email service · Doctor · Deepak Sir.

## Preconditions

It is the 2nd of the month. Execution time and timezone: **not specified**.

## Main workflow

```mermaid
{{#include diagrams/monthly_zip_process.mmd}}
```

1. Scheduler triggers the job on the 2nd.
2. For **each doctor independently**:
   1. Did the doctor use the application in the preceding month? (Definition pending — `HOI-04`.)
   2. **No** → skip: no ZIP, no email, no reminder (`RET-10`).
   3. **Yes** → collect doctor-generated documents for this doctor's consultations **closed** in the preceding month (`RET-08`).
   4. Add the consultation/payment ledger (`RET-08`).
   5. Create one ZIP containing only this doctor's data (`RET-07`).
   6. Email it to the doctor and to Deepak Sir (`RET-09`).
3. A failure for one doctor must not stop the others (independence is implied by "one ZIP per doctor"; retry is `NFR-10` `[R]`).

### Sequence

```mermaid
{{#include diagrams/monthly_zip_sequence.mmd}}
```

<div class="callout conflict">

**`CF-09` — selection key.** The brief says "the preceding month's doctor-generated documents". S1 `RET-08` says documents of the preceding month's **closed consultations**. They differ when a prescription is written in one month and the consultation closes in the next. S1 is applied: selection is by **closure date**.

</div>

## Timing check against retention

A consultation closed on the 1st of month M is past the doctor's 7-day window by the time the ZIP runs on the 2nd of month M+1. Documents must therefore remain in storage after leaving the doctor's dashboard (S1 §4.10 design note; S2 §8.2 A). The patient's 90-day window (start pending) still covers that date.

## ZIP contents

| Content | Included | Source |
|---|---|---|
| Doctor-generated documents (prescriptions, test documents) for consultations closed in month M | Yes | `RET-08` |
| Consultation/payment ledger for those consultations | Yes | `RET-08` |
| Patient-uploaded media | **No** — not listed; usually already deleted | `RET-03` |
| Other doctors' data | **Never** | `RET-07` |
| Folder structure, file naming, ledger format | Not specified | — |

## Business rules

`BR-24`. One ZIP per doctor; closed consultations only; preceding month; 2nd of month; doctor + Deepak Sir; inactivity → nothing.

## Inputs

Doctor list; activity data; closed consultations; documents; ledger.

## Outputs

ZIP file per eligible doctor; `MONTHLY_PACKAGE` record (doctor ID, month, file reference, emailed time — S1 §7); two emails.

## Notifications

`NOT-09` — email to doctor and Deepak Sir. **The only email in the system.**

## Error handling

| Case | Handling | Status | Ref |
|---|---|---|---|
| Doctor inactive | Skip silently | `[C]` | `EC-26` |
| ZIP generation fails | Retry and log | `[R]` `NFR-10` | `EC-27` |
| Email delivery fails | Retry and log | `[R]` `NFR-10` | `EC-28` |
| Job re-run for the same month | Must not send duplicates | Technical recommendation (`TR-06`) | `EC-29` |
| ZIP too large for email | Not specified | — | — |

<div class="callout rec">

**Technical recommendation — requires review/approval (`TR-06`).** Key each run by *(doctor, month)*. Record the `MONTHLY_PACKAGE` before sending and the emailed time after; a re-run skips doctors whose package for that month is already emailed. Health data in an email attachment needs a security decision (encryption/password-protection) — `RK-07`.

</div>

## Data entities

`MONTHLY_PACKAGE`, `LEDGER_ENTRY`, `PRESCRIPTION`, `TEST_REQUEST`, `CONSULTATION`.

## API interactions

`JOB-04` monthly ZIP. No user-facing API.

## Permissions

System only. Recipients: the doctor (own ZIP) and Deepak Sir (all ZIPs, one per doctor).

## Open questions

- `HOI-04` — what counts as "used the application"? (Login? Any consultation activity? Any closed consultation?)
- Time of day and timezone of the run.
- ZIP security (encryption, size limit).
- How long ZIPs are kept in storage — not specified.

## Related diagrams

[`monthly_zip_process`](diagrams/monthly_zip_process.mmd) · [`monthly_zip_sequence`](diagrams/monthly_zip_sequence.mmd)
