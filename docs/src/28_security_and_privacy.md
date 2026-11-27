# Security and Privacy

> **Summary.** MeraApnaDoc handles health data, identity data (mobile numbers), payments and medical images. The sources confirm encryption, role-based isolation, audit logging and alignment with Indian data-protection and telemedicine rules as requirements. Most other controls are recommendations or missing. **No compliance is claimed.** No control is implemented yet.

## Classification of controls

### Confirmed security requirements

| ID | Control |
|---|---|
| `NFR-01` | HTTPS/TLS for all traffic; data and uploaded files encrypted at rest |
| `NFR-02` | Doctors see only their own patients/consultations; patients see only their own records |
| `NFR-07` | Sensitive actions logged: payments, verification, deletion, closure |
| `PAY-02`, `PAY-07` | Server-side payment verification; idempotent callbacks |
| `UPL-01`, `UPL-02` | Format allow-list; pornographic-content check |
| `RET-01`–`RET-04` | Time-limited access by role |
| `NFR-06` | Align with DPDP Act 2023 and Telemedicine Practice Guidelines 2020 |

### Existing implemented controls

**None** — no code exists. Implementation not verified.

### Recommended controls (S1 `[R]` and handbook `TR`)

| ID | Control | Origin |
|---|---|---|
| `NFR-03` | Modern salted password hashing | S1 `[R]` |
| `NFR-04` | Gateway-signed callbacks; no card data stored | S1 `[R]` |
| `NFR-05` | Referral-link expiry, single-patient binding, patient-mobile OTP | S1 `[R]` |
| `OPS-04` | Audit log for sensitive backend actions | S1 `[R]` |
| `TR-07` | Short-lived, authorised file access — never public URLs | Handbook |
| `TR-08` | Append-only audit log | Handbook |
| `TR-13` | Rate limiting on mobile entry, login, OTP | Handbook |

All: **Technical recommendation — requires review/approval.**

### Missing controls

| Area | Gap |
|---|---|
| Patient authentication | Undecided (`OI-10`) — highest risk (`RK-01`) |
| Session and token policy | Not specified |
| Rate limiting / abuse protection | Not specified |
| Malware scanning of uploads | Not specified |
| Key management | Not specified |
| Incident response | Not specified (S1 §5 notes this) |
| Threat model | Not specified (S1 §5 notes this) |
| Secrets management | Not specified |
| ZIP email protection | Not specified — health data sent by email (`RK-07`) |
| Verifier/owner access control | Not specified |

### Open compliance questions

<div class="callout pending">

`NFR-06` is a confirmed **requirement to align with** the DPDP Act 2023 and the Telemedicine Practice Guidelines 2020. Whether the design achieves that is a legal question. Points needing review:

- Consent: the client confirmed **no consent step** (`BR-03`). How this aligns with DPDP Act notice/consent obligations requires legal review.
- Prescription content and doctor identification under the Telemedicine Practice Guidelines.
- Retention periods vs. any statutory medical-record retention obligations — `RET-03` deletes media after 7 days.
- Processing of family members' data entered by another person.
- Cross-border transfer — depends on hosting (stack to be provided).
- Under-18 data (`OI-02`).

**No regulatory compliance is claimed by this handbook.**

</div>

## Data inventory and sensitivity

| Data | Sensitivity | Retention | Access |
|---|---|---|---|
| Patient mobile number | Personal | Permanent (profile) | Patient; doctor visibility not specified |
| Family member details | Personal | Not specified | Patient |
| Problem, symptoms | Health | Not specified beyond media/document rules | Patient (until closure), doctor (7 days after closure) |
| Uploaded media incl. intimate clinical images | Highly sensitive health | Deleted 7 days after closure | Patient until closure; doctor 7 days |
| Prescriptions / test documents | Health | Patient 90 days; doctor 7 days; ZIP | Patient, doctor, owner (via ZIP) |
| Doctor registration and bank details | Personal / financial | Not specified | Doctor; verifier (NMC) |
| Payment records / ledger | Financial | Retained | Owner (`OPS-03` `[R]`), via ZIP |
| Audit log | Operational | Pending (`OI-04`) | Not specified |

## Boundaries that must hold

1. **Patient isolation** — a patient sees only consultations under their own profile.
2. **Doctor isolation** — a doctor sees only consultations where they are the doctor.
3. **Consultation isolation** — no data crosses between consultations (`CON-12`).
4. **Time isolation** — expired windows are enforced on the server at access time.
5. **Doctor profile** — patients see name and image only (`PRO-05`).
6. **Payments** — no card data; activation only from verified gateway status.
7. **Ledger** — never deleted by media deletion.

## Logging and audit

| Event | Required by | Fields (S1 §7) |
|---|---|---|
| Payment state change | `NFR-07` | actor, action, target, time |
| NMC verification result | `NFR-07` | same |
| Deletion (media, account) | `NFR-07` | same |
| Consultation closure | `NFR-07` | same |
| Under-verification resolution | `NFR-07` (payments) | same |

Audit log retention: pending (`OI-04`).

## Backup policy

Pending (`OI-04`, `OI-15`). Note the interaction: if backups keep deleted media beyond 7 days, `RET-03` is only partly honoured. Decide together.
