import { Doctor, DoctorServiceStatus } from '@prisma/client';

export const CURRENTLY_UNAVAILABLE = 'Currently Unavailable';

/**
 * Whether a doctor may receive NEW consultations (REF-05, BR-15, SUB-06).
 * - Deleted (NMC rejected) → no.
 * - BUFFER (missed renewal, 1-day grace) or HARD_PAUSED → no; patients see "Currently Unavailable".
 * - TRIAL / ACTIVE → yes. NMC verification still PENDING does not block (REG-05).
 * Existing consultations are never affected by this check.
 * Always evaluated at request time — never cached — so a pause applies immediately.
 */
export function isAcceptingNewConsultations(doctor: Pick<Doctor, 'deletedAt' | 'serviceStatus'>): boolean {
  if (doctor.deletedAt) return false;
  return doctor.serviceStatus === DoctorServiceStatus.TRIAL || doctor.serviceStatus === DoctorServiceStatus.ACTIVE;
}
