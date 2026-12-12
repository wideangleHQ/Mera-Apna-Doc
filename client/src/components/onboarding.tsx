"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, usingBackend } from "@/lib/api";
import { useAction, useUnsavedWarning } from "@/lib/hooks";
import {
  CONSULTATION_FEE, GENDER_LABEL, PAYMENT_LABEL, RELATIONSHIP_LABEL, UPLOAD_ACCEPT, rejectReason, rupees,
} from "@/lib/rules";
import { findLanguage } from "@/lib/rx/format";
import { LANGUAGE_MASTER } from "@/lib/rx/masters";
import type { ConsultationView, DoctorGender, Onboarding, Relationship } from "@/lib/types";
import { Alert, Button, Card, Details, Input, LinkButton, Pending, Select, Textarea } from "./ui";

/** Step 1 (the link and mobile number) is done before this screen is reached. */
const STEPS = ["Verification", "Personal details", "Medical information", "Language and consent", "Review", "Payment", "Success"];
const [PERSONAL, MEDICAL, CONSENT, REVIEW, PAYMENT, SUCCESS] = [1, 2, 3, 4, 5, 6];
const GENDERS: Record<DoctorGender, string> = { ...GENDER_LABEL, UNDISCLOSED: "Prefer not to say" };
const SUCCESS_SECONDS = 12;

function Progress({ step }: { step: number }) {
  return (
    <div>
      <p className="text-sm font-semibold" aria-live="polite">
        Step {step + 1} of {STEPS.length}: {STEPS[step]}
      </p>
      <ol aria-label="Onboarding progress" className="mt-2 grid grid-cols-7 gap-1">
        {STEPS.map((name, i) => (
          <li key={name} aria-current={i === step ? "step" : undefined}
            className={`h-1.5 rounded-full ${i < step ? "bg-teal/50" : i === step ? "bg-teal" : "bg-line"}`}>
            <span className="sr-only">{name}{i < step ? " (done)" : ""}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Details, medical information and consent first; payment last. Each step is saved on the server as it is left. */
export function OnboardingSteps({ c, data }: { c: ConsultationView; data: Onboarding }) {
  const [step, setStep] = useState(() =>
    data.termsAccepted ? PAYMENT : data.detailsSaved && data.problem ? CONSENT : data.detailsSaved ? MEDICAL : PERSONAL);
  // Held here so that going back and forth loses nothing.
  const [person, setPerson] = useState({
    firstName: data.firstName, lastName: data.lastName, age: data.age === null ? "" : String(data.age), gender: data.gender ?? "",
  });
  const [medical, setMedical] = useState({ problem: data.problem, symptoms: data.symptoms });
  const [language, setLanguage] = useState(data.language);
  const [accepted, setAccepted] = useState(data.termsAccepted);
  const [tried, setTried] = useState(false);
  const action = useAction();
  const top = useRef<HTMLDivElement>(null);

  useUnsavedWarning(step === PERSONAL ? person.firstName !== data.firstName
    : step === MEDICAL && (medical.problem !== data.problem || medical.symptoms !== data.symptoms));

  const go = (to: number) => {
    setTried(false);
    setStep(to);
    top.current?.scrollIntoView({ block: "start" });
  };
  const age = Number(person.age);
  const errors = {
    firstName: person.firstName.trim() ? undefined : "Enter the first name.",
    lastName: person.lastName.trim() ? undefined : "Enter the last name.",
    age: person.age !== "" && Number.isInteger(age) && age >= 0 && age <= 120 ? undefined : "Enter the age in years (0–120).",
    gender: person.gender ? undefined : "Choose the gender.",
  };
  const show = (e: string | undefined) => (tried ? e : undefined);
  const problemError = medical.problem.trim().length >= 3 ? undefined : "Describe the health problem.";
  const symptomsError = medical.symptoms.trim() ? undefined : "Describe the symptoms.";
  const unconfirmed = data.documents.filter((f) => f.needsConfirmation).length;

  /** Validate, save, then move on. */
  async function next(valid: boolean, save: () => Promise<unknown>, to: number) {
    setTried(true);
    if (!valid) return;
    if (await action.run(save)) go(to);
  }

  const forWhom = data.forFamilyMember
    ? `${data.forFamilyMember.name} (${RELATIONSHIP_LABEL[data.forFamilyMember.relationship as Relationship] ?? "Family"})`
    : "Myself";

  return (
    <div ref={top} className="mx-auto w-full max-w-xl scroll-mt-4 space-y-4">
      <Progress step={step} />

      {step === PERSONAL && (
        <Card title="Patient details">
          <p className="mb-3 text-sm text-muted">
            For: <span className="font-semibold text-ink">{forWhom}</span>. Fields marked * are required.
          </p>
          <form noValidate className="space-y-4" onSubmit={(e) => {
            e.preventDefault();
            void next(!Object.values(errors).some(Boolean), () => api.saveDetails(c.id, {
              firstName: person.firstName.trim(), lastName: person.lastName.trim(), age, gender: person.gender as DoctorGender,
            }), MEDICAL);
          }}>
            <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
              <Input label="First name" required autoComplete="given-name" maxLength={50} value={person.firstName}
                onChange={(e) => setPerson({ ...person, firstName: e.target.value })} error={show(errors.firstName)} />
              <Input label="Last name" required autoComplete="family-name" maxLength={50} value={person.lastName}
                onChange={(e) => setPerson({ ...person, lastName: e.target.value })} error={show(errors.lastName)} />
              <Input label="Age" required inputMode="numeric" maxLength={3} value={person.age}
                onChange={(e) => setPerson({ ...person, age: e.target.value.replace(/\D/g, "") })} error={show(errors.age)} />
              <Select label="Gender" required value={person.gender}
                onChange={(e) => setPerson({ ...person, gender: e.target.value })} error={show(errors.gender)}>
                <option value="">Choose</option>
                {Object.entries(GENDERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </div>
            <Input label="Mobile number" readOnly value={data.mobile} hint="The number you verified with your link." />
            <Actions error={action.error} pending={action.pending} />
          </form>
        </Card>
      )}

      {step === MEDICAL && (
        <Card title="Your health problem">
          <form noValidate className="space-y-4" onSubmit={(e) => {
            e.preventDefault();
            void next(!problemError && !symptomsError && !unconfirmed, () => api.saveMedical(c.id, {
              problem: medical.problem.trim(), symptoms: medical.symptoms.trim(),
            }), CONSENT);
          }}>
            <Textarea label="Reason for consultation" required rows={3} maxLength={2000} value={medical.problem}
              onChange={(e) => setMedical({ ...medical, problem: e.target.value })} error={show(problemError)} />
            <Textarea label="Symptoms and description" required maxLength={2000} value={medical.symptoms}
              hint="Since when, how severe, and anything that makes it better or worse."
              onChange={(e) => setMedical({ ...medical, symptoms: e.target.value })} error={show(symptomsError)} />
            <Documents id={c.id} files={data.documents} />
            {tried && unconfirmed > 0 && <Alert tone="error" title="Confirm or remove the flagged files first." />}
            <Pending id="HOI-07">Doctors read English. How text written in another language reaches the doctor is not decided.</Pending>
            <Actions error={action.error} pending={action.pending} onBack={() => go(PERSONAL)} />
          </form>
        </Card>
      )}

      {step === CONSENT && (
        <Card title="Language and terms">
          <form noValidate className="space-y-4" onSubmit={(e) => {
            e.preventDefault();
            void next(accepted, () => api.acceptTerms(c.id, { language, termsVersion: data.terms.version }), REVIEW);
          }}>
            {data.languageLocked ? (
              <Input label="Your language" readOnly value={findLanguage(data.language).nativeLanguageName}
                hint="Chosen earlier; it cannot be changed." />
            ) : (
              <Select label="Your language" required value={language} onChange={(e) => setLanguage(e.target.value)}
                hint="Your prescriptions use it. It cannot be changed after your first payment.">
                {LANGUAGE_MASTER.map((l) => <option key={l.languageCode} value={l.languageCode}>{l.nativeLanguageName}</option>)}
              </Select>
            )}
            <section aria-label="Terms and conditions" tabIndex={0}
              className="max-h-48 space-y-2 overflow-y-auto rounded-xl border border-line bg-surface-2 p-3 text-sm">
              <h3 className="font-semibold">Terms and conditions (draft)</h3>
              {data.terms.paragraphs.map((p) => <p key={p}>{p}</p>)}
            </section>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm font-medium">
              <input type="checkbox" className="mt-0.5" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
              I have read and accept the terms and conditions. *
            </label>
            {tried && !accepted && <Alert tone="error" title="Accept the terms to continue." />}
            <Actions error={action.error} pending={action.pending} onBack={() => go(MEDICAL)} />
          </form>
        </Card>
      )}

      {step === REVIEW && (
        <>
          <Section title="Patient details" onEdit={() => go(PERSONAL)}>
            <Details items={[
              ["Name", `${person.firstName} ${person.lastName}`], ["Age", `${person.age} years`],
              ["Gender", GENDERS[person.gender as DoctorGender]], ["Mobile number", data.mobile], ["For", forWhom],
            ]} />
          </Section>
          <Section title="Medical information" onEdit={() => go(MEDICAL)}>
            <Details className="grid-cols-1" items={[["Reason for consultation", medical.problem], ["Symptoms", medical.symptoms]]} />
          </Section>
          <Section title="Prescriptions and reports" onEdit={() => go(MEDICAL)}>
            {data.documents.length
              ? <ul className="list-disc pl-5 text-sm">{data.documents.map((f) => <li key={f.id} className="wrap-anywhere">{f.name}</li>)}</ul>
              : <p className="text-sm text-muted">No files attached.</p>}
          </Section>
          <Section title="Language and consent" onEdit={() => go(CONSENT)}>
            <Details items={[["Language", findLanguage(data.language).nativeLanguageName], ["Terms and conditions", "Accepted"]]} />
          </Section>
          <Card>
            <p className="flex items-baseline justify-between gap-3">
              <span className="font-semibold">Consultation fee</span>
              <span className="text-3xl font-bold tabular-nums">{rupees(CONSULTATION_FEE)}</span>
            </p>
            <p className="mt-2 text-sm text-muted">The consultation begins only after your payment is verified.</p>
            <Button className="mt-4 w-full" onClick={() => go(PAYMENT)}>Proceed to payment</Button>
          </Card>
        </>
      )}

      {step === PAYMENT && <Payment c={c} doctor={data.doctorName} onBack={() => go(REVIEW)} />}
    </div>
  );
}

function Actions({ error, pending, onBack }: { error?: string; pending: boolean; onBack?: () => void }) {
  return (
    <>
      {error && <Alert tone="error" title={error} />}
      <div className="flex flex-wrap justify-between gap-2">
        {onBack ? <Button variant="secondary" disabled={pending} onClick={onBack}>Back</Button> : <span />}
        <Button type="submit" pending={pending}>Save and continue</Button>
      </div>
    </>
  );
}

function Section({ title, onEdit, children }: { title: string; onEdit: () => void; children: ReactNode }) {
  return (
    <Card title={title} actions={<Button variant="ghost" aria-label={`Edit ${title.toLowerCase()}`} onClick={onEdit}>Edit</Button>}>
      {children}
    </Card>
  );
}

/** Files are stored privately as soon as they are chosen; the doctor sees them only after payment. */
function Documents({ id, files }: { id: string; files: Onboarding["documents"] }) {
  const action = useAction();
  const [status, setStatus] = useState("");
  const [rejected, setRejected] = useState<string[]>([]);

  async function upload(list: File[], replacing?: string) {
    const refused: string[] = [];
    await action.run(async () => {
      for (const [i, file] of list.entries()) {
        const reason = rejectReason(file);
        if (reason) {
          refused.push(`${file.name}: ${reason}`);
          continue;
        }
        setStatus(`Uploading ${file.name} (${i + 1} of ${list.length})…`);
        await api.addCaseFile(id, file);
        // The old file goes only once its replacement is safely stored.
        if (replacing) await api.removeCaseFile(id, replacing);
      }
    });
    setStatus("");
    setRejected(refused);
  }

  const picker = (label: string, onPick: (f: File[]) => void, multiple = false) => (
    <label className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-line-strong bg-surface px-4 text-sm font-semibold focus-within:outline-2 hover:bg-surface-2">
      {label}
      <input type="file" className="sr-only" accept={UPLOAD_ACCEPT} multiple={multiple} disabled={action.pending}
        onChange={(e) => {
          onPick(Array.from(e.target.files ?? []));
          e.target.value = "";
        }} />
    </label>
  );

  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-sm font-medium">Previous prescriptions and reports <span className="font-normal text-muted">(optional)</span></legend>
      <p className="text-xs text-muted">Prescriptions, lab reports, X-rays and other documents. JPG, PNG, WebP or PDF, up to 10 MB each.</p>
      {files.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {files.map((f) => (
            <li key={f.id} className="space-y-2 p-3 text-sm">
              <p className="wrap-anywhere">{f.name} <span className="text-muted">({Math.max(1, Math.round(f.size / 1024))} KB · uploaded)</span></p>
              {f.needsConfirmation && api.confirmFileRelevance && (
                <Alert tone="warning" title="The automated check flagged this file.">
                  <Button variant="secondary" className="mt-2" disabled={action.pending}
                    onClick={() => action.run(() => api.confirmFileRelevance!(id, f.id))}>
                    It is medically relevant
                  </Button>
                </Alert>
              )}
              <div className="flex flex-wrap gap-2">
                {api.openFile && (
                  <Button variant="secondary" aria-label={`View ${f.name}`} onClick={() => action.run(() => api.openFile!(id, f.id, "patient"))}>View</Button>
                )}
                {picker("Replace", (list) => void upload(list.slice(0, 1), f.id))}
                <Button variant="danger" aria-label={`Remove ${f.name}`} disabled={action.pending}
                  onClick={() => action.run(() => api.removeCaseFile(id, f.id))}>Remove</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {picker("Add files", (list) => void upload(list), true)}
      {status && <p role="status" className="text-sm text-muted">{status}</p>}
      {rejected.length > 0 && (
        <Alert tone="error" title="Some files were not added"><ul>{rejected.map((r) => <li key={r}>{r}</li>)}</ul></Alert>
      )}
      {action.error && <Alert tone="error" title={action.error} />}
    </fieldset>
  );
}

function Payment({ c, doctor, onBack }: { c: ConsultationView; doctor: string; onBack: () => void }) {
  const action = useAction();
  const waiting = c.payment === "INITIATED" || c.payment === "UNDER_VERIFICATION";

  return (
    <Card title="Payment">
      <dl className="flex flex-wrap justify-between gap-3 text-sm">
        <div>
          <dt className="text-muted">Consultation with</dt>
          <dd className="font-medium">{doctor}</dd>
        </div>
        <div>
          <dt className="text-muted">Amount</dt>
          <dd className="text-4xl font-bold tabular-nums">{rupees(CONSULTATION_FEE)}</dd>
        </div>
      </dl>
      <div className="mt-4 space-y-3">
        {c.payment === "FAILED" && !action.pending && (
          <Alert tone="error" title="Payment failed">
            The consultation is not active. Your details and files are saved, so you can simply try again.
          </Alert>
        )}
        {waiting && (
          <>
            <Alert tone="warning" title={PAYMENT_LABEL[c.payment!]}>
              We have not been able to confirm this payment yet. Your consultation is not active until it is confirmed.
              Please do not pay again.
            </Alert>
            <Pending id="HOI-01">What happens if your bank has taken the money but no confirmation arrives is not decided.</Pending>
          </>
        )}
        {action.pending && <p role="status" className="text-sm font-medium">Processing and verifying your payment. Do not close this page…</p>}
        {action.error && <Alert tone="error" title={action.error} />}
        {waiting ? (
          <Button className="w-full" pending={action.pending} onClick={() => action.run(() => api.refreshPayment(c.id))}>Check status</Button>
        ) : (
          <>
            <Button className="w-full" pending={action.pending} onClick={() => action.run(() => api.payConsultation(c.id))}>
              {c.payment === "FAILED" ? "Try again" : `Pay ${rupees(CONSULTATION_FEE)}`}
            </Button>
            <Button variant="ghost" className="w-full" disabled={action.pending} onClick={onBack}>Back to review</Button>
          </>
        )}
        <p className="text-sm text-muted">
          {usingBackend
            ? "Payment opens in Razorpay's secure window. The consultation starts once the payment is verified."
            : "Payment is handled by Razorpay. This preview does not open it and takes no money."}
        </p>
      </div>
    </Card>
  );
}

/** Shown once payment is verified; moves on to the consultation by itself. */
export function PaymentSuccess({ c }: { c: ConsultationView }) {
  const router = useRouter();
  const href = `/patient/consultations/${c.id}`;
  useEffect(() => {
    const timer = setTimeout(() => router.push(href), SUCCESS_SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [router, href]);
  return (
    <div className="mx-auto w-full max-w-xl space-y-4">
      <Progress step={SUCCESS} />
      <Alert tone="success" title="Payment successful">
        Your consultation {c.publicId} with {c.doctorName} is active. Your doctor has received your details.
      </Alert>
      <LinkButton href={href} className="w-full">View my consultation</LinkButton>
      <p className="text-center text-xs text-muted">It opens by itself in a few seconds.</p>
    </div>
  );
}
