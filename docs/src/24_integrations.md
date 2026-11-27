# Integrations

> **Summary.** One integration is fully decided (Razorpay for ₹101 patient payments). The rest — doctor payment gateway, content check, patient-language method, email and browser-notification delivery — are named by function only. NMC and WhatsApp are deliberately **manual**, not integrations.

Source: S1 §6 (pp. 12–13), S2 §2.3. Implementation not verified.

## Integration register

| Integration | Purpose | Direction | Provider | Status | Owner of decision |
|---|---|---|---|---|---|
| Razorpay | ₹101 patient consultation payments; status codes/callbacks; settles to Deepak Rohella | Bidirectional | Razorpay | `[C]` | — |
| Doctor payment gateway | Onboarding fee and plans | Bidirectional | **Not specified** | `[P]` `SUB-09` / `OI-07` | Client |
| Browser notifications | Operational alerts | Outbound | To be provided (stack) | `[C]` channel | Technical |
| Email service | Monthly ZIP only | Outbound | To be provided (stack) | `[C]` | Technical |
| Content-check service | Pornographic-content check on images | Out + result | **To be selected** | `[C]` need, `[P]` provider (`OI-13`) | Client / Technical |
| Patient-language method | Patient-language prescription | Out + result | **Undecided** | `[P]` `LANG-04` / `OI-11` | Technical |
| Hosting | Hosting, DB, storage, monitoring, backups | — | To be provided | Conditional (S1 §6) | Client / Technical |
| NMC register | Doctor verification | **Manual** — verifier uses website | — | `[C]` manual; automation excluded | — |
| WhatsApp | Referral link sharing | **Manual** — doctor shares | — | `[C]`; no notification integration | — |

## Razorpay

| Aspect | Requirement |
|---|---|
| Amount | ₹101 per new consultation (`PAY-01`) |
| Settlement | Platform owner's account, not doctor's (`BR-04`) |
| Authority | Server-side verification using gateway status code (`PAY-02`) |
| Callbacks | Idempotent (`PAY-07` `[C]`); signature-authenticated (`NFR-04` `[R]`) |
| Card data | Never stored by MeraApnaDoc (`NFR-04` `[R]`) |
| Status mapping | Pending (`PAY-09`, `OI-12`) |
| Refunds | Not specified |
| Use for doctor payments | **Not assumed** (S1 §13.3) |

Sequences: [Payment and Razorpay](11_payment_and_razorpay.md).

## Content-check service

| Aspect | Requirement |
|---|---|
| Scope | Approved-format images (and documents? — "uploaded images" in S1 §6) |
| Check | Pornographic content (`UPL-02`) |
| On flag | Patient confirms medical relevance; no manual review (`UPL-03`) |
| Under-18 | **Not** in scope — on hold (`UPL-05`) |
| Failure behaviour | Not specified (`EC-31`) |

## Patient-language method

Sources forbid assuming machine translation, a provider, a glossary, review or fallback (S1 §4.7). Decision `OI-11` must cover at least: method, supported languages, clinical-safety review, failure behaviour.

## Integration boundary rules

1. Never trust a client-side result from an external service (payments especially).
2. External failures must not block unrelated work (e.g. a content-check outage should not lose already-accepted files).
3. Every inbound callback is idempotent.
4. Secrets for integrations are never stored in client code. **Technical recommendation — requires review/approval.**
