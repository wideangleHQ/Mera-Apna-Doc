# Database Relationships

> **Summary.** How the conceptual entities relate, why, and which rule each cardinality comes from. Relationships that the sources do not settle are marked.

## Relationship table

| From | To | Cardinality | Derived from | Confidence |
|---|---|---|---|---|
| `DOCTOR` | `CONSULTATION` | 1 : 0..n | `CON-12` many concurrent consultations | Source rule |
| `PATIENT` | `CONSULTATION` | 1 : 0..n | `PRO-03` many doctors; `PRO-06` consult again | Source rule |
| `PATIENT` | `FAMILY_MEMBER` | 1 : 0..n | `PRO-02` | Source rule |
| `FAMILY_MEMBER` | `CONSULTATION` | 0..1 : 0..n | `BR-05`; consultation is for self (no family member) or one family member | Source rule |
| `CONSULTATION` | `SUBMISSION_AND_FILES` | 1 : 0..n | `CON-02`; S1 §7 lists files under submission | Cardinality not specified — drawn as many to allow per-file rows |
| `CONSULTATION` | `TEST_REQUEST` | 1 : 0..n | `CON-06` additional tests | Source rule |
| `CONSULTATION` | `PRESCRIPTION` | 1 : 0..n | `CON-08` version history; no-action close has none | Source rule |
| `CONSULTATION` | `PAYMENT` | 1 : 0..n | `BR-09` safe retry ⇒ several attempts possible | **Open** — `HOI-05` |
| `DOCTOR` | `SUBSCRIPTION` | 1 : 0..n | One onboarding fee + successive plans | Source rule |
| `SUBSCRIPTION` | `PAYMENT` | 1 : 0..n | `SUB-04` retry | Source rule |
| `CONSULTATION` | `LEDGER_ENTRY` | 1 : 0..1 | `PAY-08` entry on activation only | Source rule |
| `DOCTOR` | `MONTHLY_PACKAGE` | 1 : 0..n | `RET-07` one per active month | Source rule |
| `NOTIFICATION` | doctor / patient / owner | n : 1 | `NOT-*` recipients | Polymorphic recipient — design choice |
| `AUDIT_LOG` | any | n : 1 | `NFR-07` "target" | Polymorphic target — design choice |
| `PROVIDER_RECORD` | — | none | `NFR-13` separate engine | Source rule |

## Critical integrity rules

These are rule-derived and should be enforced in the database where the chosen stack allows (constraints over application code):

| Rule | Source | Suggested enforcement |
|---|---|---|
| One patient profile per mobile number | `PRO-01` | Unique constraint |
| Gateway payment reference processed once | `PAY-07`, `BR-10` | Unique constraint (`TR-01`) |
| One ledger entry per activated consultation | `PAY-08` | Unique constraint on consultation reference |
| One monthly package per doctor per month | `RET-07` | Unique constraint on (doctor, month) (`TR-06`) |
| A payment belongs to exactly one of consultation or subscription | S1 §7 | Check constraint |
| Ledger rows survive media deletion | `RET-06` | No cascading delete from files to ledger |
| Onboarding fee recorded once per doctor | `BR-12` | Unique constraint on (doctor, fee type = onboarding) |

All are **Technical recommendation — requires review/approval.**

## Deletion cascade map

What happens to related data when each deletion event occurs:

| Event | Deletes | Keeps | Source |
|---|---|---|---|
| Media retention expiry (closure + 7 days) | Patient-uploaded media | Consultation, prescriptions/documents (for patient 90 days and ZIP), ledger | `RET-03`, `RET-06` |
| Patient document expiry (90 days) | Patient access (deletion of the file itself not specified) | Ledger | `RET-04` |
| Doctor account deletion (NMC rejected) | Doctor account | Not specified: consultations, ledger, ZIP history | `REG-08`, `EC-22` |

<div class="callout pending">

Doctor-account deletion and `RET-06` (ledger must remain) interact: if the ledger references the doctor, deleting the doctor must not delete ledger rows. The intended behaviour for a deleted doctor's consultations is **pending client confirmation** (`EC-22`).

</div>
