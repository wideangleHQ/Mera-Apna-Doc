"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { StartConsultation, StatusBadge, Steps, TestList, Versions } from "@/components/consultation";
import { FilePicker } from "@/components/file-picker";
import { QueryView } from "@/components/interactive";
import { Alert, BackLink, Button, Card, Details, Input, LinkButton, PageHeader, Pending, Select, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useDraft, useQuery, useUnsavedWarning } from "@/lib/hooks";
import { LANGUAGES, date, isClosed } from "@/lib/rules";
import { describeEntry, label } from "@/lib/rx/format";
import type { ConsultationView, FileMeta, TestRequest } from "@/lib/types";

export default function PatientConsultation() {
  const { id } = useParams<{ id: string }>();
  const query = useQuery(`patient-${id}`, async () => ({
    c: await api.getConsultation(id, "patient"),
    patient: await api.getPatient(),
  }));
  return (
    <>
      <BackLink href="/patient">My consultations</BackLink>
      <QueryView query={query}>{({ c, patient }) => <Detail c={c} language={patient.language} />}</QueryView>
    </>
  );
}

function Detail({ c, language }: { c: ConsultationView; language: string }) {
  const closed = isClosed(c.status);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title={c.doctorName}
        description={`${c.publicId ?? "Not yet paid"} · For: ${c.forName} · ${date(c.createdAt)}`}
        actions={<StatusBadge status={c.status} />} />

      <Steps status={c.status} submitted={!!c.submittedAt} />

      {c.status === "NOT_ACTIVATED" && (
        <Alert title="This consultation is not active yet">
          <LinkButton className="mt-2" href={`/patient/consultations/${c.id}/pay`}>Go to payment</LinkButton>
        </Alert>
      )}
      {c.status === "ACTIVE" && !c.submittedAt && <Submission id={c.id} />}

      {c.status === "AWAITING_RESULTS" &&
        c.tests.filter((t) => !t.resultsAt).map((t) => <Results key={t.id} id={c.id} test={t} />)}

      {c.submittedAt && (
        <Card title="What you sent">
          <Details className="grid-cols-1" items={[
            ["Problem", c.problem],
            ["Symptoms", c.symptoms],
            ["Files", closed ? "Uploaded files are no longer available after a consultation closes."
              : c.files.length ? c.files.map((f) => f.name).join(", ") : "None"],
          ]} />
        </Card>
      )}
      {c.status === "ACTIVE" && c.submittedAt && c.versions.length === 0 && (
        <Alert title="Your doctor is reviewing your details">You will be notified when there is an update.</Alert>
      )}
      {c.tests.length > 0 && <TestList tests={c.tests} />}
      {c.versions.length > 0 && <Prescription c={c} language={language} />}
      {c.status === "CLOSED_AUTO" && (
        <Alert title="Closed automatically">No test results were uploaded within 7 days.</Alert>
      )}
      {closed && <StartConsultation code={c.doctorCode} label="Consult Again" />}
    </div>
  );
}

function Submission({ id }: { id: string }) {
  const action = useAction();
  const adding = useAction();
  const family = useQuery("family", api.listFamily);
  const [draft, set, clear] = useDraft(`case-${id}`, { person: "", problem: "", symptoms: "" });
  const [files, setFiles] = useState<FileMeta[]>([]);
  const [member, setMember] = useState({ name: "", details: "" });
  const [tried, setTried] = useState(false);
  useUnsavedWarning(files.length > 0 || !!draft.problem || !!draft.symptoms);
  const isNew = draft.person === "new";

  return (
    <Card title="Tell your doctor">
      <form noValidate className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        setTried(true);
        if (isNew || !draft.problem.trim() || !draft.symptoms.trim()) return;
        const ok = await action.run(() => api.submitCase(id, {
          familyMemberId: draft.person || undefined,
          problem: draft.problem.trim(),
          symptoms: draft.symptoms.trim(),
          files,
        }));
        if (ok) clear();
      }}>
        <Select label="Who is this consultation for?" value={draft.person} onChange={(e) => set({ person: e.target.value })}
          error={tried && isNew ? "Add the family member first, or choose someone else." : undefined}>
          <option value="">Myself</option>
          {family.data?.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          <option value="new">Add a family member…</option>
        </Select>
        {isNew && (
          <div className="space-y-3 rounded-xl bg-surface-2 p-3">
            <Input label="Family member's name" value={member.name} onChange={(e) => setMember({ ...member, name: e.target.value })} />
            <Input label="Basic details" hint="For example relationship and age." value={member.details}
              onChange={(e) => setMember({ ...member, details: e.target.value })} />
            {adding.error && <Alert tone="error" title={adding.error} />}
            <Button variant="secondary" pending={adding.pending} disabled={!member.name.trim()}
              onClick={() => adding.run(async () => {
                const added = await api.addFamilyMember(member.name.trim(), member.details.trim());
                set({ person: added.id });
                setMember({ name: "", details: "" });
              })}>
              Add and select
            </Button>
          </div>
        )}
        <Textarea label="Problem" rows={3} value={draft.problem} onChange={(e) => set({ problem: e.target.value })}
          error={tried && !draft.problem.trim() ? "Describe the problem." : undefined} />
        <Textarea label="Symptoms" value={draft.symptoms} onChange={(e) => set({ symptoms: e.target.value })}
          error={tried && !draft.symptoms.trim() ? "Describe your symptoms." : undefined} />
        <FilePicker files={files} onChange={setFiles} />
        <Pending id="HOI-07">Doctors read English. How text written in another language reaches the doctor is not decided.</Pending>
        {action.error && <Alert tone="error" title={action.error} />}
        <Button type="submit" className="w-full sm:w-auto" pending={action.pending}>Send to doctor</Button>
      </form>
    </Card>
  );
}

function Results({ id, test }: { id: string; test: TestRequest }) {
  const action = useAction();
  const [files, setFiles] = useState<FileMeta[]>([]);
  useUnsavedWarning(files.length > 0);
  return (
    <Card title="Upload test results">
      <div className="space-y-3">
        <p className="whitespace-pre-wrap text-sm">{test.tests}</p>
        <Alert title={`Upload by ${date(test.dueAt)}`}>
          If nothing is uploaded within 7 days, the consultation closes automatically.
        </Alert>
        <FilePicker files={files} onChange={setFiles} />
        {action.error && <Alert tone="error" title={action.error} />}
        <Button pending={action.pending} disabled={!files.length}
          onClick={() => action.run(() => api.submitResults(id, test.id, files))}>
          Send results
        </Button>
      </div>
    </Card>
  );
}

function Prescription({ c, language }: { c: ConsultationView; language: string }) {
  const [status, setStatus] = useState("");
  async function share() {
    const latest = c.versions.at(-1)!;
    const snapshot = latest.snapshot;
    const medicines = snapshot?.rx.medicines.map((m) => {
      const d = describeEntry(m, snapshot, snapshot.english);
      return [d.title, ...d.facts.map(([term, value]) => `${term}: ${value}`), ...d.instructions, m.remarks].filter(Boolean).join(", ");
    }).join("; ");
    const advice = snapshot?.rx.adviceCodes.map((code) => label(snapshot.instructions, code, snapshot.english)).join(", ");
    const text = [
      `Prescription from ${c.doctorName} (${c.publicId})`, snapshot?.rx.diagnosis, medicines, latest.prescription,
      snapshot?.rx.investigations, advice, latest.advice, latest.followUp,
    ].filter(Boolean).join("\n\n");
    try {
      if (navigator.share) await navigator.share({ title: "Prescription", text });
      else {
        await navigator.clipboard.writeText(text);
        setStatus("Copied to the clipboard.");
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) setStatus("Could not share. Use Download instead.");
    }
  }
  return (
    <Card title="Prescription" actions={
      <div className="flex flex-wrap gap-2">
        {/* A4 prescriptions have their own print button. */}
        {!c.versions.at(-1)?.snapshot && (
          <Button variant="secondary" onClick={() => window.print()}>Download / print</Button>
        )}
        <Button variant="secondary" onClick={share}>Share</Button>
      </div>
    }>
      <p role="status" className="text-sm text-muted">{status}</p>
      <Versions versions={c.versions} printable />
      <div className="mt-3 space-y-2">
        {language !== "en" && !c.versions.at(-1)?.snapshot && (
          <Pending id="OI-11">
            The {LANGUAGES[language]} copy is not available yet; how it is produced is not decided.
          </Pending>
        )}
        <Pending id="OI-03">
          You can view doctor documents for 90 days. When those 90 days start is not decided.
        </Pending>
      </div>
    </Card>
  );
}
