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
  /** Profile details the doctor maintains. */
  dateOfBirth?: string;
  gender?: DoctorGender;
  qualifications?: string;
  clinicName?: string;
  clinicAddress?: string;
  clinicPhone?: string;
  certificateName?: string;
  /** English is always on; this is the one extra language the doctor chose. */
  additionalLanguage?: string;
  /** Masked: the full account number never reaches the browser again after it is saved. */
  bank?: { holder: string; last4: string; ifsc: string; bankName: string; upiId?: string };
}

export type DoctorGender = Gender | "UNDISCLOSED";
/** By consultation creation date. */
export type SortOrder = "newest" | "oldest";
export type DoctorFileKind = "photo" | "signature" | "certificate";

/** What a doctor may change. Name, mobile, registration number and referral code are not here: they are fixed. */
export interface ProfileUpdate {
  department: string;
  email: string;
  dateOfBirth: string;
  gender: DoctorGender | "";
  qualifications: string;
  clinicName: string;
  clinicAddress: string;
  clinicPhone: string;
  additionalLanguage: string;
}

/** One paid charge. Status is decided by the server from the stored period. */
export interface SubscriptionCard {
  reference: string;
  kind: "ONBOARDING" | "PLAN";
  name: string;
  durationMonths?: number;
  amountPaise: number;
  paidAt: string;
  start?: string;
  end?: string;
  status: "ACTIVE" | "UPCOMING" | "EXPIRED" | "PAID";
}

/** A checkout still waiting for the gateway's answer. */
export interface PendingCharge {
  reference: string;
  kind: "ONBOARDING" | "PLAN";
  name: string;
  amountPaise: number;
  status: string;
  createdAt: string;
}

export interface SubscriptionHistory { cards: SubscriptionCard[]; pending: PendingCharge[] }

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

/** What a patient completes before paying; kept on the unpaid consultation. */
export interface Onboarding {
  status: ConsultationStatus;
  doctorName: string;
  mobile: string;
  forFamilyMember?: { name: string; relationship: string };
  firstName: string;
  lastName: string;
  age: number | null;
  gender: DoctorGender | null;
  detailsSaved: boolean;
  problem: string;
  symptoms: string;
  documents: CaseFile[];
  language: string;
  languageLocked: boolean;
  terms: { version: string; paragraphs: string[] };
  termsAccepted: boolean;
}

export interface PatientDetails { firstName: string; lastName: string; age: number; gender: DoctorGender }

/** A doctor's personal link for one patient. */
export interface Invitation {
  id: string;
  patientName: string;
  mobile: string;
  link: string;
  shareText: string;
  whatsappShareUrl: string;
  status: "ACTIVE" | "REVOKED";
  firstUsedAt: string | null;
  createdAt: string;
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
  /** Backend: the ordered tests, with custom (typed, not from the catalogue) ones marked. */
  items?: { name: string; notes?: string; custom: boolean }[];
  instructions?: string;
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
  /** Demo adapter only: details and consent saved before payment. */
  intake?: Partial<PatientDetails> & { termsVersion?: string };
}

export interface ConsultationView extends Consultation {
  doctorName: string;
  doctorCode: string;
  forName: string;
  patientLanguage: string;
  patientName?: string;
  /** The patient's access window for the prescription PDFs has ended; the files are no longer available. */
  prescriptionExpired?: boolean;
  /** Who the consultation is for, as far as the doctor may see it. */
  patientInfo?: { age?: number | null; gender?: string | null; relationship?: string | null };
}

/** One row of the doctor's patient search (the doctor's own patients only). */
export interface PatientHit {
  consultationId: string;
  publicId?: string;
  name: string;
  mobile: string;
  lastConsultedAt: string;
  status: ConsultationStatus;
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

export interface TestOrderItem { name: string; catalogItemId?: string }
export interface TestOrder { items: TestOrderItem[]; instructions: string }
export interface CatalogTest { id: string; name: string }

export type HistoryRange = "all" | "3m" | "6m" | "custom";
export interface HistoryQuery { q?: string; range: HistoryRange; from?: string; to?: string; sort: "newest" | "oldest"; page: number }
export interface HistoryItem {
  consultationId: string; publicId?: string; versionNo: number; patientName: string; patientMobile: string; issuedAt: string;
}
export interface HistoryPage { items: HistoryItem[]; total: number; page: number; pageSize: number }
