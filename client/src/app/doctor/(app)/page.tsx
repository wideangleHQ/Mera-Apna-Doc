"use client";

import Link from "next/link";
import { StatusBadge } from "@/components/consultation";
import { QueryView } from "@/components/interactive";
import { Alert, Badge, Card, Empty, LinkButton, Metric, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useQuery } from "@/lib/hooks";
import { acceptsNewConsultations, date, doctorName, isClosed } from "@/lib/rules";
import type { ConsultationView } from "@/lib/types";

// A table when there is room, stacked rows when there is not (design.md 7.4).
function ConsultationList({ items, empty }: { items: ConsultationView[]; empty: string }) {
  if (!items.length) return <Empty title={empty} />;
  return (
    <table className="w-full text-left text-sm @max-2xl:block">
      <thead className="text-xs text-muted @max-2xl:sr-only">
        <tr className="border-b border-line">
          {["Consultation", "For", "Problem", "Started", "Status"].map((h) => (
            <th key={h} scope="col" className="py-2 pr-4 font-medium">{h}</th>
          ))}
        </tr>
      </thead>
      <tbody className="@max-2xl:block">
        {items.map((c) => (
          <tr key={c.id}
            className="relative border-b border-line last:border-0 hover:bg-surface-2 @max-2xl:flex @max-2xl:flex-wrap @max-2xl:items-center @max-2xl:gap-x-3 @max-2xl:py-3">
            <td className="py-3 pr-4 font-semibold whitespace-nowrap tabular-nums @max-2xl:p-0">
              {/* The link covers the whole row. */}
              <Link href={`/doctor/consultations/${c.id}`} className="text-accent after:absolute after:inset-0">{c.publicId}</Link>
            </td>
            <td className="py-3 pr-4 @max-2xl:p-0">{c.forName}</td>
            <td className="py-3 pr-4 text-ink-2 @max-2xl:order-last @max-2xl:w-full @max-2xl:p-0">
              {c.problem ?? "Waiting for the patient's details"}
            </td>
            <td className="py-3 pr-4 whitespace-nowrap text-muted tabular-nums @max-2xl:p-0">{date(c.createdAt)}</td>
            <td className="py-3 @max-2xl:ml-auto @max-2xl:p-0"><StatusBadge status={c.status} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function Dashboard() {
  const query = useQuery("dashboard", async () => ({
    doctor: await api.getDoctor(),
    consultations: await api.listDoctorConsultations(),
  }));
  return (
    <QueryView query={query}>
      {({ doctor, consultations }) => (
        <>
          <PageHeader title={doctorName(doctor.name)} description={doctor.department}
            actions={
              <Badge tone={doctor.nmc === "VERIFIED" ? "success" : "warning"}>
                {doctor.nmc === "VERIFIED" ? "NMC verified" : "NMC verification pending"}
              </Badge>
            } />
          {doctor.nmc === "PENDING" && (
            <Alert title="Your registration is being verified">You can use every feature meanwhile.</Alert>
          )}
          {!acceptsNewConsultations(doctor.service) && (
            <Alert tone="warning"
              title={doctor.service === "BUFFER" ? "Payment overdue: 1-day buffer" : "Paused for new consultations"}>
              <p>New consultations are blocked. Existing consultations continue as usual.</p>
              <Link className="font-semibold text-accent underline" href="/doctor/subscription">Pay dues</Link>
            </Alert>
          )}
          {api.uploadDoctorFile && !doctor.signatureName && (
            <Alert tone="warning" title="Upload your signature">
              <Link className="font-semibold text-accent underline" href="/doctor/account">Add it in Account</Link>. You need it to send prescriptions.
            </Alert>
          )}
          {!doctor.hasBank && api.saveBankDetails && (
            <Alert title="Add your bank details">
              <Link className="font-semibold text-accent underline" href="/doctor/account">Add them in Account</Link>. This is a reminder only.
            </Alert>
          )}
          <dl className="grid grid-cols-1 divide-y divide-line rounded-2xl border border-line bg-surface @md:grid-cols-3 @md:divide-x @md:divide-y-0 *:p-4 sm:*:px-6">
            <Metric label="Active" value={consultations.filter((c) => c.status === "ACTIVE").length} />
            <Metric label="Awaiting test results" value={consultations.filter((c) => c.status === "AWAITING_RESULTS").length} />
            <Metric label="Closed in the last 7 days" value={consultations.filter((c) => isClosed(c.status)).length} />
          </dl>
          <Card title="Active consultations"
            actions={<LinkButton href="/doctor/referral" variant="secondary">Share referral link</LinkButton>}>
            <ConsultationList items={consultations.filter((c) => !isClosed(c.status))} empty="No active consultations" />
          </Card>
          <Card title="Closed in the last 7 days">
            <ConsultationList items={consultations.filter((c) => isClosed(c.status))} empty="Nothing closed recently" />
          </Card>
        </>
      )}
    </QueryView>
  );
}
