"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, Details, Input, Loading, PageHeader, Pending } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useDraft, useIsClient, useUnsavedWarning } from "@/lib/hooks";
import { doctorName, isMobile } from "@/lib/rules";

const EMPTY = {
  name: "", department: "", mobile: "", email: "", registrationNumber: "", registrationAuthority: "",
  holder: "", account: "", ifsc: "", photoName: "", signatureName: "",
};
type Values = typeof EMPTY;
type Errors = Partial<Record<keyof Values | "password" | "confirm", string>>;

function validate(v: Values, password: string, confirm: string): Errors {
  const e: Errors = {};
  if (!v.name.trim()) e.name = "Enter your name.";
  if (!v.department.trim()) e.department = "Enter your department.";
  if (!isMobile(v.mobile)) e.mobile = "Enter a 10-digit mobile number.";
  if (!/^\S+@\S+\.\S+$/.test(v.email)) e.email = "Enter a valid email address.";
  if (!v.registrationNumber.trim()) e.registrationNumber = "Registration number is mandatory.";
  if (!v.registrationAuthority.trim()) e.registrationAuthority = "State or registration authority is mandatory.";
  if (!password) e.password = "Choose a password.";
  if (confirm !== password) e.confirm = "Passwords do not match.";
  // Bank details are optional, but a half-filled set is a mistake.
  if (v.holder || v.account || v.ifsc) {
    if (!v.holder) e.holder = "Enter the account holder's name.";
    if (!v.account) e.account = "Enter the account number.";
    if (!v.ifsc) e.ifsc = "Enter the IFSC code.";
  }
  return e;
}

export default function Register() {
  return useIsClient() ? <RegistrationForm /> : <Loading />;
}

function RegistrationForm() {
  const router = useRouter();
  const action = useAction();
  const [v, set, clear] = useDraft("doctor-registration", EMPTY);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [review, setReview] = useState(false);
  const [done, setDone] = useState(false);
  useUnsavedWarning(!done && Object.values(v).some(Boolean));

  const text = (key: keyof Values) => ({
    value: v[key],
    error: errors[key],
    onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }),
  });

  async function submit() {
    const ok = await action.run(() => api.registerDoctor({
      name: v.name, department: v.department, mobile: v.mobile, email: v.email, password,
      registrationNumber: v.registrationNumber, registrationAuthority: v.registrationAuthority,
      photoName: v.photoName || undefined, signatureName: v.signatureName || undefined,
      bank: v.account ? { holder: v.holder, account: v.account, ifsc: v.ifsc } : undefined,
    }));
    if (!ok) return;
    setDone(true);
    clear();
    router.push("/doctor");
  }

  if (review) {
    const rows: [string, string][] = [
      ["Name", doctorName(v.name)], ["Department", v.department], ["Mobile number", v.mobile], ["Email", v.email],
      ["Registration number", v.registrationNumber], ["State / authority", v.registrationAuthority],
      ["Profile photo", v.photoName || "Not added"], ["Signature", v.signatureName || "Not added"],
      ["Bank account", v.account ? `Ending ${v.account.slice(-4)}` : "Not added (you will be reminded)"],
    ];
    return (
      <>
        <PageHeader title="Review your details" description="Check everything before you submit." />
        <Card>
          <Details items={rows} />
        </Card>
        {action.error && <Alert tone="error" title={action.error} />}
        <div className="flex flex-wrap gap-2">
          <Button pending={action.pending} onClick={submit}>Submit registration</Button>
          <Button variant="secondary" disabled={action.pending} onClick={() => setReview(false)}>Edit details</Button>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Doctor registration"
        description="You can use the app as soon as you submit. NMC verification happens afterwards." />
      <form noValidate className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        const found = validate(v, password, confirm);
        setErrors(found);
        if (Object.keys(found).length === 0) {
          setReview(true);
          window.scrollTo(0, 0);
        }
      }}>
        <Card title="About you">
          <div className="space-y-4">
            <Input label="Name" hint="Without “Dr.”. It is added automatically." autoComplete="name" {...text("name")} />
            <Input label="Department" {...text("department")} />
            <Pending id="OI-16">The department list will be supplied later; type it for now.</Pending>
            <Input label="Mobile number" hint="You sign in with this number." type="tel" inputMode="tel" autoComplete="tel"
              {...text("mobile")} />
            <Input label="Email" hint="Used for your monthly records archive." type="email" autoComplete="email"
              {...text("email")} />
            {(["photoName", "signatureName"] as const).map((key) => (
              <Input key={key} label={key === "photoName" ? "Profile photo" : "Signature"} optional type="file" accept="image/*"
                hint={v[key] ? `Selected: ${v[key]}` : undefined}
                onChange={(e) => set({ [key]: e.target.files?.[0]?.name ?? "" })} />
            ))}
          </div>
        </Card>
        <Card title="Medical registration">
          <div className="space-y-4">
            <Input label="Registration number" {...text("registrationNumber")} />
            <Input label="State or registration authority" {...text("registrationAuthority")} />
          </div>
        </Card>
        <Card title="Password">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Password" type="password" autoComplete="new-password" value={password} error={errors.password}
              onChange={(e) => setPassword(e.target.value)} />
            <Input label="Confirm password" type="password" autoComplete="new-password" value={confirm} error={errors.confirm}
              onChange={(e) => setConfirm(e.target.value)} />
          </div>
        </Card>
        <Card title="Bank details (optional)">
          <p className="mb-3 text-sm text-muted">You can add these later. Missing bank details never pause your account.</p>
          <div className="space-y-4">
            <Input label="Account holder name" {...text("holder")} />
            <Input label="Account number" inputMode="numeric" {...text("account")} />
            <Input label="IFSC code" autoCapitalize="characters" {...text("ifsc")} />
          </div>
        </Card>
        {Object.keys(errors).length > 0 && <Alert tone="error" title="Please correct the highlighted fields." />}
        <Button type="submit" className="w-full sm:w-auto">Review details</Button>
      </form>
    </>
  );
}
