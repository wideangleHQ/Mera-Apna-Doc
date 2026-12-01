import type { FamilyMember, Patient } from '@prisma/client';
import { SUPPORTED_LANGUAGES, isLanguageCode } from '../referrals/languages';

export interface PatientProfileView {
  id: string;
  mobile: string;
  name: string | null;
  preferredLanguage: { code: string; name: string };
  createdAt: string;
}

export const toPatientProfile = (p: Patient): PatientProfileView => ({
  id: p.id,
  mobile: p.mobile,
  name: p.name,
  preferredLanguage: {
    code: p.preferredLanguage,
    name: isLanguageCode(p.preferredLanguage) ? SUPPORTED_LANGUAGES[p.preferredLanguage] : p.preferredLanguage,
  },
  createdAt: p.createdAt.toISOString(),
});

export interface FamilyMemberView {
  id: string;
  name: string;
  relationship: string;
  dateOfBirth: string | null;
  gender: string | null;
  createdAt: string;
}

export const toFamilyMemberView = (m: FamilyMember): FamilyMemberView => ({
  id: m.id,
  name: m.name,
  relationship: m.relationship,
  dateOfBirth: m.dateOfBirth ? m.dateOfBirth.toISOString().slice(0, 10) : null,
  gender: m.gender,
  createdAt: m.createdAt.toISOString(),
});
