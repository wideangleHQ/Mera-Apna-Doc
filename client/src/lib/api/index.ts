// The only data entry point the UI may import. To connect the backend, implement `Api` over HTTP
// and swap the export below; screens do not change.
// Method names describe user actions. They are NOT backend routes or payload contracts.
import type {
  Audience, ConsultationView, Doctor, DoctorCard, FamilyMember, FileMeta, Notice, Patient, PlanId,
  PrescriptionContent, Session,
} from "../types";
import type { LetterheadTemplate } from "../rx/types";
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
  photoName?: string;
  signatureName?: string;
  bank?: BankDetails;
}

export interface CaseSubmission {
  familyMemberId?: string;
  problem: string;
  symptoms: string;
  files: FileMeta[];
}

export interface Api {
  getSession(): Promise<Session>;
  signOut(role: "doctor" | "patient"): Promise<void>;

  registerDoctor(input: DoctorRegistration): Promise<void>;
  signInDoctor(mobile: string, password: string): Promise<void>;
  getDoctor(): Promise<Doctor>;
  listDoctorConsultations(): Promise<ConsultationView[]>;
  saveBankDetails(bank: BankDetails): Promise<void>;
  payDoctorDue(item: "ONBOARDING" | PlanId): Promise<void>;
  setInvitationLanguages(codes: string[]): Promise<void>;
  requestTests(consultationId: string, tests: string): Promise<void>;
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
  addFamilyMember(name: string, details: string): Promise<FamilyMember>;
  listPatientConsultations(): Promise<ConsultationView[]>;
  /** Returns the consultation id. Reuses an unpaid one for the same doctor (BR-10). */
  startConsultation(code: string): Promise<string>;
  payConsultation(consultationId: string): Promise<void>;
  refreshPayment(consultationId: string): Promise<void>;
  submitCase(consultationId: string, input: CaseSubmission): Promise<void>;
  submitResults(consultationId: string, testId: string, files: FileMeta[]): Promise<void>;
  /** UPL-02/03: true when the automated check flags the file. */
  isFlagged(file: FileMeta): Promise<boolean>;

  getConsultation(id: string, as: "doctor" | "patient"): Promise<ConsultationView>;

  listNotices(audience: Audience): Promise<Notice[]>;
  markNoticesRead(audience: Audience): Promise<void>;

  listNmcQueue(): Promise<Doctor[]>;
  recordNmcResult(doctorId: string, result: "VERIFIED" | "REJECTED", reason?: string): Promise<void>;
  listPaymentsUnderVerification(): Promise<ConsultationView[]>;

  /** Fires after any change, so screens can refetch. */
  subscribe(listener: () => void): () => void;
}

export const api: Api = mockApi;
