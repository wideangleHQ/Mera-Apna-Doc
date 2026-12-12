"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, Details, Input, Loading, PageHeader, Pending } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useDraft, useIsClient, useUnsavedWarning } from "@/lib/hooks";
import { IMAGE_ACCEPT, doctorName, isMobile, passwordProblem, upiProblem } from "@/lib/rules";

const EMPTY = {
  name: "", department: "", mobile: "", email: "", registrationNumber: "", registrationAuthority: "",
  holder: "", account: "", ifsc: "", upiId: "",
};
type Values = typeof EMPTY;
type Errors = Partial<Record<keyof Values | "password" | "confirm", string>>;
// Files cannot be kept in the saved draft, so they live in component state and are uploaded after registration.
type Images = { photo?: File; signature?: File };

function validate(v: Values, password: string, confirm: string): Errors {
  const e: Errors = {};
  if (v.name.trim().length < 2) e.name = "Enter your name.";
  if (!v.department.trim()) e.department = "Enter your department.";
  if (!isMobile(v.mobile)) e.mobile = "Enter a 10-digit mobile number.";
  if (!/^\S+@\S+\.\S+$/.test(v.email)) e.email = "Enter a valid email address.";
  if (!v.registrationNumber.trim()) e.registrationNumber = "Registration number is mandatory.";
  if (!v.registrationAuthority.trim()) e.registrationAuthority = "State or registration authority is mandatory.";
  const pw = passwordProblem(password);
  if (pw) e.password = pw;
  if (confirm !== password) e.confirm = "Passwords do not match.";
  // Bank details are optional, but a half-filled set is a mistake.
  if (v.holder || v.account || v.ifsc || v.upiId) {
    if (upiProblem(v.upiId)) e.upiId = upiProblem(v.upiId);
    if (!v.holder) e.holder = "Enter the account holder's name.";
    if (!/^\d{9,18}$/.test(v.account.replace(/\s/g, ""))) e.account = "Enter the account number (9–18 digits).";
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(v.ifsc.trim().toUpperCase())) e.ifsc = "Enter a valid 11-character IFSC code.";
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
  const [images, setImages] = useState<Images>({});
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
      photo: images.photo, signature: images.signature,
      bank: v.account ? { holder: v.holder, account: v.account, ifsc: v.ifsc, upiId: v.upiId } : undefined,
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
      ["Profile photo", images.photo?.name || "Not added"], ["Signature", images.signature?.name || "Not added"],
      ["Bank account", v.account ? `Ending ${v.account.slice(-4)}` : "Not added (you will be reminded)"],
      ["UPI ID", v.upiId || "Not added"],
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
            {(["photo", "signature"] as const).map((key) => (
              <Input key={key} label={key === "photo" ? "Profile photo" : "Signature"} optional type="file" accept={IMAGE_ACCEPT}
                hint={images[key] ? `Selected: ${images[key]!.name}` :
                  key === "signature" ? "Needed before you can send prescriptions. You can add it later in Account." : undefined}
                onChange={(e) => setImages({ ...images, [key]: e.target.files?.[0] })} />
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
              hint="8–128 characters with at least one letter and one number."
              onChange={(e) => setPassword(e.target.value)} />
            <Input label="Confirm password" type="password" autoComplete="new-password" value={confirm} error={errors.confirm}
              onChange={(e) => setConfirm(e.target.value)} />
          </div>
        </Card>
        <Card title="Bank details (optional)">
          <p className="mb-3 text-sm text-muted">
            You can add or change these later in your profile. Missing bank details never pause your account.
          </p>
          <div className="space-y-4">
            <Input label="Account holder name" {...text("holder")} />
            <Input label="Account number" inputMode="numeric" {...text("account")} />
            <Input label="IFSC code" autoCapitalize="characters" {...text("ifsc")} />
            <Input label="UPI ID" autoCapitalize="none" placeholder="name@bank" {...text("upiId")} />
          </div>
        </Card>
        {Object.keys(errors).length > 0 && <Alert tone="error" title="Please correct the highlighted fields." />}
        <Button type="submit" className="w-full sm:w-auto">Review details</Button>
      </form>
    </>
  );
}
