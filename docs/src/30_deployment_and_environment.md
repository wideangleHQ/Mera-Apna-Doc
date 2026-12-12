# Deployment and Environment

> **Summary.** Two things are specified: separate **staging** and **production** environments, and the **DCE running separately** from the application layer (`NFR-13`). Everything else — hosting, runtime, database, storage, CI/CD — is part of the technology stack, which is intentionally left blank until the project owner provides it.

## Environment model

```mermaid
{{#include diagrams/deployment_environments.mmd}}
```

| Environment | Purpose | Data | Source |
|---|---|---|---|
| Staging | Pre-production testing | Must not contain production patient data — **technical recommendation** | `NFR-13` |
| Production | Live service | Encrypted at rest (`NFR-01`) | `NFR-13` |
| DCE runtime | Data collection | Provider records only | `NFR-13` |

## Stack and hosting

| Item | Value |
|---|---|
| Hosting provider | _To be provided_ |
| Regions | _To be provided_ |
| Runtime / containers | _To be provided_ |
| Database service | _To be provided_ |
| Object storage | _To be provided_ |
| Scheduler | _To be provided_ |
| Email delivery | _To be provided_ |
| CI/CD | _To be provided_ |
| Secrets management | _To be provided_ |

S1 §2.1 records a conditional hosting preference that depends on the client's existing environment (`OI-16`). It will be captured here once the stack is provided.

## Configuration values that must not be hard-coded

| Value | Current status |
|---|---|
| Consultation fee (₹101) | `[C]` |
| Plan prices and durations | `[C]` |
| Onboarding fee (₹2,000) | `[C]` |
| Trial length (30 days) | `[C]` |
| Buffer length (1 day) | `[C]` for recurring; onboarding pending |
| Test-result window (7 days) | `[C]`; start/restart pending |
| Doctor post-closure window (7 days) | `[C]` |
| Patient document window (90 days) | `[C]`; start pending |
| Monthly ZIP day (2nd) | `[C]`; time/timezone not specified |
| Allowed file formats / sizes | Pending `OI-13` |
| Gateway status-code mapping | Pending `OI-12` |

**Technical recommendation — requires review/approval.** Commercial values change more often than code; keeping them in configuration with an audit trail avoids redeploys.

## Onboarding deployment steps

1. Apply migration `20261219090000_patient_onboarding` (`npx prisma migrate deploy`; adds nullable columns only).
2. Restart the API, then deploy the web app (the two must change together).
3. Set `PATIENT_DOCUMENT_ALLOWED_TYPES` and `PATIENT_DOCUMENT_MAX_BYTES` (uploads) and the three `RAZORPAY_*` values (payments).

## Building the documentation

This handbook is an mdBook project.

| Tool | Tested version |
|---|---|
| `mdbook` | 0.5.4 |
| `mdbook-mermaid` | 0.17.1 |

Install on Windows (requires Rust's `cargo`):

```powershell
cargo install mdbook mdbook-mermaid
```

Build:

```powershell
mdbook build C:\WideAngle\Meraapnadoc\docs
```

Live preview:

```powershell
mdbook serve C:\WideAngle\Meraapnadoc\docs --open
```

Regenerate the traceability table after editing the CSV:

```powershell
python C:\WideAngle\Meraapnadoc\docs\tools\build_traceability.py
```

Output: `docs/book/index.html`.
