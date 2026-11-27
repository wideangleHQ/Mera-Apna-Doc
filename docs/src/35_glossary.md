# Glossary

| Term | Meaning |
|---|---|
| **Abandoned payment** | S2 term for a payment the patient did not complete; treated as `FAILED` (`DL-29`) |
| **Advice / follow-up** | Doctor's non-prescription instructions, part of the prescription file (`CON-08`) |
| **Auto-close** | Closure 7 days after a test request with no upload (`CON-07`) |
| **Backend verifier** | Operations staff who verify NMC online and look over unclear payments |
| **Buffer (1-day)** | Grace period after a missed recurring renewal; new consultations blocked, existing continue (`BR-14`) |
| **Consult Again** | History action that starts a fresh paid consultation (`PRO-06`) |
| **Consultation** | One paid unit of care with a unique ID, record and status |
| **Currently Unavailable** | Patient-facing pop-up when the doctor is not accepting new consultations |
| **DCE** | Data Collection and Directory Engine — separate subsystem, scope pending |
| **Deepak Rohella / Deepak Sir** | Platform owner; receives payments, alerts and ZIPs |
| **Doctor code** | Code embedded in the referral link, autofilled and locked (S2 also says "passcode") |
| **Doctor-generated document** | Prescription or test document written by the doctor; distinct from patient media |
| **DPDP Act** | Digital Personal Data Protection Act, 2023 (India) |
| **Family member** | Person under a patient profile for whom a separate consultation can be started |
| **Hard pause** | Doctor state after the buffer expires unpaid; new consultations blocked |
| **Idempotent** | Safe to repeat: processing the same event twice has the same effect as once |
| **In-software / browser notification** | The channel for all operational alerts |
| **Ledger** | Backend record of consultation ID and basic payment details; survives media deletion |
| **Manual look-over** | Verifier review of an Under verification payment using the gateway status code |
| **Media** | Patient-uploaded documents and images |
| **Monthly ZIP** | Per-doctor package generated on the 2nd of each month |
| **NMC** | National Medical Commission |
| **No action needed – Close consult** | Doctor closure option when no further action is required |
| **Onboarding fee** | One-time ₹2,000 doctor charge; never recurring |
| **Passkey rule** | Original-brief patient code (doctor name letters + mobile digits); not adopted |
| **Patient profile** | Permanent, mobile-number-based patient record |
| **Plan** | Recurring doctor subscription: ₹1,500 / 3 m, ₹3,000 / 6 m, ₹6,000 / 12 m |
| **Prebuilt clarification message** | Message sent to the patient on payment failure (wording not supplied) |
| **Razorpay** | Payment gateway for ₹101 patient consultations |
| **Referral link** | Doctor-shared link that is the only patient entry point |
| **Safe retry** | Retrying a failed payment without risk of duplicate charge or consultation |
| **Telemedicine Practice Guidelines** | Telemedicine Practice Guidelines, 2020 (India) |
| **Trial** | 30-day free period from doctor registration |
| **Under verification** | Payment state for delayed/unclear status; consultation must not activate |
| **Verified payment** | Payment confirmed server-side from gateway status; the only trigger for activation |
| `[C]` / `[P]` / `[R]` | Confirmed / Pending / Recommended |
