# User Roles and Permissions

> **Summary.** Four business roles exist: patient, doctor, backend verifier and platform owner. Family members are data, not users. No general "admin" role appears in the sources. Data isolation (`NFR-02`) is the central rule: doctors see only their own consultations; patients see only their own records.

<div class="callout note">

**Business role vs technical permission.** A *business role* is who someone is (a doctor). A *technical permission* is what the system lets an authenticated identity do (read consultation X). The sources define business roles and a few hard permission rules; the permission model itself is a technical design task. Implementation not verified.

</div>

## Roles

### Patient

| Aspect | Detail |
|---|---|
| Responsibilities | Start and pay for consultations; submit problem, symptoms and files; upload test results; read prescriptions |
| Authentication | Mobile number; method **pending** (`REF-07`, `OI-10`) |
| Entry | Only via a doctor referral link (`BR-01`) |
| Special cases | Can consult several doctors at once (`PRO-03`); can act for family members (`PRO-02`) |

### Family member

Not a login role. A record under a patient profile (S1 §7) that a consultation can be *for*. Each family-member consultation is separately paid (`BR-05`).

### Doctor

| Aspect | Detail |
|---|---|
| Responsibilities | Attend every paid consultation (`BR-02`); prescribe, request tests, advise, close |
| Authentication | Mobile number + password; password reset available (`REG-10`) |
| Special cases | Usable during NMC verification (`REG-05`); new intake blocked in buffer/hard pause (`SUB-06`); account deleted on NMC rejection (`REG-08`) |

### Backend verifier

| Aspect | Detail |
|---|---|
| Responsibilities | Verify NMC online and record the result (`REG-07`); look over Under verification payments (`OPS-02`) |
| Authentication | Not specified in the available source documents |
| Special cases | A verifier list UI is recommended only (`OPS-01` `[R]`) |

### Platform owner (Deepak Rohella)

| Aspect | Detail |
|---|---|
| Responsibilities | Receives ₹101 settlements, registration notifications, monthly ZIPs |
| Authentication | Not specified. Receiving in-software notifications (`NOT-01`) implies an in-software identity; how it is provisioned is not specified |
| Special cases | Ledger read access is recommended only (`OPS-03` `[R]`) |

## Permission matrix

Legend: ✅ allowed · ❌ forbidden by a source rule · — not applicable · ❓ not specified.

| Operation | Patient | Doctor | Verifier | Owner | Source |
|---|---|---|---|---|---|
| Self-register | ❌ | ✅ | ❓ | ❓ | `BR-01`, `REG-01` |
| Open referral link / start consultation | ✅ (own) | — | — | — | `REF-04` |
| Approve a patient before payment | — | ❌ (no approval list) | — | — | `BR-02` |
| Pay ₹101 | ✅ | — | — | — | `PAY-01` |
| Add / select family members | ✅ (own) | — | — | — | `PRO-02` |
| View own consultation history | ✅ | — | — | — | `PRO-04` |
| View doctor's full profile | ❌ | ✅ (own) | ❓ | ❓ | `PRO-05` |
| View consultation submission and media (open) | ✅ (own) | ✅ (own consultations) | ❓ | ❓ | `NFR-02` |
| View media after closure | ❌ | ✅ 7 days | ❓ | ❓ | `RET-01`, `RET-02` |
| View doctor-generated PDFs after closure | ✅ 90 days | ✅ 7 days | ❓ | ❓ | `RET-02`, `RET-04` |
| Edit prescription | ❌ | ✅ (same file) | ❌ | ❌ | `CON-08`, `CON-10` |
| Reject / cancel paid consultation | — | ❌ | ❓ | ❓ | `BR-02` |
| Request tests / prescribe / advise | — | ✅ (own) | — | — | `CON-04` |
| Close consultation | ❌ | ✅ (own) | ❓ | ❓ | `CON-11` |
| Upload files | ✅ (own) | ❓ | — | — | `UPL-01` |
| Confirm medical relevance of flagged file | ✅ | — | — | — | `UPL-03` |
| Record NMC result | — | ❌ | ✅ | ❓ | `REG-07` |
| Resolve Under verification payment | — | — | ✅ | ❓ | `PAY-06`, `OPS-02` |
| Read ledger | ❌ | ❓ (own, via ZIP) | ❓ | ✅ `[R]` | `OPS-03`, `RET-08` |
| Select subscription plan / pay fees | — | ✅ | — | — | `SUB-03` |
| Receive monthly ZIP | — | ✅ (own) | — | ✅ (all) | `RET-09` |

## Data visibility rules

1. A doctor sees only consultations where they are the doctor (`NFR-02`).
2. A patient sees only consultations under their own profile, including family members' (`NFR-02`, `PRO-02`).
3. Two consultations never share data, even for the same patient and doctor (`CON-12`, `NFR-09`).
4. Patient history exposes only the doctor's name and profile image (`PRO-04`, `PRO-05`).
5. Time-based visibility (7 days / 90 days) is enforced at access time, not just by hiding UI (see [Retention](18_document_retention_and_deletion.md)).

## Open questions

- Verifier and owner authentication and provisioning — not specified.
- Doctor sees the mobile number of their own patients in search and prescription history (Phase 2 design); no other doctor can reach it.
- Whether a doctor can upload files into a consultation — not specified (S2 §11.1: "Doctors create clinical documents").
- Whether the verifier/owner may view consultation content — not specified; `NFR-02` suggests not.
