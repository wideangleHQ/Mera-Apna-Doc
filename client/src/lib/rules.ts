// Confirmed business rules, in one place. Pure functions only.
import type { Consultation, ConsultationStatus, FileMeta, PaymentState, PlanId, ServiceStatus } from "./types";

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

export const testWindowExpired = (c: Pick<Consultation, "status" | "tests">, now = Date.now()) => {
  const open = c.tests.filter((t) => !t.resultsAt);
  return c.status === "AWAITING_RESULTS" && open.length > 0 && open.every((t) => Date.parse(t.dueAt) <= now);
};

/** UPL-01/04: judged per file. The approved format list is pending (OI-13); images and PDF are a placeholder. */
export function rejectReason(file: FileMeta): string | null {
  if (file.type.startsWith("video/")) return "Video upload is not allowed.";
  if (!file.type.startsWith("image/") && file.type !== "application/pdf") return "Only images and PDF documents are accepted.";
  return null;
}

export const normaliseMobile = (v: string) => v.replace(/[\s-]/g, "").replace(/^(\+91|0)(?=\d{10}$)/, "");
export const isMobile = (v: string) => /^[6-9]\d{9}$/.test(normaliseMobile(v));
export const doctorName = (name: string) => `Dr. ${name.replace(/^\s*(dr\.?\s+)+/i, "").trim()}`; // REG-01: exactly once
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export const date = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
