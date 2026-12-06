// Three separate records: the reusable LetterheadTemplate, the consultation's RxContent,
// and the immutable PrescriptionSnapshot taken when a prescription is sent.

export interface Language {
  languageCode: string;
  languageName: string;
  nativeLanguageName: string;
  /** Ten characters standing for 0-9. */
  digitMapping: string;
  formattingRules: { months: string[]; datePattern: string };
}

export type InstructionCategory = "frequency" | "food" | "duration" | "route" | "form" | "advice" | "label";

export interface Instruction {
  code: string;
  category: InstructionCategory;
  labels: Record<string, string>;
}

export interface Medicine {
  /** Stable across languages and label changes. */
  id: string;
  formCode: string;
  strength: { value: string; unit: string };
  labels: Record<string, { name: string; generic: string; brand: string }>;
}

export interface MedicineEntry {
  key: string;
  medicineId: string;
  dose: string;
  doseUnit: string;
  frequency: string;
  duration: string;
  durationUnit: string;
  route: string;
  food: string;
  instructions: string[];
  /** Doctor's own English text. Never translated. */
  remarks: string;
}

export interface RxContent {
  templateId: string;
  diagnosis: string;
  medicines: MedicineEntry[];
  investigations: string;
  adviceCodes: string[];
}

export type SectionId = "patient" | "diagnosis" | "medicines" | "investigations" | "advice" | "followUp" | "signature";
export type PatientField = "forName" | "consultationId" | "date" | "language";

export interface LetterheadLayout {
  accent: "teal" | "burgundy" | "black";
  font: "sans" | "serif";
  fontSize: number;
  align: "left" | "center" | "right";
  spacing: "compact" | "normal" | "relaxed";
  marginMm: number;
  sections: { id: SectionId; visible: boolean }[];
  patientFields: Record<PatientField, boolean>;
}

export interface LetterheadTemplate extends LetterheadLayout {
  id: string;
  doctorId: string;
  name: string;
  isDefault: boolean;
  doctorName: string;
  qualifications: string;
  specialization: string;
  registrationNumber: string;
  council: string;
  clinicName: string;
  address: string;
  phone: string;
  email: string;
  headerText: string;
  footerText: string;
  /** Downscaled image data URLs. */
  logo?: string;
  signature?: string;
  stamp?: string;
}

export interface PrescriptionSnapshot {
  template: LetterheadTemplate;
  patient: { forName: string; consultationId: string };
  issuedAt: string;
  text: { prescription: string; advice: string; followUp: string };
  rx: RxContent;
  /** Patient's language plus the exact master records used, so later master edits change nothing. */
  language: Language;
  english: Language;
  instructions: Instruction[];
  medicines: Medicine[];
}
