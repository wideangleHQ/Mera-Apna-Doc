# How to Read This Handbook

This chapter defines the labels, identifiers and source codes used everywhere else. Read it once; the rest of the book relies on it.

## Source codes

| Code | Source | Version / date |
|---|---|---|
| **S1** | `docs/MeraApnaDoc_SRS.md` — Software Requirements Specification | v1.0, Draft for Client Review, 25 Nov 2026 |
| **S2** | `docs/Meraapnadoc flow digram.md` — interpretation of *Mera Apna Doc Final Flow.pdf* | System Flow Diagrams v2.1, 25 Nov 2026 |
| **S3** | Client rules restated in the documentation brief | Date not recorded |

A citation like `S1 §4.4 p.6–7` means S1 section 4.4, which covers original SRS pages 6–7. `S2 F05A p.7` means Flow 05 Part 1 on page 7 of the flow PDF. The original PDF and DOCX are not in the repository; see the [Source Analysis Report](reports/source_analysis_report.md#11-files-referenced-but-not-available).

## Status labels

Two independent dimensions are tracked for every requirement.

**Source status** — what the client has decided (labels preserved from S1):

| Label | Meaning |
|---|---|
| <span class="badge c">[C]</span> Confirmed | Confirmed by the client. |
| <span class="badge p">[P]</span> Pending | Pending client or technical decision. **Not** a requirement yet. |
| <span class="badge r">[R]</span> Recommended | Recommended by WideAngle; not confirmed by the client. |

**Implementation status** — what the code does:

| Label | Meaning |
|---|---|
| <span class="badge nv">Not verified</span> | No code exists to verify against. **This is the status of every requirement today.** |
| Implemented | Verified against source code. Not used yet. |

## Standard phrases

These exact phrases are used so that gaps are searchable:

| Phrase | Used when |
|---|---|
| `Not specified in the available source documents.` | Neither S1 nor S2 says anything. |
| `Implementation not verified.` | Behaviour cannot be checked against code. |
| `Pending client confirmation.` | The client has not decided. |
| `Technical recommendation — requires review/approval.` | The handbook proposes something. |

## Callouts

<div class="callout note">

**Note** — context or explanation.

</div>

<div class="callout pending">

**Pending** — depends on an open decision. Do not build as final.

</div>

<div class="callout conflict">

**Conflict** — sources disagree. See the conflict register.

</div>

<div class="callout rec">

**Technical recommendation — requires review/approval.**

</div>

## Identifier conventions

| Prefix | Meaning | Defined in |
|---|---|---|
| `BR-nn` | Business rule (S1 §3) | [Business Rules](srs/01_business_rules.md) |
| `REG`, `SUB`, `REF`, `PAY`, `CON`, `PRO`, `LANG`, `UPL`, `NOT`, `RET`, `DCE`, `OPS` | Functional requirement groups (S1 §4) | [Functional Requirements](srs/02_functional_requirements.md) |
| `NFR-nn` | Non-functional requirement (S1 §5) | [Non-Functional Requirements](srs/03_non_functional_requirements.md) |
| `OI-nn` | Open item from S1 §9 | [Known Gaps](32_known_gaps_and_pending_decisions.md) |
| `OPEN-nn` | Open decision from S2 §15 (mapped to `OI`) | [Known Gaps](32_known_gaps_and_pending_decisions.md) |
| `HOI-nn` | Open item added by this handbook | [Known Gaps](32_known_gaps_and_pending_decisions.md) |
| `CF-nn` | Source conflict | [Source Analysis Report](reports/source_analysis_report.md#4-conflict-register) |
| `DL-nn` | Decision log entry | [Decision Log](33_decision_log.md) |
| `TR-nn` | Technical recommendation | [Known Gaps §Technical recommendations](32_known_gaps_and_pending_decisions.md#technical-recommendations) |
| `EC-nn` | Edge case | [Edge Cases](26_error_handling_and_edge_cases.md) |
| `OP-nn` | Implied API operation (not an endpoint) | [API Reference](23_api_reference.md) |
| `JOB-nn` | Scheduled job | [Background Jobs](25_background_jobs_and_schedulers.md) |
| `TC-<req>` | Test case for requirement `<req>` | [Testing and QA](29_testing_and_quality_assurance.md) |

### Why the SRS IDs are kept

The brief suggested IDs such as `FR-PAT-001`. The SRS already assigns unique IDs (`REG-01`, `PAY-07`…) that the client reviews against. Renumbering would break traceability to the client's document, so **S1 IDs are canonical** and new prefixes are used only for items S1 does not have (`DL-26`).

## Diagram conventions

All diagrams are Mermaid sources in `src/diagrams/*.mmd`, included into chapters. Colour key:

- **Amber dashed** box — depends on a pending decision.
- **Red dashed** box — an action that is explicitly **not allowed**.
- **Purple dashed** box — technical recommendation, not confirmed.

State names come from S1 §8 where S1 defines them, and from S2 §14 otherwise (`DL-27`). They are *conceptual* states, not database enums.
