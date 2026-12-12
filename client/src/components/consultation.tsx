"use client";

import { useRouter } from "next/navigation";
import { useState, type ComponentProps } from "react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { CONSULTATION_FEE, STATUS_LABEL, date, rupees } from "@/lib/rules";
import { describeEntry } from "@/lib/rx/format";
import type { PrescriptionSnapshot } from "@/lib/rx/types";
import type { ConsultationStatus, PrescriptionVersion, TestRequest } from "@/lib/types";
import { Modal } from "./interactive";
import { PrescriptionPreview } from "./rx-document";
import { Alert, Badge, Button, Card } from "./ui";

export const StatusBadge = ({ status }: { status: ConsultationStatus }) => (
  <Badge tone={status === "ACTIVE" ? "info" : status === "AWAITING_RESULTS" || status === "NOT_ACTIVATED" ? "warning" : "neutral"}>
    {STATUS_LABEL[status]}
  </Badge>
);

export function Versions({ versions, printable, onPdf }: {
  versions: PrescriptionVersion[]; printable?: boolean;
  /** Backend: open the server-generated PDF of a version (the authoritative copy). */
  onPdf?: (version: number) => Promise<void>;
}) {
  const pdf = useAction();
  return (
    <ol className="space-y-3">
      {[...versions].reverse().map((v, i) => (
        <li key={v.version} lang="en" className={`rounded-xl border border-line p-4 text-sm ${printable && i === 0 && !v.snapshot ? "printable" : ""}`}>
          <p className="font-semibold">Version {v.version} · {date(v.sentAt)}{i === 0 ? " · Latest" : ""}</p>
          <dl className="mt-2 max-w-prose space-y-2">
            {v.snapshot?.rx.diagnosis && (
              <div><dt className="text-muted">Diagnosis</dt><dd className="whitespace-pre-wrap">{v.snapshot.rx.diagnosis}</dd></div>
            )}
            {!!v.snapshot?.rx.medicines.length && (
              <div>
                <dt className="text-muted">Medicines</dt>
                {v.snapshot.rx.medicines.map((m) => {
                  const d = describeEntry(m, v.snapshot!, v.snapshot!.english);
                  return <dd key={m.key}>{d.title} — {[...d.facts.map(([, value]) => value), ...d.instructions].join(", ")}</dd>;
                })}
              </div>
            )}
            {([["Prescription", v.prescription], ["Advice", v.advice], ["Follow-up", v.followUp]] as const).map(
              ([term, value]) => value && (
                <div key={term}>
                  <dt className="text-muted">{term}</dt>
                  <dd className="whitespace-pre-wrap">{value}</dd>
                </div>
              ),
            )}
          </dl>
          {v.snapshot && <IssuedDocument snapshot={v.snapshot} initiallyOpen={!!printable && i === 0} />}
          {onPdf && (
            <Button variant="secondary" className="mt-3" pending={pdf.pending} onClick={() => pdf.run(() => onPdf(v.version))}>
              Open PDF
            </Button>
          )}
        </li>
      ))}
      {pdf.error && <li><Alert tone="error" title={pdf.error} /></li>}
    </ol>
  );
}

function IssuedDocument({ snapshot, initiallyOpen }: { snapshot: PrescriptionSnapshot; initiallyOpen: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <div className="mt-3 space-y-3">
      <Button variant="secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide A4 prescription" : "View A4 prescription"}
      </Button>
      {open && <PrescriptionPreview snapshot={snapshot} />}
    </div>
  );
}

export function TestList({ tests }: { tests: TestRequest[] }) {
  return (
    <Card title="Test requests">
      <ul className="space-y-2">
        {tests.map((t) => (
          <li key={t.id} className="rounded-xl bg-surface-2 p-3 text-sm">
            {t.items ? (
              <ul className="space-y-1">
                {t.items.map((i) => (
                  <li key={i.name}>{i.name}{i.notes && ` (${i.notes})`} {i.custom && <Badge tone="warning">Custom</Badge>}</li>
                ))}
              </ul>
            ) : <p className="whitespace-pre-wrap">{t.tests}</p>}
            {t.instructions && <p className="mt-1 whitespace-pre-wrap text-ink-2">Instructions: {t.instructions}</p>}
            <p className="mt-1 text-muted tabular-nums">
              Requested {date(t.requestedAt)} · {t.resultsAt ? `Results received ${date(t.resultsAt)}` : "Waiting for the patient"}
              {t.status === "REVIEWED" && " · Reviewed by the doctor"}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Starts a new paid consultation, or shows "Currently Unavailable" (REF-05, PRO-06). */
export function StartConsultation({ code, label, ...props }: { code: string; label: string } & ComponentProps<typeof Button>) {
  const router = useRouter();
  const action = useAction();
  const [unavailable, setUnavailable] = useState(false);
  return (
    <div className="space-y-2">
      <Button {...props} pending={action.pending} onClick={() => action.run(async () => {
        if (!(await api.resolveReferral(code)).accepting) return setUnavailable(true);
        const id = await api.startConsultation(code);
        router.push(`/patient/consultations/${id}/pay`);
      })}>
        {label} · {rupees(CONSULTATION_FEE)}
      </Button>
      {action.error && <Alert tone="error" title={action.error} />}
      <Modal open={unavailable} title="Currently Unavailable" onClose={() => setUnavailable(false)}>
        <p>This doctor is not accepting new consultations right now. Consultations you already have are not affected.</p>
        <Button onClick={() => setUnavailable(false)}>Close</Button>
      </Modal>
    </div>
  );
}

const STEPS = ["Payment", "Your details", "Doctor review", "Closed"];

/** Where a patient is in the documented flow. These are not new statuses. */
export function Steps({ status, submitted }: { status: ConsultationStatus; submitted: boolean }) {
  const current = status === "NOT_ACTIVATED" ? 0 : status.startsWith("CLOSED") ? 3 : submitted ? 2 : 1;
  return (
    <ol aria-label="Consultation progress" className="grid grid-cols-4 gap-1.5">
      {STEPS.map((step, i) => (
        <li key={step} aria-current={i === current ? "step" : undefined}
          className={`min-w-0 border-t-4 pt-1.5 text-xs leading-tight font-medium ${
            i === current ? "border-teal text-ink" : i < current ? "border-teal/50 text-ink-2" : "border-line text-muted"
          }`}>
          {step}
        </li>
      ))}
    </ol>
  );
}
