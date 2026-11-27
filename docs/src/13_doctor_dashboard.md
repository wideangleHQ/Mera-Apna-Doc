# Doctor Dashboard

> **Summary.** The dashboard is the doctor's workspace. Paid consultations appear on it directly as active; the doctor works many at once, each with its own record. Closed consultations stay visible for 7 days. The doctor's subscription state decides whether new consultations can arrive.

**Requirements:** `CON-03`, `CON-12`, `RET-02`, `SUB-05`, `SUB-06`, `REG-04`, `REG-10` · **Sources:** S2 F04 (p. 6), S1 §4.5 · **Implementation not verified.**

## Module purpose

Give the doctor one place to see and act on every consultation they are responsible for.

## Actors

Doctor · Subscription & availability component · Notification service.

## Preconditions

Doctor logged in (`REG-10`). NMC verification is **not** a precondition (`REG-05`).

## Main workflow

```mermaid
{{#include diagrams/doctor_dashboard.mmd}}
```

1. Doctor logs in with mobile number and password.
2. Dashboard lists active consultations — each with its own ID and status (`CON-12`).
3. A newly paid consultation appears directly as active and the doctor gets an in-software notification (`CON-03`, `NOT-03`).
4. Doctor opens a consultation to review the problem, symptoms and files, request tests, prescribe, advise and close.
5. Closed consultations remain accessible for 7 days; after that media is deleted and documents leave the dashboard (`RET-02`, `RET-03`).

## Dashboard content

| Area | Content | Source |
|---|---|---|
| Active consultations | All paid, open consultations | `CON-03`, `CON-12` |
| Recently closed | Closed ≤ 7 days ago: media + documents | `RET-02` |
| Subscription | Trial / plan / dues / buffer / hard pause | S2 F04 §5.4 |
| Referral link | Generate and share | `REF-01` (UI placement not specified) |
| Bank-detail reminder | Shown until provided | `REG-04` |

Layout, sorting and filtering are not specified in the available source documents.

## Alternate workflows

| Doctor state | Dashboard behaviour |
|---|---|
| NMC unverified | Fully usable |
| Buffer / hard pause | Existing consultations continue; no new ones arrive |
| Bank details missing | Reminders only |

## Business rules

- No approval list (`BR-02`); no reject/cancel of paid consultations.
- Prescription and test-file edits stay in the same file (S2 §5.2).

## Inputs / outputs

Reads consultations, subscription state, notifications. Writes clinical actions via the [consultation engine](12_consultation_lifecycle.md).

## Notifications

`NOT-03` new paid consultation · `NOT-08` reminders.

## Error handling

| Case | Handling |
|---|---|
| Doctor opens a consultation of another doctor (URL tampering) | Refused (`NFR-02`) |
| Doctor opens a consultation closed > 7 days ago | Media/documents not available (`RET-02`) |

## Data entities

`CONSULTATION`, `SUBSCRIPTION`, `NOTIFICATION`.

## API interactions

`OP-18` list consultations · `OP-19` consultation detail · `OP-28` subscription status.

## Permissions

Own consultations only.

## Open questions

- Does the dashboard show NMC verification status to the doctor? Not specified.
- Does hard pause change dashboard access? `OI-09`.

## Related diagrams

[`doctor_dashboard`](diagrams/doctor_dashboard.mmd)
