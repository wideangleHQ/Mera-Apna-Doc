// In-browser mock of the backend. Replaced wholesale at integration time.
// The ownership checks only make the demo behave sensibly: they are NOT security.
import {
  CONSULTATION_FEE, DAY, ONBOARDING_FEE, PLANS, TEST_WINDOW_DAYS, TRIAL_DAYS, acceptsNewConsultations, doctorCanAccess, doctorName,
  normaliseMobile, patientCanSeeUploads, rupees, CLINIC_OR_PERSONAL, hasClinicOrPersonal, toDataUrl,
} from "../rules";
import { buildSnapshot, emptyRx } from "../rx/format";
import { defaultTemplate, patientRef, prescriptionName } from "../rx/template";
import type { Audience, Consultation, ConsultationView, Doctor, DoctorFileKind, FileMeta, SubscriptionCard, SubscriptionHistory } from "../types";
import type { Api } from "./index";
import { seed, type MockDb } from "./seed";

const FILE_FIELD = { photo: "photoName", signature: "signatureName", certificate: "certificateName" } as const;
const previews = new Map<DoctorFileKind, File>();

const KEY = "meraapnadoc-demo-v2";
const listeners = new Set<() => void>();
let memory: MockDb | undefined;

function read(): MockDb {
  if (!memory) {
    try {
      memory = JSON.parse(localStorage.getItem(KEY) ?? "") as MockDb;
    } catch {
      memory = seed();
    }
  }
  return memory;
}

function persist() {
  localStorage.setItem(KEY, JSON.stringify(memory));
  listeners.forEach((l) => l());
}

const uid = () => Math.random().toString(36).slice(2, 10);
const now = () => new Date().toISOString();
/** Stand-in for the server's investigation catalogue, used only by the demo adapter. */
const DEMO_TESTS = ["Complete Blood Count (CBC)", "Liver Function Test (LFT)", "HbA1c", "Lipid Profile", "TSH", "Chest X-Ray", "ECG", "Urine Routine"]
  .map((name, i) => ({ id: `demo-test-${i}`, name }));

const fail = (message: string): never => {
  throw new Error(message);
};

function notify(db: MockDb, audience: Audience, recipientId: string, title: string, body: string, href?: string) {
  db.notices.unshift({ id: uid(), audience, recipientId, title, body, href, at: now(), read: false });
}

function close(db: MockDb, c: Consultation, status: "CLOSED_DOCTOR" | "CLOSED_NO_ACTION" | "CLOSED_AUTO") {
  c.status = status;
  c.closedAt = now();
  delete c.draft;
  if (status === "CLOSED_AUTO") {
    notify(db, "patient", c.patientId, "Consultation closed",
      "No test results were uploaded within 7 days, so the consultation was closed.", `/patient/consultations/${c.id}`);
  }
}

async function query<T>(fn: (db: MockDb) => T): Promise<T> {
  await new Promise((r) => setTimeout(r, 150));
  const db = read();
  if (db.demo.offline) fail("Could not reach the server. Check your connection and try again.");
  return structuredClone(fn(db));
}

async function mutate<T>(fn: (db: MockDb) => T): Promise<T> {
  const result = await query((db) => {
    // Work on a copy so a thrown error leaves nothing half-written.
    const copy = structuredClone(db);
    const value = fn(copy);
    memory = copy;
    return value;
  });
  persist();
  return result;
}

const doctorById = (db: MockDb, id: string) => db.doctors.find((d) => d.id === id) ?? fail("Doctor not found.");

function me(db: MockDb): Doctor {
  return db.doctors.find((d) => d.id === db.session.doctorId && d.nmc !== "REJECTED") ?? fail("Please sign in again.");
}

const patientMe = (db: MockDb) =>
  db.patients.find((p) => p.id === db.session.patientId) ?? fail("Open your doctor's link to sign in.");

const byCode = (db: MockDb, code: string) =>
  db.doctors.find((d) => d.code === code.toUpperCase() && d.nmc !== "REJECTED") ??
  fail("This link is not recognised. Ask your doctor for a new one.");

function view(db: MockDb, c: Consultation): ConsultationView {
  const doctor = doctorById(db, c.doctorId);
  const member = db.family.find((f) => f.id === c.familyMemberId);
  return {
    ...c, doctorName: doctorName(doctor.name), doctorCode: doctor.code, forName: member?.name ?? "Self",
    patientLanguage: db.patients.find((p) => p.id === c.patientId)?.language ?? "en",
    patientName: db.patients.find((p) => p.id === c.patientId)?.name,
  };
}

function own(db: MockDb, id: string, as: "doctor" | "patient"): Consultation {
  const ownerId = as === "doctor" ? me(db).id : patientMe(db).id;
  return (
    db.consultations.find((c) => c.id === id && (as === "doctor" ? c.doctorId : c.patientId) === ownerId) ??
    fail("Consultation not found.")
  );
}

function openForDoctor(db: MockDb, id: string) {
  const c = own(db, id, "doctor");
  if (c.status !== "ACTIVE" && c.status !== "AWAITING_RESULTS") fail("This consultation is closed.");
  return c;
}

const DEMO_TERMS = {
  version: "demo-draft",
  paragraphs: [
    "This is a draft of the terms of use and will be replaced before launch.",
    "You confirm that the details and documents you provide are true.",
    "An online consultation does not replace emergency care.",
  ],
};

const languageLocked = (db: MockDb, patientId: string) =>
  db.consultations.some((c) => c.patientId === patientId && c.status !== "NOT_ACTIVATED");

function invitation(db: MockDb, code: string) {
  return db.invitations?.find((i) => i.id === code.toUpperCase() && i.status === "ACTIVE") ??
    fail("This invitation link is not valid. Ask your doctor to send a new one.");
}

/** The patient's own unpaid consultation. */
function pending(db: MockDb, id: string): Consultation {
  const c = own(db, id, "patient");
  if (c.status !== "NOT_ACTIVATED") fail("This consultation is already paid.");
  return c;
}

function settle(db: MockDb, c: Consultation, outcome: MockDb["demo"]["payment"]) {
  c.payment = outcome;
  if (outcome === "SUCCESSFUL" && c.status === "NOT_ACTIVATED") {
    c.status = "ACTIVE";
    c.publicId = `MAD-${uid().slice(0, 5).toUpperCase()}`;
    notify(db, "doctor", c.doctorId, "New paid consultation", `Consultation ${c.publicId} is active.`,
      `/doctor/consultations/${c.id}`);
  }
  if (outcome === "FAILED") {
    notify(db, "patient", c.patientId, "Payment failed",
      `Your ${rupees(CONSULTATION_FEE)} payment did not go through, so the consultation is not active. You can try again.`,
      `/patient/consultations/${c.id}/pay`);
  }
}

const toFiles = (files: FileMeta[], testId?: string) =>
  files.map((f) => ({ ...f, id: uid(), testId, uploadedAt: now() }));

const recipient = (db: MockDb, audience: Audience) =>
  audience === "owner" ? "owner" : audience === "doctor" ? db.session.doctorId : db.session.patientId;

export const mockApi: Api = {
  getSession: () => query((db) => db.session),
  signOut: (role) => mutate((db) => void delete db.session[role === "doctor" ? "doctorId" : "patientId"]),

  registerDoctor: (input) =>
    mutate((db) => {
      const mobile = normaliseMobile(input.mobile);
      if (db.doctors.some((d) => d.mobile === mobile && d.nmc !== "REJECTED"))
        fail("An account already exists for this mobile number. Sign in instead.");
      const id = uid();
      const name = doctorName(input.name);
      db.doctors.push({
        id, mobile, name: name.slice(4), department: input.department, email: input.email,
        registrationNumber: input.registrationNumber, registrationAuthority: input.registrationAuthority,
        photoName: input.photo?.name, signatureName: input.signature?.name, nmc: "PENDING", service: "TRIAL",
        trialEndsAt: new Date(Date.now() + TRIAL_DAYS * DAY).toISOString(), onboardingPaid: false,
        hasBank: !!input.bank, code: uid().toUpperCase(), languages: ["en"],
      });
      db.passwords[id] = input.password;
      db.session.doctorId = id;
      notify(db, "owner", "owner", "New doctor registered", `${name} registered and awaits NMC verification.`, "/backend-team");
    }),

  signInDoctor: (mobile, password) =>
    mutate((db) => {
      const d = db.doctors.find((x) => x.mobile === normaliseMobile(mobile) && x.nmc !== "REJECTED");
      if (!d || db.passwords[d.id] !== password) return fail("Mobile number or password is incorrect.");
      db.session.doctorId = d.id;
    }),

  getDoctor: () => query(me),

  searchDoctorPatients: (q, sort = "newest") =>
    query((db) => {
      const id = me(db).id;
      const term = q.trim().toLowerCase();
      const digits = term.replace(/\D/g, "");
      return db.consultations
        .filter((c) => c.doctorId === id && c.status !== "NOT_ACTIVATED" && doctorCanAccess(c))
        .map((c) => ({ c, v: view(db, c), mobile: db.patients.find((p) => p.id === c.patientId)?.mobile ?? "" }))
        .filter(({ v, mobile }) => v.forName.toLowerCase().includes(term) || (v.patientName ?? "").toLowerCase().includes(term) || (digits.length >= 3 && mobile.includes(digits)))
        .sort((a, b) => (sort === "newest" ? -1 : 1) * (Date.parse(a.c.createdAt) - Date.parse(b.c.createdAt)))
        .slice(0, 10)
        .map(({ c, v, mobile }) => ({
          consultationId: c.id, publicId: c.publicId, name: v.forName === "Self" ? v.patientName ?? "Patient" : v.forName,
          mobile, lastConsultedAt: c.closedAt ?? c.createdAt, status: c.status,
        }));
    }),

  listDoctorConsultations: () =>
    query((db) => {
      const id = me(db).id;
      return db.consultations
        .filter((c) => c.doctorId === id && c.status !== "NOT_ACTIVATED" && doctorCanAccess(c))
        .map((c) => view(db, c));
    }),

  uploadDoctorFile: async (kind, file) => {
    // ponytail: demo only — the file stays in this tab's memory, the backend stores it privately.
    previews.set(kind, file);
    return mutate((db) => void (me(db)[FILE_FIELD[kind]] = `Added ${file.name}`));
  },

  removeDoctorFile: async (kind) => {
    previews.delete(kind);
    return mutate((db) => void (me(db)[FILE_FIELD[kind]] = undefined));
  },

  fetchDoctorFile: async (kind) => {
    const f = previews.get(kind);
    return f ? { url: URL.createObjectURL(f), mimeType: f.type } : undefined;
  },

  updateDoctorProfile: (input) =>
    mutate((db) => {
      const d = me(db);
      if (!input.department.trim()) fail("Enter your department.");
      d.department = input.department.trim();
      d.email = input.email.trim();
      d.dateOfBirth = input.dateOfBirth || undefined;
      d.gender = input.gender || undefined;
      d.qualifications = input.qualifications.trim() || undefined;
      d.clinicName = input.clinicName.trim() || undefined;
      d.clinicAddress = input.clinicAddress.trim() || undefined;
      d.clinicPhone = input.clinicPhone.trim() || undefined;
      d.additionalLanguage = input.additionalLanguage || undefined;
      if (!hasClinicOrPersonal(input)) fail(CLINIC_OR_PERSONAL);
    }),

  getSubscriptionHistory: () =>
    query((db): SubscriptionHistory => {
      const d = me(db);
      const cards: SubscriptionCard[] = [];
      if (d.onboardingPaid) cards.push({ reference: "onboarding", kind: "ONBOARDING", name: "Onboarding fee", amountPaise: ONBOARDING_FEE * 100, paidAt: d.trialEndsAt, status: "PAID" });
      const plan = PLANS.find((p) => p.id === d.plan);
      if (plan && d.planEndsAt) {
        const end = Date.parse(d.planEndsAt);
        cards.push({
          reference: "plan", kind: "PLAN", name: plan.label, durationMonths: plan.months, amountPaise: plan.price * 100, paidAt: new Date(end - plan.months * 30 * DAY).toISOString(),
          start: new Date(end - plan.months * 30 * DAY).toISOString(), end: d.planEndsAt, status: end > Date.now() ? "ACTIVE" : "EXPIRED",
        });
      }
      return { cards, pending: [] };
    }),

  getLetterhead: () => query((db) => db.letterheads?.[me(db).id] ?? { saved: null, published: null }),
  saveLetterhead: (letterhead, publish) =>
    mutate((db) => {
      const id = me(db).id;
      const old = db.letterheads?.[id];
      db.letterheads = { ...db.letterheads, [id]: { saved: letterhead, published: publish ? letterhead : (old?.published ?? null) } };
    }),

  saveBankDetails: (bank) =>
    mutate((db) => {
      const d = me(db);
      const account = bank.account.replace(/\s/g, "");
      if (!account && !d.bank) fail("Enter the account number.");
      d.bank = { holder: bank.holder.trim(), last4: account ? account.slice(-4) : d.bank!.last4, ifsc: bank.ifsc.trim().toUpperCase(), bankName: bank.bankName?.trim() ?? "", upiId: bank.upiId?.trim().toLowerCase() ?? "" };
      d.hasBank = true;
    }),

  payDoctorDue: (item) =>
    mutate((db) => {
      const d = me(db);
      if (db.demo.payment !== "SUCCESSFUL") fail("The payment did not complete. It is safe to try again.");
      if (item === "ONBOARDING") {
        if (d.onboardingPaid) fail("The onboarding fee is already paid.");
        d.onboardingPaid = true;
        return;
      }
      const plan = PLANS.find((p) => p.id === item)!;
      d.plan = plan.id;
      // ponytail: demo end date only; the real activation date is pending (OI-01).
      d.planEndsAt = new Date(Date.now() + plan.months * 30 * DAY).toISOString();
      d.service = "ACTIVE";
    }),

  searchTestCatalog: async (q) =>
    DEMO_TESTS.filter((t) => t.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 20),

  listPrescriptionHistory: (params) =>
    query((db) => {
      const id = me(db).id;
      const term = (params.q ?? "").trim().toLowerCase();
      const digits = term.replace(/\D/g, "");
      const from = params.range === "custom" && params.from ? Date.parse(params.from) : params.range === "all" ? 0 : Date.now() - (params.range === "3m" ? 90 : 180) * DAY;
      const to = params.range === "custom" && params.to ? Date.parse(params.to) + DAY : Infinity;
      const rows = db.consultations
        .filter((c) => c.doctorId === id && c.status !== "NOT_ACTIVATED" && doctorCanAccess(c))
        .flatMap((c) => c.versions.map((v) => ({ c, v, view: view(db, c), mobile: db.patients.find((p) => p.id === c.patientId)?.mobile ?? "" })))
        .filter(({ v, view: w, mobile }) => Date.parse(v.sentAt) >= from && Date.parse(v.sentAt) < to
          && (!term || w.forName.toLowerCase().includes(term) || (w.patientName ?? "").toLowerCase().includes(term) || (digits.length >= 3 && mobile.includes(digits))))
        .sort((a, b) => (Date.parse(a.v.sentAt) - Date.parse(b.v.sentAt)) * (params.sort === "oldest" ? 1 : -1));
      const start = (params.page - 1) * 20;
      return {
        items: rows.slice(start, start + 20).map(({ c, v, view: w, mobile }) => ({
          consultationId: c.id, publicId: c.publicId, versionNo: v.version,
          patientName: w.forName === "Self" ? w.patientName ?? "Patient" : w.forName, patientMobile: mobile, issuedAt: v.sentAt,
        })),
        total: rows.length, page: params.page, pageSize: 20,
      };
    }),

  requestTests: (id, order) =>
    mutate((db) => {
      const c = openForDoctor(db, id);
      c.status = "AWAITING_RESULTS";
      // A consultation waiting for results stays open until the patient uploads them: no due date is enforced.
      const names = order.items.map((i) => i.name.trim());
      if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) fail("The same test is selected more than once.");
      c.tests.push({
        id: uid(), tests: names.join("\n"), instructions: order.instructions.trim() || undefined,
        items: order.items.map((i) => ({ name: i.name.trim(), custom: !i.catalogItemId })),
        requestedAt: now(), dueAt: new Date(Date.now() + TEST_WINDOW_DAYS * DAY).toISOString(),
      });
      notify(db, "patient", c.patientId, "Tests requested",
        "Your doctor asked for tests. Upload the results when you can.", `/patient/consultations/${c.id}`);
    }),

  savePrescriptionDraft: (id, content) => mutate((db) => void (openForDoctor(db, id).draft = content)),

  sendPrescription: async (id, content) => {
    const file = previews.get("signature");
    const signature = file && (await toDataUrl(file));
    return mutate((db) => {
      const c = openForDoctor(db, id);
      const doctor = me(db);
      const template = defaultTemplate(doctor, signature, db.letterheads?.[doctor.id]?.published);
      const sentAt = now();
      const snapshot = buildSnapshot({
        template, issuedAt: sentAt, languageCode: view(db, c).patientLanguage,
        patient: {
          forName: prescriptionName(view(db, c)), consultationId: c.publicId ?? "", age: view(db, c).patientInfo?.age, gender: view(db, c).patientInfo?.gender,
          patientId: patientRef(c.patientId), consultationDate: c.createdAt,
        },
        text: { prescription: content.prescription, advice: content.advice, followUp: content.followUp },
        rx: content.rx ?? emptyRx(),
      });
      c.versions.push({ ...content, version: c.versions.length + 1, sentAt, snapshot });
      delete c.draft;
      notify(db, "patient", c.patientId, "Prescription available", `${view(db, c).doctorName} sent your prescription.`,
        `/patient/consultations/${c.id}`);
    });
  },

  closeConsultation: (id, type) =>
    mutate((db) => close(db, openForDoctor(db, id), type === "END" ? "CLOSED_DOCTOR" : "CLOSED_NO_ACTION")),

  resolveReferral: (code) =>
    query((db) => {
      const inv = db.invitations?.find((i) => i.id === code.toUpperCase());
      const d = inv ? doctorById(db, invitation(db, code).doctorId) : byCode(db, code);
      return {
        name: doctorName(d.name), code: inv ? inv.id : d.code, accepting: acceptsNewConsultations(d.service),
        languages: d.languages, viaInvitation: !!inv, patientFirstName: inv?.patientName.split(" ")[0],
      };
    }),

  enterAsPatient: (code, mobile) =>
    mutate((db) => {
      const inv = invitation(db, code);
      const number = normaliseMobile(mobile);
      if (number !== inv.mobile) fail("This invitation was sent to a different mobile number.");
      let patient = db.patients.find((p) => p.mobile === number);
      if (!patient) db.patients.push((patient = { id: uid(), mobile: number, language: "en" }));
      patient.name ||= inv.patientName;
      db.session.patientId = patient.id;
    }),

  listInvitations: () => query((db) => (db.invitations ?? []).filter((i) => i.doctorId === me(db).id)),
  createInvitation: (patientName, mobile) =>
    mutate((db) => {
      const d = me(db);
      const number = normaliseMobile(mobile);
      const code = uid().toUpperCase();
      db.invitations = (db.invitations ?? []).map((i) =>
        i.doctorId === d.id && i.mobile === number ? { ...i, status: "REVOKED" as const } : i);
      const link = `${window.location.origin}/i/${code}#passcode=DEMO`;
      const shareText = `Hello ${patientName.trim()}, ${doctorName(d.name)} has invited you to consult on MeraApnaDoc: ${link}`;
      const made = {
        id: code, doctorId: d.id, patientName: patientName.trim(), mobile: number, link, shareText,
        whatsappShareUrl: `https://wa.me/91${number}?text=${encodeURIComponent(shareText)}`,
        status: "ACTIVE" as const, firstUsedAt: null, createdAt: now(),
      };
      db.invitations.unshift(made);
      return made;
    }),
  revokeInvitation: (id) =>
    mutate((db) => {
      const inv = db.invitations?.find((i) => i.id === id && i.doctorId === me(db).id) ?? fail("Invitation not found.");
      inv.status = "REVOKED";
    }),

  getOnboarding: (id) =>
    query((db) => {
      const c = own(db, id, "patient");
      const patient = patientMe(db);
      const member = db.family.find((f) => f.id === c.familyMemberId);
      const last = c.intake?.firstName ? c.intake
        : db.consultations.find((x) => x.patientId === patient.id && x.familyMemberId === c.familyMemberId && x.intake?.firstName)?.intake;
      const [first = "", ...rest] = (member?.name ?? patient.name ?? "").split(" ");
      return {
        status: c.status, doctorName: doctorName(doctorById(db, c.doctorId).name), mobile: patient.mobile,
        forFamilyMember: member && { name: member.name, relationship: member.relationship },
        firstName: last?.firstName ?? first, lastName: last?.lastName ?? rest.join(" "),
        age: last?.age ?? null, gender: last?.gender ?? member?.gender ?? null, detailsSaved: !!c.intake?.firstName,
        problem: c.problem ?? "", symptoms: c.symptoms ?? "", documents: c.files, language: patient.language,
        languageLocked: languageLocked(db, patient.id), terms: DEMO_TERMS,
        termsAccepted: c.intake?.termsVersion === DEMO_TERMS.version,
      };
    }),
  saveDetails: (id, details) =>
    mutate((db) => {
      const c = pending(db, id);
      if (!details.firstName.trim() || !details.lastName.trim()) fail("Enter the first and last name.");
      c.intake = { ...c.intake, ...details };
      const name = `${details.firstName} ${details.lastName}`;
      const member = db.family.find((f) => f.id === c.familyMemberId);
      if (member) member.name = name;
      else patientMe(db).name = name;
    }),
  saveMedical: (id, input) =>
    mutate((db) => void Object.assign(pending(db, id), { ...input, submittedAt: now() })),
  addCaseFile: (id, file) =>
    mutate((db) => {
      const c = pending(db, id);
      if (c.files.some((f) => f.name === file.name && f.size === file.size)) return;
      const meta = { name: file.name, size: file.size, type: file.type };
      c.files.push(...toFiles([meta]));
    }),
  removeCaseFile: (id, fileId) =>
    mutate((db) => {
      const c = pending(db, id);
      c.files = c.files.filter((f) => f.id !== fileId);
    }),
  acceptTerms: (id, { language, termsVersion }) =>
    mutate((db) => {
      const c = pending(db, id);
      const patient = patientMe(db);
      if (!c.intake?.firstName || !c.submittedAt) fail("Complete your details and medical information first.");
      if (language !== patient.language && languageLocked(db, patient.id)) fail("Your language cannot be changed.");
      patient.language = language;
      c.intake = { ...c.intake, termsVersion };
    }),

  getPatient: () => query(patientMe),
  setPatientName: (name) =>
    mutate((db) => void (patientMe(db).name = name.trim() || fail("Enter your name."))),
  listFamily: () => query((db) => db.family.filter((f) => f.patientId === patientMe(db).id)),
  addFamilyMember: (input) =>
    mutate((db) => {
      if (!input.name.trim()) fail("Enter the family member's name.");
      const member = { ...input, name: input.name.trim(), id: uid(), patientId: patientMe(db).id };
      db.family.push(member);
      return member;
    }),

  listPatientConsultations: () =>
    query((db) => {
      const id = patientMe(db).id;
      return db.consultations.filter((c) => c.patientId === id).map((c) => view(db, c));
    }),

  startConsultation: (code, familyMemberId) =>
    mutate((db) => {
      const inv = db.invitations?.find((i) => i.id === code.toUpperCase());
      const d = inv ? doctorById(db, inv.doctorId) : byCode(db, code);
      const patient = patientMe(db);
      if (!acceptsNewConsultations(d.service)) fail("Currently Unavailable");
      const unpaid = db.consultations.find(
        (c) => c.doctorId === d.id && c.patientId === patient.id && c.status === "NOT_ACTIVATED" &&
          c.familyMemberId === familyMemberId,
      );
      if (unpaid) return unpaid.id;
      const id = uid();
      db.consultations.unshift({
        id, doctorId: d.id, patientId: patient.id, familyMemberId, status: "NOT_ACTIVATED", createdAt: now(),
        files: [], tests: [], versions: [],
      });
      return id;
    }),

  payConsultation: (id) =>
    mutate((db) => {
      const c = own(db, id, "patient");
      if (c.status !== "NOT_ACTIVATED" || c.payment === "UNDER_VERIFICATION" || c.payment === "INITIATED")
        fail("A payment for this consultation is already being processed.");
      if (!c.intake?.termsVersion) fail("Complete your details and accept the terms before paying.");
      settle(db, c, db.demo.payment);
    }),

  // PAY-06: the outcome comes from the gateway (here, the demo setting), never from a person's choice.
  refreshPayment: (id) =>
    mutate((db) => {
      const c = db.consultations.find((x) => x.id === id) ?? fail("Consultation not found.");
      if (c.payment === "UNDER_VERIFICATION" || c.payment === "INITIATED") settle(db, c, db.demo.payment);
    }),

  submitCase: (id, input) =>
    mutate((db) => {
      const c = own(db, id, "patient");
      if (c.status !== "ACTIVE" || c.submittedAt) fail("This consultation cannot accept a submission now.");
      Object.assign(c, {
        problem: input.problem, symptoms: input.symptoms,
        submittedAt: now(), files: toFiles(input.files),
      });
    }),

  submitResults: (id, testId, files) =>
    mutate((db) => {
      const c = own(db, id, "patient");
      const request = c.tests.find((t) => t.id === testId);
      if (c.status !== "AWAITING_RESULTS" || !request || request.resultsAt)
        return fail("Results can no longer be uploaded for this request.");
      if (!files.length) fail("Add at least one result file.");
      request.resultsAt = now();
      c.files.push(...toFiles(files, testId));
      if (c.tests.every((t) => t.resultsAt)) c.status = "ACTIVE";
    }),

  isFlagged: (file) => query(() => file.name.toLowerCase().includes("flag")),

  getConsultation: (id, as) =>
    query((db) => {
      const c = view(db, own(db, id, as));
      if (as === "patient") {
        delete c.draft;
        if (!patientCanSeeUploads(c.status)) c.files = [];
      } else if (c.status === "NOT_ACTIVATED") {
        fail("Consultation not found.");
      } else if (!doctorCanAccess(c)) {
        fail("Access has ended. Closed consultations are available to the doctor for 7 days.");
      }
      return c;
    }),

  listNotices: (audience) =>
    query((db) => db.notices.filter((n) => n.audience === audience && n.recipientId === recipient(db, audience))),
  markNoticesRead: (audience) =>
    mutate((db) => {
      const id = recipient(db, audience);
      db.notices.forEach((n) => {
        if (n.audience === audience && n.recipientId === id) n.read = true;
      });
    }),

  listNmcQueue: () => query((db) => db.doctors.filter((d) => d.nmc === "PENDING")),
  recordNmcResult: (doctorId, result, reason) =>
    mutate((db) => {
      const d = doctorById(db, doctorId);
      if (d.nmc !== "PENDING") fail("A result has already been recorded.");
      if (result === "REJECTED" && !reason?.trim()) fail("A specific reason is required to reject.");
      d.nmc = result;
      if (result === "REJECTED") {
        d.nmcReason = reason;
        notify(db, "doctor", d.id, "NMC verification rejected", reason!);
        if (db.session.doctorId === d.id) delete db.session.doctorId; // account deleted (BR-18)
      }
    }),

  listPaymentsUnderVerification: () =>
    query((db) => db.consultations.filter((c) => c.payment === "UNDER_VERIFICATION").map((c) => view(db, c))),

  subscribe(listener) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

/** Demo-only switches. Only the demo panel and the demo sign-in hint may import this. */
export const demo = {
  get: () => ({ ...read().demo, service: read().doctors.find((d) => d.id === read().session.doctorId)?.service }),
  set(patch: Partial<MockDb["demo"]>) {
    Object.assign(read().demo, patch);
    persist();
  },
  setService(service: Doctor["service"]) {
    const d = read().doctors.find((x) => x.id === read().session.doctorId);
    if (d) d.service = service;
    persist();
  },
  reset() {
    memory = seed();
    persist();
  },
};
