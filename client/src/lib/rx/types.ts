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

export type Align = "left" | "center" | "right";
export type Hideable =
  | "specialization" | "qualifications" | "positions" | "fellowships" | "awards" | "email" | "location" | "phone1" | "phone2"
  | "signatureText" | "logo" | "footerText";

/** The doctor's saved letterhead. Same shape as the server's LetterheadDto. */
export interface Letterhead {
  name: string;
  specialization: string;
  qualifications: string[];
  positions: string[];
  fellowships: string[];
  awards: string[];
  registrationNumber: string;
  email: string;
  location: string;
  phone1: string;
  phone2: string;
  signatureText: string;
  /** Default consultation text; copied into a new prescription, never linked to it. */
  advice: string;
  investigations: string;
  followUp: string;
  hidden: Hideable[];
  align: Align;
  spacing: "compact" | "normal" | "relaxed";
  dividers: boolean;
  logoSide: "left" | "right";
  logoSize: "small" | "medium" | "large";
  signatureAlign: Align;
  footerText: string;
}

/** What a snapshot prints. Optional fields are absent from snapshots frozen before they existed. */
export interface LetterheadTemplate {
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
  positions?: string[];
  fellowships?: string[];
  awards?: string[];
  phone2?: string;
  signatureText?: string;
  align?: Align;
  spacing?: Letterhead["spacing"];
  dividers?: boolean;
  logoSide?: Letterhead["logoSide"];
  logoSize?: Letterhead["logoSize"];
  signatureAlign?: Align;
  logo?: string;
  signature?: string;
  stamp?: string;
}

export interface PrescriptionSnapshot {
  template: LetterheadTemplate;
  patient: { forName: string; consultationId: string; age?: number | null; gender?: string | null; patientId?: string; consultationDate?: string };
  issuedAt: string;
  text: { prescription: string; advice: string; followUp: string };
  rx: RxContent;
  /** Patient's language plus the exact master records used, so later master edits change nothing. */
  language: Language;
  english: Language;
  instructions: Instruction[];
  medicines: Medicine[];
}
