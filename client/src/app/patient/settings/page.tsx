"use client";

import { useRouter } from "next/navigation";
import { QueryView } from "@/components/interactive";
import { Alert, Button, Card, Input, PageHeader, Pending, Select } from "@/components/ui";
import { useState } from "react";
import { ThemeToggle } from "@/components/theme";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { findLanguage } from "@/lib/rx/format";
import { LANGUAGE_MASTER } from "@/lib/rx/masters";

export default function Settings() {
  const router = useRouter();
  const query = useQuery("settings", api.getPatient);
  const action = useAction();
  return (
    <>
      <PageHeader title="Settings" />
      <QueryView query={query}>
        {(patient) => (
          <Card title="Your details" className="max-w-xl">
            <div className="space-y-3">
              <p className="text-sm"><span className="text-muted">Mobile number:</span> {patient.mobile}</p>
              <NameForm key={patient.name} saved={patient.name ?? ""} />
              {api.setPatientLanguage ? <LanguageForm key={patient.language} saved={patient.language} /> : (
                <>
                  <p className="text-sm">
                    <span className="text-muted">Your language:</span>{" "}
                    <span lang={patient.language}>{findLanguage(patient.language).nativeLanguageName}</span>
                  </p>
                  <p className="text-xs text-muted">
                    Your prescriptions use this language. It was chosen when your profile was created and cannot be changed.
                  </p>
                </>
              )}
              <Pending id="OI-11, OI-16">App screens are shown in English until translations are approved.</Pending>
            </div>
          </Card>
        )}
      </QueryView>
      <Card title="Appearance" className="max-w-xl"><ThemeToggle /></Card>
      {action.error && <Alert tone="error" title={action.error} />}
      <Button variant="secondary" pending={action.pending} onClick={async () => {
        if (await action.run(() => api.signOut("patient"))) router.push("/");
      }}>
        Sign out
      </Button>
    </>
  );
}

function LanguageForm({ saved }: { saved: string }) {
  const action = useAction();
  const [language, setLanguage] = useState(saved);
  return (
    <form className="space-y-2" onSubmit={(e) => {
      e.preventDefault();
      action.run(() => api.setPatientLanguage!(language));
    }}>
      <Select label="Your language" value={language} onChange={(e) => setLanguage(e.target.value)}
        hint="New prescriptions are also given in this language. Prescriptions already sent do not change.">
        {LANGUAGE_MASTER.map((l) => <option key={l.languageCode} value={l.languageCode}>{l.nativeLanguageName}</option>)}
      </Select>
      {action.error && <Alert tone="error" title={action.error} />}
      <Button type="submit" variant="secondary" pending={action.pending} disabled={language === saved}>Save language</Button>
    </form>
  );
}

function NameForm({ saved }: { saved: string }) {
  const action = useAction();
  const [name, setName] = useState(saved);
  return (
    <form className="space-y-2" onSubmit={(e) => {
      e.preventDefault();
      action.run(() => api.setPatientName(name));
    }}>
      <Input label="Your full name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)}
        hint="Used on new prescriptions. Prescriptions already sent do not change." />
      {action.error && <Alert tone="error" title={action.error} />}
      <Button type="submit" variant="secondary" pending={action.pending} disabled={!name.trim() || name.trim() === saved}>
        Save name
      </Button>
    </form>
  );
}
