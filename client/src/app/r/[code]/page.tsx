"use client";

import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { PersonPicker } from "@/components/family";
import { Modal, QueryView } from "@/components/interactive";
import { Logo } from "@/components/logo";
import { Alert, Button, Card, Input, LinkButton, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { CONSULTATION_FEE, isMobile, rupees } from "@/lib/rules";
import type { DoctorCard } from "@/lib/types";

/** Entry from a doctor's link: /i/<invitation code>#passcode=… signs a patient in; /r/<code> works once signed in. */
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

  return (
    <>
      <PageHeader title={`Consult ${doctor.name}`} description={`Consultation fee: ${rupees(CONSULTATION_FEE)}, paid at the last step`} />
      {!doctor.accepting && (
        <Alert title="Currently Unavailable">This doctor is not accepting new consultations right now.</Alert>
      )}
      {entered ? <Start doctor={doctor} /> : doctor.viaInvitation ? (
        <SignIn doctor={doctor} onDone={() => setEntered(true)} />
      ) : (
        <Card>
          <Alert title="Use your personal link">
            To start, open the personal link {doctor.name} sends you. It is made for your mobile number.
          </Alert>
          <p className="mt-3 text-sm text-muted">Already consulted on MeraApnaDoc on this device? Your consultations are here:</p>
          <LinkButton className="mt-2" variant="secondary" href="/patient">View my consultations</LinkButton>
        </Card>
      )}
      <Modal open={unavailable} title="Currently Unavailable" onClose={() => setUnavailable(false)}>
        <p>{doctor.name} is not accepting new consultations right now. No consultation has been started.</p>
        <Button onClick={() => setUnavailable(false)}>Close</Button>
      </Modal>
    </>
  );
}

/** The link carries the passcode; the patient types only the invited mobile number. */
function SignIn({ doctor, onDone }: { doctor: DoctorCard; onDone: () => void }) {
  const router = useRouter();
  const action = useAction();
  const [mobile, setMobile] = useState("");
  const [tried, setTried] = useState(false);

  return (
    <Card title="Verify your number">
      {doctor.patientFirstName && <p className="mb-3 text-sm">Hello {doctor.patientFirstName}, enter your mobile number to continue.</p>}
      <form noValidate className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        setTried(true);
        if (!isMobile(mobile)) return;
        if (await action.run(() => api.enterAsPatient(doctor.code, mobile))) {
          if (!doctor.accepting) router.push("/patient");
          else onDone();
        }
      }}>
        <Input label="Doctor code" value={doctor.code} readOnly hint="Filled in from your link." />
        {/* Only a mask is shown: the passcode itself stays in the link and is never put on screen. */}
        <Input label="Password" type="password" value="••••••••" readOnly autoComplete="off" hint="Filled in from your link." />
        <Input label="Your mobile number" required type="tel" inputMode="tel" autoComplete="tel" value={mobile}
          onChange={(e) => setMobile(e.target.value)} hint="Only the number your doctor invited can use this link."
          error={tried && !isMobile(mobile) ? "Enter a 10-digit mobile number." : undefined} />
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
          Continue to your details
        </Button>
      </div>
    </Card>
  );
}
