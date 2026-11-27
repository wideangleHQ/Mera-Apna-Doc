# Data Collection and Directory Engine

> **Summary.** The DCE collects healthcare-provider records into a directory. It comes from the original client brief and proposal, is **not** in the v2.1 flow diagrams, and its scope is **pending client confirmation** (`OI-14`). It must run separately from the consultation application (`NFR-13`). Do not merge it into consultation workflows.

**Requirements:** `DCE-01`–`DCE-06`, `NFR-13` · **Source:** S1 §4.11 (pp. 10–11) · **Implementation not verified.**

<div class="callout pending">

**Scope pending (`OI-14`).** The client must confirm how the engine is used and approve a flow diagram. DCE tests are **not** release gates for the consultation app (S1 §14.10).

</div>

## Module purpose

Not specified in the available source documents beyond "data collection and directory". How directory data is used by MeraApnaDoc (e.g. shown to patients, used for doctor onboarding) is unknown.

## Actors

Not specified. Presumably an operator who launches collection runs.

## Requirements

| ID | Requirement | Status |
|---|---|---|
| `DCE-01` | Resume from the last saved checkpoint after interruption without restarting or losing data | `[C]` |
| `DCE-02` | A provider found in several searches is stored once; repeat finds update the existing record | `[C]` |
| `DCE-03` | Searches for different regions/dates accumulate in one database without overwriting | `[C]` |
| `DCE-04` | Every record keeps source and collection date for verification and refresh | `[C]` |
| `DCE-05` | Duplicate key = normalised name + address + contact details | `[R]` |
| `DCE-06` | Use only sources permitted by their terms of use | `[R]` |

## Main workflow (from requirements only)

```mermaid
flowchart TD
  A(["Collection run for region / date"]) --> B["Load last checkpoint (DCE-01)"]
  B --> C["Fetch next provider from source"]
  C --> D{"Already in directory?<br/>match key: DCE-05 recommendation"}
  D -- Yes --> E["Update existing record (DCE-02)<br/>refresh date"]
  D -- No --> F["Insert new record<br/>source + collection date (DCE-04)"]
  E --> G["Save checkpoint"]
  F --> G
  G --> H{"More?"}
  H -- Yes --> C
  H -- No --> I(["Run complete; earlier records untouched (DCE-03)"])
  classDef pending fill:#fef3c7,stroke:#f59e0b,stroke-dasharray:5 5,color:#1f2937
  class D pending
```

*Drawn from `DCE-01`–`DCE-05` only; no source flow diagram exists.*

## Data entities

`PROVIDER_RECORD`: name, address, contact, region, source, collected date, last refreshed date (S1 §7).

## Not specified

Data sources, source APIs, collection schedule, rate limits, review workflow, full provider schema, legal basis (`DCE-06` is a recommendation, not a legal implementation).

## Related

`JOB-08` in [Background Jobs](25_background_jobs_and_schedulers.md). Deployment separation in [Deployment](30_deployment_and_environment.md).
