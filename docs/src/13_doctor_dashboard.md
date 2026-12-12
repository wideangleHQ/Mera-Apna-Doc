# Doctor Dashboard

> **Summary.** The dashboard is the doctor's workspace. Paid consultations appear on it directly as active; the doctor works many at once, each with its own record. The dashboard shows three tabs: **New / Action Required**, **Open / In Progress** and **History / Completed** (closed, visible for 7 days). Each card shows patient, date and time, status, the pending action and a Review, Continue or View Details button. A search box finds the doctor's own patients by name or mobile number (debounced; minimum 2 characters; at most 10 results; the number is shown) and opens a past consultation read-only. Searching only ever looks at the signed-in doctor's own consultations. Closed consultations stay visible for 7 days. The doctor's subscription state decides whether new consultations can arrive.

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

**Sorting.** A **Sort** selector above the three tabs offers **Newest first** (default) and **Oldest first**, by the date the consultation was created. The choice applies to every tab and to patient search results and is kept while moving between tabs. The server orders the whole list before splitting it into pages (`GET /doctors/me/consultations?sort=newest|oldest`), so the order holds across pages. Sorting changes no status or workflow.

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

**Pop-ups.** Unread notifications (new paid consultation, payment events and other doctor notices) also appear as a small card, at most the two newest at a time, except on the Notifications page. Each has a close button reachable by keyboard. Closing hides that one card for the browser session; it does **not** mark the notification as read, and it stays in the Notifications list. Cards appear when the app loads or refreshes notifications; there is no live push.

## Error handling

| Case | Handling |
|---|---|
| Doctor opens a consultation of another doctor (URL tampering) | Refused (`NFR-02`) |
| Doctor opens a consultation closed > 7 days ago | Media/documents not available (`RET-02`) |

## Data entities

`CONSULTATION`, `SUBSCRIPTION`, `NOTIFICATION`.

## API interactions

`OP-18` list consultations (also serves the dashboard search through `q`) · `OP-18a` prescription history · `OP-19` consultation detail · `OP-28` subscription status.

## Permissions

Own consultations only.

## Prescription history

`/doctor/prescriptions` (sidebar: Prescriptions). Cards show patient name, mobile number, issue date and **View Prescription**. Search takes a phone number (or name), filters are All Time, Last 3 Months, Last 6 Months and a custom date range, and sorting is Newest First or Oldest First. Every issued version is listed. **View Prescription** opens `/doctor/prescriptions/{consultationId}/{version}`, which shows the stored version (its saved content and the PDF made at issue) and never rebuilds it from the current profile, letterhead, catalogue or translations. Only consultations still visible to the doctor appear (open, or closed within 7 days), so older prescriptions leave this list with the 7-day window.

## Navigation

Each destination appears once: **Dashboard**, **Prescriptions** (history), **Referral link**, **Subscription** (with its history), **Notifications** and **Profile** (identity, professional, clinic and personal details, language, files, bank details, [prescription letterhead](14_prescriptions_and_clinical_documents.md), theme, sign out). From 1024 px they are in a collapsible sidebar. Below that, a fixed bottom bar holds **Home** (the dashboard with the consultation tabs), **Prescriptions**, **Subscription** and **Profile**, and the top menu holds **Referral link** and **Notifications**. Consultation pages sit under Dashboard. The active item is marked.

## Open questions

- Does the dashboard show NMC verification status to the doctor? Not specified.
- Does hard pause change dashboard access? `OI-09`.

## Related diagrams

[`doctor_dashboard`](diagrams/doctor_dashboard.mmd)
