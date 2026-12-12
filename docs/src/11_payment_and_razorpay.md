# Patient Payment and Razorpay

> **Summary.** Every new consultation costs ₹101, paid through Razorpay into the platform owner's account. A consultation activates **only** when the server has verified success with the gateway. Failed payments get a clear status, a prebuilt clarification message and a safe retry. Unclear payments go to **Under verification** and a manual look-over that follows the gateway's backend status code. Duplicate processing must be impossible.

**Requirements:** `PAY-01`–`PAY-09`, `BR-04`, `BR-06`–`BR-10`, `OPS-02`, `NFR-04`, `NFR-10` · **Sources:** S1 §4.4 (pp. 6–7), S1 §8.1 (p. 14), S2 F02 (p. 3) · **Implementation not verified.**

## Module purpose

Collect the consultation fee and turn a payment into exactly one active consultation — never zero when paid, never two, never one when unpaid.

**Order of steps.** Payment is the **last** step: details, medical information, uploads, language and terms come first ([entry](09_patient_referral_and_registration.md)). The server refuses checkout (`ONBOARDING_INCOMPLETE`) until the terms are accepted.

**Implemented.** Order and amount are created on the server; the checkout signature and the payment status are checked with Razorpay; webhooks are signature-checked; repeated or simultaneous confirmations activate once. A failed or cancelled payment leaves the unpaid consultation and its files untouched, so retry uploads nothing again. The webhook and verification code did not change with the new step order.

## Actors

Patient · Razorpay · Backend verifier (look-over) · Doctor (notified) · Platform owner (settlement).

## Preconditions

- A `NOT_ACTIVATED` consultation exists for this patient and doctor, with the terms accepted.
- The doctor was accepting new consultations at the start (`REF-05`).

## Payment state machine

Canonical states from S1 §8.1. S2's `ABANDONED` is handled as a cause of `FAILED` (S2 §3.3 routes it down the failed branch; `CF-13`, `DL-29`).

```mermaid
{{#include diagrams/payment_state.mmd}}
```

| State | Meaning | Consultation | UI | Source |
|---|---|---|---|---|
| `INITIATED` | Payment started; no final result | `NOT_ACTIVATED` | Waiting | S1 §8.1 |
| `SUCCESSFUL` | Gateway/backend confirms paid | → `ACTIVE` | Success | `PAY-03` |
| `FAILED` | Gateway reports failure or abandonment | `NOT_ACTIVATED` | Failure + clarification + retry | `PAY-04` |
| `UNDER_VERIFICATION` | Status delayed or unclear | `NOT_ACTIVATED` (held) | "Under verification" | `PAY-05` |

**Only `SUCCESSFUL` permits activation.**

No other persistent payment states are introduced. "Pending" and "Retry" from the brief are not separate states: pending = `INITIATED`; retry = a new attempt after `FAILED` (`HOI-05`).

## Main workflow

```mermaid
{{#include diagrams/patient_payment.mmd}}
```

1. Patient reaches the payment screen for ₹101 (`PAY-01`).
2. A payment attempt is recorded as `INITIATED`.
3. Patient pays in Razorpay checkout.
4. The browser may show success — this is **never** proof (`BR-06`).
5. The server verifies the result with Razorpay using the gateway status code (`PAY-02`).
6. The server checks it has not already processed this payment (`PAY-07`).
7. **Verified paid** → `SUCCESSFUL`; then, exactly once (`PAY-03`, `PAY-08`):
   1. activate the consultation;
   2. generate a unique consultation ID;
   3. create or link the mobile-number profile;
   4. write the ledger entry (consultation ID + basic payment details);
   5. notify the doctor in-software (`NOT-03`).
8. **Failed / abandoned** → `FAILED`; show failure; send the prebuilt clarification message (`NOT-04`); offer safe retry (`PAY-04`).
9. **Delayed / unclear** → `UNDER_VERIFICATION`; hold activation; add to the look-over queue (`PAY-05`, `OPS-02`).

## Manual look-over and reconciliation

```mermaid
{{#include diagrams/payment_reconciliation.mmd}}
```

1. A verifier opens the Under verification queue (`OPS-02`).
2. The system fetches the authoritative status from the gateway.
3. The UI and state follow the **gateway's backend status code**, not the verifier's judgement (`PAY-06`, `BR-08`).
4. Paid → `SUCCESSFUL` → the same idempotent activation as step 7 above.
5. Failed → `FAILED` → clarification message and safe retry.

<div class="callout pending">

**`HOI-01` — bank debited, no confirmation.** If the patient's bank shows a debit but the gateway still returns no conclusive status, the sources do not say how long the payment stays Under verification, what the patient is told, or whether the patient may retry meanwhile (risking a second debit). **Pending client confirmation.**

</div>

## Idempotency and duplicate prevention

`PAY-07` and `BR-10` are **confirmed**. The mechanism is a design choice:

<div class="callout rec">

**Technical recommendation — requires review/approval (`TR-01`).**

1. Store the gateway's payment reference with a uniqueness constraint; a second callback with the same reference is a no-op.
2. Activate a consultation with a conditional state change (`NOT_ACTIVATED → ACTIVE` only if still `NOT_ACTIVATED`), so concurrent callbacks cannot both activate it.
3. Generate the consultation ID, ledger entry and doctor notification inside the same unit of work as the state change.
4. While a consultation has a payment in `INITIATED` or `UNDER_VERIFICATION`, do not open a new checkout for it without first re-checking gateway status (protects against double debit; see `HOI-05`).
5. Verify callback signatures (`NFR-04` `[R]`, `TR-02`).
6. Run a periodic reconciliation sweep for payments stuck in `INITIATED` / `UNDER_VERIFICATION` and feed results to the look-over queue (`TR-03`). Sweep frequency: not specified.

</div>

## Business rules

`BR-04` ₹101 to platform owner via Razorpay · `BR-06` verified success only · `BR-07` three states shown distinctly · `BR-08` look-over follows gateway status · `BR-09` clarification + safe retry · `BR-10` no duplicates.

## Inputs

Consultation reference; amount ₹101; gateway callback and status responses.

## Outputs

Payment record (consultation/subscription ID, amount, gateway reference, gateway status code, state, timestamps — S1 §7); activated consultation; ledger entry; notifications.

## Notifications

| Event | Recipient | Channel | ID |
|---|---|---|---|
| Consultation activated | Doctor | In-software/browser | `NOT-03` |
| Payment failed + prebuilt clarification | Patient | In-software/browser | `NOT-04` |
| Under verification resolved | Patient | UI update; a separate notification is not specified | `PAY-06` |

## Error handling

See [Edge Cases](26_error_handling_and_edge_cases.md) `EC-05`–`EC-12`.

## Data entities

`PAYMENT`, `CONSULTATION`, `LEDGER_ENTRY`, `NOTIFICATION`, `AUDIT_LOG` (payments are sensitive actions, `NFR-07`).

## API interactions

`OP-11` Initiate payment · `OP-12` Gateway callback · `OP-13` Payment status · `OP-14` Look-over queue.

## Permissions

Patient: initiate and view own payments. Verifier: view queue and trigger status refresh. Nobody can mark a payment successful without a gateway status.

## Open questions

| ID | Question |
|---|---|
| `OI-12` / `PAY-09` | Gateway status code → UI state mapping. |
| `HOI-01` | Debit without confirmation. |
| `HOI-05` | Attempts per consultation; how retry relates to the original consultation. |
| — | Payment timeout, retry limit, refund policy, reconciliation frequency — not specified (S2 §3.7). |
| `EC-10` | Doctor enters buffer between availability check and verified payment — activate or refund? |

## Related diagrams

[`patient_payment`](diagrams/patient_payment.mmd) · [`payment_state`](diagrams/payment_state.mmd) · [`payment_reconciliation`](diagrams/payment_reconciliation.mmd) · [`consultation_creation_sequence`](diagrams/consultation_creation_sequence.mmd)
