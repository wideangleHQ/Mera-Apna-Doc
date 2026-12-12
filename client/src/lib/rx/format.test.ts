import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSnapshot, describeEntry, emptyRx, findLanguage, formatDate, label, toDigits } from "./format.ts";
import { defaultLetterhead, defaultTemplate } from "./template.ts";

const en = findLanguage("en");
const or = findLanguage("or");
const entry = {
  key: "1", medicineId: "med-demo-a", dose: "1/2", doseUnit: "tablet", frequency: "bd", duration: "5",
  durationUnit: "days", route: "oral", food: "after-food", instructions: [], remarks: "Take with water",
};
const template = defaultTemplate({ name: "X", department: "", registrationNumber: "R1", registrationAuthority: "C" });
const snapshot = () =>
  buildSnapshot({
    template, patient: { forName: "Self", consultationId: "MAD-1" }, languageCode: "or", issuedAt: "2026-01-05T10:00:00Z",
    text: { prescription: "Rest 2 days", advice: "", followUp: "" }, rx: { ...emptyRx(), medicines: [entry] },
  });

test("digits and dates follow the language", () => {
  assert.equal(toDigits("10.5 mg", or), "୧୦.୫ mg");
  assert.equal(formatDate("2026-01-05T10:00:00Z", or), "୫ ଜାନୁଆରୀ ୨୦୨୬");
});

test("same entry resolves in both languages without changing values", () => {
  const s = snapshot();
  assert.match(describeEntry(entry, s, en).title, /Demo Medicine A · 100 mg · Tablet/);
  assert.match(describeEntry(entry, s, or).title, /ଡେମୋ ଔଷଧ A · ୧୦୦ mg · ବଟିକା/);
  assert.equal(s.rx.medicines[0].dose, "1/2");
  assert.equal(s.text.prescription, "Rest 2 days");
});

test("missing labels fall back to marked English", () => {
  assert.equal(label([{ code: "x", category: "advice", labels: { en: "Rest" } }], "x", or), "Rest (EN)");
});

test("a snapshot does not follow later template edits", () => {
  const s = snapshot();
  template.clinicName = "Changed";
  assert.equal(s.template.clinicName, "");
});

test("a letterhead keeps entry order, drops blank and hidden entries, and always prints name and registration", () => {
  const doctor = { name: "X", department: "Ortho", registrationNumber: "R1", registrationAuthority: "C", email: "x@y.in" };
  const t = defaultTemplate(doctor, undefined, {
    ...defaultLetterhead(doctor), qualifications: ["MS", " ", "MBBS"], awards: ["Gold"], hidden: ["awards", "email"],
  });
  assert.equal(t.qualifications, "MS, MBBS");
  assert.deepEqual(t.awards, []);
  assert.equal(t.email, "");
  assert.equal(t.doctorName, "Dr. X");
  assert.equal(t.registrationNumber, "R1");
});
