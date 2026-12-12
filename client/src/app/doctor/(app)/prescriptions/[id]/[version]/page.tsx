"use client";

import { useParams } from "next/navigation";
import { Versions } from "@/components/consultation";
import { QueryView } from "@/components/interactive";
import { Alert, BackLink, Card, LinkButton, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useQuery } from "@/lib/hooks";
import { date } from "@/lib/rules";

/** One issued version, shown from its saved snapshot. Nothing here is regenerated from today's profile or catalogue. */
export default function ViewPrescription() {
  const { id, version } = useParams<{ id: string; version: string }>();
  const query = useQuery(`rx-${id}-${version}`, () => api.getConsultation(id, "doctor"));
  return (
    <div lang="en" className="space-y-5">
      <BackLink href="/doctor/prescriptions">Prescription History</BackLink>
      <QueryView query={query}>
        {(c) => {
          const v = c.versions.find((x) => String(x.version) === version);
          if (!v) return <Alert tone="error" title="Prescription not found" />;
          return (
            <>
              <PageHeader title={`Prescription ${c.publicId}`} description={`${c.forName === "Self" ? c.patientName : c.forName} · Version ${v.version} · Issued ${date(v.sentAt)}`}
                actions={<LinkButton variant="secondary" href={`/doctor/consultations/${c.id}`}>Open consultation</LinkButton>} />
              <Card>
                <Versions versions={[v]} printable onPdf={api.openPrescriptionPdf && ((n) => api.openPrescriptionPdf!(c.id, n, "doctor"))} />
              </Card>
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
