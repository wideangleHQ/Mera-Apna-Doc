# Error Handling and Edge Cases

> **Summary.** The edge-case register. Each case states its trigger, the expected behaviour, any user-facing message the sources give, the data impact, recovery, and whether the behaviour is confirmed or pending. Where the sources are silent the case says so — these are the questions to resolve before build.

Status key: **Confirmed** (S1/S2 `[C]`) · **Pending** (open item) · **Not specified** (no source) · **Rec.** (technical recommendation — requires review/approval).

## Referral and entry

| ID | Case | Expected behaviour | User message | Data impact | Recovery | Status |
|---|---|---|---|---|---|---|
| `EC-01` | Invalid referral link / unknown doctor code | Do not proceed | Not specified | None | Patient asks doctor for a new link | Not specified |
| `EC-02` | Link of a deleted doctor | Do not proceed | Not specified | None | — | Not specified |
| `EC-03` | Mobile number already has a profile | Open existing profile (`REF-03`) | — | None | — | Confirmed |
| `EC-23` | Patient's mobile number changes | Not specified | — | Profile keyed on number | — | Not specified |

## Doctor account

| ID | Case | Expected behaviour | User message | Data impact | Recovery | Status |
|---|---|---|---|---|---|---|
| `EC-04` | Doctor does not act on a paid consultation | Doctor must attend (`BR-02`); no timeout, escalation or refund specified | — | Consultation stays `ACTIVE` | Not specified | Not specified |
| `EC-21` | Doctor registers with a mobile already used | Not specified | — | — | — | Not specified |
| `EC-22` | NMC rejection while doctor has active paid consultations | `BR-18` deletes account; `BR-02` forbids cancelling paid consultations — conflict | — | Consultations, ledger | Not specified | **Pending** |

## Payment

| ID | Case | Expected behaviour | User message | Data impact | Recovery | Status |
|---|---|---|---|---|---|---|
| `EC-05` | Payment fails / abandoned | `FAILED`; show failure; clarification message; safe retry (`PAY-04`) | Prebuilt clarification message (wording not supplied) | Payment `FAILED`; consultation `NOT_ACTIVATED` | Retry | Confirmed |
| `EC-06` | Gateway callback never arrives | Server queries gateway; if still unclear → `UNDER_VERIFICATION` | "Under verification" | Payment held | Look-over / sweep (`TR-03`) | Confirmed (state), Rec. (sweep) |
| `EC-07` | Payment status unclear | `UNDER_VERIFICATION`; no activation; look-over queue (`PAY-05`) | "Under verification" | Held | `PAY-06` | Confirmed |
| `EC-08` | Bank debited, no gateway confirmation | Remains `UNDER_VERIFICATION`; resolution and patient guidance not specified | Not specified | Held | **`HOI-01`** | **Pending** |
| `EC-09` | Duplicate callback | No second payment, consultation, ledger entry or notification (`PAY-07`) | — | None | — | Confirmed |
| `EC-10` | Doctor enters buffer between availability check and verified payment | Not specified: activate (patient paid) or refund? | — | — | — | Not specified |
| `EC-11` | Duplicate consultation start (double tap, two tabs) | Must not produce two paid consultations (`BR-10`) | — | — | Rec. `TR-01` | Confirmed (rule), Rec. (mechanism) |
| `EC-12` | Two attempts for one consultation both succeed | One activates; second must be detected; refund policy not specified | — | Extra payment | **`HOI-05`** | **Pending** |

## Subscription

| ID | Case | Expected behaviour | User message | Data impact | Recovery | Status |
|---|---|---|---|---|---|---|
| `EC-13` | Renewal missed | 1-day buffer; new blocked; existing continue (`SUB-05`, `SUB-06`) | Patients: "Currently Unavailable" | Subscription `BUFFER` | Pay within buffer | Confirmed |
| `EC-14` | Unpaid after buffer | Hard pause (`SUB-05`) | Patients: "Currently Unavailable" | `HARD_PAUSED` | Pay dues (`SUB-07`) | Confirmed |
| `EC-15` | Paid consultation open during hard pause | Continues to completion (`BR-15`) | — | None | — | Confirmed |

## Consultation and tests

| ID | Case | Expected behaviour | User message | Data impact | Recovery | Status |
|---|---|---|---|---|---|---|
| `EC-16` | Patient does not upload requested results | Auto-close after 7 days; in-app notice (`CON-07`) | In-app notice (wording not supplied) | `CLOSED_AUTO`; retention starts | New paid consultation | Confirmed (rule), Pending (`OI-06` timing) |
| `EC-20` | Doctor closes consultation by mistake | No confirmation by design (`BR-20`); reopening not specified | — | Retention starts | Not specified | Not specified |
| `EC-32` | Patient uploads results after auto-close | Refused; consultation closed | Not specified | None | Consult Again (`PRO-06`) | Inferred |
| `EC-33` | Additional tests requested near window end | Depends on restart rule | — | Window dates | — | **Pending** `OI-06` |

## Uploads

| ID | Case | Expected behaviour | User message | Data impact | Recovery | Status |
|---|---|---|---|---|---|---|
| `EC-17` | Unapproved format | Reject that file (`UPL-01`) | Not specified | None | Upload another format | Confirmed (list `OI-13`) |
| `EC-18` | One bad file among valid ones | Reject only that file (`UPL-04`) | Not specified | Others stored | — | Confirmed |
| `EC-19` | Adult clinical image flagged | Ask patient to confirm relevance; accept or reject that file; no manual review (`UPL-03`) | Confirmation prompt (wording not supplied) | Check result stored | — | Confirmed |
| `EC-31` | Content-check service unavailable | Not specified | — | — | — | Not specified |
| `EC-35` | Image of a person under 18 uploaded | **On hold** — no logic defined (`UPL-05`) | — | — | — | **Pending** `OI-02` |

## Retention and ZIP

| ID | Case | Expected behaviour | User message | Data impact | Recovery | Status |
|---|---|---|---|---|---|---|
| `EC-24` | Media retention expires | Media deleted; ledger kept (`RET-03`, `RET-06`) | — | Media gone | None (backup policy `OI-04`) | Confirmed |
| `EC-25` | Patient opens document after 90 days | Refused (`RET-04`) | Not specified | None | — | Confirmed (start `OI-03`) |
| `EC-26` | Doctor inactive in ZIP month | No ZIP, email or reminder (`RET-10`) | — | None | — | Confirmed |
| `EC-27` | ZIP generation fails | Retry and log (`NFR-10` `[R]`) | — | — | Retry | Rec. |
| `EC-28` | ZIP email fails | Retry and log (`NFR-10` `[R]`) | — | — | Retry | Rec. |
| `EC-29` | ZIP job re-run for the same month | No duplicate ZIP/email (`TR-06`) | — | — | — | Rec. |

## Language and notifications

| ID | Case | Expected behaviour | Status |
|---|---|---|---|
| `EC-30` | Patient-language prescription cannot be produced | Not specified | **Pending** `OI-11` |
| `EC-34` | Browser notification missed (offline / permission denied) | In-app list `NOT-10` `[R]` | Rec. |

## General error-handling principles

<div class="callout rec">

**Technical recommendation — requires review/approval.**

1. A failure in one consultation, file or doctor never affects another (`CON-12`, `UPL-04`, `RET-07`).
2. Money-related uncertainty always resolves toward *not activating* until the gateway confirms (`BR-06`).
3. User-facing messages for failures should be supplied by the client (prebuilt clarification message, auto-close notice, flagged-image prompt).
4. Every error on a sensitive action is logged (`NFR-07`).

</div>
