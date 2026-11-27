# Backend Operations

> **Summary.** The backend verifier needs two tools: a way to record NMC verification outcomes and a queue of Under verification payments. Only the payment queue is confirmed; the registration list, owner ledger access and audit log for backend actions are recommendations.

**Requirements:** `OPS-01`–`OPS-04`, `REG-07`, `PAY-05`, `PAY-06`, `NFR-07` · **Source:** S1 §4.12 (pp. 12–13) · **Implementation not verified.**

<div class="callout note">

S1 marks `OPS-01`, `OPS-03`, `OPS-04` as `[R]` "even though they are sensible operational capabilities. Do not silently promote them." However, `REG-07` `[C]` requires the verifier to *record* the NMC result, so *some* recording capability is confirmed — only the list UI is a recommendation. Likewise `NFR-07` `[C]` already requires logging of payments, verification, deletion and closure.

</div>

## Capabilities

| ID | Capability | Users | Status | Depends on |
|---|---|---|---|---|
| `OPS-01` | New-registration list with NMC status; mark verified/rejected with reason | Verifier | `[R]` | `REG-07` `[C]` |
| `OPS-02` | Queue of Under verification payments for manual look-over | Verifier | `[C]` | `PAY-05`, `PAY-06` |
| `OPS-03` | Ledger read access | Platform owner | `[R]` | `RET-06` |
| `OPS-04` | Audit log of sensitive backend actions | System | `[R]` | `NFR-07` `[C]` |

## NMC verification workflow (verifier view)

1. Verifier sees doctors awaiting verification (`OPS-01` `[R]`).
2. Verifier looks up the registration number and authority on the NMC register online.
3. Verifier records **Verified** or **Rejected + specific reason** (`REG-07`).
4. Rejection triggers notification and account deletion (`REG-08`) — see [07](07_doctor_registration.md).
5. The action is audited (`NFR-07`).

## Payment look-over workflow

See [Payment §Manual look-over](11_payment_and_razorpay.md#manual-look-over-and-reconciliation).

```mermaid
{{#include diagrams/payment_reconciliation.mmd}}
```

## Ledger

| Field | Source |
|---|---|
| Consultation ID | `PAY-08`, S1 §7 |
| Basic payment details | `PAY-08`, S1 §7 — fields not enumerated |

"Basic payment details" is not defined. A reasonable reading is amount, gateway reference, status and timestamp from `PAYMENT`. **Technical recommendation — requires review/approval.**

## Open questions

- How verifiers and the owner authenticate — not specified.
- Whether there is more than one verifier, and how work is assigned — not specified.
- Whether the owner sees doctor subscription payments in the ledger — not specified (the ledger is described for consultations).
