# Scope and Stakeholders

> **Summary.** Who has a stake in MeraApnaDoc, what each party is responsible for, and where the scope stops.

## Stakeholders

| Stakeholder | Interest | Responsibilities | Source |
|---|---|---|---|
| Client / platform owner — Deepak Rohella ("Deepak Sir") | Business owner | Receives ₹101 settlements; receives new-registration notifications and monthly ZIPs; final authority on product direction ("Client direction governs the final product", S1 §2.4) | S1 §2.2 |
| WideAngle Media & Technologies | Delivery partner | Prepared SRS and flow diagrams; recommends `[R]` items; owns technical decisions marked "Technical" in `OI` list | S1 header |
| Doctors | Primary paying users of the platform | Register, verify, subscribe, attend every paid consultation | S1 §2.2 |
| Patients and family members | Consultation recipients | Pay, submit, upload results, receive prescriptions | S1 §2.2 |
| Backend verifier(s) | Operations | NMC verification; look-over of unclear payments | S1 §2.2 |

## Decision ownership

S1 §9 assigns each open item to an owner:

| Owner | Open items |
|---|---|
| Client | `OI-01`–`OI-10`, `OI-14`, `OI-16` |
| Technical (WideAngle) | `OI-11`, `OI-12` |
| Client / Technical | `OI-13`, `OI-15` |

See [Known Gaps and Pending Decisions](32_known_gaps_and_pending_decisions.md).

## In scope

The 16 core capabilities in [Product Overview](01_product_overview.md#product-capabilities), plus the DCE subject to confirmation.

## Out of scope

| Item | Status | Source |
|---|---|---|
| Video upload | Disabled at this stage | S1 §1.3, §10 |
| Automated NMC integration | Excluded unless client requests | S1 §10 |
| WhatsApp notifications | Excluded; WhatsApp only for manual link sharing | S1 §10 |
| Email notifications other than monthly ZIP | Excluded | S1 §10 |
| Under-18 media detection/enforcement | On hold | S1 §10, `BR-27` |
| Minor add-ons | Documented, estimated and approved separately | S1 §10 |
| DCE flow diagram and integration | Pending client confirmation | S1 §10, `OI-14` |

## External dependencies supplied by the client

| Dependency | Status | Blocks |
|---|---|---|
| Department list | Not yet supplied (`OI-16`) | `REG-01` form field |
| WhatsApp message wording | Not yet supplied (`OI-16`) | `REF-01` |
| Allowed file formats and size limits | Not yet supplied (`OI-13`) | `UPL-01`, `UPL-06` |
| Hosting environment availability | Conditional (`OI-16`) | Deployment — stack to be provided |

## Assumptions

S1 §2.5 lists the dependencies above. No other assumptions are stated. This handbook adds none as requirements; temporary documentation assumptions are listed in the [Decision Log](33_decision_log.md#temporary-assumptions).
