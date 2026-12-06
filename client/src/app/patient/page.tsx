"use client";

import { StartConsultation, StatusBadge } from "@/components/consultation";
import { QueryView } from "@/components/interactive";
import { Card, Empty, LinkButton, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useQuery } from "@/lib/hooks";
import { date, isClosed } from "@/lib/rules";
import type { ConsultationView } from "@/lib/types";

/** The one thing the patient has to do now, if any. */
function nextStep(c: ConsultationView) {
  if (c.status === "NOT_ACTIVATED") return c.payment === "UNDER_VERIFICATION" ? "check your payment status" : "complete payment";
  if (c.status === "ACTIVE" && !c.submittedAt) return "tell your doctor what is wrong";
  if (c.status === "AWAITING_RESULTS") return "upload your test results";
  return null;
}

export default function PatientHome() {
  const query = useQuery("patient-home", api.listPatientConsultations);
  return (
    <>
      <PageHeader title="My consultations" />
      <QueryView query={query}>
        {(items) =>
          items.length === 0 ? (
            <Empty title="No consultations yet">Open your doctor&apos;s referral link to start one.</Empty>
          ) : (
            <ul className="grid gap-4 lg:grid-cols-2">
              {items.map((c) => (
                <li key={c.id}>
                  <Card className="flex h-full flex-col justify-between">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        {/* Doctor photo placeholder; patients see name and photo only (PRO-04, PRO-05). */}
                        <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-full bg-teal/15 font-bold text-accent">
                          {c.doctorName.slice(4, 5)}
                        </span>
                        <div>
                          <h2 className="font-semibold">{c.doctorName}</h2>
                          <p className="text-sm text-muted">{c.publicId ?? "ID assigned after payment"}</p>
                          <p className="text-sm text-muted">{c.forName} · {date(c.createdAt)}</p>
                        </div>
                      </div>
                      <StatusBadge status={c.status} />
                    </div>
                    {nextStep(c) && <p className="mt-4 text-sm font-semibold">Next: {nextStep(c)}</p>}
                    <div className="mt-4 flex flex-wrap items-start gap-2">
                      {c.status === "NOT_ACTIVATED" ? (
                        <LinkButton href={`/patient/consultations/${c.id}/pay`}>Go to payment</LinkButton>
                      ) : (
                        <LinkButton href={`/patient/consultations/${c.id}`}>Open</LinkButton>
                      )}
                      {isClosed(c.status) && (
                        <StartConsultation code={c.doctorCode} label="Consult Again" variant="secondary" />
                      )}
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )
        }
      </QueryView>
    </>
  );
}
