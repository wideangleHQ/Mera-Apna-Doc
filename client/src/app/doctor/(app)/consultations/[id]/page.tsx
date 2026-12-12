"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { CaseFiles } from "@/components/case-files";
import { StatusBadge, TestList, Versions } from "@/components/consultation";
import { QueryView } from "@/components/interactive";
import { PrescriptionEditor } from "@/components/prescription-editor";
import { Alert, BackLink, Button, Card, Details, LinkButton, PageHeader, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { date, dateTime, isClosed } from "@/lib/rules";
import type { ConsultationView, TestRequest } from "@/lib/types";

export default function DoctorConsultation() {
  const { id } = useParams<{ id: string }>();
  const query = useQuery(`doctor-${id}`, () => api.getConsultation(id, "doctor"));
  return (
    <>
      <BackLink href="/doctor">Dashboard</BackLink>
      <QueryView query={query}>{(c) => <Workspace c={c} />}</QueryView>
    </>
  );
}

function Workspace({ c }: { c: ConsultationView }) {
  const open = !isClosed(c.status);
  return (
    <div lang="en" className="space-y-5">
      <PageHeader title={`Consultation ${c.publicId}`} description={`For: ${c.forName} · Started ${date(c.createdAt)}`}
        actions={<StatusBadge status={c.status} />} />
      {!open && c.closedAt && (
        <Alert title={`Closed ${date(c.closedAt)}`}>Media and documents stay available to you for 7 days after closure.</Alert>
      )}

      {/* Record on the left, actions on the right when the workspace is wide enough. */}
      <div className="grid items-start gap-5 @4xl:grid-cols-2">
      <div className="min-w-0 space-y-5">
      <Card title="Patient">
        <Details className="grid-cols-1 @md:grid-cols-2" items={[
          ["Name", c.forName === "Self" ? c.patientName : c.forName],
          ["Consultation ID", c.publicId],
          ["Age", c.patientInfo?.age != null ? `${c.patientInfo.age} years` : undefined],
          ["Gender", c.patientInfo?.gender ? c.patientInfo.gender.charAt(0) + c.patientInfo.gender.slice(1).toLowerCase() : undefined],
          ["Relationship", c.patientInfo?.relationship ? c.patientInfo.relationship.charAt(0) + c.patientInfo.relationship.slice(1).toLowerCase() : undefined],
          ["Consultation date", dateTime(c.createdAt)],
        ].filter(([, v]) => v) as [string, string][]} />
      </Card>
      <Card title="Patient's submission">
        {c.submittedAt ? (
          <Details className="grid-cols-1" items={[
            ["Problem", c.problem],
            ["Symptoms", c.symptoms],
          ]} />
        ) : <p className="text-sm text-muted">The patient has not sent details yet.</p>}
        <h3 className="mt-4 mb-2 text-sm font-semibold">Files</h3>
        <CaseFiles c={c} as="doctor" />
      </Card>

      {c.tests.length > 0 && <TestList tests={c.tests} />}
      {open && api.reviewTestResults && <TestActions id={c.id} tests={c.tests} />}
      {c.versions.length > 0 && (
        <Card title="Sent prescriptions">
          <Versions versions={c.versions} onPdf={api.openPrescriptionPdf && ((v) => api.openPrescriptionPdf!(c.id, v, "doctor"))} />
        </Card>
      )}
      </div>
      {open && (
        <div className="min-w-0 space-y-5">
          <RequestTests id={c.id} />
          <CloseActions id={c.id} />
        </div>
      )}
      </div>
      {open && <PrescriptionEditor c={c} />}
    </div>
  );
}

function RequestTests({ id }: { id: string }) {
  return (
    <Card title="Request tests">
      <p className="mb-3 text-sm text-muted">Pick investigations from the catalogue and add instructions. The consultation stays open until the patient uploads the results.</p>
      <LinkButton href={`/doctor/consultations/${id}/tests`} variant="secondary">New Test Order</LinkButton>
    </Card>
  );
}

function TestActions({ id, tests }: { id: string; tests: TestRequest[] }) {
  const action = useAction();
  const [reason, setReason] = useState("");
  const submitted = tests.filter((t) => t.status === "RESULTS_SUBMITTED");
  const waiting = tests.filter((t) => t.status === "REQUESTED");
  if (!submitted.length && !waiting.length) return null;
  return (
    <Card title="Test results">
      <ul className="space-y-3">
        {submitted.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="min-w-0 whitespace-pre-wrap">{t.tests}</span>
            <Button variant="secondary" disabled={action.pending} onClick={() => action.run(() => api.reviewTestResults!(id, t.id))}>
              Mark reviewed
            </Button>
          </li>
        ))}
        {waiting.map((t) => (
          <li key={t.id} className="space-y-2 text-sm">
            <p className="whitespace-pre-wrap">{t.tests} <span className="text-muted">· waiting for the patient</span></p>
            {api.cancelTestRequest && (
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 grow">
                  <Textarea label="Reason for cancelling" optional rows={1} value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>
                <Button variant="secondary" disabled={action.pending}
                  onClick={async () => { if (await action.run(() => api.cancelTestRequest!(id, t.id, reason))) setReason(""); }}>
                  Cancel request
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {action.error && <div className="mt-3"><Alert tone="error" title={action.error} /></div>}
    </Card>
  );
}

// BR-20: closing has no confirmation step.
function CloseActions({ id }: { id: string }) {
  const action = useAction();
  return (
    <Card title="Close consultation">
      <p className="mb-3 text-sm text-muted">
        Closing is immediate, with no confirmation step. The patient loses access to uploaded files, and any unsent
        prescription is discarded.
      </p>
      {action.error && <Alert tone="error" title={action.error} />}
      <div className="flex flex-wrap gap-2">
        <Button variant="danger" pending={action.pending} onClick={() => action.run(() => api.closeConsultation(id, "END"))}>
          End consultation
        </Button>
        <Button variant="secondary" disabled={action.pending}
          onClick={() => action.run(() => api.closeConsultation(id, "NO_ACTION"))}>
          No action needed – Close consult
        </Button>
      </div>
    </Card>
  );
}
