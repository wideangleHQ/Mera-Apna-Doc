// The only data entry point the UI may import. With NEXT_PUBLIC_API_URL set (client/.env.local) the screens use the
// backend over HTTP (./http.ts); without it they use the in-browser mock (./mock.ts).
// Method names describe user actions. They are NOT backend routes or payload contracts.
import type {
  Audience, ConsultationView, Doctor, DoctorCard, FamilyMember, FileMeta, NewFamilyMember, Notice, Patient, PlanId,
  PrescriptionContent, Session,
} from "../types";
import type { LetterheadTemplate } from "../rx/types";
import { httpApi } from "./http";
import { mockApi } from "./mock";

export interface BankDetails {
  holder: string;
  account: string;
  ifsc: string;
}

export interface DoctorRegistration {
  name: string;
  department: string;
  mobile: string;
  email: string;
  registrationNumber: string;
  registrationAuthority: string;
  password: string;
  /** Uploaded right after the account is created. */
  photo?: File;
  signature?: File;
  bank?: BankDetails;
}

export interface CaseSubmission {
  problem: string;
  symptoms: string;
  files: FileMeta[];
}

/** A personal link a doctor sends to one patient (name + mobile). Only that mobile number can sign in with it. */
export interface Invitation {
  id: string;
  code: string;
  patientName: string;
  mobile: string;
  link: string;
  shareText: string;
  whatsappShareUrl: string;
  status: "ACTIVE" | "REVOKED";
  firstUsedAt: string | null;
  createdAt: string;
}

export interface Api {
  getSession(): Promise<Session>;
  signOut(role: "doctor" | "patient"): Promise<void>;

  registerDoctor(input: DoctorRegistration): Promise<void>;
  signInDoctor(mobile: string, password: string): Promise<void>;
  getDoctor(): Promise<Doctor>;
  listDoctorConsultations(): Promise<ConsultationView[]>;
  /** Optional: the backend takes bank details only at registration. */
  saveBankDetails?(bank: BankDetails): Promise<void>;
  /** Profile photo / signature image. Optional: the mock stores the file name only. */
  uploadDoctorFile?(kind: "photo" | "signature", file: File): Promise<void>;
  payDoctorDue(item: "ONBOARDING" | PlanId): Promise<void>;
  setInvitationLanguages(codes: string[]): Promise<void>;
  /** Personal patient invitations. Optional: only the backend has them; the mock uses the referral link alone. */
  listInvitations?(): Promise<Invitation[]>;
  createInvitation?(patientName: string, mobile: string): Promise<Invitation>;
  revokeInvitation?(id: string): Promise<void>;
  /** One test per line. */
  requestTests(consultationId: string, tests: string): Promise<void>;
  /** Backend only: mark submitted results as reviewed, or cancel an open request. */
  reviewTestResults?(consultationId: string, testId: string): Promise<void>;
  cancelTestRequest?(consultationId: string, testId: string, reason: string): Promise<void>;
  listTemplates(): Promise<LetterheadTemplate[]>;
  /** Creates when `id` is empty. Returns the id. */
  saveTemplate(template: LetterheadTemplate): Promise<string>;
  setDefaultTemplate(id: string): Promise<void>;
  deleteTemplate(id: string): Promise<void>;
  savePrescriptionDraft(consultationId: string, content: PrescriptionContent): Promise<void>;
  sendPrescription(consultationId: string, content: PrescriptionContent): Promise<void>;
  closeConsultation(consultationId: string, type: "END" | "NO_ACTION"): Promise<void>;

  resolveReferral(code: string): Promise<DoctorCard>;
  enterAsPatient(code: string, mobile: string, name: string, language: string): Promise<void>;
  getPatient(): Promise<Patient>;
  setPatientName(name: string): Promise<void>;
  listFamily(): Promise<FamilyMember[]>;
  addFamilyMember(input: NewFamilyMember): Promise<FamilyMember>;
  /** Optional: the mock keeps the language fixed once chosen. */
  setPatientLanguage?(code: string): Promise<void>;
  listPatientConsultations(): Promise<ConsultationView[]>;
  /**
   * Returns the consultation id. Reuses an unpaid one for the same doctor and person (BR-10).
   * Who it is for is fixed here, before payment.
   */
  startConsultation(code: string, familyMemberId?: string): Promise<string>;
  payConsultation(consultationId: string): Promise<void>;
  refreshPayment(consultationId: string): Promise<void>;
  submitCase(consultationId: string, input: CaseSubmission): Promise<void>;
  submitResults(consultationId: string, testId: string, files: FileMeta[]): Promise<void>;
  /** UPL-02/03: true when the automated check flags the file before upload (mock). The backend checks on upload. */
  isFlagged(file: FileMeta): Promise<boolean>;
  /** Backend only: the patient confirms a flagged upload is medically relevant, so the doctor can see it. */
  confirmFileRelevance?(consultationId: string, fileId: string): Promise<void>;
  /** Backend only: opens an uploaded file, or an issued prescription PDF, in a new tab. */
  openFile?(consultationId: string, fileId: string, as: "doctor" | "patient"): Promise<void>;
  openPrescriptionPdf?(consultationId: string, version: number, as: "doctor" | "patient"): Promise<void>;

  getConsultation(id: string, as: "doctor" | "patient"): Promise<ConsultationView>;

  listNotices(audience: Audience): Promise<Notice[]>;
  markNoticesRead(audience: Audience): Promise<void>;

  /** Backend staff (verifier / owner). Optional: the mock leaves staff screens open. */
  signInStaff?(email: string, password: string): Promise<void>;
  isStaffSignedIn?(): boolean;
  listNmcQueue(): Promise<Doctor[]>;
  recordNmcResult(doctorId: string, result: "VERIFIED" | "REJECTED", reason?: string): Promise<void>;
  listPaymentsUnderVerification(): Promise<ConsultationView[]>;

  /** Fires after any change, so screens can refetch. */
  subscribe(listener: () => void): () => void;
}

/** True when NEXT_PUBLIC_API_URL is set: the app talks to the real backend instead of the in-browser mock. */
export const usingBackend = !!process.env.NEXT_PUBLIC_API_URL;

export const api: Api = usingBackend ? httpApi : mockApi;
