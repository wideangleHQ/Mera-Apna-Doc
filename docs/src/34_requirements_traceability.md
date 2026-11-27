# Requirements Traceability

> **Summary.** Every requirement is traced from its source page through module, diagram, operation, entity and test case to implementation status. The matrix lives in one CSV file so it can be edited in a spreadsheet and regenerated into this book. Where a link cannot be established it says **Not mapped** — no links to code are fabricated (there is no code).

## Chain

```mermaid
flowchart TD
  R["Requirement ID<br/>(S1)"] --> S["Source document / page<br/>(S1 §, S2 flow)"]
  S --> M["Functional module<br/>(handbook chapter)"]
  M --> W["Workflow / diagram<br/>(src/diagrams/*.mmd)"]
  W --> A["Operation / job<br/>(OP-nn / JOB-nn)"]
  A --> E["Conceptual entity<br/>(S1 §7)"]
  E --> T["Test case<br/>(TC-req)"]
  T --> I["Implementation status<br/>(Not verified)"]
```

## Files

| File | Role |
|---|---|
| [`reports/traceability_matrix.csv`](reports/traceability_matrix.csv) | **Source of truth.** One row per requirement (136 rows). |
| `tools/build_traceability.py` | Validates the CSV (no duplicate IDs; every chapter and diagram exists) and regenerates the table page |
| [Traceability Matrix](34_requirements_traceability_table.md) | Generated table — do not edit by hand |

## CSV columns

| Column | Content |
|---|---|
| `id` | S1 requirement ID |
| `title` | Short statement |
| `source_status` | `[C]` / `[P]` / `[R]` |
| `source_ref` | S1 section and page; S2 flow and page |
| `chapter` | Handbook chapter file |
| `diagram` | Diagram file stem(s), `;`-separated |
| `operation` | `OP-nn` / `JOB-nn` from [API Reference](23_api_reference.md) / [Jobs](25_background_jobs_and_schedulers.md); `—` if none |
| `entity` | Conceptual entity from [Data Model](21_data_model.md) |
| `test_case` | `TC-<id>` from [Testing](29_testing_and_quality_assurance.md) |
| `test_status` | Ready / Blocked (`OI`) / Provisional |
| `implementation` | `Not verified` for all rows today |

## Coverage summary

| Measure | Value |
|---|---|
| Requirements traced | 136 / 136 |
| With source page reference | 136 |
| With handbook chapter | 136 |
| With at least one diagram | 122 (DCE and some NFR/OPS items have no flow) |
| With an operation or job | 123 (pending-decision items have none) |
| Test status | 86 Ready · 36 Blocked · 14 Provisional |
| Mapped to code | **0 — no code exists** |
| Implemented | **0** |

## Maintenance

When code arrives, add columns for route and test file path rather than overloading existing ones, and replace `Not verified` row by row with `Implemented` only after verifying against the code.
