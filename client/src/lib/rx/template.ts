import type { Letterhead, LetterheadTemplate } from "./types.ts";

/** The name printed on a prescription: the family member, or the patient's own name. */
export const prescriptionName = (c: { forName: string; patientName?: string }) =>
  c.forName === "Self" ? c.patientName || "Self" : c.forName;

/** Short, stable patient reference for the printed page. Same rule as the server. */
export const patientRef = (patientId: string) => `PT-${patientId.slice(0, 8).toUpperCase()}`;

export interface LetterheadDoctor {
  name: string; department: string; registrationNumber: string; registrationAuthority: string;
  qualifications?: string; clinicName?: string; clinicAddress?: string; clinicPhone?: string; email?: string;
}

/** Where a new letterhead starts: the doctor's profile. */
export const defaultLetterhead = (d: LetterheadDoctor): Letterhead => ({
  name: `Dr. ${d.name}`, specialization: d.department, qualifications: d.qualifications ? [d.qualifications] : [],
  positions: [], fellowships: [], awards: [], registrationNumber: d.registrationNumber, email: d.email ?? "",
  location: [d.clinicName, d.clinicAddress].filter(Boolean).join(", "), phone1: d.clinicPhone ?? "", phone2: "",
  signatureText: "", advice: "", investigations: "", followUp: "", hidden: [], align: "left", spacing: "normal",
  dividers: true, logoSide: "right", logoSize: "medium", signatureAlign: "right", footerText: "",
});

/** The one MeraApnaDoc layout, filled from the doctor's letterhead with hidden and blank entries left out. */
export function defaultTemplate(doctor: LetterheadDoctor, signature?: string, saved?: Letterhead | null): LetterheadTemplate {
  const l = saved ?? defaultLetterhead(doctor);
  const text = (key: "specialization" | "email" | "location" | "phone1" | "phone2" | "signatureText" | "footerText") =>
    l.hidden.includes(key) ? "" : l[key].trim();
  const list = (key: "qualifications" | "positions" | "fellowships" | "awards") =>
    l.hidden.includes(key) ? [] : l[key].map((v) => v.trim()).filter(Boolean);
  return {
    doctorName: l.name, specialization: text("specialization"), qualifications: list("qualifications").join(", "),
    positions: list("positions"), fellowships: list("fellowships"), awards: list("awards"),
    registrationNumber: l.registrationNumber, council: doctor.registrationAuthority,
    clinicName: "", address: text("location"), phone: text("phone1"), phone2: text("phone2"), email: text("email"),
    signatureText: text("signatureText"), headerText: "", footerText: text("footerText"),
    logo: l.hidden.includes("logo") ? undefined : "/icon.png", signature,
    align: l.align, spacing: l.spacing, dividers: l.dividers, logoSide: l.logoSide, logoSize: l.logoSize, signatureAlign: l.signatureAlign,
  };
}
