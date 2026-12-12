# Consultation Lifecycle

> **Summary.** A consultation is created unpaid when the patient starts one, collects the details and documents, activates on verified payment, and then moves between review, test requests and prescription until it closes. It closes in exactly one of three ways: the doctor ends it, the doctor chooses "No action needed – Close consult", or (only if the optional timeout is switched on) it auto-closes after a test request with no upload. By default a consultation waiting for test results stays open until the patient uploads them. A paid consultation can never be rejected or cancelled. There is no closure confirmation.

**Requirements:** `CON-01`–`CON-13`, `BR-02`, `BR-19`, `BR-20` · **Sources:** S1 §4.5 (pp. 8–9), S1 §8.2 (p. 15), S2 F03 (pp. 4–5) · **Implementation not verified.**

<div class="callout conflict">

Two brief rules are superseded by S1/S2 (25 Nov 2026):

- **`CF-02`** — resolved: a consultation waiting for test results stays open **indefinitely**; there is no automatic timeout. The server's 7-day auto-close is off by default (`TEST_RESULTS_TIMEOUT_ENABLED=false`). It replaces S1 `BR-19`.
- **`CF-03`** — brief: final closure-confirmation sequence pending. S1 `BR-20`: **no confirmation step**.

The S1 rules are applied. Resolved 26 Nov 2026: project owner confirmed the SRS is current (`DL-35`). See [Decision Log](33_decision_log.md) `DL-02`→`DL-15`, `DL-03`→`DL-16`.

</div>

## Module purpose

Carry one paid medical question from submission to a delivered prescription (or a justified no-action close), keeping every consultation isolated.

## Actors

Patient · Doctor · Scheduler (auto-close) · Notification service · Document generation.

## Preconditions

Verified payment (`BR-06`). Person selection and submission happen **before** payment (`DL-37`, resolves `HOI-06`).

## State machine

S1 §8.2 state names.

```mermaid
{{#include diagrams/consultation_lifecycle.mmd}}
```

| State | Meaning | Who can act |
|---|---|---|
| `NOT_ACTIVATED` | Started, not yet paid: the pending onboarding record; hidden from the doctor | Patient (details, submission, documents, consent, pay) |
| `ACTIVE` | Paid; doctor reviewing or prescribing | Doctor, patient (submit) |
| `AWAITING_RESULTS` | Tests requested; 7-day window running | Patient (upload), scheduler |
| `CLOSED_DOCTOR` | Doctor ended it | — |
| `CLOSED_NO_ACTION` | Doctor chose "No action needed – Close consult" | — |
| `CLOSED_AUTO` | Only when the optional timeout is enabled; off by default | — |

<div class="callout note">

S2 §14.1 uses more granular, descriptive stages (`DOCTOR_REVIEW`, `TESTS_REQUESTED`, `PRESCRIPTION_DELIVERED`…). They are sub-steps of `ACTIVE` / `AWAITING_RESULTS`, not extra persisted states (`DL-27`). Whether the doctor can close while `AWAITING_RESULTS` is not specified.

</div>

## Main workflow

```mermaid
{{#include diagrams/consultation_flow.mmd}}
```

1. Patient selects or adds the person the consultation is for (`CON-01`).
2. Patient submits details, problem, symptoms and supporting files and accepts the terms; each file passes [upload validation](17_media_upload_and_validation.md) (`CON-02`).
3. After verified payment the consultation appears on the doctor's dashboard as active — no approval (`CON-03`).
4. Doctor reviews and chooses (`CON-04`):
   - **tests** (with or without a prescription) → [test-request loop](15_test_requests_and_followups.md);
   - **prescription only**;
   - **no action needed** → close.
5. Doctor writes the prescription, advice and follow-up; may edit in the same file (`CON-08`).
6. Doctor sends the prescription; patient gets English + selected language and an in-software notification (`CON-09`, `NOT-06`).
7. Doctor ends the consultation — one action, no confirmation (`CON-11`).
8. Closure triggers [retention](18_document_retention_and_deletion.md).

### Creation and activation sequence

```mermaid
{{#include diagrams/consultation_creation_sequence.mmd}}
```

## Closure paths

| Path | Trigger | Confirmation | Patient notified | State |
|---|---|---|---|---|
| Doctor ends | "End Consultation" | None | Not specified | `CLOSED_DOCTOR` |
| No action needed | "No action needed – Close consult" | None | Not specified | `CLOSED_NO_ACTION` |
| Auto-close | Off by default; no timeout while awaiting results | — | — | `CLOSED_AUTO` (only if enabled) |

Every closure is a sensitive action and is audited (`NFR-07`).

## Alternate workflows

| Case | Behaviour |
|---|---|
| Tests + prescription together | Prescription sent; consultation still waits for results |
| Additional tests after results | Same consultation and file (`CON-06`); window restart pending (`CON-13`) |
| Doctor handles many consultations | Each independent (`CON-12`) |

## Business rules

- `BR-02` — doctor must attend; no reject/cancel after payment.
- `BR-19` — superseded: no upload deadline by default.
- `BR-20` — no closure confirmation; three closure paths.
- Each consultation has its own ID, record and status (S2 `BR-CON-003`).

## Inputs

Person selection; problem; symptoms; files; doctor's decisions, prescription, advice, follow-up.

## Outputs

Consultation record (unique ID, doctor, patient, family member, status, closure reason, created/closed dates, 7-day window dates — S1 §7); prescriptions; test requests; notifications.

## Notifications

`NOT-03` activated → doctor · `NOT-05` test requested → patient · `NOT-06` prescription → patient · `NOT-07` auto-close → patient.

## Error handling

See [Edge Cases](26_error_handling_and_edge_cases.md) `EC-16`, `EC-20`, `EC-32`, `EC-33`.

## Data entities

`CONSULTATION`, `SUBMISSION_AND_FILES`, `TEST_REQUEST`, `PRESCRIPTION`, `NOTIFICATION`, `AUDIT_LOG`.

## API interactions

`OP-10`, `OP-15`, `OP-16`, `OP-18`–`OP-23`; `JOB-01` test-window expiry.

## Permissions

Doctor: all clinical actions on own consultations; closure. Patient: submit, upload, read. Nobody: reject/cancel after payment.

## Open questions

- `OI-06` / `CON-13` — 7-day window start and restart.
- Can a doctor close while `AWAITING_RESULTS`? Not specified.
- Is the patient notified on doctor-initiated closure? Not specified.
- Is there a response-time expectation for doctors? Not specified.

## Related diagrams

[`consultation_lifecycle`](diagrams/consultation_lifecycle.mmd) · [`consultation_flow`](diagrams/consultation_flow.mmd) · [`consultation_creation_sequence`](diagrams/consultation_creation_sequence.mmd) · [`test_request_loop`](diagrams/test_request_loop.mmd)
