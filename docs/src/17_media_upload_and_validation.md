# Media Upload and Validation

> **Summary.** Patients upload documents and images; video is disabled. Each file is checked on its own: is it a video, is its format approved, does the automated check flag it as pornographic. A flagged adult clinical image can still be accepted if the patient confirms medical relevance — no human reviews it. Only the bad file is rejected; the rest continue. Handling of images of people under 18 is on hold.

**Requirements:** `UPL-01`–`UPL-06`, `BR-26`, `BR-27` · **Sources:** S1 §4.8 (pp. 8–9), S2 F09 (p. 12) · **Implementation not verified.**

## Module purpose

Accept the evidence a doctor needs while keeping clearly inappropriate content off the platform.

## Actors

Patient · Content-check service (provider pending) · Upload validation component.

## Preconditions

An unpaid consultation being filled in, an active consultation, or one awaiting results.

## Main workflow — per file

```mermaid
{{#include diagrams/media_validation.mmd}}
```

1. Patient uploads one or more files.
2. **For each file independently** (`UPL-04`):
   1. Video? → reject this file (`UPL-01`).
   2. Approved document/image format? No → reject this file (`UPL-01`).
   3. Automated pornographic-content check (`UPL-02`).
   4. Not flagged → accept.
   5. Flagged → ask the patient to confirm medical relevance (`UPL-03`).
      - Confirmed → accept, **no manual review**.
      - Not confirmed → reject this file only.
3. All other valid files continue.

## Business rules

- `BR-26` — approved formats only; reject individually.
- Adult clinical images of private body parts can be legitimate and may be accepted on patient confirmation.
- No manual review in this path. (Contrast: payments *do* have manual look-over — S1 §15 item 14.)

## Inputs

Files; patient's relevance confirmation.

## Outputs

Per-file result (file type, check result, upload date — S1 §7 `SUBMISSION_AND_FILES`); stored accepted files; rejected-file messages.

## Notifications

None specified beyond in-flow messages.

## Error handling

| Case | Handling | Ref |
|---|---|---|
| Unapproved format | Reject that file | `EC-17` |
| One bad file in a batch | Others accepted | `EC-18` |
| Flagged clinical image | Patient confirmation prompt | `EC-19` |
| Content-check service unavailable | Not specified | `EC-31` |
| Oversized file | Limit not specified (`OI-13`) | — |

## Unspecified details

From S1 §4.8 and S2 §11.5 — **not** to be filled with defaults:

| Item | Status |
|---|---|
| Allowed extensions / MIME types | `OI-13` |
| Maximum file size | `OI-13` |
| Maximum file count | Not specified |
| Image resolution limits | Not specified |
| Content-check provider | `OI-13` |
| Malware scanning | Not specified |
| File naming rules | Not specified |
| Upload retry behaviour | Not specified |

## Under-18 media

<div class="callout pending">

**ON HOLD — `BR-27`, `UPL-05`, `OI-02`.** No detection, escalation or enforcement logic is defined. Do not build age detection, parental consent, moderation escalation, account suspension or manual review. Pending client decision.

</div>

## Data entities

`SUBMISSION_AND_FILES` (uploaded files, file type, check result, upload date).

## API interactions

`OP-16` upload file · `OP-17` confirm medical relevance.

## Permissions

Patient uploads to own consultations only. Whether the doctor can upload is not specified.

## Open questions

`OI-02`, `OI-13`; malware scanning; whether the patient's confirmation is stored for audit (recommended under `NFR-07` scope — **technical recommendation**).

## Related diagrams

[`media_validation`](diagrams/media_validation.mmd) · [`media_retention_state`](diagrams/media_retention_state.mmd)
