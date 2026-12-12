// HTTP implementation of `Api` over the MeraApnaDoc backend (server/, /api/v1).
// Used when NEXT_PUBLIC_API_URL is set; otherwise the in-browser mock is used (see index.ts).
// Where the backend and the screens disagree, this file says so next to the method (search "GAP").
import type { Letterhead } from "../rx/types";
import { date, doctorName, normaliseMobile } from "../rules";
import { emptyRx, findLanguage, label } from "../rx/format";
import { INSTRUCTION_MASTER, MEDICINE_MASTER } from "../rx/masters";
import type { Invitation, Onboarding,
  Audience, CaseFile, ConsultationStatus, ConsultationView, Doctor, FamilyMember, HistoryItem, Notice, Patient, PatientHit,
  PaymentState, PendingCharge, PlanId, PrescriptionContent, PrescriptionVersion, ServiceStatus, SubscriptionCard, TestRequest,
} from "../types";
import type { Api } from "./index";

const BASE = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/$/, "");

// ------------------------------------------------------------------------------------------------ tokens

type Role = "doctor" | "patient" | "staff";
interface Stored { accessToken: string; refreshToken: string; userId: string }
const tokenKey = (role: Role) => `meraapnadoc-auth-${role}`;

function loadAuth(role: Role): Stored | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return JSON.parse(localStorage.getItem(tokenKey(role)) ?? "") as Stored;
  } catch {
    return undefined;
  }
}
const saveAuth = (role: Role, s: Stored) => localStorage.setItem(tokenKey(role), JSON.stringify(s));
const clearAuth = (role: Role) => localStorage.removeItem(tokenKey(role));

// ------------------------------------------------------------------------------------------------ transport

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

const SIGN_IN_AGAIN: Record<Role, string> = {
  doctor: "Please sign in again.",
  patient: "Open your doctor's link to sign in.",
  staff: "Sign in as backend staff to continue.",
};

class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

async function errorFrom(res: Response): Promise<ApiError> {
  let body: { message?: unknown; code?: string; details?: unknown } = {};
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  const raw = Array.isArray(body.message) ? body.message.join(". ") : body.message;
  const message = typeof raw === "string" && raw ? raw : `Request failed (${res.status}). Please try again.`;
  return new ApiError(message, res.status, body.code);
}

// The backend rotates refresh tokens and revokes the whole session if one is reused, so
// concurrent 401s must share a single refresh call instead of each sending the same token.
const refreshing = new Map<Role, Promise<boolean>>();

function refresh(role: Role): Promise<boolean> {
  let p = refreshing.get(role);
  if (!p) {
    p = doRefresh(role).finally(() => refreshing.delete(role));
    refreshing.set(role, p);
  }
  return p;
}

async function doRefresh(role: Role): Promise<boolean> {
  const auth = loadAuth(role);
  if (!auth) return false;
  const res = await fetch(`${BASE}/auth/refresh`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refreshToken: auth.refreshToken }),
  }).catch(() => undefined);
  if (!res?.ok) {
    clearAuth(role);
    changed(); // screens that need this sign-in (the Backend Team gate) fall back to the sign-in page
    return false;
  }
  const t = (await res.json()) as { accessToken: string; refreshToken: string };
  saveAuth(role, { ...auth, accessToken: t.accessToken, refreshToken: t.refreshToken });
  return true;
}

interface Call { role?: Role; method?: string; body?: unknown; form?: FormData; allow404?: boolean }

async function call<T>(path: string, opts: Call = {}, retried = false): Promise<T> {
  if (!BASE) throw new Error("NEXT_PUBLIC_API_URL is not set.");
  const headers: Record<string, string> = {};
  if (opts.role) {
    const auth = loadAuth(opts.role);
    if (!auth) throw new ApiError(SIGN_IN_AGAIN[opts.role], 401);
    headers.Authorization = `Bearer ${auth.accessToken}`;
  }
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method: opts.method ?? "GET", headers, body });
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  if (res.status === 401 && opts.role && !retried) {
    if (await refresh(opts.role)) return call<T>(path, opts, true);
    throw new ApiError(SIGN_IN_AGAIN[opts.role], 401);
  }
  if (res.status === 404 && opts.allow404) return undefined as T;
  if (!res.ok) throw await errorFrom(res);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const get = <T>(role: Role | undefined, path: string, allow404 = false) => call<T>(path, { role, allow404 });
async function send<T>(role: Role | undefined, method: string, path: string, body?: unknown) {
  const out = await call<T>(path, { role, method, body });
  changed();
  return out;
}
function upload<T>(role: Role, path: string, file: File, method = "POST") {
  const form = new FormData();
  form.append("file", file, file.name);
  return call<T>(path, { role, method, form });
}

/** Fetches a protected file with the session token and opens it in a new tab (or downloads it if pop-ups are blocked). */
async function openBlob(role: Role, path: string, fallbackName = "file") {
  const auth = loadAuth(role);
  if (!auth) throw new ApiError(SIGN_IN_AGAIN[role], 401);
  const fetchIt = (token: string) => fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  let res = await fetchIt(auth.accessToken);
  if (res.status === 401 && (await refresh(role))) res = await fetchIt(loadAuth(role)!.accessToken);
  if (!res.ok) throw await errorFrom(res);
  const name = /filename="?([^";]+)"?/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const tab = window.open(url, "_blank");
  if (tab) tab.opener = null;
  else {
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ------------------------------------------------------------------------------------------------ backend shapes

interface Page<T> { items: T[]; page: number; pageSize: number; total: number }
interface Tokens { accessToken: string; refreshToken: string }
interface ApiDoctor {
  id: string; name: string; displayName: string; department: string; mobile: string; email: string;
  registrationNumber: string; registrationAuthority: string; nmcStatus: Doctor["nmc"]; nmcRejectionReason: string | null;
  trialEndsAt: string; bankDetailsProvided: boolean;
  photo: { uploadedAt: string } | null; signature: { uploadedAt: string } | null;
  registrationCertificate: { uploadedAt: string } | null;
  dateOfBirth: string | null; gender: Doctor["gender"] | null; qualifications: string | null;
  clinicName: string | null; clinicAddress: string | null; clinicPhone: string | null; additionalLanguage: string | null;
  bankDetails: { accountHolderName: string; accountNumberLast4: string; ifsc: string; bankName: string | null; upiId: string | null } | null;
}
interface ApiCharge {
  feeType: "ONBOARDING" | "PLAN"; paymentReference: string; planName: string | null; durationMonths: number | null;
  amountPaise: number; paidAt: string; periodStart: string | null; periodEnd: string | null; status: SubscriptionCard["status"];
}
interface ApiPendingCharge {
  paymentReference: string; feeType: "ONBOARDING" | "PLAN"; planName: string | null; amountPaise: number; status: string; createdAt: string;
}
const FILE_PATH = { photo: "photo", signature: "signature", certificate: "registration-certificate" } as const;
interface ApiSubscription {
  status: ServiceStatus;
  onboarding: { paid: boolean; dueAt: string | null };
  plan: { paidThrough: string | null; currentPeriod: { planCode?: string } | null };
}
interface ApiReferral { code: string; link: string; languages: { code: string; name: string }[] }
interface ApiDocument {
  id: string; fileName: string | null; testRequestId: string | null; mimeType: string; sizeBytes: number; createdAt: string;
  needsRelevanceConfirmation?: boolean;
}
interface ApiTestRequest {
  id: string; status: "REQUESTED" | "RESULTS_SUBMITTED" | "REVIEWED" | "CANCELLED"; instructions: string | null;
  items: { name: string; notes: string | null; custom?: boolean }[]; dueAt: string; createdAt: string; submittedAt: string | null;
  documents?: ApiDocument[];
}
interface Submission { problem: string | null; symptoms: string | null; submittedAt: string | null }
interface DoctorDetail {
  id: string; consultationId: string | null; status: ConsultationStatus; activatedAt: string | null;
  person: { type: "SELF" | "FAMILY_MEMBER"; name: string | null; bookedBy: string | null; age?: number | null; gender?: string | null; relationship?: string | null };
  submission: Submission; testRequests: ApiTestRequest[]; documents: ApiDocument[];
  closure: { closedAt: string | null } | null;
}
interface PatientSummary {
  id: string; consultationId: string | null; status: ConsultationStatus; createdAt: string; closedAt: string | null;
  person: { type: "SELF" | "FAMILY_MEMBER"; familyMemberId: string | null; name: string | null };
  doctor: { displayName: string }; canConsultAgain: boolean;
}
interface PatientDetail extends PatientSummary {
  submission: Submission; testRequests: ApiTestRequest[]; documents: ApiDocument[];
  payment: { status: "PAID" | "UNPAID" };
}
interface ApiPatient { id: string; mobile: string; name: string | null; preferredLanguage: { code: string }; createdAt: string }
interface ApiFamily {
  id: string; name: string; relationship: FamilyMember["relationship"]; dateOfBirth: string | null; gender: FamilyMember["gender"] | null;
}
interface ApiPayment { paymentReference: string; status: string; createdAt: string }
interface Checkout {
  paymentReference: string; keyId: string; orderId: string; amountPaise: number; currency: string;
  description: string; prefill: { contact: string };
}
interface ApiContent {
  diagnosis: string | null; advice: string | null; followUp: string | null; investigations: string[];
  medicines: { name: string; strength: string | null; dose: string | null; frequency: string; duration: string; route: string | null; timing?: string | null; instructions: string | null }[];
}
interface ApiVersion { versionNo: number; issuedAt: string }

// ------------------------------------------------------------------------------------------------ mapping

const local10 = (mobile: string) => normaliseMobile(mobile).replace(/^\+?91(?=\d{10}$)/, "");

const PLAN_CODE: Record<PlanId, string> = { "3M": "QUARTERLY", "6M": "HALF_YEARLY", "12M": "ANNUAL" };
const PLAN_ID = Object.fromEntries(Object.entries(PLAN_CODE).map(([k, v]) => [v, k])) as Record<string, PlanId>;

// CREATED is an order with nothing paid against it yet: the patient may press Pay again, and the
// backend reuses that order. Only AUTHORIZED (money taken, capture pending) means "do not pay again".
const PAYMENT_STATE: Record<string, PaymentState | undefined> = {
  CREATED: undefined, AUTHORIZED: "INITIATED", CAPTURED: "SUCCESSFUL",
  FAILED: "FAILED", EXPIRED: "FAILED", UNDER_VERIFICATION: "UNDER_VERIFICATION",
};

const toFile = (d: ApiDocument): CaseFile => ({
  id: d.id, name: d.fileName ?? "file", size: d.sizeBytes, type: d.mimeType,
  testId: d.testRequestId ?? undefined, uploadedAt: d.createdAt, needsConfirmation: d.needsRelevanceConfirmation || undefined,
});

function filesAndTests(documents: ApiDocument[], requests: ApiTestRequest[]) {
  const files = documents.map(toFile);
  const tests: TestRequest[] = [];
  for (const t of requests) {
    files.push(...(t.documents ?? []).map(toFile));
    if (t.status === "CANCELLED") continue;
    const names = t.items.map((i) => (i.notes ? `${i.name} (${i.notes})` : i.name)).join("\n");
    tests.push({
      id: t.id, status: t.status, tests: names, instructions: t.instructions ?? undefined,
      items: t.items.map((i) => ({ name: i.name, notes: i.notes ?? undefined, custom: i.custom ?? true })),
      requestedAt: t.createdAt, dueAt: t.dueAt, resultsAt: t.submittedAt ?? undefined,
    });
  }
  return { files, tests };
}

const EN = findLanguage("en");

/** GAP: the screens keep coded medicines and free text; the backend stores plain structured text. */
function toApiContent(c: PrescriptionContent) {
  const rx = c.rx;
  const unit = (code: string) => (code ? label(INSTRUCTION_MASTER, code, EN) : "");
  return {
    diagnosis: [rx?.diagnosis, c.prescription].filter((s) => s?.trim()).join("\n\n") || null,
    medicines: (rx?.medicines ?? []).map((m) => {
      const med = MEDICINE_MASTER.find((x) => x.id === m.medicineId);
      return {
        name: med?.labels.en?.name ?? m.medicineId,
        strength: med ? `${med.strength.value} ${med.strength.unit}` : null,
        dosageForm: med ? unit(med.formCode) || null : null,
        dose: m.dose ? `${m.dose} ${unit(m.doseUnit)}`.trim() : null,
        frequency: unit(m.frequency) || "As directed",
        duration: m.duration ? `${m.duration} ${unit(m.durationUnit)}`.trim() : "As directed",
        route: unit(m.route) || null,
        timing: unit(m.food) || null,
        instructions: [...m.instructions.map(unit), m.remarks].filter(Boolean).join("; ") || null,
      };
    }),
    investigations: (rx?.investigations ?? "").split("\n").map((s) => s.trim()).filter(Boolean),
    advice: [c.advice, ...(rx?.adviceCodes ?? []).map(unit)].filter((s) => s?.trim()).join("\n") || null,
    followUp: c.followUp?.trim() || null,
  };
}

function fromApiContent(c: ApiContent | null | undefined): PrescriptionContent {
  if (!c) return { prescription: "", advice: "", followUp: "" };
  const meds = c.medicines.map((m) =>
    [m.name, m.strength, m.dose, m.frequency, m.timing, m.duration, m.route, m.instructions].filter(Boolean).join(" · "));
  return {
    prescription: [c.diagnosis, ...meds, ...c.investigations.map((i) => `Test: ${i}`)].filter(Boolean).join("\n"),
    advice: c.advice ?? "",
    followUp: c.followUp ?? "",
    rx: { ...emptyRx(), diagnosis: c.diagnosis ?? "", investigations: c.investigations.join("\n") },
  };
}

// ------------------------------------------------------------------------------------------------ Razorpay

declare global {
  interface Window { Razorpay?: new (options: Record<string, unknown>) => { open(): void; on(e: string, f: (r: unknown) => void): void } }
}

function loadRazorpay(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Could not load the payment window. Check your connection and try again."));
    document.body.appendChild(s);
  });
}

interface RazorpaySuccess { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }

/** Opens Razorpay Checkout and resolves with the signed result, or rejects when the payer closes it or it fails. */
async function razorpay(c: Checkout): Promise<RazorpaySuccess> {
  await loadRazorpay();
  return new Promise((resolve, reject) => {
    const rzp = new window.Razorpay!({
      key: c.keyId, order_id: c.orderId, amount: c.amountPaise, currency: c.currency, name: "MeraApnaDoc",
      description: c.description, prefill: c.prefill,
      handler: (r: RazorpaySuccess) => resolve(r),
      modal: { ondismiss: () => reject(new Error("The payment was not completed. It is safe to try again.")) },
    });
    rzp.on("payment.failed", () => reject(new Error("The payment did not go through. It is safe to try again.")));
    rzp.open();
  });
}

const verifyBody = (r: RazorpaySuccess) => ({
  gatewayOrderId: r.razorpay_order_id, gatewayPaymentId: r.razorpay_payment_id, signature: r.razorpay_signature,
});

// ------------------------------------------------------------------------------------------------ helpers

/** Which kind of link a code came from: a doctor's referral link (/r/…) or a personal invitation (/i/…). */
const codeKind = new Map<string, "referral" | "invitation">();
const CONSULT_AGAIN = "again:";
const PAYMENT_PREFIX = "payment:";

async function doctorView(id: string, me?: ApiDoctor, code = ""): Promise<ConsultationView> {
  const [d, rx] = await Promise.all([
    get<DoctorDetail>("doctor", `/doctors/me/consultations/${id}`),
    get<{ draft: ApiContent | null; versions: (ApiVersion & { content?: ApiContent })[] }>(
      "doctor", `/doctors/me/consultations/${id}/prescription`),
  ]);
  const { files, tests } = filesAndTests(d.documents, d.testRequests);
  const self = d.person.type === "SELF";
  return {
    id: d.id, publicId: d.consultationId ?? undefined, doctorId: me?.id ?? "", patientId: "",
    status: d.status, payment: "SUCCESSFUL", createdAt: d.activatedAt ?? "", closedAt: d.closure?.closedAt ?? undefined,
    problem: d.submission.problem ?? undefined, symptoms: d.submission.symptoms ?? undefined,
    submittedAt: d.submission.submittedAt ?? undefined, files, tests,
    versions: rx.versions.slice().reverse().map((v): PrescriptionVersion => ({
      ...fromApiContent(v.content), version: v.versionNo, sentAt: v.issuedAt,
    })),
    draft: rx.draft ? fromApiContent(rx.draft) : undefined,
    doctorName: me ? doctorName(me.name) : "", doctorCode: code,
    forName: self ? "Self" : d.person.name ?? "", patientLanguage: "en",
    patientName: (self ? d.person.name : d.person.bookedBy) ?? undefined,
    patientInfo: { age: d.person.age, gender: d.person.gender, relationship: d.person.relationship },
  };
}

async function patientView(id: string): Promise<ConsultationView> {
  const [c, me] = await Promise.all([
    get<PatientDetail>("patient", `/patients/me/consultations/${id}`),
    get<ApiPatient>("patient", "/patients/me"),
  ]);
  let payment: PaymentState | undefined = c.payment.status === "PAID" ? "SUCCESSFUL" : undefined;
  let versions: PrescriptionVersion[] = [];
  let prescriptionExpired = false;
  if (c.status === "NOT_ACTIVATED") {
    const attempts = await get<ApiPayment[]>("patient", `/payments/consultations/${id}`);
    const last = [...attempts].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (last) payment = PAYMENT_STATE[last.status];
  } else {
    const rx = await get<{ latest: ApiVersion & { content: ApiContent }; versions: ApiVersion[] } | undefined>(
      "patient", `/patients/me/consultations/${id}/prescription`, true).catch((e) => {
      if (e instanceof ApiError && e.code === "DOCUMENT_ACCESS_EXPIRED") { prescriptionExpired = true; return undefined; }
      throw e;
    });
    if (rx) {
      versions = rx.versions.slice().reverse().map((v) => ({
        ...(v.versionNo === rx.latest.versionNo ? fromApiContent(rx.latest.content) : fromApiContent(null)),
        version: v.versionNo, sentAt: v.issuedAt,
      }));
    }
  }
  const { files, tests } = filesAndTests(c.documents, c.testRequests);
  return {
    id: c.id, publicId: c.consultationId ?? undefined, doctorId: "", patientId: me.id,
    familyMemberId: c.person.familyMemberId ?? undefined, status: c.status, payment,
    createdAt: c.createdAt, closedAt: c.closedAt ?? undefined,
    problem: c.submission.problem ?? undefined, symptoms: c.submission.symptoms ?? undefined,
    submittedAt: c.submission.submittedAt ?? undefined, files, tests, versions,
    doctorName: c.doctor.displayName, doctorCode: `${CONSULT_AGAIN}${c.id}`,
    forName: c.person.type === "SELF" ? "Self" : c.person.name ?? "",
    patientLanguage: me.preferredLanguage.code, patientName: me.name ?? undefined, prescriptionExpired: prescriptionExpired || undefined,
  };
}

const toFamily = (f: ApiFamily, patientId: string): FamilyMember => ({
  id: f.id, patientId, name: f.name, relationship: f.relationship,
  dateOfBirth: f.dateOfBirth ?? undefined, gender: f.gender ?? undefined,
});

// ------------------------------------------------------------------------------------------------ the Api

async function signIn(role: Role, path: string, body: unknown, pick: (r: never) => string) {
  const r = await call<{ tokens: Tokens }>(path, { method: "POST", body });
  saveAuth(role, { ...r.tokens, userId: pick(r as never) });
  changed();
}

// Several screens load the doctor at once; without this each would see "no link" and create one,
// and the backend allows more than one link per doctor. Share one request and re-check before creating.
let creatingReferral: Promise<ApiReferral> | undefined;

function ensureReferral(): Promise<ApiReferral> {
  creatingReferral ??= (async () => {
    const existing = await get<ApiReferral | undefined>("doctor", "/doctors/me/referral", true);
    return existing ?? call<ApiReferral>("/doctors/me/referral", { role: "doctor", method: "POST", body: { languages: [] } });
  })().finally(() => { creatingReferral = undefined; });
  return creatingReferral;
}

export const httpApi: Api = {
  async getSession() {
    return { doctorId: loadAuth("doctor")?.userId, patientId: loadAuth("patient")?.userId };
  },

  async signOut(role) {
    await call("/auth/logout", { role, method: "POST" }).catch(() => undefined);
    clearAuth(role);
    changed();
  },

  async registerDoctor(i) {
    await signIn("doctor", "/auth/doctor/register", {
      name: i.name, department: i.department, mobile: i.mobile, email: i.email,
      registrationNumber: i.registrationNumber, registrationAuthority: i.registrationAuthority,
      password: i.password, confirmPassword: i.password,
      bankDetails: i.bank ? { accountHolderName: i.bank.holder, accountNumber: i.bank.account, ifsc: i.bank.ifsc, upiId: i.bank.upiId?.trim() || undefined } : undefined,
    }, (r: { doctor: { id: string } }) => r.doctor.id);
    // The account exists now; a failed image upload is reported, and can be retried from Account.
    const failed: string[] = [];
    if (i.photo) await upload("doctor", "/doctors/me/photo", i.photo, "PUT").catch(() => failed.push("profile photo"));
    if (i.signature) await upload("doctor", "/doctors/me/signature", i.signature, "PUT").catch(() => failed.push("signature"));
    changed();
    if (failed.length) {
      throw new Error(`Your account was created, but the ${failed.join(" and ")} could not be uploaded. Add it from Account.`);
    }
  },

  signInDoctor: (mobile, password) =>
    signIn("doctor", "/auth/doctor/login", { mobile, password }, (r: { doctor: { id: string } }) => r.doctor.id),

  async getDoctor() {
    const [d, sub, ref0] = await Promise.all([
      get<ApiDoctor>("doctor", "/auth/doctor/me"),
      get<ApiSubscription>("doctor", "/doctors/me/subscription"),
      get<ApiReferral | undefined>("doctor", "/doctors/me/referral", true),
    ]);
    // The screens expect every doctor to have a link; create it the first time (POST only when none exists).
    const ref = ref0 ?? (await ensureReferral());
    const planCode = sub.plan.currentPeriod?.planCode;
    return {
      id: d.id, name: d.name, department: d.department, mobile: local10(d.mobile), email: d.email,
      registrationNumber: d.registrationNumber, registrationAuthority: d.registrationAuthority,
      nmc: d.nmcStatus, nmcReason: d.nmcRejectionReason ?? undefined, service: sub.status, trialEndsAt: d.trialEndsAt,
      onboardingPaid: sub.onboarding.paid, onboardingDueAt: sub.onboarding.dueAt ?? undefined, plan: planCode ? PLAN_ID[planCode] : undefined,
      planEndsAt: sub.plan.paidThrough ?? undefined, hasBank: d.bankDetailsProvided,
      photoName: d.photo ? `Added ${date(d.photo.uploadedAt)}` : undefined,
      signatureName: d.signature ? `Added ${date(d.signature.uploadedAt)}` : undefined,
      certificateName: d.registrationCertificate ? `Added ${date(d.registrationCertificate.uploadedAt)}` : undefined,
      dateOfBirth: d.dateOfBirth ?? undefined, gender: d.gender ?? undefined, qualifications: d.qualifications ?? undefined,
      clinicName: d.clinicName ?? undefined, clinicAddress: d.clinicAddress ?? undefined, clinicPhone: d.clinicPhone ?? undefined,
      additionalLanguage: d.additionalLanguage ?? undefined,
      bank: d.bankDetails ? { holder: d.bankDetails.accountHolderName, last4: d.bankDetails.accountNumberLast4, ifsc: d.bankDetails.ifsc, bankName: d.bankDetails.bankName ?? "", upiId: d.bankDetails.upiId ?? "" } : undefined,
      code: ref.code, languages: ref.languages.map((l) => l.code),
    };
  },

  async listDoctorConsultations() {
    const [me, first, ref] = await Promise.all([
      get<ApiDoctor>("doctor", "/auth/doctor/me"),
      get<Page<{ id: string }>>("doctor", "/doctors/me/consultations?pageSize=50"),
      get<ApiReferral | undefined>("doctor", "/doctors/me/referral", true),
    ]);
    // Every page, so that sorting and the tab counts cover all visible consultations, not only the first 50.
    const items = [...first.items];
    for (let n = 2; items.length < first.total; n++) {
      const next = await get<Page<{ id: string }>>("doctor", `/doctors/me/consultations?pageSize=50&page=${n}`);
      if (!next.items.length) break;
      items.push(...next.items);
    }
    return Promise.all(items.map((c) => doctorView(c.id, me, ref?.code)));
  },

  async searchDoctorPatients(q, sort = "newest") {
    const page = await get<Page<{
      id: string; consultationId: string | null; status: ConsultationStatus; person: { name: string | null };
      patientMobile: string; updatedAt: string; closedAt: string | null;
    }>>("doctor", `/doctors/me/consultations?pageSize=10&sort=${sort}&q=${encodeURIComponent(q.trim())}`);
    return page.items.map((i): PatientHit => ({
      consultationId: i.id, publicId: i.consultationId ?? undefined, name: i.person.name ?? "Patient",
      mobile: i.patientMobile, lastConsultedAt: i.closedAt ?? i.updatedAt, status: i.status,
    }));
  },

  async uploadDoctorFile(kind, file) {
    await upload("doctor", `/doctors/me/${FILE_PATH[kind]}`, file, "PUT");
    changed();
  },

  async removeDoctorFile(kind) {
    await send("doctor", "DELETE", `/doctors/me/${FILE_PATH[kind]}`);
  },

  async fetchDoctorFile(kind) {
    const auth = loadAuth("doctor");
    if (!auth) throw new ApiError(SIGN_IN_AGAIN.doctor, 401);
    const fetchIt = (token: string) => fetch(`${BASE}/doctors/me/${FILE_PATH[kind]}`, { headers: { Authorization: `Bearer ${token}` } });
    let res = await fetchIt(auth.accessToken);
    if (res.status === 401 && (await refresh("doctor"))) res = await fetchIt(loadAuth("doctor")!.accessToken);
    if (res.status === 404) return undefined;
    if (!res.ok) throw await errorFrom(res);
    const blob = await res.blob();
    return { url: URL.createObjectURL(blob), mimeType: blob.type };
  },

  async updateDoctorProfile(input) {
    // Empty text clears an optional field; unchanged identity fields are never sent.
    await send("doctor", "PATCH", "/doctors/me/profile", {
      department: input.department.trim(), email: input.email.trim(),
      dateOfBirth: input.dateOfBirth || null, gender: input.gender || null, qualifications: input.qualifications,
      clinicName: input.clinicName, clinicAddress: input.clinicAddress, clinicPhone: input.clinicPhone,
      additionalLanguage: input.additionalLanguage || null,
    });
  },

  async getLetterhead() {
    return await get<{ saved: Letterhead | null; published: Letterhead | null }>("doctor", "/doctors/me/profile/letterhead") ?? { saved: null, published: null };
  },

  async saveLetterhead(letterhead, publish) {
    await send("doctor", "PUT", "/doctors/me/profile/letterhead", { letterhead, publish });
  },

  async saveBankDetails(bank) {
    await send("doctor", "PUT", "/doctors/me/profile/bank-details", {
      accountHolderName: bank.holder.trim(), accountNumber: bank.account.trim() || undefined,
      ifsc: bank.ifsc.trim().toUpperCase(), bankName: bank.bankName?.trim() || undefined, upiId: bank.upiId?.trim() || undefined,
    });
  },

  async getSubscriptionHistory() {
    const h = await get<{ charges: ApiCharge[]; pending: ApiPendingCharge[] }>("doctor", "/doctors/me/subscription/history");
    return {
      cards: h.charges.map((c): SubscriptionCard => ({
        reference: c.paymentReference, kind: c.feeType, name: c.feeType === "ONBOARDING" ? "Onboarding fee" : c.planName ?? "Plan",
        durationMonths: c.durationMonths ?? undefined, amountPaise: c.amountPaise, paidAt: c.paidAt,
        start: c.periodStart ?? undefined, end: c.periodEnd ?? undefined, status: c.status,
      })),
      pending: h.pending.map((p): PendingCharge => ({
        reference: p.paymentReference, kind: p.feeType, name: p.feeType === "ONBOARDING" ? "Onboarding fee" : p.planName ?? "Plan",
        amountPaise: p.amountPaise, status: p.status, createdAt: p.createdAt,
      })),
    };
  },

  async payDoctorDue(item) {
    const checkout = await send<Checkout>("doctor", "POST", "/doctors/me/subscription/checkout",
      item === "ONBOARDING" ? { kind: "ONBOARDING" } : { kind: "PLAN", planCode: PLAN_CODE[item] });
    const result = await razorpay(checkout);
    await send("doctor", "POST", `/doctors/me/subscription/payments/${checkout.paymentReference}/verify`, verifyBody(result));
  },

  async reviewTestResults(id, testId) {
    await send("doctor", "POST", `/doctors/me/consultations/${id}/test-requests/${testId}/review`);
  },

  async cancelTestRequest(id, testId, reason) {
    await send("doctor", "POST", `/doctors/me/consultations/${id}/test-requests/${testId}/cancel`, { reason: reason.trim() || null });
  },

  async requestTests(id, order) {
    const items = order.items.map((i) => ({ name: i.name.trim().slice(0, 200), catalogItemId: i.catalogItemId }));
    await send("doctor", "POST", `/doctors/me/consultations/${id}/test-requests`, { items, instructions: order.instructions.trim() || null });
  },

  searchTestCatalog: (q) => get("doctor", `/doctors/me/consultations/test-catalog?q=${encodeURIComponent(q.trim())}`),

  async listPrescriptionHistory(query) {
    const p = new URLSearchParams({ range: query.range, sort: query.sort, page: String(query.page), pageSize: "20" });
    if (query.q?.trim()) p.set("q", query.q.trim());
    if (query.range === "custom") { p.set("from", query.from ?? ""); p.set("to", query.to ?? ""); }
    return get<Page<HistoryItem>>("doctor", `/doctors/me/prescriptions?${p}`);
  },

  async savePrescriptionDraft(id, content) {
    await send("doctor", "PUT", `/doctors/me/consultations/${id}/prescription/draft`, { content: toApiContent(content) });
  },

  async sendPrescription(id, content) {
    await call(`/doctors/me/consultations/${id}/prescription/draft`, {
      role: "doctor", method: "PUT", body: { content: toApiContent(content) },
    });
    await send("doctor", "POST", `/doctors/me/consultations/${id}/prescription/issue`, {});
  },

  async closeConsultation(id, type) {
    await send("doctor", "POST", `/doctors/me/consultations/${id}/close`, { type });
  },

  /** Accepts a doctor's referral code (/r/…) or a personal invitation code (/i/…). */
  async resolveReferral(code) {
    type Public = {
      code: string; doctor: { displayName: string }; languages: { code: string }[]; acceptingNewConsultations: boolean;
      patientFirstName?: string;
    };
    let r = await get<Public | undefined>(undefined, `/referrals/${encodeURIComponent(code)}`, true);
    codeKind.set(code, "referral");
    if (!r) {
      r = await get<Public | undefined>(undefined, `/invitations/${encodeURIComponent(code)}`, true);
      codeKind.set(code, "invitation");
    }
    if (!r) throw new Error("This link is not recognised. Ask your doctor for a new one.");
    return {
      name: r.doctor.displayName, code: r.code, accepting: r.acceptingNewConsultations, languages: r.languages.map((l) => l.code),
      viaInvitation: codeKind.get(code) === "invitation", patientFirstName: r.patientFirstName,
    };
  },

  async enterAsPatient(code, mobile) {
    if (codeKind.get(code) === "referral") throw new Error("Open the personal link your doctor sent you.");
    // The link carries the passcode in its fragment (older links: the query).
    const passcode = new URLSearchParams(window.location.hash.slice(1)).get("passcode")
      ?? new URLSearchParams(window.location.search).get("passcode");
    if (!passcode) throw new Error("This link is incomplete. Open the whole link your doctor sent you.");
    const r = await call<{ patient: ApiPatient; tokens: Tokens }>("/auth/patient/login", {
      method: "POST", body: { invitationCode: code, passcode, mobile },
    });
    saveAuth("patient", { ...r.tokens, userId: r.patient.id });
    changed();
  },

  listInvitations: () => get<Invitation[]>("doctor", "/doctors/me/invitations"),
  createInvitation: (patientName, mobile) =>
    send<Invitation>("doctor", "POST", "/doctors/me/invitations", { patientName: patientName.trim(), mobile }),
  async revokeInvitation(id) {
    await send("doctor", "DELETE", `/doctors/me/invitations/${id}`);
  },

  async getOnboarding(id) {
    type Wire = Omit<Onboarding, "mobile" | "forFamilyMember" | "problem" | "symptoms" | "documents" | "termsAccepted"> & {
      mobile: string; forFamilyMember: Onboarding["forFamilyMember"] | null; problem: string | null; symptoms: string | null;
      documents: ApiDocument[]; termsAcceptedAt: string | null;
    };
    const o = await get<Wire>("patient", `/patients/me/consultations/${id}/onboarding`);
    return {
      ...o, mobile: local10(o.mobile), forFamilyMember: o.forFamilyMember ?? undefined, problem: o.problem ?? "",
      symptoms: o.symptoms ?? "", documents: o.documents.map(toFile), termsAccepted: !!o.termsAcceptedAt,
    };
  },
  async saveDetails(id, details) {
    await send("patient", "PUT", `/patients/me/consultations/${id}/onboarding/details`, details);
  },
  async saveMedical(id, input) {
    await send("patient", "PUT", `/patients/me/consultations/${id}/submission`, input);
  },
  async addCaseFile(id, file) {
    await upload("patient", `/patients/me/consultations/${id}/documents`, file);
    changed();
  },
  async removeCaseFile(id, fileId) {
    await send("patient", "DELETE", `/patients/me/consultations/${id}/documents/${fileId}`);
  },
  async acceptTerms(id, { language, termsVersion }) {
    await send("patient", "PUT", `/patients/me/consultations/${id}/onboarding/consent`,
      { preferredLanguage: language, acceptTerms: true, termsVersion });
  },

  async getPatient() {
    const p = await get<ApiPatient>("patient", "/patients/me");
    return { id: p.id, mobile: local10(p.mobile), name: p.name ?? undefined, language: p.preferredLanguage.code } satisfies Patient;
  },

  async setPatientName(name) {
    if (!name.trim()) throw new Error("Enter your name.");
    await send("patient", "PATCH", "/patients/me", { name: name.trim() });
  },

  async listFamily() {
    const [me, list] = await Promise.all([
      get<ApiPatient>("patient", "/patients/me"),
      get<ApiFamily[]>("patient", "/patients/me/family-members"),
    ]);
    return list.map((f) => toFamily(f, me.id));
  },

  async addFamilyMember(input) {
    const f = await send<ApiFamily>("patient", "POST", "/patients/me/family-members", {
      name: input.name.trim(), relationship: input.relationship,
      dateOfBirth: input.dateOfBirth || null, gender: input.gender ?? null,
    });
    return toFamily(f, loadAuth("patient")?.userId ?? "");
  },

  async listPatientConsultations() {
    const page = await get<Page<{ id: string }>>("patient", "/patients/me/consultations?pageSize=50");
    return Promise.all(page.items.map((c) => patientView(c.id)));
  },

  async startConsultation(code, familyMemberId) {
    if (code.startsWith(CONSULT_AGAIN)) {
      const r = await send<{ id: string }>("patient", "POST", `/patients/me/consultations/${code.slice(CONSULT_AGAIN.length)}/consult-again`);
      return r.id;
    }
    const kind = codeKind.get(code) ?? "invitation";
    const r = await send<{ id: string }>("patient", "POST", "/patients/me/consultations", {
      ...(kind === "referral" ? { referralCode: code } : { invitationCode: code }),
      ...(familyMemberId ? { familyMemberId } : {}),
    });
    return r.id;
  },

  async payConsultation(id) {
    const checkout = await send<Checkout>("patient", "POST", `/payments/consultations/${id}/checkout`);
    try {
      const result = await razorpay(checkout);
      await send("patient", "POST", `/payments/${checkout.paymentReference}/verify`, verifyBody(result));
    } finally {
      changed();
    }
  },

  async refreshPayment(id) {
    // The staff screen passes "payment:<reference>" (see listPaymentsUnderVerification); patients pass a consultation id.
    if (id.startsWith(PAYMENT_PREFIX)) {
      await send("staff", "POST", `/admin/payments/${id.slice(PAYMENT_PREFIX.length)}/refresh`);
      return;
    }
    const attempts = await get<ApiPayment[]>("patient", `/payments/consultations/${id}`);
    for (const a of attempts) await get("patient", `/payments/${a.paymentReference}`);
    changed();
  },

  async submitCase(id, input) {
    await call(`/patients/me/consultations/${id}/submission`, {
      role: "patient", method: "PUT", body: { problem: input.problem, symptoms: input.symptoms || null },
    });
    for (const f of input.files) {
      if (!(f instanceof File)) throw new Error(`${f.name}: add the file again.`);
      await upload("patient", `/patients/me/consultations/${id}/documents`, f);
    }
    changed();
  },

  async submitResults(id, testId, files) {
    if (!files.length) throw new Error("Add at least one result file.");
    for (const f of files) {
      if (!(f instanceof File)) throw new Error(`${f.name}: add the file again.`);
      await upload("patient", `/patients/me/consultations/${id}/test-requests/${testId}/results`, f);
    }
    await send("patient", "POST", `/patients/me/consultations/${id}/test-requests/${testId}/submit`);
  },

  // The backend runs the automated check when the file is uploaded (UPL-02); nothing to check before that.
  isFlagged: async () => false,

  async confirmFileRelevance(id, fileId) {
    await send("patient", "POST", `/patients/me/consultations/${id}/documents/${fileId}/confirm-relevance`);
    changed();
  },

  openFile: (id, fileId, as) =>
    openBlob(as, `/${as === "doctor" ? "doctors" : "patients"}/me/consultations/${id}/documents/${fileId}`),

  openPrescriptionPdf: (id, version, as) =>
    openBlob(as, `/${as === "doctor" ? "doctors" : "patients"}/me/consultations/${id}/prescription/versions/${version}/pdf`,
      `prescription-v${version}.pdf`),

  async getConsultation(id, as) {
    if (as === "patient") return patientView(id);
    const [me, ref] = await Promise.all([
      get<ApiDoctor>("doctor", "/auth/doctor/me"),
      get<ApiReferral | undefined>("doctor", "/doctors/me/referral", true),
    ]);
    return doctorView(id, me, ref?.code);
  },

  async listNotices(audience) {
    const role: Role = audience === "owner" ? "staff" : audience;
    if (!loadAuth(role)) return [];
    const page = await get<Page<{ id: string; title: string; body: string; data: Record<string, unknown> | null; createdAt: string; readAt: string | null }>>(
      role, "/notifications?pageSize=50");
    return page.items.map((n): Notice => {
      const cid = typeof n.data?.consultationId === "string" ? n.data.consultationId : undefined;
      return {
        id: n.id, audience, recipientId: loadAuth(role)?.userId ?? "", title: n.title, body: n.body,
        href: cid && audience !== "owner" ? `/${audience}/consultations/${cid}` : undefined,
        at: n.createdAt, read: !!n.readAt,
      };
    });
  },

  async markNoticesRead(audience: Audience) {
    const role: Role = audience === "owner" ? "staff" : audience;
    if (loadAuth(role)) await send(role, "POST", "/notifications/read-all");
  },

  async signInStaff(email, password) {
    await signIn("staff", "/auth/staff/login", { email, password }, (r: { staff: { id: string } }) => r.staff.id);
  },
  isStaffSignedIn: () => !!loadAuth("staff"),
  async signOutStaff() {
    await call("/auth/logout", { role: "staff", method: "POST" }).catch(() => undefined);
    clearAuth("staff");
    changed();
  },
  async requestStaffReset(email) {
    await call("/auth/staff/password-reset/request", { method: "POST", body: { email } });
  },
  async confirmStaffReset(token, password) {
    await call("/auth/staff/password-reset/confirm", { method: "POST", body: { token, password } });
  },

  async listNmcQueue() {
    const page = await get<Page<ApiDoctor & { displayName: string }>>("staff", "/admin/doctors?status=PENDING&pageSize=100");
    return page.items.map((d): Doctor => ({
      id: d.id, name: d.displayName.replace(/^Dr\.\s*/, ""), department: d.department, mobile: local10(d.mobile),
      email: d.email, registrationNumber: d.registrationNumber, registrationAuthority: d.registrationAuthority,
      nmc: d.nmcStatus, service: "TRIAL", trialEndsAt: "", onboardingPaid: false, hasBank: false, code: "", languages: [],
    }));
  },

  async recordNmcResult(id, result, reason) {
    await send("staff", "POST", `/admin/doctors/${id}/nmc/${result === "VERIFIED" ? "verify" : "reject"}`,
      result === "REJECTED" ? { reason } : undefined);
  },

  async listPaymentsUnderVerification() {
    const page = await get<Page<{
      reference: string; status: string; createdAt: string; consultationId: string;
      consultation: { publicId: string | null; status: ConsultationStatus } | null;
    }>>("staff", "/admin/payments?pageSize=100");
    // `id` carries the payment reference so "Check status" re-checks that payment with the gateway.
    return page.items.map((p): ConsultationView => ({
      id: `${PAYMENT_PREFIX}${p.reference}`, publicId: p.consultation?.publicId ?? undefined, doctorId: "", patientId: "",
      status: p.consultation?.status ?? "NOT_ACTIVATED", payment: PAYMENT_STATE[p.status], createdAt: p.createdAt,
      files: [], tests: [], versions: [], doctorName: "", doctorCode: "", forName: p.reference, patientLanguage: "en",
    }));
  },

  subscribe(listener) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
