# Monitoring and Maintenance

> **Summary.** The sources specify no monitoring, alerting or SLOs; availability and recovery targets are pending (`NFR-12`, `OI-15`). This chapter lists what the business rules make important to watch, and how to keep this handbook current.

## What must be observable

These follow from confirmed rules; the tooling is part of the stack.

| Signal | Why | Related |
|---|---|---|
| Count and age of `UNDER_VERIFICATION` payments | Patients waiting on money; `OPS-02` queue | `PAY-05`, `HOI-01` |
| Payments stuck in `INITIATED` | Missing callbacks | `EC-06` |
| Duplicate-callback rejections | Confirms idempotency works | `PAY-07` |
| Paid consultations with no doctor action for N days | `BR-02` obligation; N not specified | `EC-04` |
| Job runs: start, end, processed, failed — per job | Timers and retention depend on them | [Jobs](25_background_jobs_and_schedulers.md) |
| Monthly ZIP: eligible doctors vs sent | `RET-07`–`RET-10` | `JOB-04` |
| Media past 7 days not yet deleted | `RET-03` | `JOB-02` |
| Doctors entering buffer / hard pause | Revenue and patient impact | `SUB-05` |
| Content-check service errors | Uploads blocked | `EC-31` |
| Browser-notification delivery failures | Missed `NOT-03` | `NOT-10` |

Availability target, alert thresholds, on-call: **Not specified** (`OI-15`).

## Maintenance tasks

| Task | Frequency | Source |
|---|---|---|
| Review Under verification queue | Not specified | `OPS-02` |
| Verify new doctors on NMC | Not specified | `REG-07` |
| Confirm monthly ZIP delivery | Monthly (2nd) | `RET-09` |
| Backups and restore tests | Pending | `OI-15` |

## Keeping this handbook current

1. **When a client decision lands:** update the requirement status in the SRS chapter, the CSV, the affected module chapter, [Known Gaps](32_known_gaps_and_pending_decisions.md) and add a [Decision Log](33_decision_log.md) entry. Never delete the old decision — supersede it.
2. **When code is added:** replace "Implementation not verified" per requirement; fill [API Reference](23_api_reference.md) routes per `OP`; replace the conceptual model in [Data Model](21_data_model.md) with real tables.
3. **When the stack is provided:** fill the tables in [System Architecture](04_system_architecture.md#technology-stack) and [Deployment](30_deployment_and_environment.md#stack-and-hosting).
4. Run `python tools/build_traceability.py` then `mdbook build`; both must succeed.
