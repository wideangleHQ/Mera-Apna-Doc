# Prescriptions and Clinical Documents

> **Summary.** Doctors write prescriptions, test details and advice in English. The patient receives a PDF in English and in their selected language, can view, download and share it, and can never edit it. Edits by the doctor stay in the same consultation file with version history. Doctor-generated documents follow their own retention rules — distinct from patient-uploaded media.

**Requirements:** `CON-08`, `CON-09`, `CON-10`, `LANG-02`, `LANG-03`, `RET-02`, `RET-04` · **Sources:** S1 §4.5, §4.7, §4.10; S2 F03 Part 2 (p. 5), F07 (p. 10) · **Implementation not verified.**

## Module purpose

Turn the doctor's clinical decision into a document the patient can understand and keep.

## Actors

Doctor (author) · Patient (reader) · Document generation · Patient-language output · Notification service.

## Preconditions

Consultation `ACTIVE`.

## What counts as a doctor-generated document

| Document | Doctor-generated? | Retention |
|---|---|---|
| Prescription (English) | Yes | Doctor 7 days after closure; patient 90 days |
| Prescription (patient language) | Yes (derived) | Same |
| Test request / test documents | Yes (S2 §8.2 B: "prescriptions and test documents") | Same |
| Advice and follow-up | Part of the prescription file | Same |
| Patient-uploaded files and test results | **No** — patient media | Patient: until closure; doctor: 7 days |

## Main workflow

```mermaid
{{#include diagrams/prescription_sequence.mmd}}
```

1. Doctor writes the prescription in English (`LANG-02`).
2. Doctor adds advice and follow-up instructions (`CON-08`).
3. Doctor reviews and edits in the same file; versions are kept (S1 §7 "version history").
4. Doctor sends it.
5. The system produces the patient-language version (method pending, `LANG-04`).
6. PDFs are generated and stored.
7. Patient is notified in-software (`NOT-06`).
8. Patient views, downloads or shares the PDF; cannot edit (`CON-10`).

## Alternate workflows

| Case | Behaviour |
|---|---|
| Prescription with tests | Sent while consultation still waits for results |
| Revised prescription after results | New version in the same file |
| No-action close | No prescription |

## Business rules

- Clinical content is English only (`LANG-02`).
- Patient receives both languages (`LANG-03`).
- Patient cannot edit (`CON-10`).

## Inputs

English prescription text, advice, follow-up; doctor signature and name (assumed on the PDF — **not specified**).

## Outputs

`PRESCRIPTION` (English text, patient-language text, advice, follow-up, version history — S1 §7); PDF files.

## Notifications

`NOT-06` prescription available → patient.

## Error handling

| Case | Handling | Status |
|---|---|---|
| Patient-language generation fails | Not specified — `EC-30` | Pending `OI-11` |
| PDF generation fails | Not specified | — |
| Patient tries to edit | Refused server-side | `[C]` |

## Data entities

`PRESCRIPTION`, `CONSULTATION`, file storage objects.

## API interactions

`OP-21` save/edit · `OP-22` send · `OP-26` patient download/share.

## Permissions

Doctor: create/edit own. Patient: read, download, share (90 days). Doctor read after closure: 7 days.

## Open questions

- PDF layout, mandatory fields (doctor name, registration number, signature), letterhead — not specified. The Telemedicine Practice Guidelines (`NFR-06`) may impose content; **requires legal review**.
- Does each edited version get re-sent and re-notified? Not specified.
- "Share" — native share sheet, link, or file? Not specified.

## Related diagrams

[`prescription_sequence`](diagrams/prescription_sequence.mmd) · [`multilingual_workflow`](diagrams/multilingual_workflow.mmd)
