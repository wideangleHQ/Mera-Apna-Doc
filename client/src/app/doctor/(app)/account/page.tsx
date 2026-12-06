"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { QueryView } from "@/components/interactive";
import { Alert, Button, Card, Details, Input, LinkButton, PageHeader } from "@/components/ui";
import { ThemeToggle } from "@/components/theme";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { IMAGE_ACCEPT, doctorName } from "@/lib/rules";
import type { Doctor } from "@/lib/types";

export default function Account() {
  const router = useRouter();
  const query = useQuery("account", api.getDoctor);
  const out = useAction();

  return (
    <>
      <PageHeader title="Account" />
      <QueryView query={query}>
        {(d) => (
          <div className="grid items-start gap-5 @4xl:grid-cols-2">
            <Card title="Profile">
              <Details items={[
                ["Name", doctorName(d.name)], ["Department", d.department], ["Mobile number", d.mobile], ["Email", d.email],
                ["Registration number", d.registrationNumber], ["State / authority", d.registrationAuthority],
                ["NMC verification", d.nmc === "VERIFIED" ? "Verified" : "Pending"],
                ["Signature", d.signatureName ?? "Not added"], ["Profile photo", d.photoName ?? "Not added"],
              ]} />
            </Card>
            <div className="min-w-0 space-y-5">
              {api.uploadDoctorFile && <Images doctor={d} />}
              <Bank doctor={d} />
            </div>
          </div>
        )}
      </QueryView>
      <Card title="Prescription letterhead" className="max-w-md">
        <p className="mb-3 text-sm text-muted">Your details, branding and layout on every prescription you send.</p>
        <LinkButton href="/doctor/account/prescription" variant="secondary">Create or edit your prescription</LinkButton>
      </Card>
      <Card title="Appearance" className="max-w-md"><ThemeToggle /></Card>
      {out.error && <Alert tone="error" title={out.error} />}
      <Button variant="secondary" pending={out.pending} onClick={async () => {
        if (await out.run(() => api.signOut("doctor"))) router.push("/doctor/login");
      }}>
        Sign out
      </Button>
    </>
  );
}

/** Profile photo (shown to patients) and signature (required to send prescriptions). */
function Images({ doctor }: { doctor: Doctor }) {
  return (
    <Card title="Photo and signature">
      <div className="space-y-4">
        <ImageUpload kind="signature" label="Signature" current={doctor.signatureName}
          hint="Printed on your prescriptions. Required before you can send one. JPG, PNG or WebP, up to 2 MB." />
        <ImageUpload kind="photo" label="Profile photo" current={doctor.photoName}
          hint="Patients see it when they open your link. JPG, PNG or WebP, up to 5 MB." />
      </div>
    </Card>
  );
}

function ImageUpload({ kind, label, hint, current }: { kind: "photo" | "signature"; label: string; hint: string; current?: string }) {
  const id = useId();
  const action = useAction();
  const [done, setDone] = useState("");
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">{label}{current ? ` · ${current.toLowerCase()}` : ""}</label>
      <input id={id} type="file" accept={IMAGE_ACCEPT} disabled={action.pending}
        className="block w-full min-w-0 text-sm file:mr-3 file:min-h-11 file:rounded-xl file:border file:border-line-strong file:bg-surface file:px-4 file:font-semibold file:text-ink"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setDone("");
          const verb = current ? "replaced" : "uploaded";
          if (await action.run(() => api.uploadDoctorFile!(kind, file))) setDone(`${label} ${verb}.`);
        }} />
      <p className="text-sm text-muted">{hint}</p>
      {action.pending && <p role="status" className="text-sm text-muted">Uploading…</p>}
      {action.error && <Alert tone="error" title={action.error} />}
      {done && <Alert tone="success" title={done} />}
    </div>
  );
}

function Bank({ doctor }: { doctor: Doctor }) {
  const bank = useAction();
  const [form, setForm] = useState({ holder: "", account: "", ifsc: "" });
  const [saved, setSaved] = useState(false);
  const complete = Object.values(form).every((v) => v.trim());
  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (e: { target: { value: string } }) => {
      setForm({ ...form, [key]: e.target.value });
      setSaved(false);
    },
  });

  // The backend accepts bank details only with the registration.
  if (!api.saveBankDetails) {
    return (
      <Card title="Bank details">
        <p className="text-sm">{doctor.hasBank ? "Details are on file." : "Not added."}</p>
        {!doctor.hasBank && (
          <p className="mt-2 text-sm text-muted">Bank details can be given only when registering. Contact support to add them.</p>
        )}
      </Card>
    );
  }

  return (
    <Card title="Bank details">
      <p className="mb-3 text-sm text-muted">{doctor.hasBank ? "Details are on file. Enter new ones to replace them." : "Not added yet."}</p>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        if (await bank.run(() => api.saveBankDetails!(form))) {
          setForm({ holder: "", account: "", ifsc: "" });
          setSaved(true);
        }
      }}>
        <Input label="Account holder name" {...field("holder")} />
        <Input label="Account number" inputMode="numeric" {...field("account")} />
        <Input label="IFSC code" autoCapitalize="characters" {...field("ifsc")} />
        {bank.error && <Alert tone="error" title={bank.error} />}
        {saved && <Alert tone="success" title="Bank details saved." />}
        <Button type="submit" pending={bank.pending} disabled={!complete}>Save bank details</Button>
      </form>
    </Card>
  );
}
