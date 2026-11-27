# MeraApnaDoc — AI-Readable Functional System Specification

> **Document type:** Functional workflow and business-rules specification  
> **Source:** *Mera Apna Doc Final Flow.pdf*  
> **Source version:** Updated System Flow Diagrams, Version 2.1  
> **Source date:** 25 November 2026  
> **Analysis prepared:** 26 November 2026  
> **Purpose:** Provide an AI system, software analyst, product designer, developer, QA engineer, or technical architect with a structured and unambiguous understanding of the workflows represented in the source PDF.

---

## 0. Instructions for an AI Reading This Document

Read this document as a source-grounded functional specification of MeraApnaDoc. The source PDF contains functional process diagrams, not a database schema, API specification, security architecture, or complete technical implementation design.

### 0.1 Rules for interpretation

1. **Preserve confirmed requirements.** Do not silently change, simplify, or replace a confirmed rule.
2. **Do not invent missing requirements.** If a behaviour, validation, timer, permission, status, or technical mechanism is not specified, mark it as unspecified.
3. **Separate certainty levels.**
   - `CONFIRMED`: explicitly stated as a confirmed rule or incorporated revision in the source.
   - `PENDING`: explicitly marked as pending, unresolved, or on hold.
   - `ANALYSIS NOTE`: an ambiguity, dependency, or implementation question identified while analysing the source. It is not a client-approved requirement.
4. **Do not convert a pending item into a requirement.** Pending decisions must remain open until the client or authorised product owner confirms them.
5. **Use the source flow as the primary authority for this specification.** Where a diagram and its review page appear to leave a detail open, preserve that uncertainty rather than guessing.
6. **Do not infer database tables, API endpoints, technology stacks, authentication mechanisms, encryption methods, or third-party integrations beyond those named in the source.**
7. **Keep notifications distinct.** The source specifies in-software/browser notifications for normal operational alerts. Email is reserved for the monthly ZIP workflow.
8. **Treat payment as a verified backend state.** A success-looking browser or application screen is not sufficient proof of payment.
9. **Keep consultation records separate.** Each consultation has its own unique consultation ID, record, and status.
10. **Respect the patient/doctor language boundary.** Patients select and see their chosen language; doctors create clinical content in English.
11. **Respect the retention categories.** Doctor access, patient document access, patient media access, and the backend ledger are different categories and must not be merged into one retention rule.
12. **If asked to design or implement something that depends on an unresolved decision, identify the dependency and ask for confirmation rather than choosing a value.**

### 0.2 Source scope and limitations

The source PDF states that:
- It incorporates the latest confirmed revisions to a previous flow-diagram document.
- Open decisions are shown as amber dashed boxes and listed on the final review page.
- Original requirement documents were not supplied for this update.
- The diagrams are functional process maps, not a database schema or technical implementation specification.

Therefore, this document is a structured interpretation of the supplied flow PDF. It must not be represented as a complete product requirements document or technical architecture.

---

## 1. Product Overview

### 1.1 Product purpose

MeraApnaDoc is a doctor–patient consultation platform in which:
- Doctors register and provide professional and medical registration details.
- A backend team verifies the doctor's NMC registration online.
- Doctors share referral links with patients.
- Patients enter through a doctor's referral link and start a consultation.
- Patients pay ₹101 through Razorpay for each new consultation.
- A consultation becomes active only after payment is verified.
- Doctors review patient-submitted problems, symptoms, and supporting files.
- Doctors may request tests, prepare prescriptions, and provide advice.
- Patients can access their profiles, family members, consultation history, and prescriptions.
- The platform applies subscription controls to whether doctors can accept new consultations.
- The platform applies separate document/media retention rules and generates a monthly ZIP package for eligible doctors.

### 1.2 Main actors and systems

| Actor / system | Responsibility supported by the source |
|---|---|
| Patient | Enters through a doctor's referral link, provides a mobile number, pays for new consultations, submits problems/symptoms/files, selects a preferred language, and views/downloads/shares prescriptions and documents. |
| Family member | Can be selected as the person for whom a separate consultation is started under the patient's mobile-number-based profile. |
| Doctor | Registers, supplies NMC and bank details, shares referral links, reviews consultations, requests tests, writes prescriptions/advice in English, and manages consultations. |
| Backend verification person/team | Verifies doctor NMC registration online. |
| MeraApnaDoc platform/backend | Manages referrals, consultations, records, payment status, subscription status, retention rules, and workflow state. |
| Razorpay | Processes ₹101 patient consultation payments and provides payment status used by the platform. |
| Deepak Rohella | Identified in the source as the ₹101 account holder and recipient of operational alerts and monthly ZIP packages. |
| Notification system | Delivers in-software/browser notifications; email is used only for the monthly ZIP. |
| Document and ZIP generation system | Generates prescriptions and the monthly ZIP packages. |

### 1.3 Core platform rules

- Patients do not self-register through an independent registration flow. Their access begins from a doctor's referral link.
- The patient starts a new consultation directly from the doctor's referral link; there is no patient approval list and no patient/family-member consent step in the specified flow.
- Each new consultation costs ₹101.
- ₹101 is paid through Razorpay to Deepak Rohella's account.
- Consultation activation depends on verified payment status.
- A doctor cannot reject or cancel a consultation after the patient has paid ₹101; the doctor must attend every paid consultation.
- Multiple patients/consultations may be managed concurrently by a doctor.
- Every consultation has its own ID, record, and status.
- Doctors write clinical content in English.
- Patients receive prescriptions in English and their selected language/mother tongue.
- Email is used only for the monthly ZIP process; all other notifications are in-software/browser notifications.

---

## 2. Overall System Architecture

**Source location:** PDF page 2, Flow 01.

### 2.1 High-level interaction model

1. A doctor shares a referral link with a patient.
2. The patient opens the link, enters a mobile number, and submits consultation information/files through the platform.
3. The patient pays ₹101 through Razorpay.
4. Razorpay provides payment status to the platform.
5. The platform activates the consultation only after payment verification.
6. The doctor interacts with the platform to review consultations, approve/request tests, and create prescriptions.
7. The backend verification team verifies doctor NMC registration online.
8. The platform sends operational alerts through the notification system.
9. The document-generation system creates prescriptions and monthly ZIP packages.
10. Monthly ZIP packages are emailed according to the monthly process.

### 2.2 Platform responsibilities

The source identifies the platform/backend as responsible for:
- Referrals.
- Consultations.
- Records.
- Payment status.
- Subscription status.
- Retention rules.

The PDF does not define the internal services, databases, APIs, or deployment architecture for these responsibilities.

### 2.3 External and operational dependencies

- **Razorpay:** payment processing and authoritative payment status.
- **NMC registration information:** online doctor registration verification by the backend team.
- **Notification system:** in-software/browser alerts.
- **Document/ZIP generation:** prescriptions and monthly doctor-specific ZIP packages.
- **Deepak Rohella:** ₹101 account holder and recipient of specified alerts and ZIPs.

### 2.4 Architecture invariants

- Payment verification must precede consultation activation.
- A notification or UI state must not independently establish that a payment succeeded.
- No patient approval-list stage is part of the confirmed referral workflow.
- No patient consent stage is part of the confirmed workflow.
- Normal operational notifications are not to be routed through email under the specified communication rule.

---

## 3. Patient Referral, Registration and ₹101 Payment

**Source location:** PDF page 3, Flow 02.

### 3.1 Entry conditions

A doctor shares a referral link, usually through WhatsApp. The referral link contains the doctor's code/passcode, which is autofilled when the patient opens the link.

### 3.2 Main workflow

1. Doctor shares referral link.
2. Patient opens referral link.
3. Doctor code/passcode is autofilled from the embedded link.
4. Patient enters their mobile number.
5. Patient starts a new consultation.
6. Platform checks whether the doctor is accepting new consultations.
7. If the doctor is not accepting new consultations:
   - Show the pop-up: **“Currently Unavailable”**.
   - Do not allow the consultation to be started.
8. If the doctor is accepting new consultations:
   - Patient proceeds to the payment screen.
   - Patient pays ₹101 through Razorpay.
   - Payment is directed to Deepak Rohella's account.
9. Platform evaluates the payment status returned by the gateway.
10. Continue through one of the payment outcomes below.

### 3.3 Payment outcome states

| Payment state | Required behaviour | Consultation activation |
|---|---|---|
| `SUCCESS / VERIFIED` | Gateway/backend status confirms payment. | Activate consultation, generate unique consultation ID, create/link mobile-based patient profile, and notify doctor in software. |
| `FAILED` | Show failure status and send a prebuilt clarification message to the patient. Allow safe retry. | Do not activate on the failed state. |
| `ABANDONED` | Treated with the failed/abandoned branch in the diagram. | Do not activate unless a later authoritative status confirms payment. |
| `UNDER VERIFICATION` | Use when payment status is delayed or unclear. Keep the UI in an under-verification state. | Do not activate while status remains delayed/unclear. |
| `CONFIRMED PAID` after manual look-over | A manual look-over in the system uses the gateway's backend status code to update the UI. | Activate only when paid status is confirmed. |
| `CONFIRMED FAILED` after manual look-over | Update the UI from the gateway's backend status code. | Keep consultation inactive; route to failure handling/safe retry. |

### 3.4 Payment safety requirements

- All payment screens must follow gateway backend status codes.
- A success-looking screen alone is never proof of payment.
- Delayed or unclear status must not activate a consultation.
- The system must support a manual look-over for delayed/unclear payments.
- The manual review must use the gateway's backend status code.
- Failed payments must have a clear failure status and a prebuilt clarification message.
- Safe retry must be available for failed/abandoned payment attempts.

### 3.5 Successful payment result

After payment is verified:
- Consultation is activated.
- A unique consultation ID is generated.
- A mobile-number-based patient profile is created or linked.
- Doctor is notified through in-software/browser notification.

### 3.6 Explicitly excluded steps

The confirmed flow excludes:
- A doctor-side patient approval list before consultation.
- A separate patient consent screen.
- A separate family-member consent screen.

### 3.7 Analysis notes / unresolved technical details

- The exact mapping of Razorpay/backend status codes to the user-facing states (`SUCCESS`, `FAILED`, `UNDER VERIFICATION`) is pending technical definition.
- The source does not define payment timeout duration, retry limits, duplicate callback handling, reconciliation frequency, or refund handling.
- Do not invent any of these rules when implementing the flow.

---

## 4. Patient Consultation Workflow

**Source locations:** PDF pages 4–5, Flow 03 Part 1 and Part 2.

### 4.1 Consultation start

The workflow starts only after a consultation is active, which requires verified payment.

1. Patient selects or adds a family member.
2. Patient submits:
   - Problem.
   - Symptoms.
   - Supporting documents/files.
3. Doctor reviews the submission.

### 4.2 Doctor's possible next actions

The diagram identifies two principal paths:

#### Path A — Tests required

The doctor may request tests:
- Without a prescription, or
- Along with a prescription.

Required behaviour:
1. Doctor requests tests.
2. Patient receives an in-software/browser notification.
3. Consultation remains open for the specified 7-day upload window.
4. Patient uploads test results within the 7-day period.
5. Doctor reviews uploaded results.
6. Doctor decides whether additional tests are needed.

If additional tests are needed:
- Doctor requests additional tests.
- The additional request remains inside the same consultation/file.
- The diagram depicts a 7-day window restarting/pending for the additional test request.
- The precise timer-start and restart rule is explicitly listed as pending confirmation.

If no additional tests are needed:
- Doctor prepares the final prescription.
- Workflow continues to advice and closure.

If the patient does not upload results within 7 days:
- Consultation closes automatically.
- Patient is notified in the app/software.
- No separate closure confirmation step is specified.

#### Path B — Prescription only

If no tests are required:
1. Doctor prepares prescription.
2. Workflow continues to advice and closure.

### 4.3 Advice and prescription delivery

After the doctor has completed the required review/test steps:
1. Doctor adds advice and follow-up instructions.
2. Doctor reviews/edits the prescription in the same consultation file.
3. Prescription is sent to the patient.
4. Patient receives an in-software/browser notification.
5. Patient can view, download, and share the prescription.
6. Patient cannot edit the prescription.

The prescription is available in:
- English.
- The patient's selected language/mother tongue.

### 4.4 Consultation closure paths

The source shows three ways a consultation can close:

1. **Doctor ends consultation:** doctor selects “End Consultation”. There is no confirmation step.
2. **No-action close:** no further action is needed; the consultation is closed.
3. **Automatic closure:** no patient upload within the 7-day test-result upload period causes automatic closure.

All closure paths lead to the retention workflow in Flow 06.

### 4.5 Consultation workflow rules

- Patients upload supporting files; doctors create clinical documents.
- After a test request, the source specifies a 7-day patient upload period.
- No upload within 7 days results in automatic consultation closure and an in-app notification.
- Additional test requests and revisions remain in the same consultation/file.
- A doctor cannot reject or cancel a consultation after ₹101 is paid.
- Each consultation has its own record and status.
- There is no consent step.
- There is no closure confirmation sequence.
- Patient can view/download/share prescriptions but cannot edit them.

### 4.6 Important ambiguity

The source review page explicitly lists the following as pending:
- The exact start of the 7-day upload window.
- Whether the 7-day period restarts for additional test requests.

Therefore, the diagram's “restart: pending” indication must not be implemented as a final timer rule without confirmation.

---

## 5. Doctor Dashboard and Consultation Management

**Source location:** PDF page 6, Flow 04.

### 5.1 Dashboard entry

1. Doctor logs in.
2. Doctor opens the dashboard.
3. Dashboard provides access to active consultations and consultation records.

### 5.2 Consultation management

- A patient can start a new consultation through the referral link and pay ₹101.
- Once payment is verified, the consultation appears directly as active.
- There is no approval list.
- Doctor receives an in-software/browser notification.
- Doctor must attend every paid consultation.
- Doctor cannot reject or cancel a paid consultation.
- Doctor can manage many active consultations at the same time.
- Each consultation has its own record, unique ID, and status.
- Doctor reviews patient problem, symptoms, and files.
- Doctor can prescribe, request tests, and provide advice.
- Prescription/test-file edits remain in the same file.

### 5.3 Doctor document/media access

- Doctor can view doctor-generated documents and patient media for 7 days after consultation closure.
- After 7 days:
  - Media is deleted.
  - Documents leave the doctor dashboard.
- Documents remain included in the monthly ZIP according to the monthly ZIP process.

### 5.4 Subscription status displayed/used by dashboard

The dashboard and consultation-entry logic depend on the doctor's subscription state.

The source distinguishes:
- Normal service when dues are paid.
- A 1-day buffer after a missed recurring payment at the deadline.
- Hard pause if payment remains unpaid after the buffer.
- Missing bank details as a reminder-only condition, not a hard-pause condition.

### 5.5 Subscription buffer behaviour

During the 1-day buffer:
- Existing consultations continue.
- No new consultations are allowed.
- Patients see **“Currently Unavailable”** when attempting to start a new consultation.

After the buffer, if payment remains unpaid:
- Hard pause applies.
- No new consultations are allowed.
- Existing consultations may finish/remain accessible as described in the subscription flow.

If bank details are missing:
- Send reminders.
- Do not apply a hard pause solely because bank details are missing.

---

## 6. Doctor Registration and NMC Verification

**Source location:** PDF page 7, Flow 05 Part 1.

### 6.1 Registration form

Doctor opens registration and enters:
- Personal details.
- Professional details.
- Medical registration number.
- State / registration authority.
- Bank details.

The following are mandatory:
- Medical registration number.
- State/registration authority.

### 6.2 Form review and editing

- Doctor can review the registration form.
- If edits are needed, doctor can return to the form and edit it.
- Registration is complete after the required registration details and bank details are provided and the form is reviewed.
- No separate admin approval is required for registration completion/application use.

### 6.3 Bank detail handling

- Doctor is expected to provide bank details.
- If bank details are not provided, reminders are sent until they are provided.
- Missing bank details do not cause a hard pause.
- The diagram shows the bank-detail reminder loop.

### 6.4 Post-registration activity

After registration is complete:
- Doctor can use the application while NMC verification is arranged.
- A 30-day free trial is referenced in the onboarding/subscription flow.
- Backend team verifies the doctor's NMC registration online.
- Deepak Rohella receives a software notification for every new doctor registration.

### 6.5 NMC verification result

#### Verified
- Profile remains active.

#### Rejected
- NMC verification is rejected.
- Doctor is notified with the specific reason/cause.
- Account is deleted.

### 6.6 Rejection notification requirement and conflict

The diagram/review page confirms that a rejected profile is deleted and the doctor is notified with the specific reason. However:
- The final review page identifies as an unresolved point how the rejection reason reaches a doctor whose account is deleted.
- The global communication rule says email is used only for monthly ZIP; all other notifications are in-software/browser.

This delivery-channel problem is not resolved in the source. Do not assume email is permitted for this rejection notice. The client/technical owner must decide how the reason remains accessible after account deletion while respecting the communication rule.

---

## 7. Doctor Onboarding Fee and Recurring Subscription

**Source location:** PDF page 8, Flow 05 Part 2.

### 7.1 Trial and onboarding fee

- A 30-day free trial begins.
- The source says trial-end reminders begin on day 45 from trial start, per the earlier document.
- A one-time onboarding fee of ₹2,000 is due on the 30th day after the trial ends.
- The ₹2,000 fee is a one-time charge.
- It is not monthly, quarterly, or recurring.
- The onboarding fee is separate from the recurring subscription plans.
- Once recorded as paid, it is never repeated.

### 7.2 Onboarding fee payment outcome

If the ₹2,000 onboarding fee is paid:
- Record it as a one-time fee.
- Continue to recurring subscription plan selection.

If it is not paid:
- The diagram shows a hard pause: no new consultations; existing consultations stay accessible (noted as behaviour from the earlier document).

**Important:** The final review page says the day-45 reminders and hard stop for an unpaid onboarding fee are retained from the earlier document and are unconfirmed. The source also lists whether the 1-day buffer applies to the onboarding fee as pending. Treat the onboarding-fee enforcement timing and buffer as unresolved unless separately confirmed.

### 7.3 Recurring subscription plans

The doctor selects one of the following plans:

| Plan price | Plan duration |
|---:|---:|
| ₹1,500 | 3 months |
| ₹3,000 | 6 months |
| ₹6,000 | 12 months |

### 7.4 Subscription payment outcome

- Doctor selects a recurring plan.
- Subscription payment is processed.
- If payment fails:
  - Show clear failure status.
  - Allow safe retry.
- If payment succeeds:
  - Subscription becomes active.
  - Doctor can accept new consultations.
- Renewal becomes due at the end of the selected plan period.

### 7.5 Renewal and 1-day buffer

When recurring renewal is due:
1. Check whether renewal is paid by the deadline.
2. If paid, dues are paid and normal service continues.
3. If not paid by the deadline, apply the 1-day buffer.
4. During the buffer:
   - Existing consultations continue.
   - No new consultations are allowed.
   - Patients see “Currently Unavailable”.
5. If paid within the buffer:
   - Return to normal service.
6. If not paid within the buffer:
   - Apply hard pause.
   - No new consultations are allowed.
   - Existing consultations may finish.

### 7.6 Hard pause versus buffer

| State | New consultations | Existing consultations | Patient-facing result |
|---|---|---|---|
| Normal / dues paid | Allowed, subject to other availability conditions | Continue | No pause message specified |
| 1-day buffer | Not allowed | Continue | “Currently Unavailable” |
| Hard pause | Not allowed | May finish / remain accessible as specified | “Currently Unavailable” is associated with the buffer; exact hard-pause messaging is not separately specified |
| Missing bank details only | Not disabled solely for this reason | Continue | Reminders to doctor |

### 7.7 Pending subscription decisions

- Exact recurring-plan activation date.
- Whether the 1-day buffer also applies to the ₹2,000 onboarding fee.
- Whether the hard-pause behaviour has any additional distinctions beyond the rules shown.
- Day-45 reminders and the unpaid onboarding-fee hard stop are carried over from an earlier document and are not confirmed in the review page.

---

## 8. Consultation Closure, Retention and Monthly ZIP

**Source location:** PDF page 9, Flow 06.

### 8.1 Closure event

The retention process begins when a consultation is closed by one of the supported paths:
- Doctor ends consultation.
- No-action close.
- Automatic closure after 7 days without patient upload.

### 8.2 Retention categories

The source deliberately distinguishes three categories.

#### A. Doctor view — 7 days after closure

- Doctor can view patient media and doctor-generated documents for 7 days after closure.
- After 7 days:
  - Media is deleted.
  - Documents leave the doctor dashboard.
- Documents are still included in the monthly ZIP process.

#### B. Patient documents — 90 days

- Patient can view, forward, and download doctor-generated documents for 90 days.
- This category includes prescriptions and test documents.
- Patient receives/views documents in English and the selected language.
- Patient media is not retained for patient access after closure.
- The exact starting point of the 90-day period is pending client confirmation.

#### C. Backend ledger

- Consultation ID and basic payment details remain in the backend ledger.
- Ledger information is not removed when consultation media is deleted.
- Backup and audit retention policy is pending.

### 8.3 Retention matrix

| Data/access category | Retention/access rule | Status |
|---|---|---|
| Doctor access to patient media | 7 days after consultation closure | Confirmed in flow |
| Doctor access to doctor-generated documents | 7 days after consultation closure; then removed from dashboard | Confirmed in flow |
| Patient access to doctor-generated documents | 90 days | Duration confirmed; exact start point pending |
| Patient access to patient-uploaded media | No patient media after closure | Confirmed in retention key |
| Backend ledger | Consultation ID and basic payment details remain | Confirmed |
| Backup/audit records | Not specified | Pending |

Do not interpret “documents leave the doctor dashboard” as “documents are immediately deleted from every system.” The source separately states that documents remain in the monthly ZIP and that the ledger remains.

### 8.4 Monthly ZIP generation

**Schedule:** 2nd day of every month.

**Scope:** Closed consultations from the preceding month.

For each doctor:
1. Check whether the doctor used the application in the preceding month.
2. If yes:
   - Collect documents of that doctor's closed consultations from the preceding month.
   - Create one ZIP package for that doctor.
   - Do not combine multiple doctors into one ZIP.
   - Add the consultation/payment ledger.
   - Email the ZIP to the respective doctor.
   - Email the ZIP to Deepak Sir.
3. If no:
   - Do not send a ZIP.
   - Do not send an email.
   - Do not send a reminder.

### 8.5 Monthly ZIP invariants

- One ZIP per doctor.
- Closed consultations only.
- Preceding-month consultation scope.
- Generated on the 2nd of every month.
- Includes consultation/payment ledger.
- Sent by email to the doctor and Deepak Sir.
- No ZIP, email, or reminder for a doctor who did not use the application in the preceding month.
- Email is used only for the monthly ZIP process.

### 8.6 Open retention decisions

- Exact start point of the 90-day patient document-retention period.
- Backup and audit retention policy.

---

## 9. Patient Profile, Family Members and Consultation History

**Source location:** PDF page 10, Flow 07.

### 9.1 Profile access

1. Patient opens the platform.
2. Patient logs in using a mobile number.
3. Patient opens the mobile-number-based patient profile.

### 9.2 Profile capabilities

The profile provides access to:
- View/add family members.
- View consultation history.

### 9.3 Family member consultation

- Patient can start a consultation for themselves or a family member.
- Each person has a separate consultation.
- The source specifies one consultation per person.
- Starting a new consultation requires opening the doctor's referral link and paying ₹101 for that new consultation.
- If the doctor is paused/not accepting new consultations, show the “Currently Unavailable” pop-up.
- A new consultation receives a new unique consultation ID and separate record.

### 9.4 Consultation history

History shows:
- Previous doctor's name.
- Previous doctor's profile image.
- Full doctor profile is not accessible from this history view.

### 9.5 Prescription access

Patients can:
- View prescriptions.
- Download prescriptions.
- Share prescriptions.

Prescriptions are available in:
- English.
- The selected language/mother tongue.

Patients cannot edit prescriptions.

### 9.6 Consult Again

A “Consult Again” option is available in consultation history. The patient uses the doctor's referral link and pays ₹101 for a new consultation.

### 9.7 Multiple doctors

The source permits simultaneous consultations with multiple doctors. Each consultation has:
- Its own unique consultation ID.
- Its own separate record.

Do not merge separate doctor consultations into one consultation record.

---

## 10. Multilingual System

**Source location:** PDF page 11, Flow 08.

### 10.1 Language responsibilities

The source defines a clear separation:

| Area | Language behaviour |
|---|---|
| Patient language selection | Patient selects preferred language at the patient end |
| Patient-facing screens | Display in the selected language |
| Doctor interface / clinical writing | English only |
| Doctor-created prescription, test details and advice | Written in English |
| Patient prescription output | English plus selected language/mother tongue |

### 10.2 Flow

1. Doctor creates a referral invitation in English plus additional languages selected by the doctor.
2. Patient opens the referral invitation/application.
3. Patient selects preferred language.
4. Patient-facing screens appear in that selected language.
5. Patient submits problem and symptoms.
6. Doctor reviews the submission.
7. Doctor writes prescription, test details, and advice in English.
8. Patient receives the prescription in both English and the selected language/mother tongue.

### 10.3 Confirmed language rules

- Language is selected from the patient's end.
- Selected language appears on the patient end only.
- Doctors write clinical information in English.
- Patients receive prescriptions in both English and mother tongue/selected language.
- Doctor never selects or writes in the patient's language.

### 10.4 Pending technical consideration

The source does not define how the patient-language version is produced from the doctor's English text.

Do not assume:
- A particular translation provider.
- Machine translation versus human translation.
- Translation review/approval workflow.
- Medical terminology glossary.
- Translation fallback behaviour.

These are technical/product decisions that require definition.

---

## 11. Patient Document and Media Upload Validation

**Source location:** PDF page 12, Flow 09.

### 11.1 Responsibility boundary

- Patients upload supporting documents and images/media.
- Doctors create clinical documents.
- Video upload is disabled.
- Only approved document and image formats are accepted.

### 11.2 Per-file validation workflow

For each uploaded file:

1. Patient uploads supporting document/image.
2. Check whether the file is a video.
   - If yes: reject this file because video upload is disabled.
3. If not a video, check whether the format is an approved document/image format.
   - If no: reject this file.
4. If format is approved, run automated content check for pornographic content.
5. If content is not flagged:
   - Accept the file.
6. If content is flagged:
   - Ask the patient to confirm medical relevance.
   - If medical relevance is confirmed: accept the file without manual review.
   - If medical relevance is not confirmed: reject this file only.
7. Other valid files continue through the process.

### 11.3 Upload validation rules

- Validation is per file.
- Reject only the affected file; do not automatically reject all other valid files in the same upload batch.
- Video upload is disabled.
- Only approved document/image formats are accepted.
- Adult clinical images may be allowed for legitimate medical purposes.
- Flagged adult clinical images require patient confirmation of medical relevance.
- The current workflow has no manual review.
- Other valid files continue even if one file is rejected.

### 11.4 Under-18 media handling

**Status: DECISION ON HOLD.**

The source explicitly says:
- No detection logic is defined.
- No escalation logic is defined.
- No enforcement logic is defined.

Do not invent age detection, parental consent, moderation escalation, account suspension, manual review, or enforcement behaviour. This area requires an explicit client decision.

### 11.5 Unspecified upload details

The source does not list:
- Exact accepted file extensions/MIME types.
- Maximum file size.
- Maximum number of files.
- Image resolution limits.
- Malware scanning rules.
- File naming rules.
- Upload retry behaviour.
- Storage encryption or access-control implementation.

Treat these as unspecified technical requirements, not implied defaults.

---

## 12. Notifications and Communication Rules

This section consolidates notification rules across the flows.

### 12.1 Channel rule

- **In-software/browser notifications:** all normal operational notifications.
- **Email:** only for monthly ZIP delivery.

### 12.2 Events with in-software/browser notifications

The diagrams explicitly show or state software notifications for:
- Doctor notification when a paid consultation becomes active.
- Patient notification when tests are requested.
- Patient notification when a consultation automatically closes because no test results were uploaded within 7 days.
- Patient notification when a prescription is sent.
- Notification to Deepak Rohella for every new doctor registration.

The source also refers generally to operational software alerts.

### 12.3 Email events

Email is used for:
- Monthly ZIP to the respective doctor.
- Monthly ZIP to Deepak Sir.

No other email use is confirmed by the global communication rule.

### 12.4 Notification conflict requiring resolution

A rejected doctor must receive the specific NMC rejection reason, but the account is deleted. The review page asks how the reason reaches the doctor after account deletion, while the general rule limits email to monthly ZIP. This is an unresolved channel/access problem.

---

## 13. Consolidated Business Rules and Invariants

This section is intended for AI retrieval and QA rule extraction.

### 13.1 Patient and referral

- `BR-PAT-001`: Patients do not self-register independently; entry begins through a doctor's referral link.
- `BR-PAT-002`: Doctor code/passcode is autofilled from the embedded referral link.
- `BR-PAT-003`: Patient enters a mobile number.
- `BR-PAT-004`: No patient approval list exists in the confirmed flow.
- `BR-PAT-005`: No patient/family-member consent step exists in the confirmed flow.
- `BR-PAT-006`: Every new consultation costs ₹101.
- `BR-PAT-007`: If doctor is not accepting new consultations, show “Currently Unavailable” and prevent consultation start.
- `BR-PAT-008`: Each person has a separate consultation.
- `BR-PAT-009`: Multiple consultations with multiple doctors may exist simultaneously.

### 13.2 Payment

- `BR-PAY-001`: ₹101 is paid through Razorpay to Deepak Rohella's account.
- `BR-PAY-002`: Consultation activates only after payment is verified.
- `BR-PAY-003`: A success-looking screen is not proof of payment.
- `BR-PAY-004`: Delayed/unclear status remains under verification and does not activate the consultation.
- `BR-PAY-005`: Manual look-over uses the gateway backend status code.
- `BR-PAY-006`: Failed payment shows clear failure status and a prebuilt clarification message.
- `BR-PAY-007`: Safe retry is available for failed/abandoned payment.
- `BR-PAY-008`: Verified payment causes a unique consultation ID to be generated and a patient profile to be created/linked.

### 13.3 Consultation

- `BR-CON-001`: Doctor must attend every paid consultation.
- `BR-CON-002`: Doctor cannot reject or cancel after ₹101 is paid.
- `BR-CON-003`: Each consultation has its own unique ID, record, and status.
- `BR-CON-004`: Patient uploads supporting files; doctor creates clinical documents.
- `BR-CON-005`: Doctor may request tests with or without a prescription.
- `BR-CON-006`: Test request creates a 7-day patient upload window; precise start/restart semantics are pending.
- `BR-CON-007`: No upload within 7 days automatically closes the consultation and triggers an in-app notice.
- `BR-CON-008`: Additional test requests/revisions remain in the same consultation/file.
- `BR-CON-009`: Doctor can end consultation without a confirmation step.
- `BR-CON-010`: No-action close is supported.
- `BR-CON-011`: Patient can view/download/share prescription but cannot edit it.

### 13.4 Doctor registration and verification

- `BR-DOC-001`: Medical registration number is mandatory.
- `BR-DOC-002`: State/registration authority is mandatory.
- `BR-DOC-003`: Doctor can edit registration form during registration.
- `BR-DOC-004`: No separate admin approval is required for application use after registration completion.
- `BR-DOC-005`: Backend team verifies NMC registration online.
- `BR-DOC-006`: Deepak Rohella receives a software notification for each new doctor registration.
- `BR-DOC-007`: Verified NMC profile remains active.
- `BR-DOC-008`: Rejected NMC profile is notified with the specific reason and account is deleted.
- `BR-DOC-009`: Rejection-reason delivery after deletion is unresolved.
- `BR-DOC-010`: Missing bank details cause reminders only, not a hard pause.

### 13.5 Subscription

- `BR-SUB-001`: Free trial duration is 30 days.
- `BR-SUB-002`: ₹2,000 onboarding fee is one-time and separate from recurring plans.
- `BR-SUB-003`: Recurring plans are ₹1,500/3 months, ₹3,000/6 months, and ₹6,000/12 months.
- `BR-SUB-004`: Successful recurring payment activates subscription and allows new consultations.
- `BR-SUB-005`: Failed subscription payment shows clear failure status and safe retry.
- `BR-SUB-006`: Missed recurring payment has a 1-day buffer.
- `BR-SUB-007`: During buffer, existing consultations continue but new consultations are blocked.
- `BR-SUB-008`: Patients see “Currently Unavailable” during the buffer.
- `BR-SUB-009`: Unpaid after buffer causes hard pause; no new consultations; existing consultations may finish.
- `BR-SUB-010`: Missing bank details alone never cause hard pause.
- `BR-SUB-011`: Onboarding-fee buffer/hard-stop details and recurring-plan activation date remain pending.

### 13.6 Retention and ZIP

- `BR-RET-001`: Doctor view of media and doctor-generated documents lasts 7 days after closure.
- `BR-RET-002`: After 7 days, media is deleted and documents leave the doctor dashboard.
- `BR-RET-003`: Patient can access doctor-generated documents for 90 days.
- `BR-RET-004`: Patient media is not available after closure.
- `BR-RET-005`: Consultation ID and basic payment details remain in backend ledger.
- `BR-RET-006`: Monthly ZIP is generated on the 2nd of each month.
- `BR-RET-007`: ZIP includes closed consultations from the preceding month.
- `BR-RET-008`: One ZIP is created per doctor, not one combined ZIP.
- `BR-RET-009`: ZIP includes consultation/payment ledger.
- `BR-RET-010`: ZIP is emailed to the doctor and Deepak Sir.
- `BR-RET-011`: No ZIP/email/reminder is sent if doctor did not use the application in the preceding month.
- `BR-RET-012`: 90-day retention start point and backup/audit retention remain pending.

### 13.7 Language

- `BR-LANG-001`: Patient selects preferred language.
- `BR-LANG-002`: Selected language is used on patient-facing screens only.
- `BR-LANG-003`: Doctors write clinical content in English.
- `BR-LANG-004`: Patient receives prescriptions in English and selected language/mother tongue.
- `BR-LANG-005`: Patient-language generation mechanism is unspecified/pending technical definition.

### 13.8 Upload validation

- `BR-UP-001`: Patient uploads supporting documents/images.
- `BR-UP-002`: Video upload is disabled.
- `BR-UP-003`: Only approved document/image formats are accepted.
- `BR-UP-004`: Automated content check checks for pornographic content.
- `BR-UP-005`: Flagged content triggers patient confirmation of medical relevance.
- `BR-UP-006`: Confirmed medical relevance allows acceptance without manual review.
- `BR-UP-007`: If relevance is not confirmed, reject only that file.
- `BR-UP-008`: Other valid files continue.
- `BR-UP-009`: Under-18 media handling is on hold; no detection/escalation/enforcement is defined.

---

## 14. State Models for AI and Software Analysis

The following state models are a structured restatement of the source. They are conceptual states, not a claim that these exact enum values exist in the software.

### 14.1 Consultation lifecycle

```text
REFERRAL_OPENED
    |
    v
MOBILE_NUMBER_ENTERED
    |
    v
NEW_CONSULTATION_REQUESTED
    |
    +---- Doctor unavailable ----> BLOCKED_CURRENTLY_UNAVAILABLE
    |
    v
PAYMENT_PENDING
    |
    +---- Failed/abandoned -------> PAYMENT_FAILED (safe retry)
    |
    +---- Delayed/unclear --------> UNDER_VERIFICATION
    |                                  |
    |                                  +--> Confirmed failed --> PAYMENT_FAILED
    |                                  |
    |                                  +--> Confirmed paid ----+
    |                                                        |
    +---------------- Verified payment ----------------------+
                                                             |
                                                             v
                                                     CONSULTATION_ACTIVE
                                                             |
                                                             v
                                                    DOCTOR_REVIEW
                                                             |
                                +----------------------------+------------------+
                                |                                               |
                                v                                               v
                           TESTS_REQUESTED                                PRESCRIPTION_ONLY
                                |                                               |
                                v                                               |
                         WAITING_FOR_RESULTS                                  |
                                |                                               |
                 +--------------+---------------+                              |
                 |                              |                              |
                 v                              v                              |
          Results uploaded                 No upload in 7 days                 |
                 |                              |                              |
                 v                              v                              |
           DOCTOR_REVIEW                 AUTO_CLOSED                            |
                 |                                                             |
       +---------+---------+                                                   |
       |                   |                                                   |
       v                   v                                                   |
  More tests          No more tests                                             |
       |                   |                                                   |
       +--> same file       v                                                   |
            / next       FINAL_PRESCRIPTION <----------------------------------+
            test loop          |
                               v
                       ADVICE_AND_FOLLOW_UP
                               |
                               v
                      PRESCRIPTION_DELIVERED
                               |
                               v
                       CONSULTATION_CLOSED
                               |
             +-----------------+------------------+
             |                 |                  |
             v                 v                  v
       Doctor ends        No-action close     Auto-close
```

**Caution:** The precise start and restart semantics for the 7-day test upload period are pending. The diagram above is a conceptual lifecycle only.

### 14.2 Payment state model

```text
PAYMENT_INITIATED
    |
    v
GATEWAY_STATUS_RECEIVED
    |
    +---- Verified paid ------> PAYMENT_VERIFIED --> ACTIVATE CONSULTATION
    |
    +---- Failed/abandoned ---> PAYMENT_FAILED --> SHOW FAILURE + SAFE RETRY
    |
    +---- Delayed/unclear ----> UNDER_VERIFICATION
                                  |
                                  v
                           MANUAL LOOK-OVER
                                  |
                     +------------+------------+
                     |                         |
                     v                         v
              Confirmed paid            Confirmed failed
                     |                         |
                     v                         v
             PAYMENT_VERIFIED            PAYMENT_FAILED
                     |
                     v
             ACTIVATE CONSULTATION
```

### 14.3 Doctor NMC verification model

```text
DOCTOR_REGISTRATION
    |
    v
MANDATORY_DETAILS_ENTERED
    |
    v
BANK_DETAILS_PROVIDED (or reminders continue)
    |
    v
REGISTRATION_COMPLETE
    |
    +---- Doctor can use application while verification is arranged
    |
    v
BACKEND NMC VERIFICATION
    |
    +---- Verified ----> PROFILE_ACTIVE
    |
    +---- Rejected ----> SPECIFIC_REASON_NOTIFICATION --> ACCOUNT_DELETED
```

**Open issue:** delivery of the rejection reason after account deletion is unresolved.

### 14.4 Subscription model

```text
FREE_TRIAL (30 days)
    |
    v
TRIAL_END / ONBOARDING FEE PROCESS
    |
    v
ONE-TIME ₹2,000 ONBOARDING FEE
    |
    +---- Paid ----> SELECT RECURRING PLAN
    |
    +---- Unpaid --> HARD-PAUSE SHOWN IN DIAGRAM
                     (timing/buffer requires confirmation)
    |
    v
RECURRING PLAN PAYMENT
    |
    +---- Failed --> FAILURE STATUS + SAFE RETRY
    |
    +---- Success -> SUBSCRIPTION_ACTIVE
                         |
                         v
                    RENEWAL DUE
                         |
                +--------+--------+
                |                 |
                v                 v
              Paid             Unpaid
                |                 |
                v                 v
          NORMAL SERVICE      1-DAY BUFFER
                                  |
                         +--------+--------+
                         |                 |
                         v                 v
                      Paid in          Not paid in
                      buffer           buffer
                         |                 |
                         v                 v
                  NORMAL SERVICE      HARD PAUSE
```

### 14.5 Retention timeline

```text
CONSULTATION CLOSED
    |
    +--> DOCTOR ACCESS: 7 days after closure
    |       |
    |       +--> After 7 days: media deleted; documents leave doctor dashboard
    |                            (documents remain in monthly ZIP process)
    |
    +--> PATIENT DOCUMENT ACCESS: 90 days
    |       |
    |       +--> Exact start point: PENDING
    |
    +--> PATIENT MEDIA ACCESS: none after closure
    |
    +--> BACKEND LEDGER: consultation ID + basic payment details remain
            |
            +--> Backup/audit retention: PENDING
```

---

## 15. Pending Client and Technical Decisions — Do Not Assume

The following items are explicitly unresolved in the source review page or are identified there as further analysis points.

| ID | Open decision | Why it matters | Current status |
|---|---|---|---|
| `OPEN-01` | Recurring-plan activation date | Determines when plan duration and renewal cycle begin. | Pending client confirmation |
| `OPEN-02` | Under-18 media detection and enforcement workflow | Determines detection, escalation, and enforcement for under-18 media. | Decision on hold |
| `OPEN-03` | Exact starting point of the 90-day patient document-retention period | Determines the date from which patient document access expires. | Pending client confirmation |
| `OPEN-04` | Backup and audit retention policy | Determines how long backup/audit copies remain after operational retention expires. | Pending client/technical decision |
| `OPEN-05` | How NMC rejection reason reaches doctor after account deletion | Account is deleted, but the doctor must receive a specific reason; email is otherwise restricted to monthly ZIP. | Unresolved |
| `OPEN-06` | Start of 7-day test-result upload window | Determines when the upload deadline begins. | Pending |
| `OPEN-07` | Whether 7-day window restarts after additional test requests | Determines deadline behaviour for repeated test cycles. | Pending |
| `OPEN-08` | Whether 1-day buffer applies to ₹2,000 onboarding fee | Determines whether onboarding-fee non-payment gets a buffer. | Pending |
| `OPEN-09` | Day-45 reminders and hard stop for unpaid onboarding fee | These are carried forward from the earlier document and not confirmed in this revision. | Unconfirmed |
| `OPEN-10` | Whether hard pause has any behaviour beyond the rules shown | Prevents assumptions about existing consultation access or other restrictions. | Pending clarification |
| `OPEN-11` | How patient-language prescription is produced from English clinical text | Determines translation/localisation mechanism and quality process. | Technical decision pending |
| `OPEN-12` | Mapping of gateway status codes to UI states | Determines correct payment-state display and activation behaviour. | Technical decision pending |

### 15.1 Decision-handling rule

When generating implementation plans, user stories, test cases, wireframes, database proposals, or code:
- List any open decision that affects the requested output.
- Use a clearly labelled placeholder where necessary.
- Do not choose a default silently.
- Do not label a pending rule as “confirmed”.
- Ask for the relevant decision before finalising dependent implementation behaviour.

---

## 16. Cross-Flow Dependencies

The flows are connected. AI analysis should preserve these dependencies.

| Starting flow | Depends on / leads to | Dependency |
|---|---|---|
| Flow 01 — Overall architecture | Flows 02–09 | Platform-level actors, services, notifications, payments, verification, documents. |
| Flow 02 — Referral/payment | Flow 03 and Flow 04 | Verified ₹101 payment activates consultation and notifies doctor. |
| Flow 02 — Referral/payment | Flow 07 | Mobile-number-based patient profile is created/linked; patient history/profile uses mobile number. |
| Flow 03A — Consultation part 1 | Flow 03B | Doctor review, tests, results, prescription preparation. |
| Flow 03B — Consultation part 2 | Flow 06 | Consultation closure triggers retention and monthly ZIP processes. |
| Flow 04 — Doctor dashboard | Flow 03 | Dashboard is the doctor's workspace for active consultation management. |
| Flow 04 — Subscription | Flow 02 | Doctor availability determines whether a new consultation can start. |
| Flow 05A — Doctor registration | Flow 05B | Registration and NMC verification precede/overlap onboarding/subscription workflow. |
| Flow 05B — Subscription | Flow 04 and Flow 02 | Subscription state controls ability to accept new consultations. |
| Flow 06 — Retention/ZIP | Flow 03 and Flow 04 | Closed consultations enter retention; closed consultation documents enter monthly ZIP scope. |
| Flow 07 — Patient profile/history | Flow 02 and Flow 03 | Consult Again/new family-member consultation creates a new paid consultation. |
| Flow 08 — Multilingual | Flow 02 and Flow 03 | Patient language selection affects patient-facing screens and prescription output. |
| Flow 09 — Upload validation | Flow 03 | Patient supporting documents/images are uploaded during consultation. |

---

## 17. Suggested QA and Acceptance-Test Coverage

These are test scenarios derived from the source requirements. They are not additional product requirements.

### 17.1 Referral and payment tests

- Patient opens a valid doctor referral link and sees the embedded doctor code/passcode autofilled.
- Patient can enter a mobile number and start the new consultation flow.
- Doctor unavailable state displays “Currently Unavailable” and blocks consultation start.
- Available doctor leads patient to ₹101 Razorpay payment.
- Verified payment activates consultation and creates a unique consultation ID.
- Successful-looking client redirect without verified backend payment does not activate consultation.
- Delayed/unclear payment displays under-verification and does not activate consultation.
- Manual look-over updates UI from gateway backend status code.
- Failed/abandoned payment shows failure status and prebuilt clarification message.
- Failed/abandoned payment allows safe retry.
- No patient approval list is inserted.
- No patient/family-member consent step is inserted.

### 17.2 Consultation tests

- Patient can submit problem, symptoms, and supporting documents.
- Doctor can review patient submission.
- Doctor can request tests with or without prescription.
- Test request generates patient notification.
- Patient can upload results during the 7-day window.
- No upload within the specified 7-day window closes consultation automatically and notifies patient.
- Doctor can review uploaded results.
- Additional tests remain in the same consultation/file.
- Prescription-only path works without test request.
- Doctor can add advice and follow-up instructions.
- Doctor can review/edit prescription in the same consultation file.
- Patient receives prescription notification.
- Patient can view/download/share prescription.
- Patient cannot edit prescription.
- Doctor cannot reject/cancel a paid consultation.
- Doctor can end consultation without a confirmation step.
- No-action close is supported.

**Test-case dependency:** Exact timer start/restart rules must be confirmed before time-bound test cases can be finalised.

### 17.3 Doctor registration tests

- Registration requires medical registration number.
- Registration requires state/registration authority.
- Doctor can edit registration form during registration.
- Bank details are requested.
- Missing bank details trigger reminders.
- Missing bank details alone do not cause hard pause.
- Registration completion does not require separate admin approval.
- Backend NMC verification is performed online.
- Deepak Rohella receives a software notification for each new registration.
- Verified NMC profile remains active.
- Rejected NMC profile receives a specific reason and account is deleted.

**Test-case dependency:** Rejection-reason delivery after account deletion requires a confirmed mechanism.

### 17.4 Subscription tests

- Doctor receives a 30-day free trial.
- ₹2,000 onboarding fee is recorded once and never repeated.
- Recurring plan options and durations match the specified amounts.
- Failed recurring payment shows failure and safe retry.
- Successful recurring payment activates subscription.
- Missed recurring renewal triggers a 1-day buffer.
- During buffer, existing consultations continue and new consultations are blocked.
- During buffer, patient sees “Currently Unavailable”.
- Payment within buffer restores normal service.
- Failure to pay within buffer triggers hard pause.
- Existing consultations may finish during hard pause.

**Test-case dependency:** Recurring activation date and onboarding-fee timing/buffer must be confirmed.

### 17.5 Retention and ZIP tests

- Doctor retains access for 7 days after closure.
- After 7 days, media is deleted and documents leave doctor dashboard.
- Patient documents remain accessible for 90 days from the confirmed start point.
- Patient media is not available after closure.
- Backend ledger retains consultation ID and basic payment details.
- Monthly ZIP job runs on the 2nd.
- ZIP contains only closed consultations from preceding month.
- Each doctor receives a separate ZIP.
- ZIP contains consultation/payment ledger.
- ZIP is emailed to doctor and Deepak Sir.
- No ZIP/email/reminder is sent to a doctor who did not use the app in preceding month.

**Test-case dependency:** 90-day start point and backup/audit retention require confirmation.

### 17.6 Language tests

- Patient can select preferred language.
- Patient-facing screens display selected language.
- Doctor clinical-writing interface/content remains English.
- Patient receives prescription in English and selected language.
- Doctor does not select or write in patient language.

**Test-case dependency:** Translation/generation method and failure behaviour need technical definition.

### 17.7 Upload tests

- Video file is rejected.
- Unapproved document/image format is rejected.
- Approved document/image format reaches automated content check.
- Unflagged file is accepted.
- Flagged file asks patient to confirm medical relevance.
- Confirmed medical relevance allows acceptance without manual review.
- Unconfirmed relevance rejects only that file.
- Other valid files continue.
- Under-18 handling is not implemented as an assumed workflow before decision.

---

## 18. Data Concepts Identified by the Workflow

This section lists conceptual information objects that appear in the diagrams. It is **not** a database schema.

| Conceptual object | Source-supported information |
|---|---|
| Doctor profile | Personal/professional details, medical registration number, state/authority, bank details, NMC verification outcome, profile status. |
| Referral invitation/link | Doctor code/passcode embedded/autofilled; doctor shares link; invitation may support English plus additional languages selected by doctor. |
| Patient profile | Mobile-number-based profile; family members; consultation history. |
| Family member | A person for whom a separate consultation can be started. |
| Consultation | Unique consultation ID, separate record, status, doctor, patient/person, problem, symptoms, supporting files, tests, prescription, advice, closure. |
| Payment record | ₹101 consultation payment, Razorpay status, basic payment details in backend ledger. |
| Subscription | Free trial, one-time onboarding fee, recurring plan, payment/renewal state, buffer/hard-pause state. |
| Patient-uploaded media | Supporting documents/images subject to per-file validation and retention rules. |
| Doctor-generated documents | Prescriptions and test documents; doctor view and patient view have separate retention periods. |
| Prescription | Doctor-written English clinical content; patient output in English and selected language; patient can view/download/share but not edit. |
| Notification | In-software/browser operational alert; monthly ZIP email is the email exception. |
| Monthly ZIP | One per doctor; closed consultations from preceding month; includes documents and consultation/payment ledger. |
| Backend ledger | Consultation ID and basic payment details remain after media deletion. |

Do not assume fields, relationships, indexes, storage providers, or schema constraints not listed here.

---

## 19. Terminology and Status Glossary

| Term | Meaning in this specification |
|---|---|
| Referral link | Doctor-shared link through which a patient enters the platform. |
| Doctor code/passcode | Code embedded in the referral link and autofilled for the patient. |
| New consultation | A separately paid consultation started for a patient or family member. |
| Verified payment | Payment status confirmed from gateway/backend status; required for activation. |
| Under verification | Delayed/unclear payment status; consultation must not activate yet. |
| Safe retry | Ability to retry after failed/abandoned payment or failed subscription payment. |
| Currently Unavailable | Patient-facing message when doctor is not accepting new consultations, including subscription buffer conditions. |
| NMC verification | Backend team's online verification of the doctor's medical registration. |
| One-time onboarding fee | ₹2,000 fee, separate from recurring plans and not repeated. |
| Recurring subscription | One of ₹1,500/3 months, ₹3,000/6 months, or ₹6,000/12 months. |
| 1-day buffer | Period after missed recurring payment during which existing consultations continue but new consultations are blocked. |
| Hard pause | State in which no new consultations are allowed; existing consultations may finish as specified. |
| Doctor view retention | Doctor's access to media and doctor-generated documents for 7 days after closure. |
| Patient document retention | Patient's access to doctor-generated documents for 90 days; start point pending. |
| Backend ledger | Consultation ID and basic payment details that remain after media deletion. |
| Monthly ZIP | Doctor-specific package generated on the 2nd for preceding-month closed consultations. |
| Medical relevance confirmation | Patient confirmation requested when automated content check flags a file. |
| Under-18 media handling | On-hold area with no detection, escalation, or enforcement logic defined. |

---

## 20. Explicit Non-Requirements / Things Not Established by the Source

Do not claim the source specifies any of the following:

- Independent patient self-registration.
- Patient approval list.
- Patient or family-member consent workflow.
- Doctor ability to reject/cancel a paid consultation.
- Patient ability to edit a doctor-issued prescription.
- Patient media access after consultation closure.
- Video upload support.
- Manual moderation/review of flagged files in the current workflow.
- A defined under-18 media detection/enforcement process.
- A specific translation engine or translation provider.
- A database schema or API contract.
- A specific technology stack, cloud provider, or deployment topology.
- Exact gateway status-code mapping.
- Refund/cancellation policy for payment.
- Exact payment retry limits or timeouts.
- Exact accepted file formats or file-size limits.
- Exact backup/audit retention period.
- Exact start point for the 90-day patient document period.
- Exact start/restart rules for the 7-day test upload period.
- Exact recurring-plan activation date.
- Confirmed onboarding-fee buffer or final unpaid-fee enforcement timeline.

These items may be designed later, but they must not be attributed to the supplied flow as confirmed requirements.

---

## 21. AI Output Expectations for Future Work

When using this specification to perform a downstream task, an AI should:

1. Identify which flow(s) the task concerns.
2. Extract only the relevant confirmed requirements.
3. List any pending decisions that affect the requested deliverable.
4. Preserve all monetary values, durations, notification channels, and role responsibilities exactly.
5. Keep patient-uploaded files distinct from doctor-generated clinical documents.
6. Keep each consultation's identity and lifecycle separate.
7. Keep payment verification separate from client-side payment appearance.
8. Keep doctor subscription availability separate from the status of already-active consultations.
9. Keep the three retention categories separate:
   - Doctor access: 7 days after closure.
   - Patient doctor-generated documents: 90 days, start point pending.
   - Backend ledger: consultation ID and basic payment details remain.
10. Keep monthly ZIP scope limited to each doctor's closed consultations from the preceding month, with one ZIP per doctor.
11. Never turn a pending item into a fixed implementation decision.
12. If a request requires information absent from the source, explicitly say that the source does not specify it.

### Recommended answer structure for future AI analysis

When asked to analyse, design, or implement a feature, respond with:
- **Source flow(s) involved**
- **Confirmed requirements**
- **Actors and permissions**
- **Main process**
- **Decision branches and exception handling**
- **State changes**
- **Notifications**
- **Retention/data impact**
- **Dependencies on other flows**
- **Pending decisions**
- **Assumptions (if any; clearly labelled and not treated as requirements)**
- **Acceptance criteria / test cases**

---

## 22. Source Page Index

| PDF page | Flow / section | Main subject |
|---:|---|---|
| 1 | Cover and scope | Version, included flows, source limitations, notification/payment principles |
| 2 | Flow 01 | Overall system architecture |
| 3 | Flow 02 | Patient referral, registration, ₹101 payment and payment states |
| 4 | Flow 03 Part 1 | Patient submission, doctor review, test request and 7-day upload loop |
| 5 | Flow 03 Part 2 | Advice, prescription delivery and consultation closure |
| 6 | Flow 04 | Doctor dashboard, concurrent consultations, document access and subscription buffer |
| 7 | Flow 05 Part 1 | Doctor registration, mandatory details, NMC verification and rejection |
| 8 | Flow 05 Part 2 | Free trial, one-time onboarding fee and recurring subscriptions |
| 9 | Flow 06 | Closure, 7-day doctor view, 90-day patient documents, ledger and monthly ZIP |
| 10 | Flow 07 | Patient profile, family members, consultation history and Consult Again |
| 11 | Flow 08 | Patient language selection and English-only doctor clinical writing |
| 12 | Flow 09 | Per-file document/media validation and under-18 handling hold |
| 13 | Review | Confirmed revisions and pending client/technical decisions |

---

## 23. Final Interpretation Guardrail

The source describes a workflow in which **verified payment activates a consultation; the doctor is responsible for every paid consultation; tests, prescriptions, and closure occur within that consultation's record; subscription status controls new consultation intake; retention rules differ by user/data category; and monthly ZIP delivery is doctor-specific.**

This summary does not override the detailed rules or open decisions above.

**End of specification.**
