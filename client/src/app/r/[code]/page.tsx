"use client";

import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Modal, QueryView } from "@/components/interactive";
import { Alert, Button, Card, Input, PageHeader, Pending, Select } from "@/components/ui";
import { Logo } from "@/components/logo";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { CONSULTATION_FEE, isMobile, rupees } from "@/lib/rules";
import { LANGUAGE_MASTER } from "@/lib/rx/masters";
import type { DoctorCard } from "@/lib/types";

export default function ReferralEntry() {
  const { code } = useParams<{ code: string }>();
  const query = useQuery(`referral-${code}`, () => api.resolveReferral(code));
  return (
    <main className="mx-auto max-w-md space-y-4 p-4 pb-24 sm:py-10">
      <Logo />
      <QueryView query={query}>{(doctor) => <Entry doctor={doctor} />}</QueryView>
    </main>
  );
}

function Entry({ doctor }: { doctor: DoctorCard }) {
  const router = useRouter();
  const action = useAction();
  const [mobile, setMobile] = useState("");
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("en");
  const [tried, setTried] = useState(false);
  const [unavailable, setUnavailable] = useState(!doctor.accepting);

  return (
    <>
      <PageHeader title={`Consult ${doctor.name}`} description={`Consultation fee: ${rupees(CONSULTATION_FEE)}`} />
      {!doctor.accepting && (
        <Alert title="Currently Unavailable">This doctor is not accepting new consultations right now.</Alert>
      )}
      <Card>
        <form noValidate className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          setTried(true);
          if (!isMobile(mobile) || !name.trim()) return;
          await action.run(async () => {
            await api.enterAsPatient(doctor.code, mobile, name, language);
            if (!doctor.accepting) return router.push("/patient");
            router.push(`/patient/consultations/${await api.startConsultation(doctor.code)}/pay`);
          });
        }}>
          <Input label="Doctor code" value={doctor.code} readOnly hint="Filled in from your link." />
          <Input label="Your full name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)}
            hint="Printed on your prescriptions. If you already have a profile, your saved name is kept."
            error={tried && !name.trim() ? "Enter your name." : undefined} />
          <Select label="Your language" value={language}
            hint="Chosen once and cannot be changed. If you already have a profile, your saved language is kept." onChange={(e) => setLanguage(e.target.value)}>
            {LANGUAGE_MASTER.map((l) => <option key={l.languageCode} value={l.languageCode}>{l.nativeLanguageName}</option>)}
          </Select>
          <Input label="Your mobile number" type="tel" inputMode="tel" autoComplete="tel" value={mobile}
            onChange={(e) => setMobile(e.target.value)}
            error={tried && !isMobile(mobile) ? "Enter a 10-digit mobile number." : undefined} />
          <Pending id="OI-10">How we confirm that this number is yours (for example a one-time code) is not decided.</Pending>
          {action.error && <Alert tone="error" title={action.error} />}
          <Button type="submit" className="w-full" pending={action.pending}>
            {doctor.accepting ? "Continue to payment" : "View my consultations"}
          </Button>
        </form>
      </Card>
      <Modal open={unavailable} title="Currently Unavailable" onClose={() => setUnavailable(false)}>
        <p>{doctor.name} is not accepting new consultations right now. No consultation has been started.</p>
        <Button onClick={() => setUnavailable(false)}>Close</Button>
      </Modal>
    </>
  );
}
