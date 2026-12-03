import { ConsultationStatus } from '@prisma/client';

/**
 * Single source of truth for WHO may open WHICH kind of document and UNTIL WHEN. Pure functions: callers pass the
 * facts (consultation status/closure time and the configured windows), never anything taken from the client.
 *
 * | Context              | Patient                                      | Doctor (consulting doctor only)              |
 * |----------------------|----------------------------------------------|----------------------------------------------|
 * | PATIENT_LIBRARY      | always (until the patient deletes it)        | never directly — only copies shared into     |
 * |                      |                                              | their consultation (CONSULTATION_UPLOAD)     |
 * | CONSULTATION_UPLOAD  | while the consultation is open (RET-01)      | while open + N days after closure (RET-02)   |
 * | TEST_RESULT          | same as CONSULTATION_UPLOAD                  | same as CONSULTATION_UPLOAD                  |
 * | DOCTOR_GENERATED     | while open + 90 days after closure (Phase 9) | while open + N days after closure            |
 *
 * Unpaid (NOT_ACTIVATED) consultations give nobody access to consultation documents.
 */
export type DocumentContext = 'PATIENT_LIBRARY' | 'CONSULTATION_UPLOAD' | 'TEST_RESULT' | 'DOCTOR_GENERATED';
export type DocumentViewer = 'PATIENT' | 'DOCTOR';

export interface AccessWindows {
  /** Days after closure a doctor keeps access (DOCTOR_CLOSED_VISIBILITY_DAYS, default 7). */
  doctorAfterClosureDays: number;
  /** Days after closure a patient keeps access to doctor-generated documents (default 90 — starting point). */
  patientGeneratedAfterClosureDays: number;
}

export type AccessDenial = 'NOT_SHARED' | 'CONSULTATION_NOT_ACTIVE' | 'CONSULTATION_CLOSED' | 'ACCESS_EXPIRED';

export type AccessDecision =
  | { allowed: true; expiresAt: Date | null }
  | { allowed: false; reason: AccessDenial; expiresAt: Date | null };

const DAY_MS = 24 * 60 * 60 * 1000;
const CLOSED: readonly ConsultationStatus[] = ['CLOSED_DOCTOR', 'CLOSED_NO_ACTION', 'CLOSED_AUTO'];

export function evaluateDocumentAccess(
  context: DocumentContext,
  viewer: DocumentViewer,
  consultation: { status: ConsultationStatus; closedAt: Date | null } | null,
  windows: AccessWindows,
  now: Date = new Date(),
): AccessDecision {
  if (context === 'PATIENT_LIBRARY') {
    return viewer === 'PATIENT' ? { allowed: true, expiresAt: null } : { allowed: false, reason: 'NOT_SHARED', expiresAt: null };
  }
  if (!consultation || consultation.status === ConsultationStatus.NOT_ACTIVATED) {
    return { allowed: false, reason: 'CONSULTATION_NOT_ACTIVE', expiresAt: null };
  }
  const closed = CLOSED.includes(consultation.status);
  if (!closed) return { allowed: true, expiresAt: null };

  // Closed: a timed window from the closure moment, or none at all.
  let days: number | null;
  if (viewer === 'DOCTOR') days = windows.doctorAfterClosureDays;
  else days = context === 'DOCTOR_GENERATED' ? windows.patientGeneratedAfterClosureDays : null;

  if (days === null) return { allowed: false, reason: 'CONSULTATION_CLOSED', expiresAt: consultation.closedAt };
  // Every closure records closedAt; if one ever lacks it, the window cannot be computed — deny (fail closed).
  const closedAt = consultation.closedAt;
  if (!closedAt) return { allowed: false, reason: 'ACCESS_EXPIRED', expiresAt: null };
  const expiresAt = new Date(closedAt.getTime() + days * DAY_MS);
  return now < expiresAt ? { allowed: true, expiresAt } : { allowed: false, reason: 'ACCESS_EXPIRED', expiresAt };
}
