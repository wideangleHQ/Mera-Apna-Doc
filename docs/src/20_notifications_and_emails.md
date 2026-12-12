# Notifications and Email

> **Summary.** All operational notifications are in-software or browser notifications. **Email is used only for the monthly ZIP.** There are no WhatsApp notifications. An in-app list of missed notifications is recommended but not confirmed.

**Requirements:** `NOT-01`–`NOT-10` · **Sources:** S1 §4.9 (pp. 9–10), S1 §2.4, S2 §12 · **Implementation not verified.**

<div class="callout conflict">

**Channel conflicts (`CF-05`, `CF-06`).** The brief has two emails that S1 does not allow: a new-registration email to Deepak Rohella and an NMC-rejection email to the doctor. S1's channel rule (email = monthly ZIP only) is applied. The NMC rejection channel remains open as `OI-05`.

</div>

## Channel policy

| Channel | Used for | Source |
|---|---|---|
| In-software / browser notification | Every operational event | S1 §2.4 |
| In-app notice | Auto-close after 7 days | `NOT-07` |
| Email | Monthly ZIP only | S1 §2.4, `NOT-09` |
| WhatsApp | **Never** a notification channel; only manual link sharing by the doctor | S1 §10 |
| SMS | Not mentioned (an OTP, if chosen under `OI-10`, would need one — not decided) | — |

## Notification matrix

| ID | Event | Trigger | Recipient | Channel | Purpose | Status |
|---|---|---|---|---|---|---|
| `NOT-01` | New doctor registered | Registration submitted | Deepak Rohella | In-software/browser | Awareness of every new doctor | `[C]` |
| `NOT-02` | NMC verification rejected | Verifier records rejection | Doctor | In-software/browser; post-deletion delivery pending | Give specific reason | `[C]/[P]` (`OI-05`) |
| `NOT-03` | Consultation activated | Payment verified `SUCCESSFUL` | Doctor | In-software/browser | New paid consultation to attend | `[C]` |
| `NOT-04` | Payment failed | Payment `FAILED` | Patient | In-software/browser | Prebuilt clarification message + retry | `[C]` |
| `NOT-05` | Test requested | Doctor requests tests | Patient | In-software/browser | Upload the requested results | `[C]` |
| `NOT-06` | Prescription available | Doctor sends prescription | Patient | In-software/browser | View/download | `[C]` |
| `NOT-07` | Auto-closed | Only if the optional timeout is enabled | Patient | In-app | Explain closure | `[P]` |
| `NOT-08` | Bank details / onboarding fee / renewal reminders | Scheduler | Doctor | In-software/browser | Prompt action | `[C]` (schedule partly pending) |
| `NOT-09` | Monthly ZIP | 2nd of month, active doctor | Doctor + Deepak Sir | **Email** | Monthly archive | `[C]` |
| `NOT-10` | Missed notifications list | Next login | All users | In-software | Catch up on missed browser notifications | `[R]` |

## Events with no specified notification

| Event | Notes |
|---|---|
| Doctor enters buffer / hard pause | "Hard-pause alerts" requested in the brief; not in S1/S2 |
| Under verification resolved | UI updates (`PAY-06`); notification not specified |
| Doctor ends / no-action closes consultation | Patient notification not specified |
| Media about to be deleted | Not specified |
| Patient document window about to expire | Not specified |
| NMC verified | Not specified |

## Delivery considerations

<div class="callout rec">

**Technical recommendation — requires review/approval (`TR-09`).** Browser notifications are lost if the user is offline or has denied permission. Persist every notification (`NOTIFICATION`: recipient, event, channel, sent/read time — S1 §7) and show an in-app list (`NOT-10` `[R]`). Without this, `NOT-03` (new paid consultation) can be missed by the doctor.

</div>

**Doctor pop-ups.** The doctor app shows unread notifications as dismissible cards (see [Doctor Dashboard](13_doctor_dashboard.md#notifications)). Dismissing a card is a display choice kept in the browser; delivery and read state are unaffected.

## Data entities

`NOTIFICATION` (recipient, event, channel, sent time, read time).

## API interactions

`OP-30` list / mark read; producers are the modules listed above.

## Open questions

`OI-05` (rejection channel) · `HOI-08` (password reset channel) · notification language for patients · SMS for OTP if chosen.
