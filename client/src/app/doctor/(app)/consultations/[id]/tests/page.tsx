"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { QueryView } from "@/components/interactive";
import { Alert, BackLink, Badge, Button, Card, Input, PageHeader, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useDebounced, useQuery } from "@/lib/hooks";
import { isClosed } from "@/lib/rules";
import type { CatalogTest, ConsultationView, TestOrderItem } from "@/lib/types";

const MAX_TESTS = 20;
const key = (name: string) => name.trim().toLowerCase();

export default function NewTestOrder() {
  const { id } = useParams<{ id: string }>();
  const query = useQuery(`doctor-${id}`, () => api.getConsultation(id, "doctor"));
  return (
    <>
      <BackLink href={`/doctor/consultations/${id}`}>Consultation</BackLink>
      <QueryView query={query}>{(c) => <Order c={c} />}</QueryView>
    </>
  );
}

function Order({ c }: { c: ConsultationView }) {
  const router = useRouter();
  const action = useAction();
  const [text, setText] = useState("");
  const q = useDebounced(text.trim(), 250);
  const [found, setFound] = useState<{ q: string; tests: CatalogTest[]; error?: boolean }>({ q: "", tests: [] });
  const [items, setItems] = useState<(TestOrderItem & { custom: boolean })[]>([]);
  const [instructions, setInstructions] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let stale = false;
    api.searchTestCatalog(q).then(
      (tests) => { if (!stale) setFound({ q, tests }); },
      () => { if (!stale) setFound({ q, tests: [], error: true }); },
    );
    return () => { stale = true; };
  }, [q]);

  if (isClosed(c.status)) {
    return <Alert tone="warning" title="This consultation is closed">Tests can only be ordered while it is open.</Alert>;
  }

  const taken = new Set(items.map((i) => key(i.name)));
  const choices = found.tests.filter((t) => !taken.has(key(t.name)));
  const typed = text.trim();
  const exact = found.tests.some((t) => key(t.name) === key(typed));
  const full = items.length >= MAX_TESTS;

  const add = (item: TestOrderItem & { custom: boolean }) => {
    setNotice("");
    if (taken.has(key(item.name))) return setNotice(`"${item.name}" is already selected.`);
    if (full) return setNotice(`An order can hold up to ${MAX_TESTS} tests.`);
    setItems([...items, item]);
    setText("");
  };

  return (
    <div lang="en" className="mx-auto max-w-2xl space-y-5">
      <PageHeader title="New Test Order" description={`Consultation ${c.publicId}`} />
      <p className="rounded-xl border border-line bg-surface-2 px-4 py-3 text-sm font-medium">
        Patient: {c.forName === "Self" ? c.patientName : c.forName}
        {c.patientInfo?.age != null && ` | Age: ${c.patientInfo.age}`}
        {c.patientInfo?.gender && ` | Gender: ${c.patientInfo.gender.charAt(0)}${c.patientInfo.gender.slice(1).toLowerCase()}`}
      </p>

      <Card title="Select tests">
        <div className="space-y-3">
          <Input label="Search or select common tests" type="search" role="combobox" aria-expanded aria-controls="test-options"
            autoComplete="off" placeholder="Type a test name…" value={text} disabled={full}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || !typed) return;
              e.preventDefault();
              const hit = choices.find((t) => key(t.name) === key(typed)) ?? (choices.length === 1 && !exact ? choices[0] : undefined);
              add(hit ? { name: hit.name, catalogItemId: hit.id, custom: false } : { name: typed, custom: true });
            }} />
          <ul id="test-options" role="listbox" aria-label="Matching tests" className="max-h-56 divide-y divide-line overflow-auto rounded-xl border border-line">
            {choices.map((t) => (
              <li key={t.id} role="option" aria-selected={false}>
                <button type="button" className="flex min-h-11 w-full items-center px-3 text-left text-sm hover:bg-surface-2"
                  onClick={() => add({ name: t.name, catalogItemId: t.id, custom: false })}>
                  {t.name}
                </button>
              </li>
            ))}
            {!choices.length && !typed && <li className="p-3 text-sm text-muted">No more tests to add.</li>}
            {typed && !exact && !taken.has(key(typed)) && (
              <li role="option" aria-selected={false}>
                <button type="button" className="flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm font-semibold text-accent hover:bg-surface-2"
                  onClick={() => add({ name: typed, custom: true })}>
                  + Add “{typed}” as a custom test
                </button>
              </li>
            )}
          </ul>
          {found.error && <Alert tone="error" title="Could not load the test list. You can still type a test and add it." />}
          {notice && <p role="alert" className="text-sm text-error">{notice}</p>}
        </div>
      </Card>

      <Card title={`Tests to order${items.length ? ` (${items.length})` : ""}`}>
        {items.length === 0 ? <p className="text-sm text-muted">No tests selected yet.</p> : (
          <ul className="divide-y divide-line">
            {items.map((i) => (
              <li key={key(i.name)} className="flex items-center justify-between gap-2 py-2 text-sm">
                <span className="min-w-0 wrap-anywhere">{i.name} {i.custom && <Badge tone="warning">Custom</Badge>}</span>
                <Button variant="ghost" aria-label={`Remove ${i.name}`} onClick={() => setItems(items.filter((x) => key(x.name) !== key(i.name)))}>✕</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Clinical Notes & Instructions">
        <Textarea label="Notes for the patient" optional rows={4} maxLength={1000} value={instructions}
          hint="For example: fasting for 8 hours. The consultation stays open until the patient uploads the results."
          onChange={(e) => setInstructions(e.target.value)} />
      </Card>

      {action.error && <Alert tone="error" title={action.error} />}
      <Button className="w-full" pending={action.pending} disabled={!items.length}
        onClick={async () => {
          if (await action.run(() => api.requestTests(c.id, { items, instructions }))) router.push(`/doctor/consultations/${c.id}`);
        }}>
        Submit Test Order
      </Button>
    </div>
  );
}
