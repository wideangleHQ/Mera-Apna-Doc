# Doctor Registration and NMC Verification

> **Summary.** A doctor registers with mandatory medical registration details and can use the app **immediately** — there is no admin approval. A backend verifier then checks the registration on the NMC register by hand. Verified doctors stay active; rejected doctors are told why and their account is **deleted**. How the reason reaches a deleted doctor is unresolved.

**Requirements:** `REG-01`–`REG-10`, `BR-16`, `BR-17`, `BR-18`, `NOT-01`, `NOT-02`, `NOT-08` · **Sources:** S1 §4.1 (pp. 3–5), S2 F05A (p. 7) · **Implementation not verified.**

## Three things that are often confused

| Concept | What it is | Blocks app use? |
|---|---|---|
| Registration | Submitting the form | Yes — must be submitted |
| NMC verification | Backend verifier's manual online check | **No** — app usable meanwhile (`REG-05`) |
| Subscription activation | Paying onboarding fee + plan | Only new-consultation intake, later (see [08](08_doctor_subscription_and_billing.md)) |

## Module purpose

Give doctors a fast path onto the platform while still checking their medical registration, and alert the platform owner to every new doctor.

## Actors

Doctor · Backend verifier · Platform owner (notified) · Notification service · NMC register (consulted manually).

## Preconditions

None. Anyone can open the doctor registration form. (Whether the registration page needs an invitation is not specified.)

## Main workflow

```mermaid
{{#include diagrams/doctor_onboarding.mmd}}
```

1. Doctor opens registration.
2. Doctor enters personal and professional details: name **without** prefix (system adds "Dr."), department, mobile number, email, signature, profile photo, password and confirm password (`REG-01`).
3. Doctor enters the medical registration number and state/registration authority — both mandatory (`REG-02`, `BR-17`).
4. Doctor enters bank details (`REG-04`).
5. Doctor reviews the form and may go back to edit (`REG-03`).
6. Doctor submits. The account is usable at once (`REG-05`); the 30-day free trial starts (`SUB-01`).
7. Deepak Rohella receives an in-software/browser notification (`REG-06`, `NOT-01`).
8. Backend verifier checks the registration on the NMC register online and records the result (`REG-07`).
9. **Verified:** profile remains active.
10. **Rejected:** doctor is notified with the specific reason, then the account is deleted (`REG-08`, `BR-18`).

### Sequence

```mermaid
{{#include diagrams/doctor_registration_sequence.mmd}}
```

## Alternate workflows

| Case | Behaviour | Source |
|---|---|---|
| Bank details not provided | Registration completes; reminders repeat until provided; **no hard pause** for this reason | `REG-04`, `BR-16` |
| Doctor wants to correct entries before submit | Review step loops back to the form | `REG-03` |
| Doctor never verified (verifier hasn't acted) | Doctor keeps using the app; no time limit specified | `REG-05`; time limit not specified |

## Business rules

- `BR-17` — Registration number and authority mandatory; no admin approval; usable during verification.
- `BR-18` — Rejection: specific reason, then account deletion.
- `BR-16` — Missing bank details → reminders only.
- Email is not used for registration alerts (S1 §2.4). See conflict `CF-05`.

## Profile after registration

`/doctor/account` (sidebar: **Profile**). The doctor sees and manages:

| Group | Fields | Editable |
|---|---|---|
| Identity | Referral ID, registered mobile number, name, registration number, state / authority, NMC status | **No.** They are tied to the NMC check and the sign-in. A wrong value goes to support; the API refuses them (`PATCH /doctors/me/profile` answers 400). |
| Professional details | Department / specialization (required), medical qualifications | Yes, `PATCH /doctors/me/profile`. |
| Clinic / practice details | Clinic or hospital name, clinic address, clinic phone | Yes, same call. |
| Contact and personal details | Email (required), date of birth, gender | Yes, same call. Date of birth cannot be in the future. |
| Language preference | English (always on) and at most one additional language | Yes, same call (`additionalLanguage`). |
| Bank details | Account holder name, account number, IFSC, bank name, UPI ID (optional) | Yes, `PUT /doctors/me/profile/bank-details`. |
| Files | Profile photo, signature, registration certificate | Upload, preview, replace and remove. Files go to the private store (S3) and are streamed back only to their owner (`GET/PUT/DELETE /doctors/me/photo`, `/signature`, `/registration-certificate`). No file has a public URL. Type is detected from the content; size limits come from the server settings (`DOCTOR_*_MAX_BYTES`). The certificate may be an image or a PDF. The backend team can view a doctor's files read-only; every view is audited. |

**Clinic or personal details.** A profile update must leave at least one of these complete: clinic details (**name and address**) or personal details (**date of birth and gender**). Blank or space-only values do not count. The server refuses the whole update otherwise (400 `CLINIC_OR_PERSONAL_REQUIRED`) and nothing is saved. Email and mobile number do not count, since every account has them. This rule applies to profile updates, not to registration. *This reading of "clinic or personal practice details" is an implementation assumption, pending confirmation: the data model has no separate personal-practice fields.*

**Bank details.** Stored encrypted. The screen and API show only the last four digits of the account number; leaving the number blank on an edit keeps the stored one. The audit entry records that bank details changed, never their values. The optional UPI ID (`name@bank`) is saved in lower case, can also be given at registration, and is shown in full to its owner only; leaving it blank on an edit removes it. Only its format is checked, not whether it exists.

**Language preference.** English cannot be switched off. The one additional language is stored on the doctor's profile. No doctor screen is translated yet, so it has no visible effect beyond the profile; it does not change any patient's saved language, prescription language or issued prescriptions.

The profile shows its sections side by side on wide screens and in one column on phones, with Save and Cancel kept in view. Each update is audited with the **names** of the changed fields, never the values.

**Effect on prescriptions.** A prescription frozen after a profile change carries the new qualifications, clinic name, address, phone and email on its PDF header. Prescriptions already issued keep the header saved with them; editing the profile or replacing the signature never changes or regenerates them.

## Inputs

| Field | Mandatory | Notes |
|---|---|---|
| Name (without "Dr.") | Not specified | System prefixes "Dr." |
| Department | Not specified | List to be supplied by client (`OI-16`) |
| Mobile number | Implied (login identifier, `REG-10`) | |
| Email | Not specified | Used for monthly ZIP (`RET-09`) |
| Signature | Not specified | Format not specified; presumably used on prescriptions — not stated |
| Profile photo | Not specified | Shown to patients in history (`PRO-04`) |
| Registration number | **Yes** | `REG-02` |
| State / registration authority | **Yes** | `REG-02` |
| Password, confirm password | Implied | Policy not specified |
| Bank details | No (reminders) | Fields not specified |

## Outputs

Doctor account (status, trial dates — S1 §7); owner notification; NMC result record; on rejection, rejection notice and deletion.

## Notifications

| Event | Recipient | Channel | ID |
|---|---|---|---|
| New registration | Deepak Rohella | In-software/browser | `NOT-01` |
| Bank details missing (repeating) | Doctor | In-software/browser | `NOT-08` |
| NMC rejected + reason | Doctor | In-software/browser; **after-deletion delivery pending** | `NOT-02` |

## Error handling

| Error | Handling |
|---|---|
| Missing registration number or authority | Refuse submission; keep entered data |
| Password ≠ confirm password | Not specified; conventional validation expected |
| Mobile number already registered as a doctor | Not specified — `EC-21` |
| Verifier records rejection without a reason | Should be impossible — reason is mandatory by `REG-08` |

## Data entities

`DOCTOR` (all registration fields, status, trial/plan dates), `NOTIFICATION`, `AUDIT_LOG` (verification is a sensitive action, `NFR-07`). See [Data Model](21_data_model.md).

## API interactions

`OP-01` Register · `OP-02` Login · `OP-03` Password reset · `OP-04` Update bank details · `OP-05` Record NMC result. See [API Reference](23_api_reference.md). No endpoints exist yet.

## Permissions

Doctor: register, edit own form before submit, update own bank details. Verifier: record NMC result. Owner: receive notification. A doctor cannot verify themselves.

## Open questions

<div class="callout pending">

- **`OI-05` / `REG-09`** — How does the rejection reason reach a doctor whose account has been deleted, when email is reserved for the ZIP? The brief (S3) proposes email; S1 does not permit it. **Pending client confirmation.**
- What happens to the deleted doctor's active paid consultations? Not specified. A paid consultation cannot be cancelled (`BR-02`), so deletion and `BR-02` collide. **Pending client confirmation** — `EC-22`.
- Should the verification decision be time-boxed? Not specified.
- Department list and signature format — `OI-16`.

</div>

## Related diagrams

[`doctor_onboarding`](diagrams/doctor_onboarding.mmd) · [`doctor_registration_sequence`](diagrams/doctor_registration_sequence.mmd) · [`nmc_verification_state`](diagrams/nmc_verification_state.mmd)

### NMC verification states

```mermaid
{{#include diagrams/nmc_verification_state.mmd}}
```
