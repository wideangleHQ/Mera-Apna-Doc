# Testing and Quality Assurance

> **Summary.** One test case per requirement, named `TC-<requirement ID>`, derived from the QA matrices in S1 §14 and S2 §17. Test cases for `[P]` items are **Blocked**; for `[R]` items, **Provisional**. Full per-requirement status is in the [Traceability Matrix](34_requirements_traceability_table.md).

## Test status summary

Computed from `src/reports/traceability_matrix.csv`:

| Test status | Meaning | Count |
|---|---|---:|
| Ready | Requirement confirmed and fully specified | 86 |
| Blocked (`OI-xx`) | Depends on a pending decision; cannot be finalised | 36 |
| Provisional | Recommendation `[R]` or partially pending; write but do not gate release | 14 |

## Rules for writing tests

From S1 §13.5:

1. Trace each test to one or more requirement IDs.
2. Include positive, negative, boundary and duplicate/idempotency cases.
3. Payment tests distinguish a client redirect from verified backend status.
4. Test buffer and hard pause separately, and check existing consultations continue in both.
5. Test each consultation independently — concurrent records never mix.
6. Test retention separately for doctor access, patient document access, patient media access and ledger.
7. Test ZIP output per doctor.
8. Test each file independently in multi-file uploads.
9. Mark tests depending on `[P]` items as blocked or provisional.

## Test catalogue by area

### Registration and NMC — `TC-REG-*`, `TC-BR-16/17/18`

| Test | Scenario | Type |
|---|---|---|
| `TC-REG-02` | Submit without registration number → refused; without authority → refused | Negative |
| `TC-REG-03` | Review step → edit → values retained | Positive |
| `TC-REG-01` | Name "Asha Rao" stored/displayed as "Dr. Asha Rao", never "Dr. Dr." | Boundary |
| `TC-REG-05` | After submit, doctor reaches dashboard with NMC unverified | Positive |
| `TC-REG-06` | One in-software notification to owner; **no email** | Positive / negative |
| `TC-REG-07` | Verifier records Verified → account unchanged; audit entry | Positive |
| `TC-REG-08` | Verifier records Rejected + reason → notice, then account deleted | **Blocked** `OI-05` |
| `TC-REG-04` / `TC-BR-16` | No bank details → reminders repeat; subscription state unaffected | Positive |
| `TC-REG-10` | Login with mobile + password; wrong password fails; reset available | Positive / negative |

### Subscription — `TC-SUB-*`, `TC-BR-11…15`

| Test | Scenario | Type |
|---|---|---|
| `TC-SUB-01` | Trial starts at registration, 30 days | Boundary (day 30/31) |
| `TC-BR-12` | Onboarding fee recorded once; never re-charged | Idempotency |
| `TC-SUB-03` | Exactly three plans: ₹1,500/3m, ₹3,000/6m, ₹6,000/12m | Positive |
| `TC-SUB-04` | Failed doctor payment → clear status → retry without double charge | **Blocked** `OI-07` (gateway) |
| `TC-SUB-05` | Renewal missed → `BUFFER`; +1 day unpaid → `HARD_PAUSED` | Boundary |
| `TC-SUB-06` | In buffer: new start shows "Currently Unavailable"; existing consultation fully usable. Repeat in hard pause. | Positive (two separate tests) |
| `TC-SUB-07` | Pay in buffer → normal; pay in hard pause → normal | Positive |

### Referral — `TC-REF-*`, `TC-BR-01/03`

| Test | Scenario | Type |
|---|---|---|
| `TC-REF-02` | Code prefilled and read-only; tampered code in request rejected server-side | Negative / security |
| `TC-REF-03` | New mobile → new profile; known mobile → existing profile | Positive |
| `TC-REF-04` / `TC-BR-02` | No approval step between entry and payment | Negative (absence) |
| `TC-BR-03` | No consent screen anywhere | Negative (absence) |
| `TC-REF-05` | Doctor in buffer/hard pause → "Currently Unavailable"; payment unreachable | Positive |
| `TC-REF-07` | Patient authentication | **Blocked** `OI-10` |

### Patient payment — `TC-PAY-*`, `TC-BR-04…10`

| Test | Scenario | Type |
|---|---|---|
| `TC-PAY-01` | Amount ₹101 via Razorpay | Positive |
| `TC-PAY-02` / `TC-BR-06` | Client success redirect without verified status → no activation | Negative / security |
| `TC-PAY-03` | Verified success → one activation, one ID, profile linked, one doctor notification | Positive |
| `TC-PAY-07` / `TC-BR-10` | Replay callback ×3 → one payment, one consultation, one ledger entry, one notification | Idempotency |
| `TC-PAY-07b` | Two concurrent callbacks for same payment → one activation | Concurrency |
| `TC-PAY-04` / `TC-BR-09` | Failed → status + clarification message + retry works | Positive |
| `TC-PAY-05` | Unclear status → Under verification; consultation inactive; appears in queue | Positive |
| `TC-PAY-06` | Look-over: gateway says paid → activates; says failed → Failed | Positive |
| `TC-PAY-08` | Ledger entry created on activation | Positive |
| `TC-PAY-09` | Status-code mapping | **Blocked** `OI-12` |

### Consultation — `TC-CON-*`, `TC-BR-19/20`

| Test | Scenario | Type |
|---|---|---|
| `TC-CON-01` | Select self; select existing family member; add new family member | Positive |
| `TC-CON-03` | Paid consultation appears active without approval | Positive |
| `TC-CON-04` | Prescribe only; tests only; both | Positive |
| `TC-CON-05`, `TC-CON-07` | Test request → notification → no upload → auto-close at day 7 → in-app notice | **Blocked** `OI-06` (timing) |
| `TC-CON-06` | Additional tests keep the same consultation ID | Positive |
| `TC-CON-08` | Edit prescription → new version; history retained | Positive |
| `TC-CON-10` | Patient edit attempt (UI and direct request) refused | Negative / security |
| `TC-CON-11` / `TC-BR-20` | End and "No action needed – Close consult" each close with no confirmation dialog | Positive |
| `TC-CON-12` / `TC-NFR-09` | Two consultations, same doctor and patient, edited in parallel — no data crosses | Concurrency |
| `TC-BR-02` | No reject/cancel control or operation exists for paid consultations | Negative (absence) |

### Profile — `TC-PRO-*`

| Test | Scenario |
|---|---|
| `TC-PRO-02` / `TC-BR-05` | Two family members → two payments, two IDs |
| `TC-PRO-03` | Consultations with two doctors concurrently stay separate |
| `TC-PRO-04` | History shows exactly: doctor name, image, consultation ID, status |
| `TC-PRO-05` | No path (UI or API) returns full doctor profile to patient |
| `TC-PRO-06` | Consult Again → new ID, new ₹101, availability check applied |

### Multilingual — `TC-LANG-*`

| Test | Scenario |
|---|---|
| `TC-LANG-01` | Patient switches language; doctor UI unchanged |
| `TC-LANG-02` | Doctor UI has no clinical language selector |
| `TC-LANG-03` | Prescription available in both languages — **Blocked** `OI-11` |

### Uploads — `TC-UPL-*`

| Test | Scenario |
|---|---|
| `TC-UPL-01` | Video rejected; unapproved format rejected — list **Blocked** `OI-13` |
| `TC-UPL-03` | Flagged image → confirm → accepted with no review queue; decline → that file rejected |
| `TC-UPL-04` | Batch of 5 with 1 bad → 4 accepted |
| `TC-UPL-05` | No under-18 logic exists — verify absence until `OI-02` decided |

### Retention and ZIP — `TC-RET-*`

| Test | Scenario |
|---|---|
| `TC-RET-01` | Patient opens own media after closure → refused |
| `TC-RET-02` | Doctor access on day 6 → allowed; day 8 → refused/not listed |
| `TC-RET-03` | Media deleted after day 7; audit entry |
| `TC-RET-06` | Ledger entry still present after media deletion |
| `TC-RET-04` | Patient PDF access within / after 90 days — **Blocked** `OI-03` |
| `TC-RET-07` | Three active doctors → three separate ZIPs; none contains another doctor's data |
| `TC-RET-08` | ZIP holds only consultations **closed** in preceding month; ledger included |
| `TC-RET-09` | Each ZIP emailed to its doctor and Deepak Sir |
| `TC-RET-10` | Inactive doctor → no ZIP, email or reminder (definition `HOI-04`) |
| `TC-NFR-10` | Re-run for same month → no duplicate emails |

### Non-functional

| Test | Scenario |
|---|---|
| `TC-NFR-01` | No endpoint reachable over plain HTTP; storage encryption enabled |
| `TC-NFR-02` | Doctor A cannot read doctor B's consultation; patient A cannot read patient B's |
| `TC-NFR-07` | Each sensitive action writes an audit entry |
| `TC-NFR-13` | Staging and production separated; DCE deployable on its own |

## Onboarding-before-payment checks (12 Dec 2026)

Server end-to-end tests on a throwaway PostgreSQL database: payments 29/29 (includes the full flow: checkout refused before consent, unpaid data hidden from the doctor, one verified payment activates and notifies), consultations 22/22, documents 27/27, prescriptions 19/19, patients 36/37; server unit tests 252/252. The one patients failure and the subscriptions suite stop in test setup on the single-admin database rule, so the subscriptions checkout cases are **not verified**. Client: type check, lint, 10 unit tests and production build pass; the browser walk-through (invite → sign-in → details → upload → consent → review → failed payment → retry → success) used the **demo data adapter**, not the live server or Razorpay.

## Release gating

- **Core release gates:** all `Ready` tests outside `DCE`.
- **Not gates:** `DCE` tests (scope pending, S1 §14.10), `Provisional` tests.
- **Cannot be written yet:** `Blocked` tests — each names the decision it waits on.
