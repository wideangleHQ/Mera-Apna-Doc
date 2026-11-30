import type { Doctor, DoctorBankDetails, StoredFile } from '@prisma/client';
import { toDoctorFileView } from './doctor-files.service';
import type { DoctorProfileResponse } from '../auth/dto/auth-responses.dto';

/** "Dr." is added by the system, never typed by the doctor (REG-01). */
export function doctorDisplayName(name: string): string {
  return `Dr. ${name}`;
}

/** Removes a "Dr"/"Dr." prefix the doctor may have typed anyway, so we never show "Dr. Dr. X". */
export function stripDoctorPrefix(name: string): string {
  return name.replace(/^\s*dr\.?\s+/i, '').trim();
}

/** The doctor's own view of their profile. Never includes the password hash or full account number. */
/** Relations the profile needs — use with Prisma `include` wherever a doctor profile is returned. */
export const DOCTOR_PROFILE_INCLUDE = { bankDetails: true, photoFile: true, signatureFile: true } as const;

type DoctorWithProfile = Doctor & {
  bankDetails: DoctorBankDetails | null;
  photoFile?: StoredFile | null;
  signatureFile?: StoredFile | null;
};

export function toDoctorProfile(doctor: DoctorWithProfile): DoctorProfileResponse {
  const pendingProfileItems: string[] = [];
  if (!doctor.signatureFileId) pendingProfileItems.push('signature');
  if (!doctor.photoFileId) pendingProfileItems.push('photo');
  if (!doctor.bankDetails) pendingProfileItems.push('bankDetails');

  return {
    id: doctor.id,
    displayName: doctorDisplayName(doctor.name),
    name: doctor.name,
    department: doctor.department,
    mobile: doctor.mobile ?? doctor.deletedMobile ?? '',
    email: doctor.email,
    registrationNumber: doctor.registrationNumber,
    registrationAuthority: doctor.registrationAuthority,
    nmcStatus: doctor.nmcStatus,
    nmcRejectionReason: doctor.nmcStatus === 'REJECTED' ? doctor.nmcRejectionReason : null,
    trialStartedAt: doctor.trialStartedAt.toISOString(),
    trialEndsAt: doctor.trialEndsAt.toISOString(),
    bankDetailsProvided: !!doctor.bankDetails,
    bankDetails: doctor.bankDetails
      ? {
          accountHolderName: doctor.bankDetails.accountHolderName,
          accountNumberLast4: doctor.bankDetails.accountNumberLast4,
          ifsc: doctor.bankDetails.ifsc,
          bankName: doctor.bankDetails.bankName,
        }
      : null,
    photo: doctor.photoFile ? toDoctorFileView('photo', doctor.photoFile) : null,
    signature: doctor.signatureFile ? toDoctorFileView('signature', doctor.signatureFile) : null,
    pendingProfileItems,
    createdAt: doctor.createdAt.toISOString(),
  };
}
