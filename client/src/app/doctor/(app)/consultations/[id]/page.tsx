"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { StatusBadge, TestList, Versions } from "@/components/consultation";
import { QueryView } from "@/components/interactive";
import { PrescriptionEditor } from "@/components/prescription-editor";
import { Alert, BackLink, Button, Card, Details, PageHeader, Pending, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useDraft, useQuery } from "@/lib/hooks";
import { date, isClosed } from "@/lib/rules";
import type { ConsultationView } from "@/lib/types";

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
      <Card title="Patient's submission">
        {c.submittedAt ? (
          <Details className="grid-cols-1" items={[
            ["Problem", c.problem],
            ["Symptoms", c.symptoms],
            ["Files", c.files.length ? c.files.map((f) => `${f.name}${f.testId ? " (test result)" : ""}`).join("\n") : "None"],
          ]} />
        ) : <p className="text-sm text-muted">The patient has not sent details yet.</p>}
        {c.files.length > 0 && <p className="mt-3 text-sm text-muted">File preview needs the backend; only names are shown.</p>}
      </Card>

      {c.tests.length > 0 && <TestList tests={c.tests} />}
      {c.versions.length > 0 && <Card title="Sent prescriptions"><Versions versions={c.versions} /></Card>}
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
  const action = useAction();
  const [draft, set, clear] = useDraft(`tests-${id}`, { tests: "" });
  const [sent, setSent] = useState(false);
  return (
    <Card title="Request tests">
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        setSent(false);
        if (await action.run(() => api.requestTests(id, draft.tests.trim()))) {
          set({ tests: "" });
          clear();
          setSent(true);
        }
      }}>
        <Textarea label="Tests needed" rows={3} value={draft.tests} onChange={(e) => set({ tests: e.target.value })}
          hint="The patient has 7 days to upload results, or the consultation closes automatically." />
        <Pending id="OI-06">When the 7 days start, and whether a further request restarts them, is not decided.</Pending>
        {action.error && <Alert tone="error" title={action.error} />}
        {sent && <Alert tone="success" title="Test request sent. The patient has been notified." />}
        <Button type="submit" variant="secondary" pending={action.pending} disabled={!draft.tests.trim()}>
          Send test request
        </Button>
      </form>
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
