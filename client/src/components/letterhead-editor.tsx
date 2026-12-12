"use client";

import { useRef, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { useAction, useUnsavedWarning } from "@/lib/hooks";
import { buildSnapshot, emptyRx } from "@/lib/rx/format";
import { defaultLetterhead, defaultTemplate } from "@/lib/rx/template";
import type { Hideable, Letterhead } from "@/lib/rx/types";
import type { Doctor } from "@/lib/types";
import { PrescriptionPreview } from "./rx-document";
import { Alert, Button, Card, Input, Select, Textarea } from "./ui";

const STEPS = ["Your Details", "Standard Text", "Preview"];
const PHONE = /^[0-9+()\-\s]{6,20}$/;

type ListKey = "qualifications" | "positions" | "fellowships" | "awards";

const SHOWABLE: [Hideable, string][] = [
  ["specialization", "Specialization"], ["qualifications", "Qualifications"], ["positions", "Positions"],
  ["fellowships", "Fellowships"], ["awards", "Awards"], ["email", "Email"], ["location", "Location"],
  ["phone1", "Contact number 1"], ["phone2", "Contact number 2"], ["signatureText", "Signature text"],
  ["logo", "MeraApnaDoc logo"], ["footerText", "Footer text"],
];

function validate(f: Letterhead) {
  return {
    name: f.name.trim().length >= 2 ? undefined : "Enter the name to print.",
    registrationNumber: f.registrationNumber.trim() ? undefined : "Enter your registration number.",
    email: !f.email.trim() || /^\S+@\S+\.\S+$/.test(f.email.trim()) ? undefined : "Enter a valid email address.",
    phone1: !f.phone1.trim() || PHONE.test(f.phone1.trim()) ? undefined : "Enter a valid phone number.",
    phone2: !f.phone2.trim() || PHONE.test(f.phone2.trim()) ? undefined : "Enter a valid phone number.",
  };
}

/** Entries print in the order shown here. */
function Entries({ label, values, onChange }: { label: string; values: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      {values.map((value, i) => (
        // Index keys are right here: rows are controlled and only ever appended or removed.
        <div key={i} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Input label={`${label} ${i + 1}`} maxLength={150} value={value} onChange={(e) => onChange(values.map((v, j) => (j === i ? e.target.value : v)))} />
          </div>
          <Button variant="ghost" aria-label={`Remove ${label.toLowerCase()} ${i + 1}`} onClick={() => onChange(values.filter((_, j) => j !== i))}>Remove</Button>
        </div>
      ))}
      <Button variant="secondary" disabled={values.length >= 10} onClick={() => onChange([...values, ""])}>+ Add {label.toLowerCase()}</Button>
    </fieldset>
  );
}

function Check({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean; onChange?: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange?.(e.target.checked)} /> {children}
    </label>
  );
}

export function LetterheadEditor({ doctor, stored, signature }: {
  doctor: Doctor; stored: { saved: Letterhead | null; published: Letterhead | null }; signature?: string;
}) {
  const base = stored.saved ?? stored.published ?? defaultLetterhead(doctor);
  const [form, setForm] = useState(base);
  const [step, setStep] = useState(0);
  const [shown, setShown] = useState(false);
  const [status, setStatus] = useState("");
  const action = useAction();
  const preview = useRef<HTMLDivElement>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(base);
  useUnsavedWarning(dirty);

  const errors = validate(form);
  const invalid = Object.values(errors).some(Boolean);
  const unpublished = JSON.stringify(form) !== JSON.stringify(stored.published);

  const patch = (p: Partial<Letterhead>) => {
    setForm((f) => ({ ...f, ...p }));
    setStatus("");
  };
  const field = (key: "name" | "specialization" | "registrationNumber" | "email" | "location" | "phone1" | "phone2" | "signatureText") => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => patch({ [key]: e.target.value }),
  });
  const list = (key: ListKey, label: string) => <Entries label={label} values={form[key]} onChange={(v) => patch({ [key]: v })} />;
  const err = (key: keyof typeof errors) => (shown ? errors[key] : undefined);

  const save = async (publish: boolean) => {
    setShown(true);
    if (invalid) {
      setStep(0);
      return;
    }
    // Store exactly what the server will keep, so the form is not left looking unsaved.
    const trimmed = (v: string[]) => v.map((x) => x.trim()).filter(Boolean);
    const clean: Letterhead = {
      ...form, name: form.name.trim(), specialization: form.specialization.trim(), registrationNumber: form.registrationNumber.trim(),
      email: form.email.trim(), location: form.location.trim(), phone1: form.phone1.trim(), phone2: form.phone2.trim(),
      signatureText: form.signatureText.trim(), advice: form.advice.trim(), investigations: form.investigations.trim(),
      followUp: form.followUp.trim(), footerText: form.footerText.trim(), qualifications: trimmed(form.qualifications),
      positions: trimmed(form.positions), fellowships: trimmed(form.fellowships), awards: trimmed(form.awards),
    };
    setForm(clean);
    if (await action.run(() => api.saveLetterhead(clean, publish))) {
      setStatus(publish ? "Published. New prescriptions use this letterhead." : "Saved. Publish to use it on new prescriptions.");
    }
  };

  // Sample patient and medicine, so placement can be judged before there is a real consultation.
  const snapshot = buildSnapshot({
    template: defaultTemplate(doctor, signature, form), languageCode: "en", issuedAt: new Date().toISOString(),
    patient: { forName: "Sample Patient", consultationId: "MAD-SAMPLE", age: 34, gender: "FEMALE", patientId: "PT-SAMPLE" },
    text: { prescription: "", advice: form.advice, followUp: form.followUp },
    rx: {
      ...emptyRx(), diagnosis: "Sample clinical impression", investigations: form.investigations,
      medicines: [{ key: "sample", medicineId: "med-demo-a", dose: "1", doseUnit: "tablet", frequency: "bd", duration: "5", durationUnit: "days", route: "oral", food: "after-food", instructions: [], remarks: "" }],
    },
  });

  return (
    <div className="@container">
      <div className="grid items-start gap-4 @4xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="min-w-0 space-y-3">
          <p className="text-sm text-muted">
            {!stored.published ? "Not published yet: new prescriptions print your profile details." : unpublished ? "You have changes that new prescriptions do not use yet." : "Published. New prescriptions use this letterhead."}
          </p>
          <nav aria-label="Letterhead steps" className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-surface p-1">
            {STEPS.map((title, i) => (
              <button key={title} type="button" aria-current={step === i ? "step" : undefined} onClick={() => setStep(i)}
                className={`min-h-11 rounded-lg px-2 text-sm font-semibold ${step === i ? "bg-teal text-on-teal" : "text-ink-2 hover:bg-surface-2"}`}>
                {i + 1}. {title}
              </button>
            ))}
          </nav>

          {step === 0 && (
            <Card title="Your details">
              <div className="space-y-4">
                <Input label="Name" required maxLength={100} {...field("name")} error={err("name")} />
                <Input label="Specialization" maxLength={100} {...field("specialization")} />
                {list("qualifications", "Qualification")}
                {list("positions", "Position")}
                {list("fellowships", "Fellowship")}
                {list("awards", "Award")}
                <Input label="Registration number" required maxLength={50} hint="Printed on every prescription. Keep it the number on your medical registration." {...field("registrationNumber")} error={err("registrationNumber")} />
                <Input label="Email" type="email" {...field("email")} error={err("email")} />
                <Input label="Location" maxLength={400} {...field("location")} />
                <Input label="Contact number 1" type="tel" {...field("phone1")} error={err("phone1")} />
                <Input label="Contact number 2" type="tel" {...field("phone2")} error={err("phone2")} />
                <Input label="Signature text" maxLength={100} hint="Printed in a signature-style font above your name." {...field("signatureText")} />
              </div>
            </Card>
          )}

          {step === 1 && (
            <Card title="Standard text">
              <p className="mb-3 text-sm text-muted">Copied into each new prescription, where you can change it for that patient.</p>
              <div className="space-y-4">
                <Textarea label="Advice" rows={4} maxLength={2000} value={form.advice} onChange={(e) => patch({ advice: e.target.value })} />
                <Textarea label="Investigations" rows={3} maxLength={2000} hint="One per line." value={form.investigations} onChange={(e) => patch({ investigations: e.target.value })} />
                <Input label="Follow-up" maxLength={200} value={form.followUp} onChange={(e) => patch({ followUp: e.target.value })} />
              </div>
            </Card>
          )}

          {step === 2 && (
            <Card title="Layout and visibility">
              <fieldset>
                <legend className="text-sm font-medium">Show on the prescription</legend>
                <div className="grid gap-x-4 min-[420px]:grid-cols-2">
                  <Check checked disabled>Name (always)</Check>
                  <Check checked disabled>Registration number (always)</Check>
                  {SHOWABLE.map(([key, label]) => (
                    <Check key={key} checked={!form.hidden.includes(key)}
                      onChange={(on) => patch({ hidden: on ? form.hidden.filter((h) => h !== key) : [...form.hidden, key] })}>{label}</Check>
                  ))}
                  <Check checked={form.dividers} onChange={(dividers) => patch({ dividers })}>Section dividers</Check>
                </div>
              </fieldset>
              <div className="mt-3 grid gap-3 min-[420px]:grid-cols-2">
                <Select label="Doctor details alignment" value={form.align} onChange={(e) => patch({ align: e.target.value === "center" ? "center" : e.target.value === "right" ? "right" : "left" })}>
                  <option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option>
                </Select>
                <Select label="Section spacing" value={form.spacing} onChange={(e) => patch({ spacing: e.target.value === "compact" ? "compact" : e.target.value === "relaxed" ? "relaxed" : "normal" })}>
                  <option value="compact">Compact</option><option value="normal">Normal</option><option value="relaxed">Relaxed</option>
                </Select>
                <Select label="Logo position" value={form.logoSide} onChange={(e) => patch({ logoSide: e.target.value === "left" ? "left" : "right" })}>
                  <option value="left">Left</option><option value="right">Right</option>
                </Select>
                <Select label="Logo size" value={form.logoSize} onChange={(e) => patch({ logoSize: e.target.value === "small" ? "small" : e.target.value === "large" ? "large" : "medium" })}>
                  <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option>
                </Select>
                <Select label="Signature placement" value={form.signatureAlign} onChange={(e) => patch({ signatureAlign: e.target.value === "left" ? "left" : e.target.value === "center" ? "center" : "right" })}>
                  <option value="right">Right</option><option value="center">Centre</option><option value="left">Left</option>
                </Select>
              </div>
              <div className="mt-3">
                <Textarea label="Footer text" rows={2} maxLength={300} value={form.footerText} onChange={(e) => patch({ footerText: e.target.value })} />
              </div>
              {!signature && <p className="mt-3 text-xs text-muted">No signature image on file. Upload one in your profile to send prescriptions.</p>}
            </Card>
          )}

          {shown && invalid && <Alert tone="error" title="Check the highlighted fields in Your Details." />}
          {action.error && <Alert tone="error" title={action.error} />}
          {status && <Alert tone="success" title={status} />}
          <div className="sticky bottom-[var(--bottom-nav,0px)] z-10 flex flex-wrap gap-2 card p-3 shadow-pop">
            <Button pending={action.pending} disabled={!unpublished} onClick={() => save(true)}>{stored.published ? "Update" : "Publish"}</Button>
            <Button variant="secondary" disabled={action.pending || !dirty} onClick={() => save(false)}>Save</Button>
            <Button variant="secondary" onClick={() => { setStep(2); preview.current?.scrollIntoView({ behavior: "smooth" }); }}>Preview</Button>
            <Button variant="ghost" disabled={action.pending || !dirty} onClick={() => { setForm(base); setShown(false); setStatus(""); }}>Reset</Button>
          </div>
        </div>

        <div ref={preview} className="min-w-0 scroll-mt-20 @4xl:sticky @4xl:top-4">
          <p className="mb-2 text-xs text-muted">A4 preview with a sample patient and medicine.</p>
          <PrescriptionPreview snapshot={snapshot} printable={false} />
        </div>
      </div>
    </div>
  );
}
