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

**Letterhead.** There is one MeraApnaDoc prescription layout. Each doctor edits their own letterhead for it at `/doctor/account/letterhead` (**Profile → Create / Edit Prescription Letterhead**). There are no selectable templates.

### Editor

Three steps beside a live A4 portrait preview (below the editor on phones; **Preview** jumps to it). The preview uses a sample patient and medicine.

1. **Your Details**, in this order: Name, Specialization, Qualification, Position, Fellowship, Award, Registration Number, Email, Location, Contact Number 1, Contact Number 2, Signature Text. Qualification, Position, Fellowship and Award repeat (up to 10 each, 150 characters), with Add and Remove, and print in the order entered.
2. **Standard Text**: Advice, Investigations (one per line), Follow-up.
3. **Preview**: show or hide fields, doctor-details alignment, section spacing and dividers, logo position and size, signature placement, footer text. **Name and registration number are always printed.**

**Save** keeps a working copy. **Publish / Update** makes it the letterhead for new prescriptions. **Reset** returns to the last saved copy. Leaving with unsaved changes asks first. A new letterhead starts from the [profile](07_doctor_registration.md); later profile edits do not change a saved letterhead. With nothing published, prescriptions print the profile details.

The letterhead name and registration number are editable and can differ from the NMC-verified values, which stay unchanged on the profile. *Whether this should be restricted is pending confirmation.*

### Standard text

A new prescription (no draft, nothing issued) starts with the published Advice, Investigations and Follow-up. The doctor changes them per patient. Changing the defaults never changes a saved or issued prescription, and editing a prescription never changes the defaults.

### A4 placement

| Order | Block | Content |
|---|---|---|
| 1 | Identity | Name (largest), specialization, qualifications, positions, fellowships, awards, registration number; logo at the side |
| 2 | Contact | Email, location, contact numbers |
| 3 | Patient | Patient name, age, sex, patient ID, consultation date, consultation ID. From the records; the letterhead cannot change them; missing values are left out |
| 4 | Clinical impression | Always shown, with writing space |
| 5 | Rx | Numbered medicines: name, strength, dosage, frequency, timing, route, duration, instructions |
| 6 | Advice, Investigations, Follow-up | Consultation's own text |
| 7 | Signature | Signature image, signature text, name, first position, registration number; bottom right by default |
| 8 | Footer | Optional doctor text, MeraApnaDoc branding, issue record, page number |

Patient ID is `PT-` plus the first eight characters of the patient's internal identifier. Long prescriptions continue on further pages, each identifying doctor, patient and consultation.

### Snapshot and limits

The published letterhead is copied into the version's header when it is issued, with the patient ID and consultation date. Issued versions and their PDFs never change. The server PDF is the authoritative copy: English, Latin characters only, signature text in Times Italic (the on-screen preview uses a device cursive font), footer text limited to two lines. Age and sex are those entered for the consultation before payment (self or family); consultations created before 12 Dec 2026 have none, so they are omitted. Saves are audited without values; only the signed-in doctor can read or change their letterhead.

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

- PDF layout, mandatory fields (doctor name, registration number, signature) — not specified (the app uses the layout above). The Telemedicine Practice Guidelines (`NFR-06`) may impose content; **requires legal review**.
- Does each edited version get re-sent and re-notified? Not specified.
- "Share" — native share sheet, link, or file? Not specified.

## Related diagrams

[`prescription_sequence`](diagrams/prescription_sequence.mmd) · [`multilingual_workflow`](diagrams/multilingual_workflow.mmd)
