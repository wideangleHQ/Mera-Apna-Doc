# Document Retention and Deletion

> **Summary.** Four retention categories run separately from the moment a consultation closes. The patient loses access to uploaded media at once. The doctor keeps media and generated documents for 7 days, after which media is deleted and documents leave the dashboard. The patient keeps doctor-generated PDFs for 90 days (start point pending). The ledger entry is kept regardless.

**Requirements:** `RET-01`–`RET-06`, `RET-11`, `BR-21`, `BR-22`, `BR-23` · **Sources:** S1 §4.10 (pp. 10–11), S2 F06 (p. 9), S2 F04 §5.3 (p. 6) · **Implementation not verified.**

<div class="callout conflict">

**`CF-07`.** The brief says *both* patient and doctor can access doctor-generated documents for 90 days. S1 `RET-02` and S2 F06 (25 Nov 2026) give the **doctor 7 days** and the **patient 90 days**. S1 is applied. Resolved 26 Nov 2026: project owner confirmed the SRS is current (`DL-35`).

</div>

## Module purpose

Keep data only as long as each party needs it, while preserving the financial record.

## Actors

Scheduler · Patient · Doctor · Monthly ZIP job.

## Preconditions

Consultation closed by any path.

## Retention flow

```mermaid
{{#include diagrams/document_retention.mmd}}
```

## Retention matrix

| Category | Patient | Doctor | After the window | Status |
|---|---|---|---|---|
| Patient-uploaded media | **Ends at closure** (`RET-01`) | 7 days after closure (`RET-02`) | **Deleted** (`RET-03`) | `[C]` |
| Doctor-generated documents (prescriptions, test documents) | 90 days (`RET-04`) — start pending (`RET-05`) | 7 days after closure (`RET-02`) | Leave doctor dashboard; still used for monthly ZIP; patient access ends at day 90 | `[C]` / `[P]` |
| Ledger (consultation ID + basic payment details) | — | — | **Retained** (`RET-06`) | `[C]` |
| Backup / audit copies | — | — | Policy pending (`RET-11`) | `[P]` |

<div class="callout note">

"Documents leave the doctor dashboard" ≠ "documents are deleted everywhere". S2 §8.3 is explicit: documents stay available for the patient's 90 days and for the monthly ZIP. The documents' own final deletion date is therefore **not specified** — presumably after both the patient window and the next ZIP run. Pending client confirmation.

</div>

### Media lifecycle

Descriptive states (not persisted enums — `DL-30`):

```mermaid
{{#include diagrams/media_retention_state.mmd}}
```

## Main workflow

1. Consultation closes.
2. Patient access to own uploaded media ends immediately (`RET-01`).
3. Doctor retains access to media and documents (`RET-02`).
4. On day 7 after closure the scheduler deletes media (`RET-03`) and removes documents from the doctor's dashboard.
5. Patient continues to view/forward/download doctor-generated PDFs until day 90 (`RET-04`).
6. Ledger entry remains (`RET-06`).
7. The monthly ZIP on the 2nd of the following month includes the documents (`RET-08`).

**Unpaid consultations.** Documents removed or replaced by the patient before payment are marked for deletion and purged. Uploads of a consultation that is never paid are **not** deleted automatically; the retention period is not decided.

## Business rules

`BR-21`, `BR-22`, `BR-23`. The 90-day rule covers **only** doctor-generated documents; it never re-opens patient media (S1 §4.10 "Scope precision").

## Inputs

Closure timestamp (`CONSULTATION.closed_date`); scheduler clock.

## Outputs

Deleted media; access-control decisions; audit entries (deletion is a sensitive action, `NFR-07`).

## Notifications

None specified (no warning before deletion).

## Error handling

| Case | Handling |
|---|---|
| Deletion job fails part-way | Re-run deletes remaining files; idempotent (`TR-05`) |
| Access requested after expiry | Refused at the server, not just hidden (`TR-07`) |
| ZIP needs a document after doctor window | Documents remain until ZIP (`RET-08`) |

## Data entities

`SUBMISSION_AND_FILES`, `PRESCRIPTION`, `TEST_REQUEST`, `LEDGER_ENTRY`, `CONSULTATION.closed_date`, `AUDIT_LOG`.

## API interactions

`OP-19`, `OP-26` (access-time checks); `JOB-02` post-closure retention; `JOB-03` patient document expiry.

## Permissions

Enforced by time + ownership; see [Roles](05_user_roles_and_permissions.md#permission-matrix).

## Open questions

| ID | Question |
|---|---|
| `OI-03` / `RET-05` | When does the patient's 90 days start — closure, prescription delivery, or something else? |
| `OI-04` / `RET-11` | How long do backups and audit logs keep deleted media? |
| — | When are doctor-generated documents finally deleted from storage? |
| — | Exact "day 7" boundary — 7×24 h or calendar day; timezone. |

## Related diagrams

[`document_retention`](diagrams/document_retention.mmd) · [`media_retention_state`](diagrams/media_retention_state.mmd)
