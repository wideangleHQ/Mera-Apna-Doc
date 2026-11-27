# Business Rules

> **Summary.** The 27 business rules from S1 §3. These are the invariants that every module must respect. Rules are grouped by area; the "Enforced in" column points to the chapter that implements the rule.

All rules are `[C]` except `BR-27` `[P]`. Source: S1 §3 (pp. 3–5) unless stated.

## Patient entry and consultation obligations

| ID | Rule | Enforced in | Also in S2 |
|---|---|---|---|
| `BR-01` | Patients do not self-register. A consultation starts from a doctor's referral link. | [09](../09_patient_referral_and_registration.md) | `BR-PAT-001` |
| `BR-02` | There is no patient approval list. After payment the doctor must attend and cannot reject or cancel the consultation. | [12](../12_consultation_lifecycle.md) | `BR-PAT-004`, `BR-CON-001/002` |
| `BR-03` | No patient or family-member consent step exists anywhere in the flow. | [09](../09_patient_referral_and_registration.md) | `BR-PAT-005` |
| `BR-05` | Each family-member consultation is separate and has its own ID. | [10](../10_patient_profiles_and_family.md) | `BR-PAT-008` |

<div class="callout conflict">

`BR-02` conflicts with the brief's approval-list rule (`CF-01`). `BR-02` is applied. Resolved 26 Nov 2026: project owner confirmed the SRS is current (`DL-35`).

</div>

## Payment

| ID | Rule | Enforced in | Also in S2 |
|---|---|---|---|
| `BR-04` | Each new consultation costs ₹101 through Razorpay to the platform owner's account, not the doctor's. | [11](../11_payment_and_razorpay.md) | `BR-PAY-001` |
| `BR-06` | Consultation activates only after verified payment success. A success-looking screen is never proof. | [11](../11_payment_and_razorpay.md) | `BR-PAY-002/003` |
| `BR-07` | Payment states are Successful, Failed and Under verification, shown distinctly. | [11](../11_payment_and_razorpay.md) | — |
| `BR-08` | Delayed/unclear payments go to manual look-over; UI follows the gateway backend status code. | [11](../11_payment_and_razorpay.md) | `BR-PAY-004/005` |
| `BR-09` | Failed payment sends a prebuilt clarification message and permits safe retry. | [11](../11_payment_and_razorpay.md) | `BR-PAY-006/007` |
| `BR-10` | Duplicate payment processing and duplicate consultation creation must be prevented. | [11](../11_payment_and_razorpay.md) | — |

## Doctor subscription and account

| ID | Rule | Enforced in |
|---|---|---|
| `BR-11` | Doctors receive a 30-day free trial. | [08](../08_doctor_subscription_and_billing.md) |
| `BR-12` | ₹2,000 onboarding fee is one-time, due on the 30th day after the free trial ends; never recurring. | [08](../08_doctor_subscription_and_billing.md) |
| `BR-13` | Recurring plans: ₹1,500 / 3 months, ₹3,000 / 6 months, ₹6,000 / 12 months. | [08](../08_doctor_subscription_and_billing.md) |
| `BR-14` | Missed recurring payment receives a 1-day buffer; unpaid after the buffer results in hard pause. | [08](../08_doctor_subscription_and_billing.md) |
| `BR-15` | During buffer and hard pause, existing consultations continue, new consultations are blocked, and patients see "Currently Unavailable". | [08](../08_doctor_subscription_and_billing.md) |
| `BR-16` | Missing bank details trigger reminders only and never a hard pause. | [07](../07_doctor_registration.md) |
| `BR-17` | NMC registration number and state/registration authority are mandatory. No separate admin approval; doctor can use the app during verification. | [07](../07_doctor_registration.md) |
| `BR-18` | Rejected NMC verification sends the specific reason, then the account is deleted. | [07](../07_doctor_registration.md) |

## Consultation timing and closure

| ID | Rule | Enforced in |
|---|---|---|
| `BR-19` | After a test request, the patient has 7 days to upload results; no upload closes the consultation automatically and the patient is notified in app. | [15](../15_test_requests_and_followups.md) |
| `BR-20` | No closure confirmation step. A consultation closes when the doctor ends it, selects "No action needed – Close consult", or the 7-day auto-close occurs. | [12](../12_consultation_lifecycle.md) |

## Retention and packaging

| ID | Rule | Enforced in |
|---|---|---|
| `BR-21` | Doctors can view documents and media for 7 days after closure; media is then deleted. | [18](../18_document_retention_and_deletion.md) |
| `BR-22` | Patients can view, forward and download doctor-generated PDF documents for 90 days; no patient media access after closure. | [18](../18_document_retention_and_deletion.md) |
| `BR-23` | Consultation ID and basic payment details remain in the backend ledger after media deletion. | [18](../18_document_retention_and_deletion.md) |
| `BR-24` | On the 2nd of each month, generate one ZIP per doctor for preceding-month closed consultations, include the ledger, and email doctor and Deepak Sir. No activity means no ZIP, email or reminder. | [19](../19_monthly_zip_and_reporting.md) |

## Language and uploads

| ID | Rule | Enforced in |
|---|---|---|
| `BR-25` | Patient selects language and sees it on the patient side only. Doctors write English. Patient receives prescription in English and the selected language. | [16](../16_multilingual_system.md) |
| `BR-26` | Only approved document/image formats are accepted. Inappropriate files are rejected individually; other valid files proceed. | [17](../17_media_upload_and_validation.md) |
| `BR-27` <span class="badge p">[P]</span> | Handling media of people under 18 is on hold. | [17](../17_media_upload_and_validation.md) |

## Key distinctions that must never collapse

From S1 §15. Each pair below is a common source of defects.

1. ₹101 patient payment (Razorpay) ≠ doctor onboarding/subscription payment (gateway unspecified).
2. One-time ₹2,000 onboarding fee ≠ recurring plan.
3. 30-day trial ≠ subscription; recurring-plan activation date is pending.
4. NMC verification exists ≠ admin approval (does not exist).
5. Patient profile (permanent) ≠ consultation (one per payment, unique ID).
6. Patient ≠ family member; each family-member consultation is paid and identified separately.
7. Uploaded media ≠ generated documents; different access rules.
8. Doctor retention (7 days) ≠ patient document retention (90 days).
9. Operational notifications (in-software) ≠ ZIP email.
10. `[C]` ≠ `[P]` ≠ `[R]`.
11. Core application ≠ DCE.
12. Under verification ≠ Failed; neither activates a consultation.
13. Buffer ≠ hard pause, though both block new consultations.
14. Upload moderation has **no** manual review ≠ unclear payments **do** have manual look-over.
