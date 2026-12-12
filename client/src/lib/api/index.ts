// The only data entry point the UI may import. With NEXT_PUBLIC_API_URL set (client/.env.local) the screens use the
// backend over HTTP (./http.ts); without it they use the in-browser mock (./mock.ts).
// Method names describe user actions. They are NOT backend routes or payload contracts.
import { toDataUrl } from "../rules";
import type { Letterhead } from "../rx/types";
import type {
  Audience, CatalogTest, DoctorFileKind, SortOrder, ProfileUpdate, SubscriptionHistory, ConsultationView, HistoryPage, HistoryQuery, PatientHit, TestOrder, Doctor, DoctorCard, FamilyMember, FileMeta, NewFamilyMember, Invitation, Onboarding, PatientDetails, Notice, Patient, PlanId,
  PrescriptionContent, Session,
} from "../types";
import { httpApi } from "./http";
import { mockApi } from "./mock";

export interface BankDetails {
  holder: string;
  account: string;
  ifsc: string;
  bankName?: string;
  upiId?: string;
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

export interface Api {
  getSession(): Promise<Session>;
  signOut(role: "doctor" | "patient"): Promise<void>;

  registerDoctor(input: DoctorRegistration): Promise<void>;
  signInDoctor(mobile: string, password: string): Promise<void>;
  getDoctor(): Promise<Doctor>;
  listDoctorConsultations(): Promise<ConsultationView[]>;
  /** Search the signed-in doctor's own patients by name or mobile number. */
  searchDoctorPatients(q: string, sort?: SortOrder): Promise<PatientHit[]>;
  /** Optional: the backend takes bank details only at registration. */
  /** An empty account number keeps the stored one. */
  saveBankDetails(bank: BankDetails): Promise<void>;
  /** `saved` is what the editor reopens; `published` is what new prescriptions use. */
  getLetterhead(): Promise<{ saved: Letterhead | null; published: Letterhead | null }>;
  saveLetterhead(letterhead: Letterhead, publish: boolean): Promise<void>;
  /** Profile photo / signature image. Optional: the mock stores the file name only. */
  uploadDoctorFile?(kind: DoctorFileKind, file: File): Promise<void>;
  /** Optional: removes the photo, signature or certificate. */
  removeDoctorFile?(kind: DoctorFileKind): Promise<void>;
  /** A temporary local URL to show one of the doctor's own private files; the caller revokes it. */
  fetchDoctorFile?(kind: DoctorFileKind): Promise<{ url: string; mimeType: string } | undefined>;
  updateDoctorProfile(input: ProfileUpdate): Promise<void>;
  getSubscriptionHistory(): Promise<SubscriptionHistory>;
  payDoctorDue(item: "ONBOARDING" | PlanId): Promise<void>;
  /** One test per line. */
  requestTests(consultationId: string, order: TestOrder): Promise<void>;
  searchTestCatalog(q: string): Promise<CatalogTest[]>;
  /** Issued prescriptions of the signed-in doctor's own consultations. */
  listPrescriptionHistory(query: HistoryQuery): Promise<HistoryPage>;
  /** Backend only: mark submitted results as reviewed, or cancel an open request. */
  reviewTestResults?(consultationId: string, testId: string): Promise<void>;
  cancelTestRequest?(consultationId: string, testId: string, reason: string): Promise<void>;
  savePrescriptionDraft(consultationId: string, content: PrescriptionContent): Promise<void>;
  sendPrescription(consultationId: string, content: PrescriptionContent): Promise<void>;
  closeConsultation(consultationId: string, type: "END" | "NO_ACTION"): Promise<void>;

  resolveReferral(code: string): Promise<DoctorCard>;
  /** `code` is a personal invitation; only the invited mobile number can use it. */
  enterAsPatient(code: string, mobile: string): Promise<void>;
  listInvitations(): Promise<Invitation[]>;
  createInvitation(patientName: string, mobile: string): Promise<Invitation>;
  revokeInvitation(id: string): Promise<void>;
  getOnboarding(consultationId: string): Promise<Onboarding>;
  saveDetails(consultationId: string, details: PatientDetails): Promise<void>;
  saveMedical(consultationId: string, input: { problem: string; symptoms: string }): Promise<void>;
  addCaseFile(consultationId: string, file: File): Promise<void>;
  removeCaseFile(consultationId: string, fileId: string): Promise<void>;
  /** Fixes the language (until then it can change) and records the accepted terms. Payment needs this. */
  acceptTerms(consultationId: string, input: { language: string; termsVersion: string }): Promise<void>;
  getPatient(): Promise<Patient>;
  setPatientName(name: string): Promise<void>;
  listFamily(): Promise<FamilyMember[]>;
  addFamilyMember(input: NewFamilyMember): Promise<FamilyMember>;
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
  signOutStaff?(): Promise<void>;
  requestStaffReset?(email: string): Promise<void>;
  confirmStaffReset?(token: string, password: string): Promise<void>;
  listNmcQueue(): Promise<Doctor[]>;
  recordNmcResult(doctorId: string, result: "VERIFIED" | "REJECTED", reason?: string): Promise<void>;
  listPaymentsUnderVerification(): Promise<ConsultationView[]>;

  /** Fires after any change, so screens can refetch. */
  subscribe(listener: () => void): () => void;
}

/** True when NEXT_PUBLIC_API_URL is set: the app talks to the real backend instead of the in-browser mock. */
export const usingBackend = !!process.env.NEXT_PUBLIC_API_URL;

export const api: Api = usingBackend ? httpApi : mockApi;

/** The signature on file as an image for on-screen previews; a failed fetch only leaves it blank there. */
export async function signatureDataUrl(doctor: { signatureName?: string }) {
  const file = doctor.signatureName ? await api.fetchDoctorFile?.("signature").catch(() => undefined) : undefined;
  if (!file) return undefined;
  const data = await fetch(file.url).then((r) => r.blob()).then(toDataUrl);
  URL.revokeObjectURL(file.url);
  return data;
}
