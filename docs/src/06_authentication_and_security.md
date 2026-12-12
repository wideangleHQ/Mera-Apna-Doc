# Authentication and Security

> **Summary.** Doctors log in with mobile number and password. Patients sign in with a personal invitation link plus the invited mobile number ([entry](09_patient_referral_and_registration.md)); there is no OTP, and whether more is needed is **undecided**. Most security controls in S1 are recommendations rather than confirmed requirements. No control can be verified because no code exists.

## Status overview

| Control | Requirement | Source status | Implementation |
|---|---|---|---|
| Doctor login: mobile number + password | `REG-10` | `[C]` | Not verified |
| Doctor password reset | `REG-10` | `[C]` (mechanism unspecified) | Not verified |
| Patient authentication after referral link | `REF-07` | `[P]` — `OI-10` | Not verified |
| HTTPS/TLS everywhere; encryption at rest | `NFR-01` | `[C]` | Not verified |
| Role-based data isolation | `NFR-02` | `[C]` | Not verified |
| Salted password hashing | `NFR-03` | `[R]` | Not verified |
| Signed payment callbacks; no card storage | `NFR-04` | `[R]` | Not verified |
| Referral-link safeguards (expiry, binding, OTP) | `NFR-05` | `[R]` | Not verified |
| Audit of sensitive actions | `NFR-07` | `[C]` | Not verified |
| Session handling | — | Not specified | — |
| Token handling | — | Not specified | — |
| Rate limiting | — | Not specified | — |

## Doctor authentication

1. Doctor enters mobile number and password (`REG-10`).
2. On success, the doctor reaches the dashboard — even before NMC verification (`REG-05`).
3. Password reset is available; delivery channel not specified. Because email is ZIP-only (S1 §2.4), an email reset link would conflict with the channel rule. **Pending client confirmation** — `HOI-08`.

Password storage: `NFR-03` recommends a modern salted hashing algorithm. **Technical recommendation — requires review/approval.**

## Patient authentication

<div class="callout pending">

**Pending client confirmation (`OI-10`).** S1 mentions OTP only as an example. The original brief's *passkey* rule — first 3 letters of the doctor's name + last 4 digits of the doctor's mobile — is called **predictable** by S1 (`NFR-05`). It is not adopted.

</div>

What is confirmed:

- The patient is identified by mobile number (`REF-03`, `PRO-01`).
- The doctor code comes from the link and is locked (`REF-02`).

What is recommended (`NFR-05` `[R]`):

| Safeguard | Purpose |
|---|---|
| Referral-link expiry | Limit the window for a forwarded link to be abused |
| Single-patient binding | A link cannot be reused by an unrelated person |
| OTP to the patient's mobile | Proves the person controls the mobile number that owns the profile |

Without one of these, anyone who knows a patient's mobile number and has any of the doctor's links could open that patient's profile. This is the most important open security decision. See risk `RK-01` in [Known Gaps](32_known_gaps_and_pending_decisions.md#risks).

## Authorisation

The only confirmed rule is `NFR-02`: doctors see only their own patients/consultations; patients see only their own records. Enforcement points:

1. **Every** read of a consultation, file, prescription or ledger entry checks ownership on the server.
2. Time-based rules (7-day doctor window, 90-day patient document window, patient media cut-off at closure) are evaluated on the server at access time.
3. File access should not rely on unguessable URLs alone. **Technical recommendation — requires review/approval** (`TR-07`).

## API protection

Not specified in the available source documents. All operations in the [API Reference](23_api_reference.md) carry an "Auth" column showing the *required* caller; mechanisms are to be designed with the stack.

## Payment security

- Activation depends on server-side verification of gateway status (`PAY-02` `[C]`).
- Callback authentication using the gateway signature (`NFR-04` `[R]`).
- No card data stored by MeraApnaDoc (`NFR-04` `[R]`).
- Idempotent processing (`PAY-07` `[C]`).

Details in [Payment and Razorpay](11_payment_and_razorpay.md).

## Upload security

Format allow-list (`UPL-01`) and pornographic-content check (`UPL-02`) are confirmed. **Malware scanning is not specified** (S1 §4.8). See [Media Upload](17_media_upload_and_validation.md).

## Missing controls

| Gap | Impact | Suggested handling |
|---|---|---|
| Patient authentication undefined | Profile takeover by mobile-number guessing | Decide `OI-10` before build |
| No session/token policy | Session fixation, long-lived sessions | Define with stack |
| No rate limiting | Brute force of mobile numbers, doctor passwords | `TR-13` |
| No malware scanning | Malicious files stored and served to doctors | Decide with `OI-13` |
| Password-reset channel undefined | Reset may need email, which is restricted | Clarify with client |
| Verifier/owner authentication undefined | Privileged access uncontrolled | Define with stack |
