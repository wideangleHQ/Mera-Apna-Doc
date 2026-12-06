// Fictional demo data, dated relative to today so the time-based rules stay visible.
import { DAY } from "../rules";
import { defaultTemplate } from "../rx/template";
import type { LetterheadTemplate } from "../rx/types";
import type { Consultation, Doctor, FamilyMember, Notice, Patient, PaymentState, Session } from "../types";

export const DEMO = {
  doctorMobile: "9876543210",
  doctorPassword: "demo1234",
  doctorCode: "ASHA2468",
  patientMobile: "9123456780",
};

export interface MockDb {
  session: Session;
  doctors: Doctor[];
  passwords: Record<string, string>;
  patients: Patient[];
  family: FamilyMember[];
  consultations: Consultation[];
  notices: Notice[];
  templates: LetterheadTemplate[];
  demo: { payment: PaymentState; offline: boolean };
}

export function seed(): MockDb {
  const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
  const base = { doctorId: "d1", patientId: "p1", payment: "SUCCESSFUL" as const, files: [], tests: [], versions: [] };
  const report = { id: "a", name: "blood-report.pdf", size: 184_320, type: "application/pdf", uploadedAt: at(-1) };
  return {
    session: {},
    passwords: { d1: DEMO.doctorPassword, d2: DEMO.doctorPassword },
    doctors: [
      {
        id: "d1", name: "Asha Verma", department: "General Medicine", mobile: DEMO.doctorMobile, email: "asha@example.com",
        registrationNumber: "DEMO-10234", registrationAuthority: "Demo State Medical Council", nmc: "VERIFIED",
        service: "TRIAL", trialEndsAt: at(12), onboardingPaid: false, hasBank: false, code: DEMO.doctorCode,
        languages: ["en", "hi"],
      },
      {
        id: "d2", name: "Imran Sheikh", department: "Dermatology", mobile: "9000000002", email: "imran@example.com",
        registrationNumber: "DEMO-55821", registrationAuthority: "Demo State Medical Council", nmc: "PENDING",
        service: "TRIAL", trialEndsAt: at(28), onboardingPaid: false, hasBank: true, code: "IMRAN135", languages: ["en"],
      },
    ],
    patients: [{ id: "p1", mobile: DEMO.patientMobile, name: "Demo Patient", language: "or" }],
    templates: [{
      ...defaultTemplate({
        id: "d1", name: "Asha Verma", department: "General Medicine", registrationNumber: "DEMO-10234",
        registrationAuthority: "Demo State Medical Council",
      }),
      id: "tpl-demo", isDefault: true, name: "Demo clinic", qualifications: "Demo qualification", clinicName: "Demo Clinic",
      address: "Demo address", footerText: "Demonstration data only",
    }],
    family: [{ id: "f1", patientId: "p1", name: "Meena Kumar", relationship: "PARENT", dateOfBirth: "1964-03-02", gender: "FEMALE" }],
    consultations: [
      {
        ...base, id: "c1", publicId: "MAD-7K2QD", status: "ACTIVE", createdAt: at(-1), submittedAt: at(-1),
        problem: "Fever for three days", symptoms: "Temperature up to 101°F, body ache, sore throat.", files: [report],
      },
      {
        ...base, id: "c2", publicId: "MAD-3MZ8P", familyMemberId: "f1", status: "AWAITING_RESULTS", createdAt: at(-3),
        submittedAt: at(-3), problem: "Frequent headaches", symptoms: "Mostly in the morning for two weeks.",
        tests: [{ id: "t1", tests: "Complete blood count\nBlood pressure log for 3 days", requestedAt: at(-2), dueAt: at(5) }],
      },
      {
        ...base, id: "c3", publicId: "MAD-9HD4W", status: "CLOSED_DOCTOR", createdAt: at(-6), submittedAt: at(-6),
        closedAt: at(-2), problem: "Seasonal allergy", symptoms: "Sneezing and itchy eyes.",
        versions: [{
          version: 1, sentAt: at(-2), prescription: "Cetirizine 10 mg: one tablet at night for 5 days.",
          advice: "Avoid dust exposure. Rinse eyes with clean water.",
          followUp: "Consult again if symptoms persist after a week.",
        }],
      },
    ],
    notices: [
      {
        id: "n1", audience: "doctor", recipientId: "d1", title: "New paid consultation",
        body: "Consultation MAD-7K2QD is active.", href: "/doctor/consultations/c1", at: at(-1), read: false,
      },
      {
        id: "n2", audience: "patient", recipientId: "p1", title: "Tests requested",
        body: "Upload the results within 7 days.", href: "/patient/consultations/c2", at: at(-2), read: false,
      },
      {
        id: "n3", audience: "owner", recipientId: "owner", title: "New doctor registered",
        body: "Dr. Imran Sheikh registered and awaits NMC verification.", href: "/staff", at: at(-2), read: false,
      },
    ],
    demo: { payment: "SUCCESSFUL", offline: false },
  };
}
