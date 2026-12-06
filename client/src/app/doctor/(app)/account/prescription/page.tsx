"use client";

import { useState } from "react";
import { QueryView } from "@/components/interactive";
import { PrescriptionPreview } from "@/components/rx-document";
import { Alert, BackLink, Button, Card, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useQuery, useUnsavedWarning } from "@/lib/hooks";
import { buildSnapshot, emptyRx } from "@/lib/rx/format";
import { LOCKED_SECTIONS, REQUIRED_FIELDS, SECTION_LABEL, defaultLayout, defaultTemplate } from "@/lib/rx/template";
import type { LetterheadTemplate, PatientField } from "@/lib/rx/types";
import type { Doctor } from "@/lib/types";

const PATIENT_FIELD: Record<PatientField, string> = {
  forName: "Patient", consultationId: "Consultation ID", date: "Date", language: "Patient language",
};

export default function LetterheadPage() {
  const query = useQuery("letterheads", async () => ({ doctor: await api.getDoctor(), templates: await api.listTemplates() }));
  return (
    <>
      <BackLink href="/doctor/account">Account</BackLink>
      <PageHeader title="Your prescription" description="Letterheads used on the prescriptions you send. Editing one never changes a prescription already sent." />
      <QueryView query={query}>{(d) => <Manager doctor={d.doctor} templates={d.templates} />}</QueryView>
    </>
  );
}

function Manager({ doctor, templates }: { doctor: Doctor; templates: LetterheadTemplate[] }) {
  const action = useAction();
  const initial = templates.find((t) => t.isDefault) ?? defaultTemplate(doctor);
  const [form, setForm] = useState<LetterheadTemplate>(initial);
  const [dirty, setDirty] = useState(false);
  const [tried, setTried] = useState(false);
  const [status, setStatus] = useState("");
  useUnsavedWarning(dirty);

  const saved = templates.find((t) => t.id === form.id);
  const isDefault = !!saved?.isDefault;

  const open = (t: LetterheadTemplate, changed = false) => {
    setForm(structuredClone(t));
    setDirty(changed);
    setTried(false);
    setStatus("");
  };
  const set = (patch: Partial<LetterheadTemplate>) => {
    setForm((f) => ({ ...f, ...patch }));
    setDirty(true);
    setStatus("");
  };

  const text = (key: "name" | "doctorName" | "qualifications" | "specialization" | "registrationNumber" | "council" | "clinicName" | "phone" | "email" | "address" | "headerText" | "footerText") => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }),
    error: tried && (REQUIRED_FIELDS as readonly string[]).includes(key) && !form[key].trim() ? "Required." : undefined,
  });

  async function save() {
    setTried(true);
    if (REQUIRED_FIELDS.some((k) => !form[k].trim())) {
      setStatus("Fill in the required professional details.");
      return;
    }
    await action.run(async () => {
      const id = await api.saveTemplate(form);
      setForm((f) => ({ ...f, id }));
      setDirty(false);
      setStatus("Letterhead saved.");
    });
  }

  const move = (index: number, by: number) => {
    const sections = [...form.sections];
    [sections[index], sections[index + by]] = [sections[index + by], sections[index]];
    set({ sections });
  };

  const profileDiffers =
    form.registrationNumber !== doctor.registrationNumber || form.council !== doctor.registrationAuthority;

  // Placeholders only: the preview never shows made-up clinical values.
  const sample = buildSnapshot({
    template: form, languageCode: "or", issuedAt: new Date().toISOString(),
    patient: { forName: "[Patient name]", consultationId: "MAD-XXXXX" },
    text: { prescription: "[Prescription notes appear here]", advice: "[Advice]", followUp: "[Follow-up]" },
    rx: { ...emptyRx(form.id), diagnosis: "[Diagnosis]", investigations: "[Tests recommended]" },
  });

  const group = "rounded-2xl border border-line bg-surface p-4 [&>summary]:cursor-pointer [&>summary]:font-semibold [&>div]:mt-4 [&>div]:space-y-3";

  return (
    <>
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <Select label="Letterhead" value={form.id} disabled={dirty}
              hint={dirty ? "Save or discard your changes to switch." : undefined}
              onChange={(e) => open(templates.find((t) => t.id === e.target.value) ?? defaultTemplate(doctor))}>
              {!form.id && <option value="">{form.name} (not saved)</option>}
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isDefault ? " (default)" : ""}</option>)}
            </Select>
          </div>
          <Button variant="secondary" disabled={dirty} onClick={() => open({ ...defaultTemplate(doctor), name: `Letterhead ${templates.length + 1}` }, true)}>New</Button>
          <Button variant="secondary" disabled={!form.id || dirty} onClick={() => open({ ...form, id: "", isDefault: false, name: `${form.name} copy` }, true)}>Duplicate</Button>
          <Button variant="secondary" disabled={!form.id || isDefault || action.pending}
            onClick={() => action.run(() => api.setDefaultTemplate(form.id))}>
            {isDefault ? "Default" : "Make default"}
          </Button>
          <Button variant="danger" disabled={!form.id || isDefault || action.pending}
            onClick={() => window.confirm(`Delete “${form.name}”? Sent prescriptions keep their own copy.`) &&
              action.run(async () => {
                await api.deleteTemplate(form.id);
                open(templates.find((t) => t.isDefault) ?? defaultTemplate(doctor));
              })}>
            Delete
          </Button>
        </div>
      </Card>

      <div className="grid items-start gap-5 @4xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          <details open className={group}>
            <summary>Required professional details</summary>
            <div>
              <p className="text-xs text-muted">These always appear on the prescription and cannot be hidden.</p>
              <Input label="Letterhead name" hint="Only you see this." {...text("name")} />
              <Input label="Doctor name and title" {...text("doctorName")} />
              <Input label="Qualifications" {...text("qualifications")} />
              <Input label="Medical registration number" {...text("registrationNumber")} />
              <Input label="Medical council" {...text("council")} />
              {profileDiffers && (
                <Alert tone="warning">The registration details differ from your account. Print only your registered details.</Alert>
              )}
            </div>
          </details>
          <details className={group}>
            <summary>Clinic and contact</summary>
            <div>
              <Input label="Specialization" optional {...text("specialization")} />
              <Input label="Clinic or hospital name" optional {...text("clinicName")} />
              <Textarea label="Address" optional rows={3} {...text("address")} />
              <Input label="Phone" optional type="tel" {...text("phone")} />
              <Input label="Email" optional type="email" {...text("email")} />
              <Textarea label="Header text" optional rows={2} {...text("headerText")} />
              <Textarea label="Footer text" optional rows={2} {...text("footerText")} />
            </div>
          </details>
          <details className={group}>
            <summary>Logo, signature and stamp</summary>
            <div>
              {(["logo", "signature", "stamp"] as const).map((key) => (
                <ImageField key={key} label={key[0].toUpperCase() + key.slice(1)} value={form[key]} onChange={(v) => set({ [key]: v })} />
              ))}
              <p className="text-xs text-muted">Stored only in this browser until the backend is connected.</p>
            </div>
          </details>
          <details className={group}>
            <summary>Typography and layout</summary>
            <div>
              <Select label="Accent colour" value={form.accent} onChange={(e) => set({ accent: e.target.value as LetterheadTemplate["accent"] })}>
                <option value="teal">Teal</option><option value="burgundy">Burgundy</option><option value="black">Black</option>
              </Select>
              <Select label="Font" value={form.font} onChange={(e) => set({ font: e.target.value as LetterheadTemplate["font"] })}>
                <option value="sans">Manrope</option><option value="serif">Serif</option>
              </Select>
              <Select label="Text size" value={form.fontSize} onChange={(e) => set({ fontSize: Number(e.target.value) })}>
                {[10, 11, 12, 13].map((n) => <option key={n} value={n}>{n} pt</option>)}
              </Select>
              <Select label="Header alignment" value={form.align} onChange={(e) => set({ align: e.target.value as LetterheadTemplate["align"] })}>
                <option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option>
              </Select>
              <Select label="Spacing" value={form.spacing} onChange={(e) => set({ spacing: e.target.value as LetterheadTemplate["spacing"] })}>
                <option value="compact">Compact</option><option value="normal">Normal</option><option value="relaxed">Relaxed</option>
              </Select>
              <Select label="Page margin" value={form.marginMm} onChange={(e) => set({ marginMm: Number(e.target.value) })}>
                {[10, 15, 20, 25].map((n) => <option key={n} value={n}>{n} mm</option>)}
              </Select>
            </div>
          </details>
          <details className={group}>
            <summary>Sections and patient information</summary>
            <div>
              <ol className="divide-y divide-line">
                {form.sections.map((s, i) => {
                  const locked = LOCKED_SECTIONS.includes(s.id);
                  return (
                    <li key={s.id} className="flex items-center gap-2 py-1">
                      <label className="flex min-h-11 flex-1 items-center gap-2 text-sm">
                        <input type="checkbox" checked={s.visible} disabled={locked}
                          onChange={(e) => set({ sections: form.sections.map((x) => (x.id === s.id ? { ...x, visible: e.target.checked } : x)) })} />
                        <span>{SECTION_LABEL[s.id]}{locked && <span className="text-muted"> (always shown)</span>}</span>
                      </label>
                      <Button variant="ghost" aria-label={`Move ${SECTION_LABEL[s.id]} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</Button>
                      <Button variant="ghost" aria-label={`Move ${SECTION_LABEL[s.id]} down`} disabled={i === form.sections.length - 1} onClick={() => move(i, 1)}>↓</Button>
                    </li>
                  );
                })}
              </ol>
              <fieldset>
                <legend className="mb-1 text-sm font-medium">Patient and consultation information</legend>
                {(Object.keys(PATIENT_FIELD) as PatientField[]).map((key) => (
                  <label key={key} className="flex min-h-10 items-center gap-2 text-sm">
                    <input type="checkbox" checked={form.patientFields[key]} disabled={key === "forName" || key === "date"}
                      onChange={(e) => set({ patientFields: { ...form.patientFields, [key]: e.target.checked } })} />
                    {PATIENT_FIELD[key]}
                  </label>
                ))}
              </fieldset>
            </div>
          </details>

          {action.error && <Alert tone="error" title={action.error} />}
          {status && <Alert tone={dirty ? "error" : "success"} title={status} />}
          <div className="flex flex-wrap gap-2">
            <Button pending={action.pending} onClick={save}>Save letterhead</Button>
            <Button variant="secondary" disabled={!dirty} onClick={() => open(saved ?? templates.find((t) => t.isDefault) ?? defaultTemplate(doctor))}>Discard changes</Button>
            <Button variant="ghost" onClick={() => set(defaultLayout())}>Restore default layout</Button>
          </div>
        </div>
        <div className="min-w-0 @4xl:sticky @4xl:top-4">
          <h2 className="mb-2 text-base font-semibold">Live A4 preview</h2>
          <PrescriptionPreview snapshot={sample} printable={false} />
        </div>
      </div>
    </>
  );
}

/** Downscales in the browser so local storage stays small. */
function ImageField({ label, value, onChange }: { label: string; value?: string; onChange: (v: string | undefined) => void }) {
  const [error, setError] = useState("");
  return (
    <div className="space-y-2">
      <Input label={label} optional type="file" accept="image/png,image/jpeg,image/webp" error={error || undefined}
        onChange={async (e) => {
          const input = e.target;
          const file = input.files?.[0];
          if (!file) return;
          try {
            const image = await createImageBitmap(file);
            const scale = Math.min(1, 480 / Math.max(image.width, image.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(image.width * scale);
            canvas.height = Math.round(image.height * scale);
            canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
            onChange(canvas.toDataURL("image/png"));
            setError("");
          } catch {
            setError("That image could not be read.");
          }
          input.value = "";
        }} />
      {value && (
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={value} alt={`${label} preview`} className="max-h-16 max-w-40 rounded border border-line bg-white p-1" />
          <Button variant="ghost" onClick={() => onChange(undefined)}>Remove {label.toLowerCase()}</Button>
        </div>
      )}
    </div>
  );
}
