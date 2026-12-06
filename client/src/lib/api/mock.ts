// In-browser mock of the backend. Replaced wholesale at integration time.
// The ownership checks only make the demo behave sensibly: they are NOT security.
import {
  CONSULTATION_FEE, DAY, PLANS, TEST_WINDOW_DAYS, TRIAL_DAYS, acceptsNewConsultations, doctorCanAccess, doctorName,
  isClosed, normaliseMobile, patientCanSeeUploads, rupees, testWindowExpired,
} from "../rules";
import { buildSnapshot, emptyRx } from "../rx/format";
import { REQUIRED_FIELDS, defaultTemplate, prescriptionName } from "../rx/template";
import type { Audience, Consultation, ConsultationView, Doctor, FileMeta } from "../types";
import type { Api } from "./index";
import { DEMO, seed, type MockDb } from "./seed";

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

// Stands in for the scheduler (JOB-01).
function sweep(db: MockDb) {
  const due = db.consultations.filter((c) => testWindowExpired(c));
  due.forEach((c) => close(db, c, "CLOSED_AUTO"));
  if (due.length) persist();
}

async function query<T>(fn: (db: MockDb) => T): Promise<T> {
  await new Promise((r) => setTimeout(r, 150));
  const db = read();
  if (db.demo.offline) fail("Could not reach the server. Check your connection and try again.");
  sweep(db);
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
      notify(db, "owner", "owner", "New doctor registered", `${name} registered and awaits NMC verification.`, "/staff");
    }),

  signInDoctor: (mobile, password) =>
    mutate((db) => {
      const d = db.doctors.find((x) => x.mobile === normaliseMobile(mobile) && x.nmc !== "REJECTED");
      if (!d || db.passwords[d.id] !== password) return fail("Mobile number or password is incorrect.");
      db.session.doctorId = d.id;
    }),

  getDoctor: () => query(me),

  listDoctorConsultations: () =>
    query((db) => {
      const id = me(db).id;
      return db.consultations
        .filter((c) => c.doctorId === id && c.status !== "NOT_ACTIVATED" && doctorCanAccess(c))
        .map((c) => view(db, c));
    }),

  saveBankDetails: () => mutate((db) => void (me(db).hasBank = true)),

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

  setInvitationLanguages: (codes) =>
    mutate((db) => void (me(db).languages = ["en", ...codes.filter((c) => c !== "en")])),

  requestTests: (id, tests) =>
    mutate((db) => {
      const c = openForDoctor(db, id);
      c.status = "AWAITING_RESULTS";
      // ponytail: window counted from the request; start and restart behaviour are pending (OI-06).
      c.tests.push({ id: uid(), tests, requestedAt: now(), dueAt: new Date(Date.now() + TEST_WINDOW_DAYS * DAY).toISOString() });
      notify(db, "patient", c.patientId, "Tests requested",
        "Your doctor asked for tests. Upload the results within 7 days.", `/patient/consultations/${c.id}`);
    }),

  listTemplates: () => query((db) => db.templates.filter((t) => t.doctorId === me(db).id)),
  saveTemplate: (template) =>
    mutate((db) => {
      const doctorId = me(db).id;
      if (REQUIRED_FIELDS.some((k) => !template[k].trim())) fail("Fill in all the required professional details.");
      const mine = db.templates.filter((t) => t.doctorId === doctorId);
      const existing = mine.find((t) => t.id === template.id);
      if (existing) {
        Object.assign(existing, template, { doctorId, isDefault: existing.isDefault });
        return existing.id;
      }
      const id = uid();
      db.templates.push({ ...template, id, doctorId, isDefault: mine.length === 0 });
      return id;
    }),
  setDefaultTemplate: (id) =>
    mutate((db) => {
      const doctorId = me(db).id;
      db.templates.forEach((t) => {
        if (t.doctorId === doctorId) t.isDefault = t.id === id;
      });
    }),
  deleteTemplate: (id) =>
    mutate((db) => {
      const doctorId = me(db).id;
      const target = db.templates.find((t) => t.id === id && t.doctorId === doctorId) ?? fail("Letterhead not found.");
      if (target.isDefault) fail("Choose another default letterhead before deleting this one.");
      db.templates = db.templates.filter((t) => t !== target);
    }),

  savePrescriptionDraft: (id, content) => mutate((db) => void (openForDoctor(db, id).draft = content)),

  sendPrescription: (id, content) =>
    mutate((db) => {
      const c = openForDoctor(db, id);
      const doctor = me(db);
      const mine = db.templates.filter((t) => t.doctorId === doctor.id);
      const template = mine.find((t) => t.id === content.rx?.templateId) ?? mine.find((t) => t.isDefault) ??
        defaultTemplate(doctor);
      const sentAt = now();
      const snapshot = buildSnapshot({
        template, issuedAt: sentAt, languageCode: view(db, c).patientLanguage,
        patient: { forName: prescriptionName(view(db, c)), consultationId: c.publicId ?? "" },
        text: { prescription: content.prescription, advice: content.advice, followUp: content.followUp },
        rx: content.rx ?? emptyRx(template.id),
      });
      c.versions.push({ ...content, version: c.versions.length + 1, sentAt, snapshot });
      delete c.draft;
      notify(db, "patient", c.patientId, "Prescription available", `${view(db, c).doctorName} sent your prescription.`,
        `/patient/consultations/${c.id}`);
    }),

  closeConsultation: (id, type) =>
    mutate((db) => close(db, openForDoctor(db, id), type === "END" ? "CLOSED_DOCTOR" : "CLOSED_NO_ACTION")),

  resolveReferral: (code) =>
    query((db) => {
      const d = byCode(db, code);
      return { name: doctorName(d.name), code: d.code, accepting: acceptsNewConsultations(d.service), languages: d.languages };
    }),

  enterAsPatient: (code, mobile, name, language) =>
    mutate((db) => {
      byCode(db, code);
      const number = normaliseMobile(mobile);
      let patient = db.patients.find((p) => p.mobile === number);
      // When the profile is persisted is pending (HOI-03); REF-03 says on mobile entry.
      // The language is fixed when the profile is created. The backend must enforce this too.
      if (!patient) db.patients.push((patient = { id: uid(), mobile: number, language }));
      patient.name ||= name.trim(); // a saved name is changed only from Settings
      db.session.patientId = patient.id;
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
      const d = byCode(db, code);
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
  accounts: DEMO,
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
  expireTestWindows() {
    read().consultations.filter((c) => !isClosed(c.status)).forEach((c) =>
      c.tests.forEach((t) => {
        if (!t.resultsAt) t.dueAt = new Date(Date.now() - 1000).toISOString();
      }),
    );
    sweep(read());
    persist();
  },
  reset() {
    memory = seed();
    persist();
  },
};
