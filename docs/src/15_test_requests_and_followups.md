# Test Requests and Follow-ups

> **Summary.** A doctor can request tests with or without a prescription. The patient is notified and the consultation **stays open until the patient uploads the results**. There is no automatic timeout. If results arrive, the doctor reviews them and may ask for more tests in the same consultation.

**Requirements:** `CON-05`, `CON-06`, `CON-07`, `CON-13`, `BR-19`, `NOT-05`, `NOT-07` · **Sources:** S1 §4.5 (pp. 8–9), S2 F03 Part 1 (p. 4) · **Implementation not verified.**

<div class="callout conflict">

**`CF-02`.** Resolved by the Phase 1 brief (Dec 2026): a test-requested consultation stays open *indefinitely*. This replaces the 7-day window of S1 `BR-19`/`CON-07`. The server keeps the old auto-close behind `TEST_RESULTS_TIMEOUT_ENABLED` (default `false`).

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

1. Doctor opens **New Test Order** (`/doctor/consultations/{id}/tests`), picks tests from the investigation catalogue or types a custom test, adds clinical notes and submits (`CON-04`). The screen shows the patient's name, age and gender. Catalogue tests and custom tests are marked differently; the same test cannot be added twice (checked on screen and on the server, ignoring case); an order holds 1 to 20 tests.
2. Consultation enters `AWAITING_RESULTS`.
3. Patient receives an in-software notification (`CON-05`, `NOT-05`).
4. No upload deadline starts.
5. Patient uploads results; each file passes upload validation.
6. Doctor reviews the results (`CON-06`).
7. More tests needed → doctor requests them in the **same consultation and file**; back to step 3.
8. No more tests → doctor prepares the final prescription.
9. **No upload** → the consultation stays open; nothing closes it automatically.

### Sequence

```mermaid
{{#include diagrams/test_request_sequence.mmd}}
```

## No upload deadline

| Question | Answer | Status |
|---|---|---|
| Duration | None: open until the patient uploads | Phase 1 decision |
| Starts at / restarts | Not applicable | `OI-06` / `CON-13` closed |
| Partial upload stops the clock? | Not specified | — |
| Timezone / day boundary | Not specified | — |
| What happens at expiry | Auto-close + in-app notice | `[C]` |

S1 §7 lists "7-day window dates" on `CONSULTATION` and "requested date, due date" on `TEST_REQUEST`, so the model can store either interpretation.

## Business rules

- Additional tests stay in the same consultation/file (`CON-06`).
- Only the consulting doctor can order tests, and only while the consultation is open (another doctor gets 404).
- A test order never closes or completes a consultation; it moves `ACTIVE` to `AWAITING_RESULTS` and leaves it there.
- Catalogue tests take the catalogue's name on the server; a custom name is stored as typed and marked custom.
- Optional auto-close (`TEST_RESULTS_TIMEOUT_ENABLED`, off by default) is a closure: retention starts (see [18](18_document_retention_and_deletion.md)).

## Inputs

Requested tests: a list of 1–20 items, each a catalogue test (`catalogItemId`) or a custom name (up to 200 characters, optional note), plus optional instructions (up to 1,000 characters); result files.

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

`OP-20` request tests (`POST /doctors/me/consultations/{id}/test-requests`) · `OP-20a` search the catalogue (`GET /doctors/me/consultations/test-catalog?q=`, at most 20 results) · `OP-16` upload results · `JOB-01` window expiry (off by default).

## Permissions

Doctor: request tests on own consultations. Patient: upload results to own consultations while `AWAITING_RESULTS`.

## Open questions

`OI-06` (start/restart). Reminder before expiry — not specified. Can the doctor extend the window? Not specified.

## Related diagrams

[`test_request_loop`](diagrams/test_request_loop.mmd) · [`test_request_sequence`](diagrams/test_request_sequence.mmd)
