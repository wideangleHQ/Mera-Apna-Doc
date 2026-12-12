# Doctor Subscription and Billing

> **Summary.** Doctors get a 30-day free trial, then owe a **one-time** ₹2,000 onboarding fee (due 30 days after the trial ends) and a **recurring** plan (₹1,500 / 3 months, ₹3,000 / 6 months, ₹6,000 / 12 months). A missed renewal gets a **1-day buffer**, then a **hard pause**. Both block *new* consultations; existing ones always continue. Which gateway collects doctor payments is not decided.

**Requirements:** `SUB-01`–`SUB-10`, `BR-11`–`BR-16` · **Sources:** S1 §4.2 (pp. 6–7), S2 F05B (p. 8), S2 F04 (p. 6) · **Implementation not verified.**

## Commercial model

| Charge | Amount | Frequency | Status |
|---|---:|---|---|
| Free trial | ₹0 | 30 days from registration | `[C]` |
| Onboarding fee | ₹2,000 | **One-time**; due on day 30 after the trial ends (≈ day 60 from registration) | `[C]` |
| Plan — quarterly | ₹1,500 | 3 months | `[C]` |
| Plan — half-yearly | ₹3,000 | 6 months | `[C]` |
| Plan — annual | ₹6,000 | 12 months | `[C]` |

<div class="callout conflict">

**Buffer duration (`CF-04`).** The brief says the buffer duration is not confirmed. S1 `BR-14` and `SUB-05` (25 Nov 2026) confirm **1 day** for missed **recurring** payments. The 1-day buffer is applied. Whether it also applies to the onboarding fee is pending (`OI-07`).

</div>

## Module purpose

Charge doctors for the platform and control whether a doctor can take on new patients, without ever harming patients who have already paid.

## Actors

Doctor · Scheduler · Doctor payment gateway (unspecified) · Patients (see "Currently Unavailable") · Notification service.

## Preconditions

Registered doctor account.

## Main workflow

```mermaid
{{#include diagrams/subscription_flow.mmd}}
```

1. Registration starts the 30-day free trial (`SUB-01`).
2. Reminders are sent before the onboarding fee is due (`SUB-02`).
3. The ₹2,000 onboarding fee falls due on day 30 after the trial ends. Once paid, it is recorded and never charged again.
4. Doctor selects a recurring plan (`SUB-03`).
5. Doctor pays the plan. Failure → clear status and safe retry (`SUB-04`).
6. Successful payment activates the subscription; the doctor accepts new consultations.
7. At the end of the plan period, renewal is due.
8. Paid by the deadline → service continues.
9. Missed → **1-day buffer** (`SUB-05`): existing consultations continue, new ones blocked, patients see "Currently Unavailable" (`SUB-06`).
10. Paid within the buffer → normal service.
11. Still unpaid → **hard pause**: no new consultations; existing ones may finish.
12. Dues paid at any time → normal service restored (`SUB-07`).

## Doctor account state machine

S1 §8.3 state names.

```mermaid
{{#include diagrams/subscription_lifecycle.mmd}}
```

| State | New consultations | Existing consultations | Patient sees | Source |
|---|---|---|---|---|
| `TRIAL` | Allowed | Continue | — | `SUB-01` |
| `ACTIVE` | Allowed | Continue | — | S1 §8.3 |
| `BUFFER` | **Blocked** | Continue | "Currently Unavailable" | `BR-15` |
| `HARD_PAUSED` | **Blocked** | Continue / finish | "Currently Unavailable" | `BR-15`; distinct messaging not specified (`OI-09`) |
| `DELETED` | — | Not specified (`EC-22`) | — | `BR-18` |
| Bank details missing | Not affected | Not affected | — | `BR-16` |

<div class="callout pending">

`TRIAL → ACTIVE` is drawn because S1 §8.3 draws it, but its timing is pending (`SUB-08`, `CF-14`). `TRIAL → HARD_PAUSED` for an unpaid onboarding fee appears in Flow 05B but is **unconfirmed** (`SUB-10`). Do not build either as final.

</div>

## Alternate workflows

| Case | Behaviour | Status |
|---|---|---|
| Onboarding fee unpaid at due date | Flow 05B shows hard pause; existing consultations stay accessible | Unconfirmed — `OI-08` |
| Plan payment fails | Failure status + retry | `[C]` |
| Doctor pays during hard pause | Service restored | `[C]` |
| Doctor in buffer when a patient pays | Cannot happen if availability is checked before payment; see `EC-10` for the race | Technical |

## Business rules

`BR-11` trial · `BR-12` one-time fee · `BR-13` plans · `BR-14` 1-day buffer then hard pause · `BR-15` existing consultations continue · `BR-16` bank details never cause a pause.

**Rule for implementers:** the onboarding fee and recurring plans are separate charge types in the data model (`SUBSCRIPTION.fee_type`, S1 §7) and in payment records. Never model the onboarding fee as a plan.

## Inputs

Plan selection; doctor payment result from the (unspecified) gateway; scheduler clock.

## Outputs

Subscription records (fee type, period, due date, buffer end, state — S1 §7); doctor payment records; availability flag consumed by [Referral](09_patient_referral_and_registration.md).

## Notifications

| Event | Recipient | Channel | ID |
|---|---|---|---|
| Onboarding fee reminder(s) | Doctor | In-software | `NOT-08` |
| Renewal reminder(s) | Doctor | In-software | `NOT-08` |
| Buffer started / hard pause applied | Doctor | Not specified | — |
| Payment failed | Doctor | Not specified beyond "clear status" | `SUB-04` |

## Subscription history

The Subscription page ends with a **Subscription history** list, one card per paid charge: name, duration, amount, paid-on date, start, valid-until and payment reference. The server decides the status from the stored period, never the browser's clock: **Active** (running now, shown first and highlighted), **Starts later**, **Expired**, and **Paid** for the one-time ₹2,000 onboarding fee, which is labelled "not a subscription" and never gets a period. Checkouts still waiting for the gateway show as **Pending** and count only once Razorpay confirms them. The doctor can search by plan or reference and filter by All, Active, Expired or Onboarding. Data comes from `GET /doctors/me/subscription/history` (`charges` with `status`, and `pending`); `GET /doctors/me/subscription/payments` still lists every payment attempt. The page only reads: it cannot activate, extend or alter anything, and past payment records are never edited. A cancelled state does not exist in the data, so none is shown.

## Error handling

| Error | Handling | Status |
|---|---|---|
| Gateway failure | Clear status; safe retry without double charge | `[C]` |
| Payment succeeds but confirmation late | Not specified for doctor payments; patient-side model (Under verification) is a reasonable template | Technical recommendation — requires review/approval |
| Scheduler misses the buffer expiry | Transition must be evaluated on next run; idempotent | `TR-05` |

## Data entities

`SUBSCRIPTION`, `PAYMENT` (with `consultation_or_subscription_id`), `DOCTOR.status`, `NOTIFICATION`.

## API interactions

`OP-28` Subscription status and plan selection · `OP-29` Pay onboarding fee / plan · `OP-09` Availability check · `JOB-05` State evaluator · `JOB-06` Reminders.

## Permissions

Doctor: view own subscription, pay own dues. Nobody else can change a doctor's subscription state manually — no such role is specified.

## Open questions

| ID | Question |
|---|---|
| `OI-01` / `SUB-08` | When does the recurring plan start — at payment, at trial end, or at onboarding due date? |
| `OI-07` / `SUB-09` | Does the 1-day buffer apply to the onboarding fee? Which gateway collects doctor payments? |
| `OI-08` / `SUB-10` | Day-45 reminder and unpaid-onboarding hard stop — confirm or drop. |
| `OI-09` | Does hard pause differ from buffer beyond `BR-15` (e.g. dashboard access, messaging)? |
| — | Renewal deadline time of day and timezone — not specified. |
| — | Can a doctor change plan at renewal? Not specified. |
| — | Refunds for doctor fees — not specified. |

## Related diagrams

[`subscription_flow`](diagrams/subscription_flow.mmd) · [`subscription_lifecycle`](diagrams/subscription_lifecycle.mmd)
