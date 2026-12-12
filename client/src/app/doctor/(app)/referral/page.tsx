"use client";

import { useState } from "react";
import { QueryView } from "@/components/interactive";
import { Alert, Button, Card, PageHeader, buttonClass } from "@/components/ui";
import { api } from "@/lib/api";
import { useQuery } from "@/lib/hooks";
import { acceptsNewConsultations, doctorName } from "@/lib/rules";
import type { Doctor } from "@/lib/types";

export default function Referral() {
  const query = useQuery("referral", api.getDoctor);
  return (
    <>
      <PageHeader title="Referral link" description="Share your link with patients." />
      <QueryView query={query}>{(doctor) => <Share doctor={doctor} />}</QueryView>
    </>
  );
}

function Share({ doctor }: { doctor: Doctor }) {
  const [status, setStatus] = useState("");
  // `doctor.code` comes from the signed-in doctor's own record.
  const link = `${window.location.origin}/r/${doctor.code}`;
  const message = `Consult ${doctorName(doctor.name)} on MeraApnaDoc: ${link}`;

  return (
    <div className="max-w-xl space-y-4">
      {!acceptsNewConsultations(doctor.service) && (
        <Alert tone="warning" title="Patients currently see “Currently Unavailable” when they open this link." />
      )}
      <Card title="Your link">
        <p className="rounded-xl bg-surface-2 p-3 font-mono text-sm break-all">{link}</p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <Button onClick={() => navigator.clipboard.writeText(link).then(
            () => setStatus("Link copied."),
            () => setStatus("Could not copy. Select the link and copy it."),
          )}>
            Copy link
          </Button>
          <a className={buttonClass("secondary")} href={`https://wa.me/?text=${encodeURIComponent(message)}`}
            target="_blank" rel="noopener noreferrer" onClick={() => setStatus("Opening WhatsApp…")}>
            Share on WhatsApp
          </a>
        </div>
        <p role="status" className="mt-2 text-sm text-muted">{status}</p>
      </Card>
    </div>
  );
}
