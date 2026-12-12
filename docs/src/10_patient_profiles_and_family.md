# Patient Profiles and Family Members

> **Summary.** A patient has one permanent profile keyed by mobile number. Under it the patient can add family members. Every consultation — for the patient or any family member, with any doctor — is a separate ₹101 consultation with its own ID. History shows only the doctor's name and photo, never the full profile.

**Requirements:** `PRO-01`–`PRO-06`, `BR-05`, `CON-01`, `CON-10` · **Sources:** S1 §4.6 (pp. 8–9), S2 F07 (p. 10) · **Implementation not verified.**

## Module purpose

Let one phone owner manage consultations for their household without merging records.

## Actors

Patient · Family member (data subject only) · Doctor (seen by name/photo).

## Preconditions

The patient has signed in at least once through a personal link from a doctor (`BR-01`).

## Main workflow

```mermaid
{{#include diagrams/patient_profile_family.mmd}}
```

1. Patient opens the platform and logs in with their mobile number (method pending, `REF-07`).
2. The mobile-number profile opens (`PRO-01`).
3. From the profile the patient can:
   - view or add family members (`PRO-02`);
   - view consultation history (`PRO-04`);
   - open a prescription to view, download or share it (`CON-10`).
4. To consult again — for self or a family member — the patient uses the doctor's referral link / "Consult Again" and pays ₹101 for a **new** consultation (`PRO-06`).
5. If the doctor is in buffer/hard pause, "Currently Unavailable" is shown.

Each consultation for a family member goes through the same [details, consent and payment steps](09_patient_referral_and_registration.md). The age and gender typed for that consultation are what the doctor sees and what the prescription prints, for self and family alike.

## Alternate workflows

| Case | Behaviour | Source |
|---|---|---|
| Consult a different doctor | Use that doctor's link; separate consultation | `PRO-03` |
| Two family members, same doctor, same day | Two consultations, two payments, two IDs | `BR-05` |
| Consult Again from history | Fresh paid consultation; old one untouched | `PRO-06` |

## Business rules

- One profile per mobile number; permanent (`PRO-01`). No deletion rule is specified.
- One consultation per person per payment (`BR-05`, S2 §9.3).
- No consent step for family members (`BR-03`).
- History fields: doctor's name, doctor's profile image, consultation ID, status (`PRO-04`).
- Full doctor profile never visible to patients (`PRO-05`).

## Inputs

Family member: name, basic details (S1 §7 — "basic details" not further specified).

## Outputs

Family-member records; history list; prescription PDFs.

## Notifications

None specific to this module.

## Error handling

| Case | Handling | Status |
|---|---|---|
| Duplicate family member added | Not specified | — |
| History item whose 90-day document window has passed | Document no longer downloadable; history row still shown (ledger and ID remain, `RET-06`) | Inferred from `RET-04`, `RET-06`; display rule not specified |
| Patient's mobile number changes | Not specified — `EC-23` | — |

## Data entities

`PATIENT` (ID, mobile number, preferred language, created date) · `FAMILY_MEMBER` (ID, patient ID, name, basic details) · `CONSULTATION` (references patient and optional family member).

## API interactions

`OP-24` Profile & family members · `OP-25` History · `OP-26` Download/share prescription · `OP-10` Start consultation.

## Permissions

Patient: full access to own profile and family members; read-only on prescriptions; no edit of doctor content.

## Open questions

- What are a family member's "basic details"? Not specified.
- Can a family member be edited or removed? Not specified.
- Can a family member later get their own mobile-number profile and take their history with them? Not specified.
- How a history row looks after document expiry — not specified.

## Related diagrams

[`patient_profile_family`](diagrams/patient_profile_family.mmd)
