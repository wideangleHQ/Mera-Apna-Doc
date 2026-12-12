import { ConsultationStatus } from '@prisma/client';
import { zonedParts, zonedTimeToUtc } from '../jobs/schedule-time';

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
 * | DOCTOR_GENERATED     | 90 days after generation (RET-04 / RET-05)   | while open + N days after closure            |
 *
 * "N days after X" always means: until the END of the Nth calendar day after X's date, in DAY_BOUNDARY_TIMEZONE
 * (client decision 2026-12-05). Closed on 1 Dec at 18:30 with N = 7 → access until 8 Dec 23:59:59 IST.
 * Unpaid (NOT_ACTIVATED) consultations give nobody access to consultation documents.
 */
export type DocumentContext = 'PATIENT_LIBRARY' | 'CONSULTATION_UPLOAD' | 'TEST_RESULT' | 'DOCTOR_GENERATED';
export type DocumentViewer = 'PATIENT' | 'DOCTOR';

export interface AccessWindows {
  /** Days after closure a doctor keeps access (DOCTOR_CLOSED_VISIBILITY_DAYS, default 7). */
  doctorAfterClosureDays: number;
  /** Days after GENERATION a patient keeps access to a doctor-generated document (default 90). */
  patientGeneratedDays: number;
  /** IANA timezone in which calendar days are counted. */
  timeZone: string;
}

/** End of the `days`-th calendar day after `from` (= local midnight starting the next day), as a UTC instant. */
export function calendarWindowEnd(from: Date, days: number, timeZone: string): Date {
  const p = zonedParts(from, timeZone);
  return zonedTimeToUtc(p.year, p.month, p.day + days + 1, 0, timeZone);
}

/** Earliest event time whose `days`-calendar-day window is still open at `now` (local midnight, `days` days ago). */
export function calendarWindowOpenSince(now: Date, days: number, timeZone: string): Date {
  const p = zonedParts(now, timeZone);
  return zonedTimeToUtc(p.year, p.month, p.day - days, 0, timeZone);
}

export type AccessDenial = 'NOT_SHARED' | 'CONSULTATION_NOT_ACTIVE' | 'CONSULTATION_CLOSED' | 'ACCESS_EXPIRED';

export type AccessDecision =
  | { allowed: true; expiresAt: Date | null }
  | { allowed: false; reason: AccessDenial; expiresAt: Date | null };

const CLOSED: readonly ConsultationStatus[] = ['CLOSED_DOCTOR', 'CLOSED_NO_ACTION', 'CLOSED_AUTO'];

export function evaluateDocumentAccess(
  context: DocumentContext,
  viewer: DocumentViewer,
  consultation: { status: ConsultationStatus; closedAt: Date | null } | null,
  windows: AccessWindows,
  now: Date = new Date(),
  /** DOCTOR_GENERATED only: when the document (its latest issued version) was generated. */
  generatedAt?: Date | null,
): AccessDecision {
  if (context === 'PATIENT_LIBRARY') {
    return viewer === 'PATIENT' ? { allowed: true, expiresAt: null } : { allowed: false, reason: 'NOT_SHARED', expiresAt: null };
  }
  // Before payment the patient can check what they attached; nobody else can.
  if (consultation?.status === ConsultationStatus.NOT_ACTIVATED && viewer === 'PATIENT' && context === 'CONSULTATION_UPLOAD') {
    return { allowed: true, expiresAt: null };
  }
  if (!consultation || consultation.status === ConsultationStatus.NOT_ACTIVATED) {
    return { allowed: false, reason: 'CONSULTATION_NOT_ACTIVE', expiresAt: null };
  }
  // Patient + doctor-generated: a window from generation, open or closed (RET-05 decision). Fail closed without it.
  if (viewer === 'PATIENT' && context === 'DOCTOR_GENERATED') {
    if (!generatedAt) return { allowed: false, reason: 'ACCESS_EXPIRED', expiresAt: null };
    const expiresAt = calendarWindowEnd(generatedAt, windows.patientGeneratedDays, windows.timeZone);
    return now < expiresAt ? { allowed: true, expiresAt } : { allowed: false, reason: 'ACCESS_EXPIRED', expiresAt };
  }
  const closed = CLOSED.includes(consultation.status);
  if (!closed) return { allowed: true, expiresAt: null };

  // Closed: a timed window from the closure moment, or none at all.
  const days: number | null = viewer === 'DOCTOR' ? windows.doctorAfterClosureDays : null;

  if (days === null) return { allowed: false, reason: 'CONSULTATION_CLOSED', expiresAt: consultation.closedAt };
  // Every closure records closedAt; if one ever lacks it, the window cannot be computed — deny (fail closed).
  const closedAt = consultation.closedAt;
  if (!closedAt) return { allowed: false, reason: 'ACCESS_EXPIRED', expiresAt: null };
  const expiresAt = calendarWindowEnd(closedAt, days, windows.timeZone);
  return now < expiresAt ? { allowed: true, expiresAt } : { allowed: false, reason: 'ACCESS_EXPIRED', expiresAt };
}
