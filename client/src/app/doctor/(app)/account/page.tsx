"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { QueryView } from "@/components/interactive";
import { Alert, Button, Card, Details, Input, LinkButton, PageHeader } from "@/components/ui";
import { ThemeToggle } from "@/components/theme";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { doctorName } from "@/lib/rules";

export default function Account() {
  const router = useRouter();
  const query = useQuery("account", api.getDoctor);
  const bank = useAction();
  const out = useAction();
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
            <Card title="Bank details">
              <p className="mb-3 text-sm text-muted">{d.hasBank ? "Details are on file. Enter new ones to replace them." : "Not added yet."}</p>
              <form className="space-y-3" onSubmit={async (e) => {
                e.preventDefault();
                if (await bank.run(() => api.saveBankDetails(form))) {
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
