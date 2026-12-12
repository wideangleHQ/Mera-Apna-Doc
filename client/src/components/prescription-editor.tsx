"use client";

import { useRef, useState } from "react";
import { api, signatureDataUrl, usingBackend } from "@/lib/api";
import { useAction, useDraft, useQuery, useUnsavedWarning } from "@/lib/hooks";
import { buildSnapshot, emptyRx } from "@/lib/rx/format";
import { MEDICINE_MASTER, byCategory } from "@/lib/rx/masters";
import { defaultTemplate, patientRef, prescriptionName } from "@/lib/rx/template";
import type { InstructionCategory, Letterhead, MedicineEntry, RxContent } from "@/lib/rx/types";
import type { ConsultationView, Doctor } from "@/lib/types";
import { date } from "@/lib/rules";
import { QueryView } from "./interactive";
import { PrescriptionPreview } from "./rx-document";
import { Alert, Button, Card, Input, Select, Textarea } from "./ui";

const DOSE_UNITS = ["tablet", "capsule", "ml", "drop", "application", "puff"];
const AMOUNT = /^\d+([./-]\d+)?$/;
const FOLLOW_UP = ["After 1 week", "After 2 weeks", "After 1 month", "After 3 months"];
const followMode = (v: string) => (!v.trim() ? "none" : FOLLOW_UP.includes(v) ? v : v.startsWith("On ") ? "custom" : "other");

export function PrescriptionEditor({ c }: { c: ConsultationView }) {
  const query = useQuery("rx-setup", async () => {
    const doctor = await api.getDoctor();
    const letterhead = (await api.getLetterhead()).published;
    return { doctor, letterhead, signature: await signatureDataUrl(doctor) };
  });
  return <QueryView query={query}>{(d) => <Editor c={c} {...d} />}</QueryView>;
}

const options = (category: InstructionCategory, empty: string) => [
  <option key="" value="">{empty}</option>,
  ...byCategory(category).map((i) => <option key={i.code} value={i.code}>{i.labels.en}</option>),
];

function newEntry(medicineId: string): MedicineEntry {
  const form = MEDICINE_MASTER.find((m) => m.id === medicineId)?.formCode ?? "";
  // Nothing clinical is pre-filled; only the unit follows the dosage form.
  return {
    key: crypto.randomUUID(), medicineId, dose: "",
    doseUnit: DOSE_UNITS.includes(form) ? form : form === "syrup" ? "ml" : "application",
    frequency: "", duration: "", durationUnit: "days", route: "", food: "", instructions: [], remarks: "",
  };
}

function problem(m: MedicineEntry) {
  if (!AMOUNT.test(m.dose)) return "Enter the dose as a number, such as 1 or 1/2.";
  if (!m.frequency) return "Choose how often.";
  if (m.duration && !/^\d+$/.test(m.duration)) return "Duration must be a whole number.";
  return "";
}

function Checks({ category, selected, onChange }: { category: InstructionCategory; selected: string[]; onChange: (codes: string[]) => void }) {
  return (
    <div className="grid gap-x-4 @lg:grid-cols-2">
      {byCategory(category).map((i) => (
        <label key={i.code} className="flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" checked={selected.includes(i.code)}
            onChange={(e) => onChange(e.target.checked ? [...selected, i.code] : selected.filter((x) => x !== i.code))} />
          {i.labels.en}
        </label>
      ))}
    </div>
  );
}

function Editor({ c, doctor, letterhead, signature }: {
  c: ConsultationView; doctor: Doctor; letterhead: Letterhead | null; signature?: string;
}) {
  const action = useAction();
  const last = c.versions.at(-1);
  const from = c.draft ?? last;
  const [form, set, clear] = useDraft(`rx2-${c.id}`, {
    prescription: from?.prescription ?? "",
    // A new prescription starts from the doctor's standard text; a saved one keeps its own.
    advice: from ? from.advice : (letterhead?.advice ?? ""),
    followUp: from ? from.followUp : (letterhead?.followUp ?? ""),
    rx: from?.rx ?? { ...emptyRx(), investigations: from ? "" : (letterhead?.investigations ?? "") },
  });
  const [status, setStatus] = useState("");
  const [dirty, setDirty] = useState(false);
  const [tried, setTried] = useState(false);
  const [preview, setPreview] = useState(false);
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState(() => followMode(form.followUp));
  const [customDate, setCustomDate] = useState("");
  const confirm = useRef<HTMLDialogElement>(null);
  useUnsavedWarning(dirty);

  const rx: RxContent = form.rx;
  const template = defaultTemplate(doctor, signature, letterhead);
  const content = { ...form, rx };

  const change = (patch: Partial<typeof form>) => {
    set(patch);
    setDirty(true);
    setStatus("");
  };
  const changeRx = (patch: Partial<RxContent>) => change({ rx: { ...rx, ...patch } });
  const changeEntry = (key: string, patch: Partial<MedicineEntry>) =>
    changeRx({ medicines: rx.medicines.map((m) => (m.key === key ? { ...m, ...patch } : m)) });
  const move = (index: number, by: number) => {
    const medicines = [...rx.medicines];
    [medicines[index], medicines[index + by]] = [medicines[index + by], medicines[index]];
    changeRx({ medicines });
  };

  const persist = async (save: () => Promise<void>, done: string) => {
    if (!(await action.run(save))) return;
    clear();
    setDirty(false);
    setStatus(done);
  };

  const term = search.trim().toLowerCase();
  const matches = term
    ? MEDICINE_MASTER.filter((m) => Object.values(m.labels.en).some((v) => v.toLowerCase().includes(term)))
    : [];
  const empty = !rx.medicines.length && !form.prescription.trim();
  const invalid = rx.medicines.some(problem);
  // Backend rule (PRESCRIPTION_REQUIRES_NMC_VERIFIED / _SIGNATURE): issuing needs both. Drafts are always allowed.
  const blockers = usingBackend ? [
    doctor.nmc !== "VERIFIED" && "your NMC registration is verified",
    !doctor.signatureName && "you upload your signature in your profile",
  ].filter(Boolean) as string[] : [];

  return (
    <Card title={last ? "Revise prescription" : "Prescription"}>
      <div className="@container space-y-4">
        <p className="text-sm text-muted">Write in English. The patient receives English and their saved language.</p>
        {usingBackend && (
          <p className="text-sm text-muted">
            The server creates the PDF the patient receives, with your registered details. The letterhead below is used for the preview.
          </p>
        )}
        {blockers.length > 0 && (
          <Alert tone="warning" title="You can save drafts, but not send yet">
            Prescriptions can be sent once {blockers.join(" and ")}.
          </Alert>
        )}
        
        <Textarea label="Diagnosis / clinical impression" optional rows={2} value={rx.diagnosis}
          onChange={(e) => changeRx({ diagnosis: e.target.value })} />

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">Medicines</h3>
            <Button variant="secondary" onClick={() => document.getElementById("medicine-search")?.focus()}>+ Add Medication</Button>
          </div>
          <Alert tone="warning">The medicine list holds fictional demo records only.</Alert>
          <Input id="medicine-search" label="Search medicines" type="search" hint="By name, generic or brand. Try “demo”." value={search}
            onChange={(e) => setSearch(e.target.value)} />
          {term && (
            <ul className="divide-y divide-line rounded-xl border border-line">
              {matches.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <span className="min-w-0">
                    <b>{m.labels.en.name}</b> · {m.strength.value} {m.strength.unit}
                    <span className="block text-muted">{m.labels.en.generic} · {m.labels.en.brand}</span>
                  </span>
                  <Button variant="secondary" aria-label={`Add ${m.labels.en.name}`} onClick={() => {
                    changeRx({ medicines: [...rx.medicines, newEntry(m.id)] });
                    setSearch("");
                  }}>Add</Button>
                </li>
              ))}
              {!matches.length && <li className="p-3 text-sm text-muted">No medicine matches. Use the prescription notes below.</li>}
            </ul>
          )}

          <ol className="space-y-3">
            {rx.medicines.map((m, i) => {
              const record = MEDICINE_MASTER.find((x) => x.id === m.medicineId);
              const name = record?.labels.en.name ?? m.medicineId;
              const edit = (key: keyof MedicineEntry) => ({
                value: m[key] as string,
                onChange: (e: { target: { value: string } }) => changeEntry(m.key, { [key]: e.target.value }),
              });
              return (
                <li key={m.key} className="space-y-3 rounded-xl border border-line p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="min-w-0 text-sm">
                      <b>{i + 1}. {name}</b>
                      {record && (
                        <span className="block text-muted">
                          {record.labels.en.generic} · {record.labels.en.brand} · {record.strength.value} {record.strength.unit} ·{" "}
                          {byCategory("form").find((f) => f.code === record.formCode)?.labels.en}
                        </span>
                      )}
                    </p>
                    <div className="flex">
                      <Button variant="ghost" aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</Button>
                      <Button variant="ghost" aria-label={`Move ${name} down`} disabled={i === rx.medicines.length - 1} onClick={() => move(i, 1)}>↓</Button>
                      <Button variant="ghost" aria-label={`Remove ${name}`} onClick={() => { if (window.confirm(`Remove ${name} from this prescription?`)) changeRx({ medicines: rx.medicines.filter((x) => x.key !== m.key) }); }}>Remove</Button>
                    </div>
                  </div>
                  <details open>
                  <summary className="mb-3 cursor-pointer text-sm font-semibold">
                    {[m.dose && `${m.dose} ${byCategory("form").find((f) => f.code === m.doseUnit)?.labels.en ?? ""}`.trim(),
                      m.frequency && byCategory("frequency").find((f) => f.code === m.frequency)?.labels.en,
                      m.duration && `${m.duration} ${byCategory("duration").find((d) => d.code === m.durationUnit)?.labels.en ?? ""}`.trim(),
                    ].filter(Boolean).join(" · ") || "Dose, frequency and duration"}
                  </summary>
                  <div className="grid gap-3 @md:grid-cols-2 @2xl:grid-cols-4">
                    <Input label="Dose" inputMode="decimal" {...edit("dose")} />
                    <Select label="Dose unit" {...edit("doseUnit")}>
                      {byCategory("form").filter((f) => DOSE_UNITS.includes(f.code)).map((f) => <option key={f.code} value={f.code}>{f.labels.en}</option>)}
                    </Select>
                    <Select label="Frequency" {...edit("frequency")}>{options("frequency", "Choose")}</Select>
                    <Select label="Food" {...edit("food")}>{options("food", "Not specified")}</Select>
                    <Input label="Duration" inputMode="numeric" {...edit("duration")} />
                    <Select label="Duration unit" {...edit("durationUnit")}>
                      {byCategory("duration").map((d) => <option key={d.code} value={d.code}>{d.labels.en}</option>)}
                    </Select>
                    <Select label="Route" {...edit("route")}>{options("route", "Not specified")}</Select>
                  </div>
                  <details className="mt-3">
                    <summary className="cursor-pointer text-sm font-semibold">Additional instructions and remarks</summary>
                    <div className="mt-2 space-y-2">
                      <Checks category="advice" selected={m.instructions} onChange={(instructions) => changeEntry(m.key, { instructions })} />
                      <Textarea label="Remarks" optional rows={2} hint="Not translated: the patient sees your English text." {...edit("remarks")} />
                    </div>
                  </details>
                  </details>
                  {tried && problem(m) && <p role="alert" className="text-sm text-error">{problem(m)}</p>}
                </li>
              );
            })}
          </ol>
        </div>

        <Textarea label="Prescription notes" optional rows={3} hint="Free text stays in English." value={form.prescription}
          onChange={(e) => change({ prescription: e.target.value })} />
        <Textarea label="Investigations / tests recommended" optional rows={2} value={rx.investigations}
          hint="Printed on the prescription. To ask for uploaded results, use Request tests."
          onChange={(e) => changeRx({ investigations: e.target.value })} />
        <fieldset>
          <legend className="text-sm font-medium">Common advice (shown in the patient’s language)</legend>
          <Checks category="advice" selected={rx.adviceCodes} onChange={(adviceCodes) => changeRx({ adviceCodes })} />
        </fieldset>
        <Textarea label="Advice" optional rows={3} value={form.advice} onChange={(e) => change({ advice: e.target.value })} />
        <div className="grid gap-3 @md:grid-cols-2">
          <Select label="Follow-up" optional value={mode} onChange={(e) => {
            const v = e.target.value;
            setMode(v);
            if (v === "none") change({ followUp: "" });
            else if (FOLLOW_UP.includes(v)) change({ followUp: v });
            else if (v === "custom") change({ followUp: customDate ? `On ${date(customDate)}` : "" });
          }}>
            <option value="none">None</option>
            {FOLLOW_UP.map((o) => <option key={o} value={o}>{o.replace("After ", "")}</option>)}
            <option value="custom">Custom date</option>
            {mode === "other" && <option value="other">As written: {form.followUp}</option>}
          </Select>
          {mode === "custom" && (
            <Input label="Follow-up date" type="date" min={new Date().toISOString().slice(0, 10)} value={customDate}
              onChange={(e) => { setCustomDate(e.target.value); change({ followUp: e.target.value ? `On ${date(e.target.value)}` : "" }); }} />
          )}
        </div>

        {action.error && <Alert tone="error" title={action.error} />}
        {tried && invalid && <Alert tone="error" title="Complete the highlighted medicines before sending." />}
        {status && <Alert tone="success" title={status} />}
        <div className="sticky bottom-[var(--bottom-nav,0px)] -mx-1 flex flex-wrap gap-2 border-t border-line bg-surface px-1 py-3">
          <Button pending={action.pending} disabled={empty || blockers.length > 0} onClick={() => {
            setTried(true);
            if (!invalid) {
              setPreview(true);
              confirm.current?.showModal();
            }
          }}>
            Submit &amp; Share Prescription
          </Button>
          <Button variant="secondary" disabled={action.pending}
            onClick={() => persist(() => api.savePrescriptionDraft(c.id, content), "Draft saved.")}>
            Save Draft
          </Button>
          <Button variant="ghost" aria-expanded={preview} onClick={() => setPreview(!preview)}>
            {preview ? "Edit" : "Preview"}
          </Button>
        </div>
        <dialog ref={confirm} aria-labelledby="confirm-title"
          className="m-auto w-[min(92vw,28rem)] card p-5 text-ink backdrop:bg-black/40">
          <h3 id="confirm-title" className="text-lg font-semibold">Submit this prescription?</h3>
          <p className="mt-2 text-sm text-ink-2">
            Submitting finalises it. The patient receives the prescription in English and their saved language, and it is
            saved to the consultation&apos;s prescription history. The issued copy never changes.
          </p>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" disabled={action.pending} onClick={() => confirm.current?.close()}>Back to Edit</Button>
            <Button pending={action.pending} onClick={async () => {
              await persist(() => api.sendPrescription(c.id, content), "Prescription sent to the patient.");
              confirm.current?.close();
            }}>Submit &amp; Send</Button>
          </div>
        </dialog>
        {preview && (
          <PrescriptionPreview snapshot={buildSnapshot({
            template, languageCode: c.patientLanguage, issuedAt: new Date().toISOString(),
            patient: {
              forName: prescriptionName(c), consultationId: c.publicId ?? "", age: c.patientInfo?.age, gender: c.patientInfo?.gender,
              patientId: patientRef(c.patientId), consultationDate: c.createdAt,
            },
            text: { prescription: form.prescription, advice: form.advice, followUp: form.followUp }, rx: content.rx,
          })} />
        )}
      </div>
    </Card>
  );
}
