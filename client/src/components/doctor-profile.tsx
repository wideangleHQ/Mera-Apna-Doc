"use client";

import Image from "next/image";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Modal } from "@/components/interactive";
import { Alert, Badge, Button, Card, Details, Input, Select, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useQuery, useUnsavedWarning } from "@/lib/hooks";
import { CLINIC_OR_PERSONAL, IMAGE_ACCEPT, LANGUAGES, doctorName, hasClinicOrPersonal, upiProblem } from "@/lib/rules";
import type { Doctor, DoctorFileKind, ProfileUpdate } from "@/lib/types";

const blank = (d: Doctor): ProfileUpdate => ({
  department: d.department, email: d.email, dateOfBirth: d.dateOfBirth ?? "", gender: d.gender ?? "",
  qualifications: d.qualifications ?? "", clinicName: d.clinicName ?? "", clinicAddress: d.clinicAddress ?? "", clinicPhone: d.clinicPhone ?? "",
  additionalLanguage: d.additionalLanguage ?? "",
});

const today = () => new Date().toISOString().slice(0, 10);

type Errors = Partial<Record<keyof ProfileUpdate | "either", string>>;

function validate(f: ProfileUpdate): Errors {
  const e: Errors = {};
  if (f.department.trim().length < 2) e.department = "Enter your department or specialization.";
  if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = "Enter a valid email address.";
  if (f.dateOfBirth && (f.dateOfBirth > today() || f.dateOfBirth < "1900-01-01")) e.dateOfBirth = "Enter a valid date of birth.";
  if (f.clinicPhone.trim() && !/^[0-9+()\-\s]{6,20}$/.test(f.clinicPhone.trim())) e.clinicPhone = "Enter a valid phone number.";
  if (!hasClinicOrPersonal(f)) e.either = CLINIC_OR_PERSONAL;
  return e;
}

/** `break-inside-avoid` keeps a card whole when the cards flow into columns on wide screens. */
const COMPACT = "mb-3 break-inside-avoid sm:p-4!";

/** Photo and the fixed identity, which is shown but never editable here. */
export function IdentityCard({ d }: { d: Doctor }) {
  return (
    <Card title="Identity" className={COMPACT}>
      <div className="space-y-4">
        {api.uploadDoctorFile && <FileSlot {...SLOTS[0]} current={d.photoName} />}
        <Details className="grid-cols-2" items={[
          ["Name", doctorName(d.name)], ["Referral ID", d.code], ["Registered mobile", d.mobile],
          ["NMC verification", d.nmc === "VERIFIED" ? "Verified" : "Pending"],
          ["Registration number", d.registrationNumber], ["State / authority", d.registrationAuthority],
        ]} />
        <p className="text-xs text-muted">These are tied to your verification and sign-in. Contact support if one is wrong.</p>
      </div>
    </Card>
  );
}

/**
 * The profile cards and the one Save bar. `before` and `after` are the cards with their own saving (files, bank),
 * so that all of them flow into the same columns without nesting forms.
 */
export function ProfileForm({ doctor, before, after }: { doctor: Doctor; before: ReactNode; after: ReactNode }) {
  const saved = blank(doctor);
  const [form, setForm] = useState(saved);
  const [shown, setShown] = useState(false);
  const [done, setDone] = useState(false);
  const action = useAction();
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  useUnsavedWarning(dirty);
  const errors = validate(form);
  const set = (key: keyof ProfileUpdate) => (e: { target: { value: string } }) => {
    setForm({ ...form, [key]: e.target.value });
    setDone(false);
  };
  const err = (key: keyof ProfileUpdate) => (shown ? errors[key] : undefined);

  return (
    <div>
      <div className="gap-3 @3xl:columns-2 @4xl:columns-3">
        {before}
        <form id="profile-form" className="contents" noValidate onSubmit={async (e) => {
          e.preventDefault();
          setShown(true);
          if (Object.keys(errors).length) return;
          // Send what will be stored, so the form is not left "unsaved" over stray spaces.
          const clean: ProfileUpdate = {
            ...form, department: form.department.trim(), email: form.email.trim(), qualifications: form.qualifications.trim(),
            clinicName: form.clinicName.trim(), clinicAddress: form.clinicAddress.trim(), clinicPhone: form.clinicPhone.trim(),
          };
          setForm(clean);
          if (await action.run(() => api.updateDoctorProfile(clean))) {
            setDone(true);
            setShown(false);
          }
        }}>
        <Card title="Professional details" className={COMPACT}>
          <div className="space-y-3">
            <Input label="Department / specialization" required value={form.department} onChange={set("department")} error={err("department")} />
            <Input label="Medical qualifications" hint="Printed on prescriptions, e.g. MBBS, MD." value={form.qualifications} onChange={set("qualifications")} />
          </div>
        </Card>
        <Card title="Clinic / practice details" className={COMPACT}>
          <p className="mb-3 text-xs text-muted">{CLINIC_OR_PERSONAL}</p>
          <div className="space-y-3">
            <Input label="Clinic or hospital name" value={form.clinicName} onChange={set("clinicName")} />
            <Textarea label="Clinic address" rows={2} value={form.clinicAddress} onChange={set("clinicAddress")} />
            <Input label="Clinic phone" type="tel" value={form.clinicPhone} onChange={set("clinicPhone")} error={err("clinicPhone")} />
          </div>
        </Card>
        <Card title="Contact and personal details" className={COMPACT}>
          <div className="space-y-3">
            <Input label="Email" type="email" required value={form.email} onChange={set("email")} error={err("email")} />
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
              <Input label="Date of birth" type="date" max={today()} value={form.dateOfBirth} onChange={set("dateOfBirth")} error={err("dateOfBirth")} />
              <Select label="Gender" value={form.gender} onChange={set("gender")}>
                <option value="">Not specified</option>
                <option value="FEMALE">Female</option>
                <option value="MALE">Male</option>
                <option value="OTHER">Other</option>
                <option value="UNDISCLOSED">Prefer not to say</option>
              </Select>
            </div>
          </div>
        </Card>
        <Card title="Language preferences" className={COMPACT}>
          <div className="space-y-3">
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked disabled /> English (always on)
            </label>
            <Select label="Additional language" value={form.additionalLanguage} onChange={set("additionalLanguage")}
              hint="Your preference only. Patients keep their own language, and prescriptions follow it.">
              <option value="">None (English only)</option>
              {Object.entries(LANGUAGES).filter(([code]) => code !== "en").map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </Select>
          </div>
        </Card>
        </form>
        {after}
      </div>
      {shown && errors.either && <Alert tone="error" title={errors.either} />}
      {action.error && <Alert tone="error" title={action.error} />}
      {done && <Alert tone="success" title="Profile saved." />}
      <div className="sticky bottom-[calc(var(--bottom-nav,0px)+0.5rem)] z-10 shadow-pop flex flex-wrap items-center gap-3 card p-3">
        <Button type="submit" form="profile-form" pending={action.pending} disabled={!dirty}>Save changes</Button>
        <Button type="button" variant="secondary" disabled={!dirty || action.pending} onClick={() => { setForm(saved); setShown(false); }}>Cancel</Button>
        <p className="text-xs text-muted">* Required. Sent prescriptions keep their old details.</p>
      </div>
    </div>
  );
}

export function BankCard({ doctor }: { doctor: Doctor }) {
  const saved = { holder: doctor.bank?.holder ?? "", account: "", ifsc: doctor.bank?.ifsc ?? "", bankName: doctor.bank?.bankName ?? "", upiId: doctor.bank?.upiId ?? "" };
  const [form, setForm] = useState(saved);
  const [shown, setShown] = useState(false);
  const [done, setDone] = useState(false);
  const action = useAction();
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  useUnsavedWarning(dirty);
  const account = form.account.replace(/\s/g, "");
  const errors = {
    holder: form.holder.trim() ? undefined : "Enter the account holder's name.",
    account: (account ? /^\d{9,18}$/.test(account) : !!doctor.bank) ? undefined : "Enter the account number (9–18 digits).",
    ifsc: /^[A-Z]{4}0[A-Z0-9]{6}$/.test(form.ifsc.trim().toUpperCase()) ? undefined : "Enter a valid 11-character IFSC code.",
    upiId: upiProblem(form.upiId),
  };
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm({ ...form, [key]: e.target.value });
    setDone(false);
  };
  const err = (key: keyof typeof errors) => (shown ? errors[key] : undefined);

  return (
    <Card title="Bank details" className={COMPACT}>
      <p className="mb-3 text-sm text-muted">
        {doctor.bank ? <>Account on file: <span className="font-mono">•••• {doctor.bank.last4}</span></> : doctor.hasBank ? "Details are on file." : "Not added yet."}
      </p>
      <form className="space-y-3" noValidate onSubmit={async (e) => {
        e.preventDefault();
        setShown(true);
        if (Object.values(errors).some(Boolean)) return;
        const clean = { holder: form.holder.trim(), account, ifsc: form.ifsc.trim().toUpperCase(), bankName: form.bankName.trim(), upiId: form.upiId.trim().toLowerCase() };
        setForm(clean);
        if (await action.run(() => api.saveBankDetails(clean))) {
          setForm({ ...clean, account: "" });
          setShown(false);
          setDone(true);
        }
      }}>
        <Input label="Account holder name" required autoComplete="off" value={form.holder} onChange={set("holder")} error={err("holder")} />
        <Input label={doctor.bank ? "New account number" : "Account number"} required={!doctor.bank} inputMode="numeric" autoComplete="off"
          hint={doctor.bank ? "Leave blank to keep the current one." : undefined} value={form.account} onChange={set("account")} error={err("account")} />
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
          <Input label="IFSC code" required autoCapitalize="characters" value={form.ifsc} onChange={set("ifsc")} error={err("ifsc")} />
          <Input label="Bank name" value={form.bankName} onChange={set("bankName")} />
        </div>
        <Input label="UPI ID" optional autoCapitalize="none" autoComplete="off" placeholder="name@bank" value={form.upiId} onChange={set("upiId")} error={err("upiId")} />
        {action.error && <Alert tone="error" title={action.error} />}
        {done && <Alert tone="success" title="Bank details saved." />}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" pending={action.pending} disabled={!dirty}>Save bank details</Button>
          <Button variant="secondary" disabled={!dirty || action.pending} onClick={() => { setForm(saved); setShown(false); }}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

const SLOTS: { kind: DoctorFileKind; label: string; hint: string; accept: string }[] = [
  { kind: "photo", label: "Profile photo", hint: "Patients see it when they open your link. JPG, PNG or WebP, up to 5 MB.", accept: IMAGE_ACCEPT },
  { kind: "signature", label: "Signature", hint: "Printed on new prescriptions. Required before you can send one. JPG, PNG or WebP, up to 2 MB.", accept: IMAGE_ACCEPT },
  { kind: "certificate", label: "Registration certificate", hint: "Only you and the verification team can see it. JPG, PNG or PDF, up to 5 MB.", accept: `${IMAGE_ACCEPT},application/pdf` },
];

export function Documents({ doctor }: { doctor: Doctor }) {
  return (
    <Card title="Signature and certificate" className={COMPACT}>
      <div className="space-y-5">
        <FileSlot {...SLOTS[1]} current={doctor.signatureName} />
        <FileSlot {...SLOTS[2]} current={doctor.certificateName} />
      </div>
    </Card>
  );
}

function FileSlot({ kind, label, hint, accept, current }: (typeof SLOTS)[number] & { current?: string }) {
  const id = useId();
  const action = useAction();
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState(false);
  const file = useQuery(`file-${kind}-${current ?? "none"}`, async () => (current && api.fetchDoctorFile ? api.fetchDoctorFile(kind) : undefined));
  const url = file.data?.url;
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const isImage = file.data?.mimeType.startsWith("image/");

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        <Badge tone={current ? "success" : "neutral"}>{current ?? "Not added"}</Badge>
      </div>
      {url && isImage && (
        <Image src={url} unoptimized width={160} height={160} alt={`${label} preview`} className="h-auto max-h-40 w-auto max-w-full rounded-xl border border-line bg-surface object-contain p-1" />
      )}
      {url && !isImage && (
        <a href={url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-accent underline">View {label.toLowerCase()}</a>
      )}
      <input id={id} type="file" accept={accept} disabled={action.pending}
        className="block w-full min-w-0 text-sm file:mr-3 file:min-h-11 file:rounded-xl file:border file:border-line-strong file:bg-surface file:px-4 file:font-semibold file:text-ink"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setMessage("");
          if (await action.run(() => api.uploadDoctorFile!(kind, f))) setMessage(`${label} ${current ? "replaced" : "uploaded"}.`);
        }} />
      <p className="text-sm text-muted">{current ? "Choose a new file to replace it. " : ""}{hint}</p>
      {current && api.removeDoctorFile && (
        <Button variant="ghost" disabled={action.pending} onClick={() => setConfirm(true)}>Remove {label.toLowerCase()}</Button>
      )}
      {action.pending && <p role="status" className="text-sm text-muted">Working…</p>}
      {action.error && <Alert tone="error" title={action.error} />}
      {message && <Alert tone="success" title={message} />}
      <Modal open={confirm} title={`Remove ${label.toLowerCase()}?`} onClose={() => setConfirm(false)}>
        <p>{kind === "signature" ? "You will not be able to send prescriptions until you add a signature again." : "You can add it again at any time."}</p>
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={() => setConfirm(false)}>Keep it</Button>
          <Button variant="danger" pending={action.pending} onClick={async () => {
            if (await action.run(() => api.removeDoctorFile!(kind))) { setConfirm(false); setMessage(`${label} removed.`); }
          }}>Remove</Button>
        </div>
      </Modal>
    </div>
  );
}
