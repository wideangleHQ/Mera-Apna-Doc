import type { LetterheadLayout, LetterheadTemplate, SectionId } from "./types.ts";

export const SECTION_LABEL: Record<SectionId, string> = {
  patient: "Patient details",
  diagnosis: "Diagnosis",
  medicines: "Medicines",
  investigations: "Tests recommended",
  advice: "Advice",
  followUp: "Follow-up",
  signature: "Signature and stamp",
};

/** Cannot be hidden. ponytail: no approved document format exists yet; tighten this list when one does. */
export const LOCKED_SECTIONS: SectionId[] = ["patient", "medicines", "signature"];

export const REQUIRED_FIELDS = ["name", "doctorName", "qualifications", "registrationNumber", "council"] as const;

/** The name printed on a prescription: the family member, or the patient's own name. */
export const prescriptionName = (c: { forName: string; patientName?: string }) =>
  c.forName === "Self" ? c.patientName || "Self" : c.forName;

export const defaultLayout = (): LetterheadLayout => ({
  accent: "teal", font: "sans", fontSize: 11, align: "left", spacing: "normal", marginMm: 15,
  sections: (Object.keys(SECTION_LABEL) as SectionId[]).map((id) => ({ id, visible: true })),
  patientFields: { forName: true, consultationId: true, date: true, language: false },
});

export function defaultTemplate(doctor: {
  id: string; name: string; department: string; registrationNumber: string; registrationAuthority: string;
}): LetterheadTemplate {
  return {
    ...defaultLayout(),
    id: "", doctorId: doctor.id, name: "My letterhead", isDefault: false,
    doctorName: `Dr. ${doctor.name}`, qualifications: "", specialization: doctor.department,
    registrationNumber: doctor.registrationNumber, council: doctor.registrationAuthority,
    clinicName: "", address: "", phone: "", email: "", headerText: "", footerText: "",
  };
}
