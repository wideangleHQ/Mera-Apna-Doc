# MeraApnaDoc

**Project Documentation & Software Requirements**

MeraApnaDoc is a doctor-led digital consultation platform. This repository contains the project's software requirements, system workflows, technical documentation, architecture references, and traceability records.

## Documentation Overview

The documentation is maintained using **mdBook** and Mermaid diagrams.

### Repository Structure

```text
MeraApnaDoc/
└── docs/
    ├── book/                       # Generated HTML documentation
    ├── src/
    │   ├── SUMMARY.md              # Documentation navigation
    │   ├── reports/
    │   │   ├── source_analysis_report.md
    │   │   ├── completion_report.md
    │   │   └── traceability_matrix.csv
    │   ├── diagrams/               # Mermaid flow diagrams
    │   └── 32_known_gaps_and_pending_decisions.md
    ├── tools/
    │   ├── build_traceability.py
    │   └── check_links.py
    └── book.toml                   # mdBook configuration
```

## Key Documentation

- **SRS v1.0:** Functional and non-functional software requirements.
- **System Flow Diagrams v2.1:** Defined application workflows and business processes.
- **Architecture Documentation:** Conceptual architecture, modules, data models, and integrations.
- **Traceability Matrix:** Requirement mapping and test coverage.
- **Known Gaps & Pending Decisions:** Unresolved requirements and decisions requiring clarification.
- **Decision Log:** Records confirmed, changed, and superseded decisions.

## Technology & Documentation Tools

The application technology stack is currently **to be provided**.

Documentation tools:

- [mdBook](https://rust-lang.github.io/mdBook/)
- [mdbook-mermaid](https://github.com/badboy/mdbook-mermaid)
- Python 3

## Getting Started

### 1. Install Documentation Tools

Install Rust and Cargo, then run:

```powershell
cargo install mdbook mdbook-mermaid
```

### 2. Preview Documentation

Run the following command:

```powershell
mdbook serve docs --open
```

The documentation will be available at:

```text
http://localhost:3000
```

Press `Ctrl + C` to stop the local server.

### 3. Build Documentation

To generate the static HTML documentation:

```powershell
mdbook build docs
```

The generated website will be available inside:

```text
docs/book/
```

Open `docs/book/index.html` in a browser to view it.

## Updating Documentation

After modifying the traceability matrix, regenerate the Markdown table:

```powershell
python docs/tools/build_traceability.py
```

To validate internal documentation links after building:

```powershell
python docs/tools/check_links.py
```

## Important Notes

- The documentation is based on SRS v1.0 and System Flow Diagrams v2.1.
- Requirements are documented independently of implementation.
- Application implementation has not been verified because source code was not available during documentation preparation.
- Pending decisions and known gaps are maintained separately to avoid treating assumptions as confirmed requirements.
- The application technology stack will be documented once finalized.

## Project Status

**Documentation:** Prepared  
**Requirement Traceability:** Maintained  
**Mermaid Diagrams:** Validated  
**Application Implementation:** Not yet verified

---

**MeraApnaDoc**  
*Project Documentation maintained by WideAngle Media & Technologies.*
