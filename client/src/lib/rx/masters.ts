// Local master data. No translation service is used anywhere.
// The Odia labels have NOT been clinically verified, and the medicines are fictional demo records.
import type { Instruction, InstructionCategory, Language, Medicine } from "./types.ts";

export const LANGUAGE_MASTER: Language[] = [
  {
    languageCode: "en", languageName: "English", nativeLanguageName: "English", digitMapping: "0123456789",
    formattingRules: {
      months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
      datePattern: "D MMM YYYY",
    },
  },
  {
    languageCode: "or", languageName: "Odia", nativeLanguageName: "ଓଡ଼ିଆ", digitMapping: "୦୧୨୩୪୫୬୭୮୯",
    formattingRules: {
      months: ["ଜାନୁଆରୀ", "ଫେବୃଆରୀ", "ମାର୍ଚ୍ଚ", "ଅପ୍ରେଲ", "ମଇ", "ଜୁନ", "ଜୁଲାଇ", "ଅଗଷ୍ଟ", "ସେପ୍ଟେମ୍ବର", "ଅକ୍ଟୋବର", "ନଭେମ୍ବର", "ଡିସେମ୍ବର"],
      datePattern: "D MMM YYYY",
    },
  },
];

const rows = (category: InstructionCategory, list: [code: string, en: string, or: string][]): Instruction[] =>
  list.map(([code, en, or]) => ({ code, category, labels: { en, or } }));

export const INSTRUCTION_MASTER: Instruction[] = [
  ...rows("frequency", [
    ["od", "Once daily", "ଦିନକୁ ଥରେ"], ["bd", "Twice daily", "ଦିନକୁ ଦୁଇଥର"], ["tds", "Three times daily", "ଦିନକୁ ତିନିଥର"],
    ["hs", "At bedtime", "ଶୋଇବା ସମୟରେ"], ["sos", "As required", "ଆବଶ୍ୟକ ଅନୁଯାୟୀ"],
  ]),
  ...rows("food", [["before-food", "Before food", "ଖାଇବା ପୂର୍ବରୁ"], ["after-food", "After food", "ଖାଇବା ପରେ"]]),
  ...rows("duration", [["days", "days", "ଦିନ"], ["weeks", "weeks", "ସପ୍ତାହ"], ["months", "months", "ମାସ"]]),
  ...rows("route", [
    ["oral", "By mouth", "ପାଟି ଦ୍ୱାରା"], ["topical", "On the skin", "ତ୍ୱଚା ଉପରେ"], ["inhaled", "Inhaled", "ଶ୍ୱାସ ଦ୍ୱାରା"],
    ["eye", "In the eye", "ଆଖିରେ"], ["ear", "In the ear", "କାନରେ"], ["nasal", "In the nose", "ନାକରେ"],
  ]),
  ...rows("form", [
    ["tablet", "Tablet", "ବଟିକା"], ["capsule", "Capsule", "କ୍ୟାପସୁଲ"], ["ml", "ml", "ମି.ଲି."], ["drop", "Drop", "ଟୋପା"],
    ["application", "Application", "ପ୍ରଲେପ"], ["puff", "Puff", "ପଫ୍"], ["syrup", "Syrup", "ସିରପ୍"], ["ointment", "Ointment", "ମଲମ"],
  ]),
  ...rows("advice", [
    ["fluids", "Drink plenty of fluids", "ପ୍ରଚୁର ତରଳ ପଦାର୍ଥ ପିଅନ୍ତୁ"],
    ["rest", "Take adequate rest", "ଯଥେଷ୍ଟ ବିଶ୍ରାମ ନିଅନ୍ତୁ"],
    ["full-course", "Complete the full course of medicine", "ଔଷଧର ପୂରା କୋର୍ସ ସମାପ୍ତ କରନ୍ତୁ"],
    ["return-if-worse", "Consult again if symptoms get worse", "ଲକ୍ଷଣ ବଢ଼ିଲେ ପୁଣି ଡାକ୍ତରଙ୍କ ପରାମର୍ଶ ନିଅନ୍ତୁ"],
  ]),
  ...rows("label", [
    ["title", "Prescription", "ପ୍ରେସକ୍ରିପସନ"], ["patient", "Patient", "ରୋଗୀ"], ["self", "Self", "ନିଜେ"],
    ["consultationId", "Consultation ID", "ପରାମର୍ଶ ସଂଖ୍ୟା"], ["date", "Date", "ତାରିଖ"], ["language", "Language", "ଭାଷା"],
    ["registration", "Registration no.", "ପଞ୍ଜୀକରଣ ସଂଖ୍ୟା"], ["diagnosis", "Diagnosis / clinical impression", "ରୋଗ ନିର୍ଣ୍ଣୟ"],
    ["medicines", "Medicines", "ଔଷଧ"], ["generic", "Generic", "ଜେନେରିକ"], ["dose", "Dose", "ମାତ୍ରା"],
    ["frequency", "How often", "କେତେଥର"], ["duration", "Duration", "ଅବଧି"], ["route", "Route", "ପ୍ରୟୋଗ ପ୍ରଣାଳୀ"],
    ["instructions", "Instructions", "ନିର୍ଦ୍ଦେଶ"], ["remarks", "Remarks", "ଟିପ୍ପଣୀ"], ["notes", "Prescription notes", "ପ୍ରେସକ୍ରିପସନ ଟିପ୍ପଣୀ"],
    ["investigations", "Tests recommended", "ପରାମର୍ଶିତ ପରୀକ୍ଷା"], ["advice", "Advice", "ପରାମର୍ଶ"], ["followUp", "Follow-up", "ପୁନଃ ସାକ୍ଷାତ"],
    ["signature", "Doctor's signature", "ଡାକ୍ତରଙ୍କ ସ୍ୱାକ୍ଷର"], ["inEnglish", "Written in English", "ଇଂରାଜୀରେ ଲିଖିତ"],
    ["page", "Page", "ପୃଷ୍ଠା"], ["phone", "Phone", "ଫୋନ"],
  ]),
];

const demo = (id: string, letter: string, formCode: string, value: string, unit: string): Medicine => ({
  id, formCode, strength: { value, unit },
  labels: {
    en: { name: `Demo Medicine ${letter}`, generic: `Demo generic ${letter}`, brand: `Demo brand ${letter}` },
    or: { name: `ଡେମୋ ଔଷଧ ${letter}`, generic: `ଡେମୋ ଜେନେରିକ ${letter}`, brand: `ଡେମୋ ବ୍ରାଣ୍ଡ ${letter}` },
  },
});

/** MOCK DATA ONLY. Fictional records for demonstrating the UI. */
export const MEDICINE_MASTER: Medicine[] = [
  demo("med-demo-a", "A", "tablet", "100", "mg"),
  demo("med-demo-b", "B", "capsule", "250", "mg"),
  demo("med-demo-c", "C", "syrup", "125", "mg/5 ml"),
  demo("med-demo-d", "D", "ointment", "1", "%"),
];

export const byCategory = (category: InstructionCategory) => INSTRUCTION_MASTER.filter((i) => i.category === category);
