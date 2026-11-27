# Test Requests and Follow-ups

> **Summary.** A doctor can request tests with or without a prescription. The patient is notified and has **7 days** to upload results. If results arrive, the doctor reviews them and may ask for more tests in the same consultation. If nothing arrives in 7 days, the consultation closes automatically and the patient is told in-app. When the 7 days start, and whether they restart for additional tests, is undecided.

**Requirements:** `CON-05`, `CON-06`, `CON-07`, `CON-13`, `BR-19`, `NOT-05`, `NOT-07` · **Sources:** S1 §4.5 (pp. 8–9), S2 F03 Part 1 (p. 4) · **Implementation not verified.**

<div class="callout conflict">

**`CF-02`.** The brief says a test-requested consultation stays open *indefinitely*. S1 `BR-19`/`CON-07` and S2 F03 (25 Nov 2026) confirm a **7-day** window with auto-close. The 7-day rule is applied. Resolved 26 Nov 2026: project owner confirmed the SRS is current (`DL-35`).

</div>

## Module purpose

Let the doctor gather diagnostic evidence inside the same paid consultation, without leaving consultations open forever.

## Actors

Doctor · Patient · Scheduler · Notification service.

## Preconditions

Consultation `ACTIVE`; doctor has reviewed the submission.

## Main workflow

```mermaid
{{#include diagrams/test_request_loop.mmd}}
```

1. Doctor requests tests, with or without a prescription (`CON-04`).
2. Consultation enters `AWAITING_RESULTS`.
3. Patient receives an in-software notification (`CON-05`, `NOT-05`).
4. A 7-day upload window opens (start point pending).
5. Patient uploads results; each file passes upload validation.
6. Doctor reviews the results (`CON-06`).
7. More tests needed → doctor requests them in the **same consultation and file**; back to step 3.
8. No more tests → doctor prepares the final prescription.
9. **No upload within 7 days** → consultation auto-closes (`CLOSED_AUTO`); patient notified in-app (`CON-07`, `NOT-07`).

### Sequence

```mermaid
{{#include diagrams/test_request_sequence.mmd}}
```

## The 7-day window

| Question | Answer | Status |
|---|---|---|
| Duration | 7 days | `[C]` `BR-19` |
| Starts at | Not specified — test-request time? notification time? | **Pending** `OI-06` / `CON-13` |
| Restarts on additional test request? | S2 diagram shows "restart: pending" | **Pending** `OI-06` / `CON-13` |
| Partial upload stops the clock? | Not specified | — |
| Timezone / day boundary | Not specified | — |
| What happens at expiry | Auto-close + in-app notice | `[C]` |

S1 §7 lists "7-day window dates" on `CONSULTATION` and "requested date, due date" on `TEST_REQUEST`, so the model can store either interpretation.

## Business rules

- Additional tests stay in the same consultation/file (`CON-06`).
- No separate closure confirmation for auto-close (`BR-20`).
- Auto-close is a closure: retention starts (see [18](18_document_retention_and_deletion.md)).

## Inputs

Requested tests (free text or list — not specified); result files.

## Outputs

`TEST_REQUEST` (consultation ID, requested tests, requested date, due date, result files); state changes; notifications.

## Notifications

`NOT-05` test requested → patient (in-software) · `NOT-07` auto-close → patient (in-app).

## Error handling

| Case | Handling | Ref |
|---|---|---|
| Patient uploads after auto-close | Consultation closed; upload refused; patient must start a new paid consultation (inferred from `PRO-06`) | `EC-32` |
| Additional tests requested on day 6 | Depends on restart rule | `EC-33`, `OI-06` |
| Result file rejected by validation | That file only; others proceed | `UPL-04` |
| Scheduler down at expiry | Expire on next run; idempotent | `TR-05` |

## Data entities

`TEST_REQUEST`, `CONSULTATION`, `SUBMISSION_AND_FILES`, `NOTIFICATION`.

## API interactions

`OP-20` request tests · `OP-16` upload results · `JOB-01` window expiry.

## Permissions

Doctor: request tests on own consultations. Patient: upload results to own consultations while `AWAITING_RESULTS`.

## Open questions

`OI-06` (start/restart). Reminder before expiry — not specified. Can the doctor extend the window? Not specified.

## Related diagrams

[`test_request_loop`](diagrams/test_request_loop.mmd) · [`test_request_sequence`](diagrams/test_request_sequence.mmd)
