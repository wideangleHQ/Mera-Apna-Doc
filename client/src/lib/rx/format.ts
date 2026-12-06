// Pure local formatting. Only structured master records are translated; free text is never touched.
import { INSTRUCTION_MASTER, LANGUAGE_MASTER, MEDICINE_MASTER } from "./masters.ts";
import type {
  Instruction, Language, LetterheadTemplate, Medicine, MedicineEntry, PrescriptionSnapshot, RxContent,
} from "./types.ts";

export const findLanguage = (code: string) => LANGUAGE_MASTER.find((l) => l.languageCode === code) ?? LANGUAGE_MASTER[0];

export const toDigits = (value: string, language: Language) => value.replace(/[0-9]/g, (d) => language.digitMapping[+d]);

export const formatNumber = (n: number, language: Language) => toDigits(String(n), language);

export function formatDate(iso: string, language: Language) {
  const d = new Date(iso);
  const { months, datePattern } = language.formattingRules;
  return datePattern
    .replace("D", formatNumber(d.getDate(), language))
    .replace("MMM", months[d.getMonth()])
    .replace("YYYY", formatNumber(d.getFullYear(), language));
}

/** Falls back to English, marked as such, when a record has no label in the language. */
export function label(instructions: Instruction[], code: string, language: Language) {
  const record = instructions.find((i) => i.code === code);
  if (!record) return code;
  return record.labels[language.languageCode] ?? `${record.labels.en} (EN)`;
}

export function medicineLabels(medicine: Medicine, language: Language) {
  const own = medicine.labels[language.languageCode];
  const text = own ?? medicine.labels.en;
  return { ...text, name: own ? text.name : `${text.name} (EN)` };
}

export function describeEntry(entry: MedicineEntry, s: Pick<PrescriptionSnapshot, "instructions" | "medicines">, language: Language) {
  const medicine = s.medicines.find((m) => m.id === entry.medicineId);
  const t = (code: string) => label(s.instructions, code, language);
  const unit = (v: string) => (v === "ml" ? t("ml") : v.replace("ml", t("ml")));
  const names = medicine ? medicineLabels(medicine, language) : { name: entry.medicineId, generic: "", brand: "" };
  return {
    ...names,
    title: medicine
      ? `${names.name} · ${toDigits(medicine.strength.value, language)} ${unit(medicine.strength.unit)} · ${t(medicine.formCode)}`
      : names.name,
    facts: (
      [
        ["dose", entry.dose && `${toDigits(entry.dose, language)} ${t(entry.doseUnit)}`],
        ["frequency", entry.frequency && t(entry.frequency)],
        ["duration", entry.duration && `${toDigits(entry.duration, language)} ${t(entry.durationUnit)}`],
        ["route", entry.route && t(entry.route)],
      ] as const
    ).flatMap(([key, value]) => (value ? [[t(key), value] as const] : [])),
    instructions: [entry.food, ...entry.instructions].filter(Boolean).map(t),
  };
}

export const emptyRx = (templateId = ""): RxContent => ({
  templateId, diagnosis: "", medicines: [], investigations: "", adviceCodes: [],
});

export function buildSnapshot(input: {
  template: LetterheadTemplate;
  patient: PrescriptionSnapshot["patient"];
  languageCode: string;
  issuedAt: string;
  text: PrescriptionSnapshot["text"];
  rx: RxContent;
}): PrescriptionSnapshot {
  const { languageCode, ...rest } = input;
  const used = new Set(input.rx.medicines.map((m) => m.medicineId));
  return structuredClone({
    ...rest,
    language: findLanguage(languageCode),
    english: findLanguage("en"),
    instructions: INSTRUCTION_MASTER,
    medicines: MEDICINE_MASTER.filter((m) => used.has(m.id)),
  });
}
