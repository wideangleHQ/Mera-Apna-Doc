# Patient Referral and Entry

> **Summary.** A patient arrives only through a personal link their doctor creates for their name and mobile number. The patient types that mobile number, completes personal details, medical information, uploads, language and terms, reviews everything and **pays ₹101 last**. Only a payment verified by the server activates the consultation and makes it visible to the doctor. There is no doctor approval.

**Requirements:** `REF-01`–`REF-07`, `BR-01`, `BR-02`, `BR-03`, `BR-15` · **Sources:** S1 §4.3 (pp. 6–7), S2 F02 (p. 3) · **Implementation not verified.**

<div class="callout conflict">

**No approval list (`CF-01`).** The brief describes a request landing in the doctor's approval list, doctor approval, then a payment notification. S1 `BR-02` and `REF-04` and S2 §3.6 (all 25 Nov 2026) explicitly remove the approval list. This chapter follows S1/S2. Resolved 26 Nov 2026: project owner confirmed the SRS is current (`DL-35`).

</div>

## Module purpose

Make the doctor the only gateway into the platform, and collect everything the doctor needs before the patient pays.

## Actors

Doctor · Patient · WhatsApp (outside the system) · Razorpay · Subscription & availability component.

## Preconditions

- Doctor account exists (verified or not — `REG-05`).
- The doctor has created a personal invitation for the patient (name and mobile number).

## Main workflow

```mermaid
{{#include diagrams/patient_referral.mmd}}
```

| Step | What happens | Saved on the server |
|---|---|---|
| Invitation | Doctor opens **Referral link**, enters the patient's name and mobile, and shares the link (copy or WhatsApp). A new invitation to the same number replaces the old one; a link can be revoked. | Invitation |
| 1 · Verification | The link is `/i/<code>#passcode=…`. The passcode is read from the link and shown only as a mask; the patient types only the invited mobile number. | Patient profile, session |
| Person | Patient chooses "Myself" or a family member. | Consultation in `NOT_ACTIVATED` (no public ID) |
| 2 · Personal details | First name, last name, age (0–120), gender; mobile shown read-only. | On the consultation; the name also updates the patient or family-member record |
| 3 · Medical information | Reason for consultation, symptoms, optional previous prescriptions and reports (view, replace, remove). | Submission and private documents |
| 4 · Language and consent | Language (locked after the first payment) and acceptance of the terms. | Language; terms version and time |
| 5 · Review | All of the above with **Edit** links, and the fee ₹101. | — |
| 6 · Payment | Razorpay checkout, verified by the server ([payment](11_payment_and_razorpay.md)). | Payment |
| 7 · Success | Consultation ID shown; moves to the consultation after 12 seconds. | Consultation `ACTIVE`, doctor notified |

A patient who leaves part-way returns to the same unpaid consultation from their list ("Complete details and pay"); what was saved is prefilled.

### Sequence

```mermaid
{{#include diagrams/patient_referral_sequence.mmd}}
```

### Patient fields

| Field | Rule |
|---|---|
| First name, last name | Required, up to 50 characters each |
| Age | Required, whole number 0–120 (stored as entered for this consultation) |
| Gender | Required: Female, Male, Other, Prefer not to say |
| Mobile number | From the invitation; read-only |
| Reason for consultation, symptoms | Required |
| Previous prescriptions, lab reports, X-rays | Optional; JPG, PNG, WebP or PDF, up to 10 MB each ([uploads](17_media_upload_and_validation.md)) |
| Language, terms acceptance | Required |

Medical history and current medication are **not** collected: the data model has no fields for them.

### Terms

The terms text is a **placeholder** (version `draft-2026-12-12`) to be replaced by the client. The accepted version and time are stored on the consultation; payment is refused until they exist, and a changed version must be accepted again.

### Security of the link

The passcode is built from the patient's name and mobile digits (client rule), so it is guessable by someone who knows both. Protection rests on holding the link **and** typing the invited number; there is no OTP (`OI-10`). Sign-in attempts are rate-limited. The passcode sits in the URL fragment, which browsers do not send to web servers.

## Alternate workflows

| Case | Behaviour | Source |
|---|---|---|
| Returning patient | Same mobile number opens the existing profile | `REF-03` |
| Consultation for a family member | Person chosen before the details; a separate consultation and payment | `PRO-02` |
| Another consultation with the same doctor | A new paid consultation | `PRO-06` |
| General link `/r/<code>` | Does not sign anyone in; a signed-in patient can start a consultation from it | — |

## Business rules

`BR-01` no self-registration · `BR-02` no approval list · `BR-15` "Currently Unavailable" during buffer/hard pause. `BR-03` (no consent step) is **changed**: terms acceptance is now required (`DL-36`).

## Data entities

`INVITATION`, `PATIENT`, `FAMILY_MEMBER`, `CONSULTATION` (holds details and consent before payment), `DOCUMENT`.

## API interactions

See [API Reference](23_api_reference.md) `OP-06`–`OP-10c`.

## Permissions

A patient reads and changes only their own consultations; details can be changed only while unpaid. Doctors cannot see an unpaid consultation or its documents.

## Open questions

<div class="callout pending">

- **`OI-10`** — patient authentication; no OTP is used.
- Final terms and conditions text.
- How long unpaid consultations and their uploads are kept. Nothing deletes them today.
- **`OI-16`** — WhatsApp message wording.

</div>

## Related diagrams

[`patient_referral`](diagrams/patient_referral.mmd) · [`patient_referral_sequence`](diagrams/patient_referral_sequence.mmd)
