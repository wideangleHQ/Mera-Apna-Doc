# MeraApnaDoc — Software Requirements Specification (SRS)
## AI-Oriented Functional, Technical and QA Analysis Document

> **Source document:** `MeraApnaDoc.docx`  
> **Source title:** Software Requirements Specification (SRS)  
> **Source version:** 1.0 — Draft for Client Review  
> **Source date:** 25 November 2026  
> **Prepared by:** WideAngle Media & Technologies  
> **Related documents:** Pre-Development Proposal v1.0; Updated System Flow Diagrams v2.1  
> **Purpose of this Markdown:** Convert the 17-page SRS into a structured, machine-readable specification for AI analysis, product planning, UX design, software architecture, development, and QA.

---

# 0. Mandatory Instructions for AI Systems

Treat this file as a structured interpretation of the supplied SRS. The source is a **draft for client review**, not proof that every item is approved for implementation.

## 0.1 Requirement status labels

The source uses three labels. Preserve them exactly:

| Label | Meaning | AI handling |
|---|---|---|
| `[C]` | Confirmed by the client | Treat as a confirmed requirement, subject to any explicit contradiction or later revision. |
| `[P]` | Pending client or technical decision | Do not implement as a settled rule. Identify the dependency and request a decision. |
| `[R]` | Recommended by WideAngle; not yet confirmed | Treat as a recommendation only. Do not describe it as client-approved. |

**Critical:** The document's introductory legend says pending items are never treated as requirements. A recommendation is also not a confirmed requirement.

## 0.2 Interpretation rules

1. Preserve requirement IDs such as `BR-01`, `REG-01`, `PAY-01`, `NFR-01`, and `OI-01`. They are traceability identifiers.
2. Do not silently convert `[P]` or `[R]` items into `[C]`.
3. If two sections appear to differ, report the difference and do not invent a resolution.
4. Distinguish patient consultation payments from doctor onboarding/subscription payments.
5. Distinguish the patient interface from the doctor interface.
6. Distinguish patient-uploaded media from doctor-generated documents.
7. Distinguish a consultation's lifecycle from a doctor's subscription/account lifecycle.
8. A successful-looking browser page is not authoritative payment proof. Use verified server-side gateway status.
9. Keep email restricted to monthly ZIP delivery. All other notifications are in-software/browser notifications unless a future approved change says otherwise.
10. Do not assume a particular OTP/passkey design, translation provider, content-moderation provider, file-format list, cloud architecture, or payment gateway for doctor fees unless specified and approved.
11. Do not invent database columns, API endpoints, event names, cryptographic mechanisms, retention durations, or recovery targets beyond what the source says.
12. Where the source says a feature is pending, create an explicit decision item rather than filling the gap with a conventional default.
13. Treat the Data Collection and Directory Engine (DCE) separately from the core doctor–patient consultation application. Its inclusion and flow diagram still require client confirmation.
14. The source's status labels should be retained in generated user stories, technical specifications, acceptance criteria, and test plans.

## 0.3 Source limitations

The SRS is a functional and non-functional requirements draft. It contains:
- Product scope and user classes.
- Business rules.
- Functional requirements with IDs and statuses.
- Non-functional requirements with IDs and statuses.
- External interfaces.
- Conceptual data entities.
- State models.
- Open decisions.
- Out-of-scope items.
- Traceability to the nine system flows and the original data-collection brief.

It does **not** provide a final database schema, complete API contract, detailed wireframes, complete security design, deployment topology, or final resolution of open items.

---

# 1. Product Summary

## 1.1 Product purpose

MeraApnaDoc is a responsive, mobile-first doctor consultation web application. Doctors register, provide medical registration details, and undergo online NMC verification by a backend verifier. Doctors share referral links with patients. Patients enter through those links, pay for each new consultation, submit symptoms and supporting files, and receive prescriptions and advice.

The platform also includes:
- Doctor trial and subscription management.
- One-time doctor onboarding fee.
- Consultation and payment status management.
- Patient profiles and family members.
- Multilingual patient-facing experience.
- Upload validation.
- Notifications.
- Consultation document retention.
- Monthly doctor-specific ZIP packages.
- A backend payment ledger.
- A separately described Data Collection and Directory Engine, subject to scope confirmation.

## 1.2 Product scope

Core platform capabilities:
1. Doctor registration and login.
2. Online NMC verification workflow.
3. Doctor referral-link generation and sharing.
4. Patient entry through referral link.
5. Patient mobile-number-based profile.
6. ₹101 patient consultation payment through Razorpay.
7. Server-side payment verification and manual look-over for unclear payments.
8. Consultation lifecycle, test requests, prescriptions, advice, and closure.
9. Family-member consultations.
10. Doctor subscription, buffer, and hard-pause controls.
11. Patient/doctor notification workflows.
12. Multilingual patient experience and prescription output.
13. Document/image upload validation.
14. Separate doctor and patient retention windows.
15. Monthly ZIP package generation and email delivery.
16. Backend ledger and audit requirements.

## 1.3 Explicit exclusions / scope boundaries

- Video upload is disabled.
- Patients do not self-register independently.
- No patient approval list exists.
- No patient/family-member consent step exists.
- Automated NMC integration is not specified; the backend verifier performs online verification.
- WhatsApp is used for sharing a referral link manually; WhatsApp notifications are not included.
- Email notifications other than monthly ZIP delivery are excluded.
- Under-18 media detection/enforcement is on hold.
- Minor add-ons are excluded from this SRS version and will be documented, estimated, and approved separately.
- The DCE is described from the original brief/proposal and is not drawn in Flow Diagrams v2.1; client confirmation and a separate flow diagram are required.

---

# 2. Product Context and Operating Environment

## 2.1 Product perspective

The product is a mobile-first responsive web application with:
- Patient interface.
- Doctor interface.
- Backend services.
- Razorpay integration for patient consultation payments.
- Notification service.
- Email service for monthly ZIP delivery.
- Database and file storage.
- Content-check service for uploaded images.
- Translation/localisation capability for patient-language prescriptions, method pending.
- Hosting planned on AWS if the client's environment exists; otherwise WideAngle will recommend an alternative.

## 2.2 User classes and permissions

| User class | Description | Main capabilities |
|---|---|---|
| Patient | Enters through a doctor's referral link; identified by mobile number | Start consultations, pay, submit symptoms/files, upload test results, view/share prescriptions, manage family members, view history |
| Doctor | Registered and NMC-verified practitioner | Dashboard, attend paid consultations, prescribe, request tests, advise, close consultations, manage subscription |
| Backend verifier | Backend team member | Verify NMC registration online; review delayed/unclear payments |
| Platform owner | Deepak Rohella | Receives consultation payments, new-registration notifications, and monthly ZIP packages |

## 2.3 Operating environment

- Modern mobile and desktop browsers.
- In-browser/browser notifications.
- Backend and storage hosted on AWS where available.
- Patient interface in English and additional languages.
- Doctor interface in English.

## 2.4 Design constraints

- Client direction governs the final product.
- Patients never self-register; access begins from a doctor referral link.
- Email is only for monthly ZIP delivery.
- All other notifications are in-software or browser notifications.
- Video upload is disabled at this stage.

## 2.5 Assumptions and dependencies

| Dependency | Source statement | Status/handling |
|---|---|---|
| Razorpay | Gateway for patient consultation payments | Confirmed |
| NMC verification | Performed online by backend verifier; no automated NMC integration unless requested | Confirmed |
| Department list | Supplied by client | Dependency |
| WhatsApp message wording | Supplied by client | Dependency |
| Allowed file formats | Supplied by client | Dependency |
| AWS environment | Use AWS if client environment exists; otherwise recommend alternative | Conditional |

---

# 3. Core Business Rules

Unless otherwise marked, the source classifies these as confirmed.

| ID | Business rule | Status |
|---|---|---|
| `BR-01` | Patients do not self-register. A consultation starts from a doctor's referral link. | `[C]` |
| `BR-02` | There is no patient approval list. After payment, the doctor must attend and cannot reject or cancel the consultation. | `[C]` |
| `BR-03` | No patient or family-member consent step exists anywhere in the flow. | `[C]` |
| `BR-04` | Each new consultation costs ₹101 through Razorpay to the platform owner's account, not the doctor's account. | `[C]` |
| `BR-05` | Each family-member consultation is separate and has its own ID. | `[C]` |
| `BR-06` | Consultation activates only after verified payment success. A success-looking screen is never proof. | `[C]` |
| `BR-07` | Payment states are Successful, Failed, and Under verification, shown distinctly. | `[C]` |
| `BR-08` | Delayed/unclear payments go to manual look-over; UI follows gateway backend status code. | `[C]` |
| `BR-09` | Failed payment sends a prebuilt clarification message and permits safe retry. | `[C]` |
| `BR-10` | Duplicate payment processing and duplicate consultation creation must be prevented. | `[C]` |
| `BR-11` | Doctors receive a 30-day free trial. | `[C]` |
| `BR-12` | ₹2,000 onboarding fee is one-time, due on the 30th day after the free trial ends; never recurring. | `[C]` |
| `BR-13` | Recurring plans: ₹1,500/3 months, ₹3,000/6 months, ₹6,000/12 months. | `[C]` |
| `BR-14` | Missed recurring payment receives a 1-day buffer; unpaid after buffer results in hard pause. | `[C]` |
| `BR-15` | During buffer and hard pause, existing consultations continue, new consultations are blocked, and patients see “Currently Unavailable”. | `[C]` |
| `BR-16` | Missing bank details trigger reminders only and never a hard pause. | `[C]` |
| `BR-17` | NMC registration number and state/registration authority are mandatory. No separate admin approval; doctor can use app during verification. | `[C]` |
| `BR-18` | Rejected NMC verification sends specific reason, then account is deleted. | `[C]` |
| `BR-19` | After a test request, patient has 7 days to upload results; no upload closes consultation automatically and patient is notified in app. | `[C]` |
| `BR-20` | No closure confirmation step. Consultation closes when doctor ends it, selects “No action needed – Close consult”, or the 7-day auto-close occurs. | `[C]` |
| `BR-21` | Doctors can view documents and media for 7 days after closure; media is then deleted. | `[C]` |
| `BR-22` | Patients can view, forward, and download doctor-generated PDF documents for 90 days; no patient media access after closure. | `[C]` |
| `BR-23` | Consultation ID and basic payment details remain in backend ledger after media deletion. | `[C]` |
| `BR-24` | On the 2nd of each month, generate one ZIP per doctor for preceding-month closed consultations, include ledger, and email doctor and Deepak Sir. No activity means no ZIP/email/reminder. | `[C]` |
| `BR-25` | Patient selects language and sees it on patient side only. Doctors write English. Patient receives prescription in English and selected language. | `[C]` |
| `BR-26` | Only approved document/image formats accepted. Inappropriate files rejected individually; other valid files proceed. | `[C]` |
| `BR-27` | Handling media of people under 18 is on hold. | `[P]` |

---

# 4. Functional Requirements

## 4.1 Doctor Registration and Verification (`REG`)

### Functional flow

1. Doctor opens registration.
2. Doctor enters personal and professional details.
3. Doctor enters mandatory medical registration number and state/registration authority.
4. Doctor enters bank details.
5. Doctor reviews and may edit the form before submission.
6. After submission, doctor can use the application immediately; no separate admin approval is required.
7. Backend verifier performs online NMC verification.
8. If verified, profile remains active.
9. If rejected, system must notify doctor with the specific reason/cause and then delete the account.
10. Deepak Rohella receives an in-software/browser notification for every new doctor registration.

### Registration fields listed in the SRS

- Doctor name, without prefix; system adds “Dr.” automatically.
- Department.
- Mobile number.
- Email.
- Signature.
- Profile photo.
- Registration number.
- State or registration authority.
- Password.
- Confirm password.
- Bank details (collected as part of registration/onboarding).

### Requirements

| ID | Requirement | Status |
|---|---|---|
| `REG-01` | Registration form with listed doctor fields; “Dr.” added automatically to name. | `[C]` |
| `REG-02` | Registration number and state/authority mandatory. | `[C]` |
| `REG-03` | Doctor can review/edit registration form before submitting. | `[C]` |
| `REG-04` | Collect bank details; if missing, send reminders until provided; no hard pause due only to missing bank details. | `[C]` |
| `REG-05` | Doctor can use app immediately after submission; no separate admin approval. | `[C]` |
| `REG-06` | Notify Deepak Rohella in software/browser for every new registration. | `[C]` |
| `REG-07` | Backend verifier verifies NMC registration online and records result. | `[C]` |
| `REG-08` | If rejected, notify doctor with specific reason/cause and then delete account. | `[C]` |
| `REG-09` | Define delivery of rejection reason after account deletion; email is month-end only. | `[P]` |
| `REG-10` | Doctor logs in with mobile number and password; password-reset option available. | `[C]` |

### Important interpretation

- “No separate admin approval” does not mean NMC verification is skipped. Doctor can use the app while verification is pending.
- Rejection reason delivery is a known unresolved design issue because account deletion may remove the normal in-app access path and email is restricted to monthly ZIP.
- Do not invent a rejection communication channel.

## 4.2 Doctor Subscription and Account Status (`SUB`)

### Commercial model

| Charge | Amount | Frequency / duration | Status |
|---|---:|---|---|
| Free trial | ₹0 | 30 days from registration | `[C]` |
| Onboarding fee | ₹2,000 | One-time; due on day 30 after trial ends | `[C]` |
| Recurring plan A | ₹1,500 | 3 months | `[C]` |
| Recurring plan B | ₹3,000 | 6 months | `[C]` |
| Recurring plan C | ₹6,000 | 12 months | `[C]` |

### Subscription lifecycle

1. Registration starts a 30-day free trial.
2. Reminder(s) are sent before the one-time ₹2,000 onboarding fee becomes due.
3. Onboarding fee is due on the 30th day after trial ends.
4. Doctor selects a recurring plan.
5. Doctor pays recurring subscription fee.
6. Successful payment activates/continues subscription.
7. Missed recurring renewal triggers a 1-day buffer.
8. During buffer, existing consultations continue but new consultations are blocked.
9. If dues are paid within the buffer, normal service is restored.
10. If still unpaid after the buffer, account is hard-paused.
11. When dues are paid, normal service is restored.

### Buffer and hard-pause rules

| State | New consultations | Existing consultations | Patient message |
|---|---|---|---|
| Normal / paid | Allowed, subject to other availability rules | Continue | No pause message specified |
| 1-day buffer | Blocked | Continue | “Currently Unavailable” |
| Hard pause | Blocked | Continue / finish | “Currently Unavailable” |

### Subscription requirements

| ID | Requirement | Status |
|---|---|---|
| `SUB-01` | Start 30-day free trial at registration. | `[C]` |
| `SUB-02` | Send reminders before one-time ₹2,000 onboarding fee due on day 30 after trial ends. | `[C]` |
| `SUB-03` | Offer specified 3-, 6-, and 12-month plans, separate from onboarding fee. | `[C]` |
| `SUB-04` | Payment failure shows clear status and allows safe retry. | `[C]` |
| `SUB-05` | Missed renewal triggers 1-day buffer, then hard pause if unpaid. | `[C]` |
| `SUB-06` | During buffer/hard pause block new consultations, allow existing ones to finish, show “Currently Unavailable”. | `[C]` |
| `SUB-07` | Restore normal service when dues are paid. | `[C]` |
| `SUB-08` | Define recurring-plan activation date. | `[P]` |
| `SUB-09` | Define whether 1-day buffer applies to onboarding fee and which gateway collects doctor payments. | `[P]` |
| `SUB-10` | Unpaid onboarding fee hard-pause behaviour and day-45 reminder are carried from earlier document and need confirmation. | `[P]` |

### Critical distinctions

- ₹2,000 is a one-time onboarding fee, not a recurring subscription.
- The gateway for doctor onboarding/subscription payments is not specified.
- The recurring-plan activation date is pending.
- The 1-day buffer's application to onboarding fee is pending.
- The day-45 reminder/hard stop is not confirmed in this SRS version.

## 4.3 Referral Link and Patient Entry (`REF`)

### Workflow

1. Doctor generates a referral link containing the doctor code.
2. Doctor shares it, usually with a prewritten WhatsApp message.
3. Patient opens link.
4. Doctor code is autofilled from the embedded link and cannot be edited.
5. Patient enters mobile number.
6. Mobile number creates or opens the patient's profile.
7. Patient starts a new consultation directly; no approval list.
8. If doctor is in buffer or hard pause, show “Currently Unavailable” and prevent consultation start.
9. Referral invitation supports English plus additional languages selected by doctor.

### Requirements

| ID | Requirement | Status |
|---|---|---|
| `REF-01` | Doctor generates referral link with doctor code and shares it, usually through prewritten WhatsApp message. | `[C]` |
| `REF-02` | Doctor code autofills from embedded link and is not editable. | `[C]` |
| `REF-03` | Patient enters mobile number, creating/opening profile. | `[C]` |
| `REF-04` | Patient starts new consultation directly, without approval list. | `[C]` |
| `REF-05` | Buffer/hard pause displays “Currently Unavailable” and blocks consultation start. | `[C]` |
| `REF-06` | Referral invitation supports English and additional doctor-selected languages. | `[C]` |
| `REF-07` | Patient authentication method after link opening (e.g. OTP) must be defined. | `[P]` |

### Authentication caution

The SRS does not confirm OTP as the chosen authentication method. It gives OTP as an example. The original-brief passkey rule is described later as a recommendation with safeguards; do not treat it as an approved final design.

## 4.4 Payment and Consultation Activation (`PAY`)

### Patient payment

- Amount: ₹101 per new consultation.
- Gateway: Razorpay.
- Settlement account: platform owner's account (Deepak Rohella), not doctor's account.
- Consultation activation requires server-side verified success.

### Payment states

| State | Meaning | Required system behaviour |
|---|---|---|
| `Initiated` | Payment started; no final result yet | Wait for gateway result |
| `Successful` | Gateway/backend confirms paid | Activate consultation |
| `Failed` | Gateway reports failure/abandonment | Show failure; clarification message; safe retry |
| `Under verification` | Status delayed or unclear | Hold activation; send to manual look-over |

### Successful payment actions

1. Verify payment server-side using gateway status code.
2. Activate consultation.
3. Generate unique consultation ID.
4. Create or link patient profile.
5. Notify doctor in software.
6. Record consultation ID and basic payment details in ledger.

### Payment requirements

| ID | Requirement | Status |
|---|---|---|
| `PAY-01` | Charge ₹101 per new consultation through Razorpay. | `[C]` |
| `PAY-02` | Verify payment server-side using gateway status code before activation. | `[C]` |
| `PAY-03` | On verified success activate consultation, generate unique ID, create/link profile, notify doctor. | `[C]` |
| `PAY-04` | On failure show failure status, send prebuilt clarification message, allow safe retry. | `[C]` |
| `PAY-05` | Delayed/unclear status becomes Under verification; hold activation and route to manual look-over. | `[C]` |
| `PAY-06` | After look-over, move to Successful or Failed and update UI from gateway status code. | `[C]` |
| `PAY-07` | Use idempotent gateway callback handling to prevent duplicate payment/consultation processing. | `[C]` |
| `PAY-08` | Record consultation ID and basic payment details in ledger. | `[C]` |
| `PAY-09` | Document gateway status-code-to-UI-state mapping in technical design. | `[P]` |

### Payment invariants

- Never activate from a client-side success redirect alone.
- Delayed/unclear payments remain inactive until authoritative confirmation.
- Prevent duplicate callback processing and duplicate consultation creation.
- Patient consultation payment and doctor subscription payment are separate flows.
- Razorpay is specified for ₹101 patient payments; doctor payment gateway remains pending.

## 4.5 Consultation Workflow (`CON`)

### Start and review

1. Patient selects/adds the person for whom consultation is being started.
2. Patient submits problem, symptoms, and supporting documents.
3. After verified payment, consultation appears directly as active on doctor dashboard.
4. Doctor reviews submission.
5. Doctor may prescribe, request tests, or do both.

### Test-request path

1. Doctor requests tests.
2. Patient receives in-software notification.
3. A 7-day upload window opens.
4. Patient uploads results within the period.
5. Doctor reviews results.
6. Doctor may request additional tests within the same consultation and file.
7. If no results are uploaded within 7 days, system auto-closes consultation and notifies patient in app.

**Pending:** Exact start point of the 7-day period and whether the timer restarts after additional test requests.

### Prescription path

1. Doctor writes prescription and advice.
2. Doctor adds follow-up instructions.
3. Doctor may review/edit prescription in the same file.
4. System delivers prescription in English and selected patient language.
5. Patient receives in-software notification.
6. Patient can view/download/share PDF; patient cannot edit.

### Closure paths

- Doctor ends consultation.
- Doctor selects “No action needed – Close consult”.
- System auto-closes after 7 days without test-result upload.

No closure confirmation step exists.

### Requirements

| ID | Requirement | Status |
|---|---|---|
| `CON-01` | Patient selects/adds person consultation is for. | `[C]` |
| `CON-02` | Patient submits problem, symptoms, supporting documents. | `[C]` |
| `CON-03` | Paid consultations appear directly as active on doctor dashboard. | `[C]` |
| `CON-04` | Doctor reviews and chooses prescribe, request tests, or both. | `[C]` |
| `CON-05` | Test request notifies patient and opens 7-day upload window. | `[C]` |
| `CON-06` | Uploaded results are reviewed; additional tests may be requested in same consultation/file. | `[C]` |
| `CON-07` | No upload within 7 days auto-closes and notifies patient in app. | `[C]` |
| `CON-08` | Doctor adds advice/follow-up and may review/edit prescription in same file. | `[C]` |
| `CON-09` | Prescription delivered in English and selected language with in-software notification. | `[C]` |
| `CON-10` | Patient views/downloads/shares PDF but cannot edit it. | `[C]` |
| `CON-11` | Doctor closes by ending or “No action needed – Close consult”, without confirmation. | `[C]` |
| `CON-12` | Doctor handles multiple consultations simultaneously, each with separate record/status. | `[C]` |
| `CON-13` | Define 7-day window start and restart behaviour for additional tests. | `[P]` |

## 4.6 Patient Profile, Family Members and History (`PRO`)

### Profile rules

- Patient profile is permanent and based on mobile number.
- Patient can add/select family members.
- Each family member consultation is separate and paid.
- Patient can consult several doctors, with each consultation separate.
- History displays previous doctor's name and profile image, consultation ID, and status.
- Patient does not see doctor's full profile.
- “Consult Again” starts a fresh paid consultation.

### Requirements

| ID | Requirement | Status |
|---|---|---|
| `PRO-01` | Permanent mobile-number-based patient profile. | `[C]` |
| `PRO-02` | Patient can add/select family members; each family consultation is separate and paid. | `[C]` |
| `PRO-03` | Patient can consult several doctors, each separately. | `[C]` |
| `PRO-04` | History shows doctor's name/profile image, consultation ID, status. | `[C]` |
| `PRO-05` | Patient cannot see doctor's full profile. | `[C]` |
| `PRO-06` | Consult Again starts a fresh paid consultation. | `[C]` |

## 4.7 Multilingual System (`LANG`)

### Language rules

- Patient selects preferred language.
- Selected language is shown on patient side only.
- Doctor interface and clinical writing remain English.
- Doctor does not select or write in patient language.
- Patient receives prescription in English and selected language.
- Referral invitation supports English and additional languages selected by doctor.

### Requirements

| ID | Requirement | Status |
|---|---|---|
| `LANG-01` | Patient selects preferred language; it appears on patient side only. | `[C]` |
| `LANG-02` | Doctors write clinical content in English and do not select/write in patient language. | `[C]` |
| `LANG-03` | Patient receives prescription in English and selected language. | `[C]` |
| `LANG-04` | Method for producing patient-language prescription version decided in technical design. | `[P]` |

Do not assume machine translation, a translation provider, clinical glossary, human review, or translation fallback behaviour.

## 4.8 Upload Validation (`UPL`)

### Per-file validation

1. Patient uploads document/image.
2. Video uploads are disabled.
3. Only approved document/image formats are accepted.
4. System runs automated pornographic-content check.
5. If an adult clinical image is flagged, patient is asked to confirm medical relevance.
6. No manual review is specified for this current path.
7. Inappropriate file is rejected individually.
8. Other valid files in the submission continue.

### Requirements

| ID | Requirement | Status |
|---|---|---|
| `UPL-01` | Accept approved document/image formats only; disable video upload. | `[C]` |
| `UPL-02` | Run automated pornographic-content check. | `[C]` |
| `UPL-03` | If adult clinical image is flagged, ask patient to confirm medical relevance; no manual review. | `[C]` |
| `UPL-04` | Reject inappropriate file individually; other valid files proceed. | `[C]` |
| `UPL-05` | Do not build under-18 media detection/enforcement until client decides. | `[P]` |
| `UPL-06` | Client must list allowed formats and file-size limits. | `[P]` |

### Unspecified upload details

The source does not provide exact:
- Extensions/MIME types.
- Maximum file size.
- Maximum file count.
- Image resolution constraints.
- Content-check provider.
- Malware scanning mechanism.
- Upload retry rules.

## 4.9 Notifications (`NOT`)

### Channel policy

**Email is used only for monthly ZIP delivery.** Every other notification is an in-software or browser notification.

| ID | Event | Recipient | Channel | Status |
|---|---|---|---|---|
| `NOT-01` | New doctor registered | Deepak Rohella | In-software/browser | `[C]` |
| `NOT-02` | NMC verification rejected, with specific reason | Doctor | In-software/browser; delivery after deletion linked to `REG-09` | `[C]/[P]` |
| `NOT-03` | Consultation activated after verified payment | Doctor | In-software/browser | `[C]` |
| `NOT-04` | Payment failed; prebuilt clarification message | Patient | In-software/browser | `[C]` |
| `NOT-05` | Test requested | Patient | In-software/browser | `[C]` |
| `NOT-06` | Prescription available | Patient | In-software/browser | `[C]` |
| `NOT-07` | Auto-close after 7 days without upload | Patient | In-app | `[C]` |
| `NOT-08` | Bank details, onboarding fee, renewal reminders | Doctor | In-software/browser | `[C]` |
| `NOT-09` | Monthly ZIP package | Doctor and Deepak Sir | Email | `[C]` |
| `NOT-10` | In-app notification list to show missed browser notifications at next login | All users | In-software | `[R]` |

`NOT-10` is a recommendation, not a confirmed requirement.

## 4.10 Retention, Monthly ZIP and Ledger (`RET`)

### Retention categories

| Data category | Access/retention rule | Status |
|---|---|---|
| Patient access to consultation media | Ends at consultation closure | `[C]` |
| Doctor access to media | 7 days after closure; then media deleted | `[C]` |
| Doctor access to doctor-generated documents | 7 days after closure | `[C]` |
| Patient access to doctor-generated documents | View, forward, download as PDF for 90 days | `[C]` |
| Patient access to media | Not available after closure | `[C]` |
| Backend ledger | Consultation ID and basic payment details remain after media deletion | `[C]` |
| 90-day start point | To be defined | `[P]` |
| Backup/audit retention | To be defined | `[P]` |

**Scope precision:** The 90-day patient rule applies only to doctor-generated documents. It does not grant patient access to uploaded media.

### Monthly ZIP workflow

- Schedule: 2nd day of every month.
- Scope: preceding month's closed consultations.
- One ZIP per doctor; never combine multiple doctors in one package.
- Contents: doctor-generated documents for that doctor's eligible closed consultations plus consultation/payment ledger.
- Recipients: respective doctor and Deepak Sir.
- If doctor had no application activity in preceding month: no ZIP, no email, no reminder.

### Design note from source

A consultation closed at the start of a month is still within the patient's 90-day period when the ZIP is generated on the 2nd of the next month. The source says source documents remain available for the ZIP.

### Requirements

| ID | Requirement | Status |
|---|---|---|
| `RET-01` | Patient media access ends at closure. | `[C]` |
| `RET-02` | Doctor views media and doctor-generated documents for 7 days after closure. | `[C]` |
| `RET-03` | Media deleted after 7-day period. | `[C]` |
| `RET-04` | Patient views/forwards/downloads doctor-generated PDF documents for 90 days; only doctor-generated documents. | `[C]` |
| `RET-05` | Define 90-day period start point. | `[P]` |
| `RET-06` | Consultation ID and basic payment details remain in backend ledger; media deletion does not delete ledger. | `[C]` |
| `RET-07` | Generate separate one-ZIP-per-doctor packages on the 2nd of every month. | `[C]` |
| `RET-08` | ZIP contains doctor-generated documents from preceding-month closed consultations plus consultation/payment ledger. | `[C]` |
| `RET-09` | Email ZIP to respective doctor and Deepak Sir. | `[C]` |
| `RET-10` | No ZIP/email/reminder if doctor did not use application in preceding month. | `[C]` |
| `RET-11` | Define backup and audit retention policy. | `[P]` |

## 4.11 Data Collection and Directory Engine (`DCE`)

### Scope note

These requirements come from the original client brief and Pre-Development Proposal. They are not represented in System Flow Diagrams v2.1. A flow diagram will be added once the client confirms how the engine is used within the product.

Do not merge DCE assumptions into the patient consultation workflow. Treat DCE as a separate subsystem/workstream pending scope confirmation.

### Requirements

| ID | Requirement | Status |
|---|---|---|
| `DCE-01` | If collection stops partway, resume from last saved checkpoint without restarting or losing data. | `[C]` |
| `DCE-02` | Duplicate provider found in several searches is stored once; repeat finds update existing record. | `[C]` |
| `DCE-03` | Searches for different regions/dates accumulate in one database without overwriting earlier records. | `[C]` |
| `DCE-04` | Every record retains source and collection date for verification and refresh of outdated records. | `[C]` |
| `DCE-05` | Duplicate matching key uses normalised name, address, and contact details. | `[R]` |
| `DCE-06` | Collection uses only sources permitted under their terms of use. | `[R]` |

### DCE analysis points

- The source does not specify data sources, source APIs, collection schedules, rate limits, review workflow, or a complete provider schema.
- The normalised duplicate key is recommended, not confirmed.
- Terms-of-use compliance is recommended in this SRS and must not be misrepresented as a detailed legal/technical implementation.
- Client must confirm DCE scope and approve its flow.

## 4.12 Backend Operations (`OPS`)

| ID | Requirement | Status |
|---|---|---|
| `OPS-01` | Backend verifier should have a new-registration list with NMC status and ability to mark verified/rejected with reason. | `[R]` |
| `OPS-02` | Backend queue of Under verification payments for manual look-over. | `[C]` |
| `OPS-03` | Backend provides ledger read access to platform owner. | `[R]` |
| `OPS-04` | Sensitive backend actions should be written to audit log. | `[R]` |

Note: `OPS-01`, `OPS-03`, and `OPS-04` are recommendations in the source even though they are sensible operational capabilities. Do not silently promote them to confirmed requirements.

---

# 5. Non-Functional Requirements (NFR)

| ID | Area | Requirement | Status |
|---|---|---|---|
| `NFR-01` | Security | All traffic uses HTTPS/TLS; stored data and uploaded files encrypted at rest. | `[C]` |
| `NFR-02` | Security | Role-based access: doctors see only their own patients/consultations; patients see only their own records. | `[C]` |
| `NFR-03` | Security | Passwords stored using modern salted hashing algorithm. | `[R]` |
| `NFR-04` | Security | Payment callbacks authenticated using gateway signature; MeraApnaDoc never stores card data. | `[R]` |
| `NFR-05` | Security | Original brief's patient passkey rule (first 3 letters of doctor's name + last 4 digits of doctor's mobile) is predictable; link expiry, single-patient binding, and patient-mobile OTP are recommended safeguards. | `[R]` |
| `NFR-06` | Compliance | Align with Digital Personal Data Protection Act, 2023 and Telemedicine Practice Guidelines, 2020. | `[C]` |
| `NFR-07` | Audit | Sensitive actions (payments, verification, deletion, closure) logged. | `[C]` |
| `NFR-08` | Performance | Typical pages should load within about 3 seconds on normal mobile connection. | `[R]` |
| `NFR-09` | Scalability | One doctor can handle many simultaneous consultations and one patient can consult many doctors without records mixing. | `[C]` |
| `NFR-10` | Reliability | Payment handling and ZIP generation should be retry-safe/idempotent; failed ZIP job retried and logged. | `[R]` |
| `NFR-11` | Usability | Mobile-first responsive design; patient interface supports English and additional languages. | `[C]` |
| `NFR-12` | Availability | Availability target, backup frequency, and recovery objectives to be agreed with client. | `[P]` |
| `NFR-13` | Maintainability | Separate staging and production environments; data engine runs separately from application layer. | `[C]` |

### NFR interpretation

- `[R]` recommendations can inform technical options but need approval before becoming acceptance criteria.
- `NFR-12` cannot be converted into uptime or recovery targets until agreed.
- `NFR-13` explicitly requires separation of the data engine from the application layer; DCE scope itself still needs confirmation.
- The SRS does not provide a full threat model, detailed access matrix, key-management policy, or incident response plan.

---

# 6. External Interfaces and Integrations

| Interface | Purpose | Important constraints/status |
|---|---|---|
| Razorpay | ₹101 patient consultation payments; status codes/callbacks | Funds settle to Deepak Rohella's account |
| Doctor payment gateway | Onboarding fee and subscription plans | Not yet specified (`SUB-09`) |
| Browser notifications | Operational alerts | In-software/browser; in-app missed-notification list is only recommended |
| Email service | Monthly ZIP delivery | Not used for other messages |
| WhatsApp share link | Doctor manually shares referral link with prewritten message | No WhatsApp notification integration |
| Content-check service | Automated pornographic-content check on images | Provider to be selected |
| Translation service | Patient-language prescription output | Method not yet decided (`LANG-04`) |
| AWS | Hosting, database, file storage, monitoring, backups | Use if client environment exists; otherwise recommend alternative |

---

# 7. Conceptual Data Requirements

This section records the entities and attributes named by the SRS. It is **not a final relational schema**.

| Entity | Source-listed attributes |
|---|---|
| Doctor | ID, name, department, mobile, email, registration number, state/authority, signature, photo, bank details, password hash, status, trial and plan dates |
| Patient | ID, mobile number, preferred language, created date |
| Family member | ID, patient ID, name, basic details |
| Consultation | Unique ID, doctor, patient, family member, status, closure reason, created/closed dates, 7-day window dates |
| Submission and files | Problem, symptoms, uploaded files, file type, check result, upload date |
| Test request | Consultation ID, requested tests, requested date, due date, result files |
| Prescription | Consultation ID, English text, patient-language text, advice, follow-up, version history |
| Payment | Consultation/subscription ID, amount, gateway reference, gateway status code, state, timestamps |
| Subscription | Doctor ID, fee type (one-time or plan), period, due date, buffer end, state |
| Notification | Recipient, event, channel, sent/read time |
| Ledger entry | Consultation ID, payment details |
| Monthly package | Doctor ID, month, file reference, emailed time |
| Audit log | Actor, action, target, time |
| Provider record | Name, address, contact, region, source, collected date, last refreshed date |

### Data-model cautions

- Do not infer primary-key types, foreign-key constraints, indexes, encryption columns, or storage engines.
- Preserve the distinction between patient, family member, doctor, consultation, and payment.
- Consultation/payment ledger must remain after media deletion.
- Doctor-generated documents and patient-uploaded files have different retention and access rules.
- Subscription payment records must not be conflated with ₹101 consultation payment records.

---

# 8. State Models

These state models reproduce the conceptual transitions in the SRS. They do not prescribe exact database enums or implementation internals.

## 8.1 Payment state model

```text
INITIATED
  |
  +--> SUCCESSFUL
  |
  +--> FAILED
  |
  +--> UNDER_VERIFICATION
          |
          +--> SUCCESSFUL (manual look-over + gateway status)
          |
          +--> FAILED (manual look-over + gateway status)
```

Activation rule: only `SUCCESSFUL` permits consultation activation.

## 8.2 Consultation state model

```text
NOT_ACTIVATED
  |
  | Payment Successful
  v
ACTIVE
  |
  +--> AWAITING_RESULTS (doctor requests tests; 7-day window opens)
  |       |
  |       +--> ACTIVE (patient uploads results)
  |       |
  |       +--> CLOSED_AUTO (no upload within 7 days)
  |
  +--> CLOSED_DOCTOR (doctor ends consultation)
  |
  +--> CLOSED_NO_ACTION (doctor selects "No action needed – Close consult")
```

Pending: exact start of the 7-day window and restart behaviour for additional test requests.

## 8.3 Doctor account state model

```text
TRIAL
  |
  | Onboarding fee paid and plan selected (as stated in source model)
  v
ACTIVE
  |
  | Renewal missed at deadline
  v
BUFFER
  | \
  |  \ Not paid after 1 day
  |   v
  | HARD_PAUSED
  |
  +--> ACTIVE (dues paid within 1 day)

HARD_PAUSED
  |
  +--> ACTIVE (dues paid)

ANY STATE
  |
  +--> DELETED (NMC verification rejected)
```

Caution: The recurring-plan activation date and onboarding-fee buffer are pending. The state model's “Trial → Active” trigger should not be used to infer a final billing schedule beyond confirmed rules.

---

# 9. Open Items and Pending Decisions

These are decision dependencies. Do not silently resolve them.

| ID | Open item | Related requirement(s) | Owner |
|---|---|---|---|
| `OI-01` | Recurring-plan activation date | `SUB-08` | Client |
| `OI-02` | Under-18 media handling; currently on hold | `UPL-05` | Client |
| `OI-03` | Start point of 90-day patient document period | `RET-05` | Client |
| `OI-04` | Backup and audit retention policy | `RET-11` | Client |
| `OI-05` | Delivery of rejection reason after account deletion | `REG-09` | Client |
| `OI-06` | Start/restart rules for 7-day test upload window | `CON-13` | Client |
| `OI-07` | Whether 1-day buffer applies to ₹2,000 onboarding fee; doctor payment gateway | `SUB-09` | Client |
| `OI-08` | Day-45 reminder and hard stop for unpaid onboarding fee | `SUB-10` | Client |
| `OI-09` | Whether hard pause differs from buffer beyond `BR-15` | `SUB-05` | Client |
| `OI-10` | Patient authentication after referral link (e.g. OTP) and adoption of passkey safeguards | `REF-07`, `NFR-05` | Client |
| `OI-11` | Method for patient-language prescription | `LANG-04` | Technical |
| `OI-12` | Gateway status-code mapping to UI states | `PAY-09` | Technical |
| `OI-13` | Allowed file formats, file-size limits, content-check provider | `UPL-06` | Client / Technical |
| `OI-14` | Confirm DCE remains in scope and provide a flow diagram | `DCE-01`–`DCE-04` | Client |
| `OI-15` | Availability, backup, recovery targets | `NFR-12` | Client / Technical |
| `OI-16` | Department list, WhatsApp message wording, AWS availability | `REG-01`, `REF-01` | Client |

## 9.1 Decision protocol

For every open item:
1. Identify which feature or workflow depends on it.
2. Explain the impact of leaving it unresolved.
3. Present options only as proposals, not facts.
4. Obtain client/technical owner confirmation.
5. Update the requirement status and traceability record.
6. Only then finalise implementation and acceptance criteria.

---

# 10. Out of Scope and Add-ons

- Minor add-ons excluded from this version; separately document, estimate, and approve.
- Video upload disabled.
- Automated NMC integration excluded unless client requests it.
- WhatsApp-based notifications excluded.
- Email notifications other than monthly ZIP excluded.
- Under-18 media detection/enforcement on hold.
- DCE flow diagram and integration into product pending client confirmation.

---

# 11. Traceability to System Flow Diagrams v2.1

| Flow | Title | SRS coverage |
|---|---|---|
| `01` | Overall system architecture | Sections 2 and 6 |
| `02` | Referral, registration and payment | `REF`, `PAY`, `BR-01` to `BR-10` |
| `03` | Consultation workflow (two pages) | `CON`, `BR-19`, `BR-20` |
| `04` | Doctor dashboard | `CON-03`, `CON-12`, `SUB-05`, `SUB-06` |
| `05` | Doctor registration and subscription (two pages) | `REG`, `SUB`, `BR-11` to `BR-18` |
| `06` | Closure, retention and monthly ZIP | `RET`, `BR-21` to `BR-24` |
| `07` | Patient profile, family and history | `PRO` |
| `08` | Multilingual system | `LANG`, `BR-25` |
| `09` | Upload validation | `UPL`, `BR-26`, `BR-27` |
| Original brief | Data Collection Engine | `DCE` |

---

# 12. Revision History

| Version | Date | Description |
|---|---|---|
| `0.1` | 18 November 2026 | Pre-Development Proposal v1.0 issued |
| `0.2` | 25 November 2026 | System Flow Diagrams v2.1 incorporating client revisions |
| `1.0` | 25 November 2026 | SRS draft for client review |

---

# 13. AI Analysis Guidance for Downstream Tasks

When asked to produce architecture, UI/UX, development tasks, code, test cases, estimates, or documentation from this SRS, follow this structure.

## 13.1 Required analysis sequence

1. Identify the relevant SRS section and requirement IDs.
2. Separate `[C]`, `[P]`, and `[R]` items.
3. Identify actors and permissions.
4. Describe the main flow and all branches.
5. Identify state transitions.
6. Identify payment, notification, and retention effects.
7. Identify external integration dependencies.
8. Identify data entities involved, without inventing schema details.
9. Identify open decisions that block implementation.
10. Produce acceptance criteria only for confirmed behaviour, unless clearly marked provisional.

## 13.2 Recommended output format

```text
Feature / module:
Source requirement IDs:
Status: Confirmed / Pending / Recommendation

1. Purpose
2. Actors and permissions
3. Preconditions
4. Main workflow
5. Decision branches
6. Failure and exception handling
7. State transitions
8. Notifications
9. Data created or updated
10. Security and privacy impact
11. Retention impact
12. External dependencies
13. Acceptance criteria
14. Pending decisions
15. Assumptions (explicitly labelled)
```

## 13.3 Rules for technical architecture generation

- Use Razorpay only for the ₹101 patient consultation payment unless doctor payment gateway is later confirmed.
- Do not assume the doctor subscription gateway.
- Enforce server-side payment verification and idempotent processing.
- Keep DCE separate from the application layer.
- Respect role-based access and data isolation.
- Apply HTTPS/TLS and encryption at rest as confirmed NFRs.
- Log sensitive actions as required by `NFR-07`.
- Treat salted password hashing and signed payment callbacks as recommendations (`[R]`) unless approved.
- Do not decide OTP/passkey details without resolving `OI-10`.
- Do not decide translation method without resolving `OI-11`.
- Do not decide retention start point or backup policy without resolving `OI-03` and `OI-04`.
- Do not decide availability/recovery targets without resolving `OI-15`.

## 13.4 Rules for UX/UI generation

- Patient interface is mobile-first and multilingual.
- Doctor interface is English-only.
- Patient enters through referral link; do not add a general self-registration flow.
- Doctor code is autofilled and non-editable.
- No patient approval list.
- No consent step.
- Paid consultations appear directly as active.
- Patient sees “Currently Unavailable” if doctor is in buffer/hard pause.
- Patient cannot edit prescriptions.
- Patient cannot access consultation media after closure.
- Patient history must show doctor's name/profile image, consultation ID, and status, but not full doctor profile.
- Any OTP/passkey UX remains pending until confirmed.

## 13.5 Rules for QA generation

- Trace each test to one or more requirement IDs.
- Include positive, negative, boundary, and duplicate/idempotency scenarios.
- Payment tests must distinguish client redirect from verified backend status.
- Test buffer and hard-pause separately, while preserving existing consultation continuity.
- Test each consultation independently to ensure concurrent records never mix.
- Test retention separately for doctor access, patient document access, patient media access, and backend ledger.
- Test ZIP output per doctor, not as one combined archive.
- Test each file independently in multi-file uploads.
- Mark all tests depending on `[P]` items as blocked or provisional.

---

# 14. QA Acceptance-Test Matrix

The following are test ideas derived from requirements, not new requirements.

## 14.1 Registration and NMC

- Mandatory registration number cannot be omitted.
- State/registration authority cannot be omitted.
- Doctor can review/edit form before submission.
- Doctor can log in using mobile number/password.
- Password reset is available.
- Doctor can use application after registration submission without separate admin approval.
- Deepak receives registration notification.
- Backend verifier can record online verification outcome.
- Verified doctor remains active.
- Rejected doctor receives specific reason and account is deleted.
- Rejection-reason delivery is blocked pending `REG-09` decision.

## 14.2 Subscription

- 30-day free trial starts at registration.
- One-time ₹2,000 onboarding fee is distinct from recurring plan.
- Recurring plan values/durations are correct.
- Failed doctor payment displays failure and safe retry.
- Missed renewal triggers 1-day buffer.
- During buffer, new consultations blocked and existing consultations continue.
- Unpaid after buffer triggers hard pause.
- Paying dues restores service.
- Missing bank details trigger reminders but not hard pause.
- Onboarding-fee buffer/gateway/timing tests remain pending until `OI-07`/`OI-08` resolved.

## 14.3 Referral and authentication

- Referral link embeds doctor code.
- Doctor code autofills and cannot be edited.
- Patient enters mobile number and opens/creates profile.
- Patient starts consultation without approval list.
- Doctor buffer/hard pause blocks consultation and displays “Currently Unavailable”.
- Referral invitation supports English and doctor-selected additional languages.
- Authentication tests requiring OTP/passkey remain pending until `OI-10`.

## 14.4 Patient payment

- ₹101 payment uses Razorpay.
- Server verifies gateway status before activation.
- Client-side success page without verified status does not activate.
- Successful payment creates one consultation ID and links patient profile.
- Gateway callback replay does not create duplicate payment/consultation.
- Failed payment shows status and clarification message.
- Safe retry works.
- Delayed/unclear payment enters Under verification and remains inactive.
- Manual look-over resolves payment based on gateway backend status.
- Ledger receives consultation ID and basic payment details.

## 14.5 Consultation

- Patient selects self/family member.
- Patient submits problem, symptoms, and files.
- Paid consultation appears directly as active.
- Doctor can prescribe, request tests, or both.
- Test request sends patient notification.
- Results uploaded in time are available to doctor.
- Additional tests remain in same consultation/file.
- No upload within 7 days auto-closes and notifies patient.
- Doctor adds advice/follow-up.
- Prescription is available in English and selected language.
- Patient can view/download/share PDF but cannot edit.
- Doctor can end consultation without confirmation.
- “No action needed – Close consult” closes without confirmation.
- Concurrent consultations remain isolated.
- Timer-specific tests depend on `OI-06`.

## 14.6 Patient profile and history

- Patient profile is associated with mobile number.
- Family members can be added/selected.
- Family-member consultation is separate and paid.
- Multiple doctors produce separate consultations.
- History shows doctor's name, image, consultation ID, and status.
- Full doctor profile is not exposed from history.
- Consult Again starts a fresh paid consultation.

## 14.7 Multilingual

- Patient selects language.
- Patient screens show selected language.
- Doctor interface and clinical writing remain English.
- Patient receives English and selected-language prescription.
- Translation implementation tests depend on `OI-11`.

## 14.8 Upload validation

- Video upload rejected/disabled.
- Unapproved file type rejected.
- Approved document/image reaches content check.
- Flagged adult clinical image prompts medical-relevance confirmation.
- No manual review is introduced into the specified current path.
- Inappropriate file rejected individually.
- Other valid files proceed.
- Under-18 handling is not implemented until client decision.
- File format/size tests depend on `OI-13`.

## 14.9 Retention and ZIP

- Patient media access ends at closure.
- Doctor can access media/documents for 7 days after closure.
- Media is deleted after 7 days.
- Patient can access doctor-generated PDF documents for 90 days.
- Patient cannot access media after closure.
- Ledger remains after media deletion.
- ZIP job runs on the 2nd.
- ZIP includes preceding-month closed consultations only.
- One ZIP per doctor.
- ZIP includes doctor-generated documents and consultation/payment ledger.
- ZIP emailed to doctor and Deepak Sir.
- No activity means no ZIP, email, or reminder.
- 90-day start point and backup/audit retention tests depend on `OI-03` and `OI-04`.

## 14.10 Data Collection Engine

- Collection resumes from last checkpoint after interruption.
- Duplicate providers are not stored as separate duplicate records.
- Multi-region/date searches accumulate without overwriting prior records.
- Source and collection date retained.
- DCE-specific acceptance tests should not be treated as core consultation-app release gates until DCE scope is confirmed.

---

# 15. Key Distinctions AI Must Never Collapse

1. **Patient payment vs doctor payment:** ₹101 Razorpay consultation payment is confirmed; doctor subscription/onboarding gateway is not specified.
2. **One-time onboarding fee vs recurring plan:** ₹2,000 is one-time; recurring plans are separate.
3. **Trial vs subscription:** 30-day trial starts at registration; recurring-plan activation date is pending.
4. **Doctor verification vs admin approval:** NMC online verification exists; separate admin approval does not.
5. **Patient profile vs consultation:** Patient profile persists by mobile number; every consultation is a separate paid record with unique ID.
6. **Patient vs family member:** Family-member consultation is separately paid and separately identified.
7. **Uploaded media vs generated documents:** Different access/retention rules apply.
8. **Doctor retention vs patient retention:** Doctor access is 7 days; patient document access is 90 days; exact 90-day start point pending.
9. **Operational notifications vs ZIP email:** Operational notifications are in-software/browser; email is monthly ZIP only.
10. **Confirmed vs pending vs recommended:** `[C]`, `[P]`, and `[R]` must remain distinct.
11. **Core application vs DCE:** DCE is separately described and scope/flow confirmation is pending.
12. **Under verification vs failed:** Under verification is not failure and must not activate consultation.
13. **Buffer vs hard pause:** Both block new consultations; existing consultations continue. The 1-day buffer is specifically the grace period after missed recurring renewal.
14. **No manual review vs manual payment look-over:** Upload content moderation path specifies no manual review; delayed payments do have manual look-over.

---

# 16. Final Source-Grounded Summary

MeraApnaDoc's confirmed core workflow is:

1. Doctor registers and provides mandatory medical registration details.
2. Doctor can use the app while backend NMC verification is performed.
3. Doctor shares a referral link containing a non-editable, autofilled doctor code.
4. Patient enters a mobile number and starts a new consultation.
5. Patient pays ₹101 through Razorpay.
6. Consultation activates only after server-side verified payment success.
7. Doctor must attend every paid consultation and cannot reject/cancel it.
8. Doctor reviews patient information, may request tests, prescribes, advises, and closes the consultation.
9. Doctor subscription state controls whether new consultations may start.
10. Patient and doctor access to documents/media follows separate retention rules.
11. A doctor-specific ZIP for preceding-month closed consultations is generated on the 2nd and emailed to doctor and Deepak Sir.
12. Payment/consultation ledger remains after media deletion.

**Implementation must not proceed on unresolved details as if they were confirmed.** The most important outstanding decisions concern authentication, subscription timing and doctor-payment gateway, 7-day and 90-day retention timing, NMC rejection notification after deletion, translation, upload limits/content-check provider, backup/recovery targets, and confirmation of DCE scope.

---

# 17. Source Page Index

| SRS page | Content |
|---:|---|
| 1–2 | Cover, purpose, scope, definitions, product perspective, user classes |
| 3–5 | Operating environment, constraints, assumptions, business rules, doctor registration |
| 6–7 | Subscription, referral entry, patient payment |
| 8–9 | Consultation, patient profile, multilingual, upload validation, notifications |
| 10–11 | Notification details, retention, monthly ZIP, DCE |
| 12–13 | Backend operations, NFRs, external interfaces |
| 14 | Data requirements and payment state model |
| 15 | Consultation/account state models and open items |
| 16 | Remaining open items and out-of-scope scope |
| 17 | Traceability and revision history |

**End of AI-oriented SRS specification.**
