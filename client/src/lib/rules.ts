// Confirmed business rules, in one place. Pure functions only.
import type {
  Consultation, ConsultationStatus, FileMeta, Gender, PaymentState, PlanId, Relationship, ServiceStatus,
} from "./types";

export const CONSULTATION_FEE = 101; // BR-04
export const ONBOARDING_FEE = 2000; // BR-12
export const TRIAL_DAYS = 30; // BR-11
export const TEST_WINDOW_DAYS = 7; // BR-19
export const DOCTOR_ACCESS_DAYS = 7; // BR-21
export const PATIENT_DOCUMENT_DAYS = 90; // BR-22 (start point pending, OI-03)
export const DAY = 86_400_000;

export const PLANS: { id: PlanId; label: string; months: number; price: number }[] = [
  { id: "3M", label: "3 months", months: 3, price: 1500 }, // BR-13
  { id: "6M", label: "6 months", months: 6, price: 3000 },
  { id: "12M", label: "12 months", months: 12, price: 6000 },
];

// Not specified in the SRS (OI-16). Same set the backend carries, also pending confirmation there.
export const LANGUAGES: Record<string, string> = {
  en: "English", hi: "हिन्दी", bn: "বাংলা", mr: "मराठी", te: "తెలుగు", ta: "தமிழ்", gu: "ગુજરાતી",
  ur: "اردو", kn: "ಕನ್ನಡ", or: "ଓଡ଼ିଆ", ml: "മലയാളം", pa: "ਪੰਜਾਬੀ", as: "অসমীয়া",
};

export const STATUS_LABEL: Record<ConsultationStatus, string> = {
  NOT_ACTIVATED: "Awaiting payment",
  ACTIVE: "Active",
  AWAITING_RESULTS: "Awaiting test results",
  CLOSED_DOCTOR: "Closed by doctor",
  CLOSED_NO_ACTION: "Closed, no action needed",
  CLOSED_AUTO: "Closed automatically",
};

export const PAYMENT_LABEL: Record<PaymentState, string> = {
  INITIATED: "Waiting for result",
  SUCCESSFUL: "Successful",
  FAILED: "Failed",
  UNDER_VERIFICATION: "Under verification",
};

export const isClosed = (s: ConsultationStatus) => s.startsWith("CLOSED");

/** BR-15: buffer and hard pause block new consultations only. */
export const acceptsNewConsultations = (s: ServiceStatus) => s === "TRIAL" || s === "ACTIVE";

const daysSince = (iso: string, now: number) => (now - Date.parse(iso)) / DAY;

/** RET-02. ponytail: 7×24h boundary; the sources do not say calendar day vs. hours. */
export const doctorCanAccess = (c: Pick<Consultation, "status" | "closedAt">, now = Date.now()) =>
  !isClosed(c.status) || (!!c.closedAt && daysSince(c.closedAt, now) < DOCTOR_ACCESS_DAYS);

/** RET-01: patient media access ends at closure. */
export const patientCanSeeUploads = (s: ConsultationStatus) => !isClosed(s);

/** UPL-01/04: judged per file. The approved format list is pending (OI-13); images and PDF are a placeholder. */
/** Matches the backend upload policy: JPG, PNG, WebP or PDF, up to 10 MB (PATIENT_DOCUMENT_MAX_BYTES). */
export const UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
export const UPLOAD_ACCEPT = UPLOAD_TYPES.join(",");
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export function rejectReason(file: FileMeta): string | null {
  if (file.type.startsWith("video/")) return "Video upload is not allowed.";
  if (!UPLOAD_TYPES.includes(file.type)) return "Only JPG, PNG or WebP images and PDF documents are accepted.";
  if (file.size > MAX_UPLOAD_BYTES) return "The file is larger than 10 MB.";
  if (file.size === 0) return "The file is empty.";
  return null;
}

/** Doctor photo and signature: images only (backend DOCTOR_PHOTO / DOCTOR_SIGNATURE policy). */
export const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp";

/** Backend password rule: 8–128 characters with at least one letter and one number. */
export const passwordProblem = (pw: string) =>
  /^(?=.*[A-Za-z])(?=.*\d).{8,128}$/.test(pw) ? null : "Use 8–128 characters with at least one letter and one number.";

export const RELATIONSHIP_LABEL: Record<Relationship, string> = {
  SPOUSE: "Spouse", CHILD: "Child", PARENT: "Parent", SIBLING: "Sibling",
  GRANDPARENT: "Grandparent", GRANDCHILD: "Grandchild", OTHER: "Other",
};
export const GENDER_LABEL: Record<Gender, string> = { FEMALE: "Female", MALE: "Male", OTHER: "Other" };

export const normaliseMobile = (v: string) => v.replace(/[\s-]/g, "").replace(/^(\+91|0)(?=\d{10}$)/, "");
export const isMobile = (v: string) => /^[6-9]\d{9}$/.test(normaliseMobile(v));
export const doctorName = (name: string) => `Dr. ${name.replace(/^\s*(dr\.?\s+)+/i, "").trim()}`; // REG-01: exactly once
/** Profile rule (also enforced by the server): clinic name and address, or date of birth and gender. */
export const hasClinicOrPersonal = (p: { clinicName: string; clinicAddress: string; dateOfBirth: string; gender: string }) =>
  !!(p.clinicName.trim() && p.clinicAddress.trim()) || !!(p.dateOfBirth && p.gender);
export const CLINIC_OR_PERSONAL = "Give either clinic details (name and address) or personal details (date of birth and gender).";

export const toDataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("That image could not be read."));
    reader.readAsDataURL(file);
  });

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export const date = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/** Mobile numbers are stored as 10 digits; shown the Indian way. */
export const phone = (mobile: string) => `+91 ${mobile.replace(/\D/g, "").slice(-10)}`;

/** Optional; blank is allowed. The server applies the same pattern. */
export const upiProblem = (v: string) =>
  !v.trim() || /^[a-z0-9._-]{2,256}@[a-z][a-z0-9]{1,63}$/i.test(v.trim()) ? undefined : "Enter a UPI ID like name@bank.";
