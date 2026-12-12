# Multilingual System

> **Summary.** Language is a patient-side concern. The patient picks a language and sees patient screens in it. Doctors work and write only in English. The patient receives the prescription in both English and their selected language. How the second language is produced is not decided.

**Requirements:** `LANG-01`–`LANG-04`, `BR-25`, `REF-06`, `NFR-11` · **Sources:** S1 §4.7 (pp. 8–9), S2 F08 (p. 11) · **Implementation not verified.**

## Module purpose

Make the patient experience understandable in the patient's own language without asking doctors to write in it.

## Actors

Patient · Doctor · Patient-language output component (method pending).

## Preconditions

None for language selection. A sent prescription for bilingual output.

## Main workflow

```mermaid
{{#include diagrams/multilingual_workflow.mmd}}
```

1. Doctor creates the invitation; the message is in English (`REF-06` extra languages have no screen).
2. Patient opens the link and fills in the details.
3. Patient chooses a preferred language in the consent step, before the first payment (`LANG-01`). The doctor's language never sets it. After the first paid consultation it is locked, and the server refuses a change (`LANGUAGE_LOCKED`). Prescriptions already issued keep their snapshot.
4. Patient screens appear in that language.
5. Patient submits problem and symptoms.
6. Doctor reviews in English.
7. Doctor writes prescription, test details and advice in English (`LANG-02`).
8. Patient receives the prescription in English and the selected language (`LANG-03`).

## Language responsibility matrix

| Surface | Language |
|---|---|
| Referral invitation message | English + doctor-selected languages |
| Patient screens | Patient's selected language |
| Doctor screens | English |
| Doctor clinical writing | English |
| Prescription delivered to patient | English **and** selected language |
| Notifications to patient | Not specified (presumably selected language) |
| Monthly ZIP contents | Not specified |

## Business rules

`BR-25`: selected language shown on patient side only; doctors write English; patient gets both.

## Inputs / outputs

Input: language choice (stored as `PATIENT.preferred_language`). Output: localised patient UI; `PRESCRIPTION.patient_language_text`.

## Notifications

None specific.

## Error handling

| Case | Handling | Status |
|---|---|---|
| Patient-language version cannot be produced | Not specified — `EC-30` | Pending `OI-11` |
| Patient changes language after prescription sent | Not specified | — |

## Data entities

`PATIENT.preferred_language`, `PRESCRIPTION.english_text`, `PRESCRIPTION.patient_language_text` (S1 §7 conceptual attributes).

## API interactions

`OP-27` set language · `OP-22` send prescription.

## Permissions

Patient sets own language. Doctor cannot set the patient-language text (`LANG-02`).

## Open questions

<div class="callout pending">

- **`OI-11` / `LANG-04`** — How is the patient-language version produced? The sources forbid assuming machine translation, a provider, a clinical glossary, human review or a fallback (S1 §4.7, S2 §10.4).
- **`HOI-07`** — The patient types problem and symptoms; the doctor reads English only. In what language does the doctor see the patient's free text? Not specified.
- Which languages are supported? Not specified.
- Clinical-safety review of translated prescriptions — not specified; a mistranslated dose is a patient-safety risk (`RK-05`).

</div>

## Related diagrams

[`multilingual_workflow`](diagrams/multilingual_workflow.mmd)
