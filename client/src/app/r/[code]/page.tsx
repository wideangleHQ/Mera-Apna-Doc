"use client";

import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { PersonPicker } from "@/components/family";
import { Modal, QueryView } from "@/components/interactive";
import { Logo } from "@/components/logo";
import { Alert, Button, Card, Input, LinkButton, PageHeader, Pending, Select } from "@/components/ui";
import { api, usingBackend } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { CONSULTATION_FEE, isMobile, rupees } from "@/lib/rules";
import { LANGUAGE_MASTER } from "@/lib/rx/masters";
import type { DoctorCard } from "@/lib/types";

/** Entry from a doctor's link: /r/<referral code>, or /i/<invitation code>?passcode=… (backend personal invitation). */
export default function ReferralEntry() {
  const { code } = useParams<{ code: string }>();
  const query = useQuery(`referral-${code}`, async () => ({
    doctor: await api.resolveReferral(code),
    session: await api.getSession(),
  }));
  return (
    <main className="mx-auto max-w-md space-y-4 p-4 pb-24 sm:py-10">
      <Logo />
      <QueryView query={query}>{({ doctor, session }) => <Entry doctor={doctor} signedIn={!!session.patientId} />}</QueryView>
    </main>
  );
}

function Entry({ doctor, signedIn }: { doctor: DoctorCard; signedIn: boolean }) {
  const [entered, setEntered] = useState(signedIn);
  const [unavailable, setUnavailable] = useState(!doctor.accepting);
  // On the backend only a personal invitation signs a patient in; a referral link works once signed in.
  const needsInvitation = usingBackend && !doctor.viaInvitation && !entered;

  return (
    <>
      <PageHeader title={`Consult ${doctor.name}`} description={`Consultation fee: ${rupees(CONSULTATION_FEE)}`} />
      {!doctor.accepting && (
        <Alert title="Currently Unavailable">This doctor is not accepting new consultations right now.</Alert>
      )}
      {needsInvitation ? (
        <Card>
          <Alert title="Use your personal link">
            To start, open the personal link {doctor.name} sends you. It is made for your mobile number.
          </Alert>
          <p className="mt-3 text-sm text-muted">Already consulted on MeraApnaDoc on this device? Your consultations are here:</p>
          <LinkButton className="mt-2" variant="secondary" href="/patient">View my consultations</LinkButton>
        </Card>
      ) : entered ? (
        <Start doctor={doctor} />
      ) : (
        <SignIn doctor={doctor} onDone={() => setEntered(true)} />
      )}
      <Modal open={unavailable} title="Currently Unavailable" onClose={() => setUnavailable(false)}>
        <p>{doctor.name} is not accepting new consultations right now. No consultation has been started.</p>
        <Button onClick={() => setUnavailable(false)}>Close</Button>
      </Modal>
    </>
  );
}

function SignIn({ doctor, onDone }: { doctor: DoctorCard; onDone: () => void }) {
  const router = useRouter();
  const action = useAction();
  const [mobile, setMobile] = useState("");
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("en");
  const [tried, setTried] = useState(false);
  // A backend invitation link carries the passcode, and the doctor already entered the patient's name.
  const askName = !usingBackend || typeof window === "undefined" || !new URLSearchParams(window.location.search).get("passcode");
  const languageChangeable = !!api.setPatientLanguage;

  return (
    <Card>
      {doctor.patientFirstName && <p className="mb-3 text-sm">Hello {doctor.patientFirstName}, enter your mobile number to continue.</p>}
      <form noValidate className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        setTried(true);
        if (!isMobile(mobile) || (askName && !name.trim())) return;
        if (await action.run(() => api.enterAsPatient(doctor.code, mobile, name, language))) {
          if (!doctor.accepting) router.push("/patient");
          else onDone();
        }
      }}>
        <Input label="Doctor code" value={doctor.code} readOnly hint="Filled in from your link." />
        {askName && (
          <Input label="Your full name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)}
            hint={usingBackend ? "As your doctor wrote it when inviting you." :
              "Printed on your prescriptions. If you already have a profile, your saved name is kept."}
            error={tried && !name.trim() ? "Enter your name." : undefined} />
        )}
        <Select label="Your language" value={language} onChange={(e) => setLanguage(e.target.value)}
          hint={languageChangeable
            ? "Used for your prescriptions. If you already have a profile, your saved language is kept; you can change it in Settings."
            : "Chosen once and cannot be changed. If you already have a profile, your saved language is kept."}>
          {LANGUAGE_MASTER.map((l) => <option key={l.languageCode} value={l.languageCode}>{l.nativeLanguageName}</option>)}
        </Select>
        <Input label="Your mobile number" type="tel" inputMode="tel" autoComplete="tel" value={mobile}
          onChange={(e) => setMobile(e.target.value)}
          hint={usingBackend ? "Only the number your doctor invited can sign in with this link." : undefined}
          error={tried && !isMobile(mobile) ? "Enter a 10-digit mobile number." : undefined} />
        <Pending id="OI-10">How we confirm that this number is yours (for example a one-time code) is not decided.</Pending>
        {action.error && <Alert tone="error" title={action.error} />}
        <Button type="submit" className="w-full" pending={action.pending}>
          {doctor.accepting ? "Continue" : "View my consultations"}
        </Button>
      </form>
    </Card>
  );
}

function Start({ doctor }: { doctor: DoctorCard }) {
  const router = useRouter();
  const action = useAction();
  const [person, setPerson] = useState("");
  if (!doctor.accepting) return <LinkButton href="/patient">View my consultations</LinkButton>;
  return (
    <Card>
      <div className="space-y-4">
        <PersonPicker value={person} onChange={setPerson} />
        {action.error && <Alert tone="error" title={action.error} />}
        <Button className="w-full" pending={action.pending} onClick={() => action.run(async () => {
          const id = await api.startConsultation(doctor.code, person || undefined);
          router.push(`/patient/consultations/${id}/pay`);
        })}>
          Continue to payment · {rupees(CONSULTATION_FEE)}
        </Button>
      </div>
    </Card>
  );
}
