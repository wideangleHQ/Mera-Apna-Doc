"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { StatusBadge } from "@/components/consultation";
import { QueryView } from "@/components/interactive";
import { Alert, Badge, Card, Empty, Input, LinkButton, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useDebounced, useDraft, useQuery } from "@/lib/hooks";
import { acceptsNewConsultations, dateTime, doctorName, isClosed, phone } from "@/lib/rules";
import type { ConsultationView, PatientHit, SortOrder } from "@/lib/types";

type Tab = "new" | "open" | "history";

const who = (c: ConsultationView) => (c.forName === "Self" ? c.patientName ?? "Patient" : c.forName);
const hasResultsToReview = (c: ConsultationView) => c.tests.some((t) => t.status === "RESULTS_SUBMITTED");

/** New: needs the doctor now. Open: being handled or waiting on the patient. History: closed. */
function tabOf(c: ConsultationView): Tab {
  if (isClosed(c.status)) return "history";
  if (hasResultsToReview(c)) return "new";
  if (c.status === "ACTIVE" && c.submittedAt && !c.draft && c.versions.length === 0) return "new";
  return "open";
}

function pending(c: ConsultationView): string {
  if (isClosed(c.status)) return c.versions.length ? "Prescription sent" : "No prescription was sent";
  if (hasResultsToReview(c)) return "Test results to review";
  if (c.status === "AWAITING_RESULTS") return "Waiting for the patient's test results";
  if (!c.submittedAt) return "Waiting for the patient's details";
  if (c.draft) return "Draft saved. Continue the prescription";
  if (c.versions.length) return "Prescription sent. Close when done";
  return "Review and write the prescription";
}

const ACTION: Record<Tab, string> = { new: "Review Consultation", open: "Continue Consultation", history: "View Details" };

function Cards({ items, empty }: { items: ConsultationView[]; empty: string }) {
  if (!items.length) return <Empty title={empty} />;
  return (
    <ul className="grid gap-3 @3xl:grid-cols-2">
      {items.map((c) => (
        <li key={c.id} className="flex min-w-0 flex-col gap-3 card p-4 transition-shadow hover:shadow-pop">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-base font-semibold">{who(c)}</p>
              <p className="text-xs text-muted tabular-nums">{c.publicId} · {dateTime(c.createdAt)}</p>
            </div>
            <StatusBadge status={c.status} />
          </div>
          <p className="text-sm text-ink-2">{pending(c)}</p>
          <LinkButton href={`/doctor/consultations/${c.id}`} variant={tabOf(c) === "new" ? "primary" : "secondary"}
            className="mt-auto w-full sm:w-auto sm:self-start" aria-label={`${ACTION[tabOf(c)]}: ${who(c)}`}>
            {ACTION[tabOf(c)]}
          </LinkButton>
        </li>
      ))}
    </ul>
  );
}

/** Looks only at the signed-in doctor's own patients. The number is masked: it is searched, not shown in full. */
function PatientSearch({ sort }: { sort: SortOrder }) {
  const [text, setText] = useState("");
  const [done, setDone] = useState<{ q: string; hits: PatientHit[]; error?: string }>({ q: "", hits: [] });
  const q = useDebounced(text.trim(), 350);

  useEffect(() => {
    if (q.length < 2) return;
    let stale = false;
    api.searchDoctorPatients(q, sort).then(
      (hits) => { if (!stale) setDone({ q: `${sort} ${q}`, hits }); },
      () => { if (!stale) setDone({ q: `${sort} ${q}`, hits: [], error: "Search failed. Try again." }); },
    );
    return () => { stale = true; };
  }, [q, sort]);

  const searching = text.trim().length >= 2;
  const state = { ...done, loading: done.q !== `${sort} ${q}` || q !== text.trim() };
  return (
    <section aria-label="Search patients" className="space-y-3">
      <Input label="Search patients" type="search" value={text} onChange={(e) => setText(e.target.value)}
        placeholder="Search by Patient Name or Phone Number..." autoComplete="off" />
      {searching && (
        <div role="status" aria-live="polite">
          {state.loading ? <p className="text-sm text-muted">Searching…</p>
            : state.error ? <Alert tone="error" title={state.error} />
            : !state.hits.length ? <Empty title="No patients found" />
            : (
              <ul className="divide-y divide-line card">
                {state.hits.map((h) => (
                  <li key={h.consultationId} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                    <span className="min-w-0">
                      <b className="block truncate">{h.name}</b>
                      <span className="text-muted tabular-nums">{phone(h.mobile)} · Last consultation {dateTime(h.lastConsultedAt)}</span>
                    </span>
                    <LinkButton href={`/doctor/consultations/${h.consultationId}`} variant="secondary">View Past Consultation Details</LinkButton>
                  </li>
                ))}
              </ul>
            )}
        </div>
      )}
      {text.trim().length === 1 && <p className="text-sm text-muted">Type at least 2 characters.</p>}
    </section>
  );
}

export default function Dashboard() {
  const [tab, setTab] = useState<Tab>("new");
  // Kept for the browser tab, so it survives switching tabs and coming back from a consultation.
  const [{ sort }, setSort] = useDraft<{ sort: SortOrder }>("dashboard-sort", { sort: "newest" });
  const query = useQuery("dashboard", async () => ({
    doctor: await api.getDoctor(),
    consultations: await api.listDoctorConsultations(),
  }));
  return (
    <QueryView query={query}>
      {({ doctor, consultations }) => {
        const sorted = [...consultations].sort((a, b) => (sort === "newest" ? -1 : 1) * (Date.parse(a.createdAt) - Date.parse(b.createdAt)));
        const by = (t: Tab) => sorted.filter((c) => tabOf(c) === t);
        const tabs: [Tab, string, string][] = [["new", "New / Action Required", "No consultations need action"],
          ["open", "Open / In Progress", "Nothing in progress"], ["history", "History / Completed", "Nothing completed recently"]];
        return (
          <>
            <PageHeader title={doctorName(doctor.name)} description={doctor.department}
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={doctor.nmc === "VERIFIED" ? "success" : "warning"}>
                    {doctor.nmc === "VERIFIED" ? "NMC verified" : "NMC verification pending"}
                  </Badge>
                  <LinkButton href="/doctor/referral" variant="secondary">Share referral link</LinkButton>
                </div>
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
                <Link className="font-semibold text-accent underline" href="/doctor/account">Add it in your profile</Link>. You need it to send prescriptions.
              </Alert>
            )}
            {!doctor.hasBank && (
              <Alert title="Add your bank details">
                <Link className="font-semibold text-accent underline" href="/doctor/account">Add them in your profile</Link>. This is a reminder only.
              </Alert>
            )}

            <PatientSearch sort={sort} />

            <Card>
              <div role="tablist" aria-label="Consultations" className="mb-4 grid grid-cols-3 gap-1 rounded-2xl border border-line bg-surface p-1.5 shadow-card">
                {tabs.map(([id, text]) => (
                  <button key={id} role="tab" type="button" id={`tab-${id}`} aria-selected={tab === id} aria-controls="tabpanel"
                    onClick={() => setTab(id)}
                    className="flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 px-1 py-1.5 text-center text-xs leading-tight font-medium text-ink-2 sm:flex-row sm:gap-2 sm:px-3 sm:text-sm focus-visible:outline-2 focus-visible:outline-accent rounded-xl aria-selected:bg-teal aria-selected:font-bold aria-selected:text-on-teal">
                    {text}
                    <span className="rounded-full bg-surface-2 px-2 text-xs text-ink tabular-nums ring-1 ring-line">{by(id).length}</span>
                  </button>
                ))}
              </div>
              <div className="mb-3 flex justify-end">
                <label className="flex min-h-11 w-full items-center justify-end gap-2 text-sm text-muted">
                  Sort
                  <select value={sort} onChange={(e) => setSort({ sort: e.target.value === "oldest" ? "oldest" : "newest" })}
                    className="min-h-11 rounded-xl border border-line-strong bg-surface px-3 text-base text-ink">
                    <option value="newest">Newest first</option>
                    <option value="oldest">Oldest first</option>
                  </select>
                </label>
              </div>
              <div role="tabpanel" id="tabpanel" aria-labelledby={`tab-${tab}`} className="@container">
                <Cards items={by(tab)} empty={tabs.find(([id]) => id === tab)![2]} />
              </div>
              {tab === "history" && (
                <p className="mt-3 text-xs text-muted">Closed consultations stay here for 7 days, then leave your dashboard.</p>
              )}
            </Card>
          </>
        );
      }}
    </QueryView>
  );
}
