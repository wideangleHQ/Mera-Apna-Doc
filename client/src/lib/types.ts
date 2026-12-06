import type { PrescriptionSnapshot, RxContent } from "./rx/types";

// Domain types. State names follow SRS §8; nothing here is a backend request/response contract.

export type NmcStatus = "PENDING" | "VERIFIED" | "REJECTED";
export type ServiceStatus = "TRIAL" | "ACTIVE" | "BUFFER" | "HARD_PAUSED";
export type PlanId = "3M" | "6M" | "12M";
export type PaymentState = "INITIATED" | "SUCCESSFUL" | "FAILED" | "UNDER_VERIFICATION";
export type ConsultationStatus =
  | "NOT_ACTIVATED"
  | "ACTIVE"
  | "AWAITING_RESULTS"
  | "CLOSED_DOCTOR"
  | "CLOSED_NO_ACTION"
  | "CLOSED_AUTO";

export interface Doctor {
  id: string;
  /** Stored without the "Dr." prefix. */
  name: string;
  department: string;
  mobile: string;
  email: string;
  registrationNumber: string;
  registrationAuthority: string;
  nmc: NmcStatus;
  nmcReason?: string;
  service: ServiceStatus;
  trialEndsAt: string;
  onboardingPaid: boolean;
  plan?: PlanId;
  planEndsAt?: string;
  hasBank: boolean;
  photoName?: string;
  signatureName?: string;
  code: string;
  languages: string[];
  /** From the backend; the mock derives it from the trial end. */
  onboardingDueAt?: string;
}

/** All a patient may see of a doctor (PRO-04, PRO-05). */
export interface DoctorCard {
  name: string;
  code: string;
  accepting: boolean;
  languages: string[];
  /** Backend: true for a personal invitation link (/i/…), which signs the patient in; false for the general referral link. */
  viaInvitation?: boolean;
  /** Backend invitations: the first name the doctor entered for the patient. */
  patientFirstName?: string;
}

export interface Patient {
  id: string;
  mobile: string;
  /** Missing only on profiles created before the name was collected. */
  name?: string;
  language: string;
}

export type Relationship = "SPOUSE" | "CHILD" | "PARENT" | "SIBLING" | "GRANDPARENT" | "GRANDCHILD" | "OTHER";
export type Gender = "FEMALE" | "MALE" | "OTHER";

export interface FamilyMember {
  id: string;
  patientId: string;
  name: string;
  relationship: Relationship;
  dateOfBirth?: string;
  gender?: Gender;
}

export interface NewFamilyMember {
  name: string;
  relationship: Relationship;
  dateOfBirth?: string;
  gender?: Gender;
}

export interface FileMeta {
  name: string;
  size: number;
  type: string;
}

export interface CaseFile extends FileMeta {
  id: string;
  testId?: string;
  uploadedAt: string;
  /** Flagged by the automated check and not yet confirmed by the patient; hidden from the doctor (UPL-03). */
  needsConfirmation?: boolean;
}

export type TestRequestStatus = "REQUESTED" | "RESULTS_SUBMITTED" | "REVIEWED";

export interface TestRequest {
  id: string;
  /** Mock: derived from resultsAt. */
  status?: TestRequestStatus;
  tests: string;
  requestedAt: string;
  dueAt: string;
  resultsAt?: string;
}

export interface PrescriptionContent {
  prescription: string;
  advice: string;
  followUp: string;
  rx?: RxContent;
}

export interface PrescriptionVersion extends PrescriptionContent {
  version: number;
  sentAt: string;
  /** What was issued. Never recalculated. */
  snapshot?: PrescriptionSnapshot;
}

export interface Consultation {
  id: string;
  /** Assigned only on verified payment (PAY-03). */
  publicId?: string;
  doctorId: string;
  patientId: string;
  familyMemberId?: string;
  status: ConsultationStatus;
  payment?: PaymentState;
  createdAt: string;
  closedAt?: string;
  problem?: string;
  symptoms?: string;
  submittedAt?: string;
  files: CaseFile[];
  tests: TestRequest[];
  versions: PrescriptionVersion[];
  draft?: PrescriptionContent;
}

export interface ConsultationView extends Consultation {
  doctorName: string;
  doctorCode: string;
  forName: string;
  patientLanguage: string;
  patientName?: string;
}

export type Audience = "doctor" | "patient" | "owner";

export interface Notice {
  id: string;
  audience: Audience;
  recipientId: string;
  title: string;
  body: string;
  href?: string;
  at: string;
  read: boolean;
}

export interface Session {
  doctorId?: string;
  patientId?: string;
}
