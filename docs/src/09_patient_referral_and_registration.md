# Patient Referral and Entry

> **Summary.** Patients can only arrive through a doctor's referral link. The link carries the doctor code, which is prefilled and locked. The patient enters a mobile number (creating or opening their profile) and starts a consultation **directly** — no doctor approval, no consent screen. If the doctor is in buffer or hard pause, the patient sees "Currently Unavailable".

**Requirements:** `REF-01`–`REF-07`, `BR-01`, `BR-02`, `BR-03`, `BR-15` · **Sources:** S1 §4.3 (pp. 6–7), S2 F02 (p. 3) · **Implementation not verified.**

<div class="callout conflict">

**No approval list (`CF-01`).** The brief describes a request landing in the doctor's approval list, doctor approval, then a payment notification. S1 `BR-02` and `REF-04` and S2 §3.6 (all 25 Nov 2026) explicitly remove the approval list. This chapter follows S1/S2. Resolved 26 Nov 2026: project owner confirmed the SRS is current (`DL-35`).

</div>

## Module purpose

Make the doctor the only gateway into the platform, while letting an invited patient reach payment with as few steps as possible.

## Actors

Doctor · Patient · WhatsApp (outside the system) · Subscription & availability component.

## Preconditions

- Doctor account exists (verified or not — `REG-05`).
- Doctor has generated a referral link.

## Main workflow

```mermaid
{{#include diagrams/patient_referral.mmd}}
```

1. Doctor generates a referral link containing the doctor code (`REF-01`).
2. Doctor shares it from **Referral link** (`/doctor/referral`), which offers only the link, **Copy link** and **Share on WhatsApp** with a prewritten English message (`REF-01`).
3. Patient opens the link.
4. The doctor code is autofilled from the link and **cannot be edited** (`REF-02`).
5. Patient enters their mobile number (`REF-03`).
6. *(Pending)* Patient authenticates — method undecided (`REF-07`, `OI-10`).
7. The mobile number creates a new profile or opens the existing one (`REF-03`).
8. Patient starts a new consultation (`REF-04`).
9. The platform checks whether the doctor is accepting new consultations.
10. **Not accepting** (buffer or hard pause): pop-up "Currently Unavailable"; nothing is started (`REF-05`).
11. **Accepting:** a consultation record is created in `NOT_ACTIVATED` state and the patient proceeds to the ₹101 [payment](11_payment_and_razorpay.md).

### Sequence

```mermaid
{{#include diagrams/patient_referral_sequence.mmd}}
```

**Implementation status (12 Dec 2026).** The "invite a patient by name and mobile number" form and the invitation-language selector were removed from the doctor app. `REF-06` (extra invitation languages) therefore has no screen; the server still stores the setting. A patient's own language choice and its lock are unchanged.

<div class="warning">

**Open blocker.** The server currently signs a patient in only through a personal invitation (code and passcode). A general referral link cannot complete sign-in against it, so with the invitation form removed there is no way to onboard a new patient on the live backend until referral-link sign-in is built. How the patient proves ownership of the mobile number is still undecided (`REF-07`, `OI-10`).

</div>

## Alternate workflows

| Case | Behaviour | Source |
|---|---|---|
| Returning patient | Mobile number opens existing profile | `REF-03` |
| Patient starting for a family member | Same link; person selected in the consultation (`CON-01`) | `PRO-02` |
| Patient already has a consultation with this doctor | A new one is a new paid consultation | `PRO-06` |
| Patient uses another doctor's link | Separate consultation with that doctor | `PRO-03` |

## Business rules

- `BR-01` no self-registration · `BR-02` no approval list · `BR-03` no consent step · `BR-15` "Currently Unavailable" during buffer/hard pause.
- The doctor code must be taken from the link **and validated on the server**; a locked field in the browser is not a security control. **Technical recommendation — requires review/approval.**

## Inputs

Referral link (doctor code), patient mobile number, selected language (`LANG-01`), authentication factor (pending).

## Outputs

Patient profile (mobile number, preferred language, created date — S1 §7); a `NOT_ACTIVATED` consultation linked to doctor and patient; or a "Currently Unavailable" response.

## Notifications

None specified at this stage. The doctor is notified only after verified payment (`NOT-03`).

## Error handling

| Error | Handling | Status |
|---|---|---|
| Invalid / unknown doctor code in link | Not specified — `EC-01` | Not specified |
| Link for a deleted doctor | Not specified — `EC-02` | Not specified |
| Malformed mobile number | Not specified (format rules absent) | Not specified |
| Doctor not accepting | "Currently Unavailable" | `[C]` |

## Data entities

`PATIENT`, `CONSULTATION` (status `NOT_ACTIVATED`), `DOCTOR` (doctor code — field name not specified in S1 §7; the code itself is in `REF-01`).

## API interactions

`OP-06` Generate referral link · `OP-07` Resolve doctor code · `OP-08` Identify patient by mobile · `OP-09` Availability check · `OP-10` Start consultation.

## Permissions

Any person holding a link can reach the mobile-number step. What protects an existing profile from someone else typing that number is the pending authentication method.

## Open questions

<div class="callout pending">

- **`OI-10`** — patient authentication; passkey rule not adopted; OTP/link expiry/binding recommended (`NFR-05`).
- **`HOI-03` / `CF-08`** — Is the profile persisted on mobile-number entry (S1 `REF-03`) or only after verified payment (brief S3; S1 `PAY-03` "create/link")?
- **`OI-16`** — WhatsApp message wording.
- Does a referral link expire? Not specified.

</div>

## Related diagrams

[`patient_referral`](diagrams/patient_referral.mmd) · [`patient_referral_sequence`](diagrams/patient_referral_sequence.mmd)
