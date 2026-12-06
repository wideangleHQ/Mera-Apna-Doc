"use client";

import { useState } from "react";
import { Invitations } from "@/components/invitations";
import { QueryView } from "@/components/interactive";
import { Alert, Button, Card, PageHeader, Pending, buttonClass } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { LANGUAGES, acceptsNewConsultations, doctorName } from "@/lib/rules";
import type { Doctor } from "@/lib/types";

export default function Referral() {
  const query = useQuery("referral", api.getDoctor);
  return (
    <>
      <PageHeader title="Referral link" description="Patients can start a consultation only through your link." />
      <QueryView query={query}>{(doctor) => <Share doctor={doctor} />}</QueryView>
    </>
  );
}

function Share({ doctor }: { doctor: Doctor }) {
  const action = useAction();
  const [copied, setCopied] = useState("");
  const link = `${window.location.origin}/r/${doctor.code}`;
  const message = `Consult ${doctorName(doctor.name)} on MeraApnaDoc: ${link}`;

  return (
    <div className="grid items-start gap-5 @4xl:grid-cols-2">
      {!acceptsNewConsultations(doctor.service) && (
        <div className="@4xl:col-span-2"><Alert tone="warning" title="Patients currently see “Currently Unavailable” when they open this link." /></div>
      )}
      <Invitations />
      <Card title="Your link">
        <p className="rounded-xl bg-surface-2 p-3 font-mono text-sm break-all">{link}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={() => navigator.clipboard.writeText(link).then(
            () => setCopied("Link copied."),
            () => setCopied("Could not copy. Select the link and copy it."),
          )}>
            Copy link
          </Button>
          <a className={buttonClass("secondary")}
            href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
            Share on WhatsApp
          </a>
        </div>
        <p role="status" className="mt-2 text-sm text-muted">{copied}</p>
        <p className="mt-2 text-sm"><span className="text-muted">Message:</span> {message}</p>
        <div className="mt-2"><Pending id="OI-16">The final WhatsApp message wording has not been supplied.</Pending></div>
        {api.createInvitation && (
          <div className="mt-2">
            <Alert title="Patients sign in with a personal invitation">
              This link shows your profile. To consult you, a patient needs the personal link you create under Invite a patient.
            </Alert>
          </div>
        )}
      </Card>
      <Card title="Invitation languages">
        <fieldset disabled={action.pending}>
          <legend className="mb-2 text-sm text-muted">English is always included.</legend>
          <div className="grid grid-cols-2 gap-x-3 sm:grid-cols-3">
            {Object.entries(LANGUAGES).map(([code, label]) => (
              <label key={code} className="flex min-h-10 items-center gap-2 text-sm">
                <input type="checkbox" checked={doctor.languages.includes(code)} disabled={code === "en"}
                  onChange={(e) => action.run(() => api.setInvitationLanguages(
                    e.target.checked ? [...doctor.languages, code] : doctor.languages.filter((c) => c !== code),
                  ))} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {action.error && <Alert tone="error" title={action.error} />}
        <div className="mt-2">
          <Pending id="OI-16">The language list is provisional, and translated message text is not available yet.</Pending>
        </div>
      </Card>
    </div>
  );
}
