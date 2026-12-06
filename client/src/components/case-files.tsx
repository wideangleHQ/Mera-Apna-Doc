"use client";

import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import type { CaseFile, ConsultationView } from "@/lib/types";
import { Alert, Badge, Button } from "./ui";

const kb = (size: number) => `${Math.max(1, Math.round(size / 1024))} KB`;

/** Files attached to a consultation. With the backend they open from the server; the mock has names only. */
export function CaseFiles({ c, as }: { c: ConsultationView; as: "doctor" | "patient" }) {
  const action = useAction();
  if (!c.files.length) return <p className="text-sm text-muted">No files.</p>;
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-line rounded-xl border border-line">
        {c.files.map((f) => <Row key={f.id} c={c} f={f} as={as} run={action.run} pending={action.pending} />)}
      </ul>
      {action.error && <Alert tone="error" title={action.error} />}
      {!api.openFile && <p className="text-sm text-muted">File preview needs the backend; only names are shown.</p>}
    </div>
  );
}

function Row({ c, f, as, run, pending }: {
  c: ConsultationView; f: CaseFile; as: "doctor" | "patient";
  run: (fn: () => Promise<unknown>) => Promise<boolean>; pending: boolean;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
      <span className="min-w-0 break-all">
        {f.name} <span className="text-muted">({kb(f.size)}{f.testId ? ", test result" : ""})</span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        {f.needsConfirmation && as === "patient" && (
          <>
            <Badge tone="warning">Flagged — hidden from your doctor</Badge>
            {api.confirmFileRelevance && (
              <Button variant="secondary" disabled={pending}
                onClick={() => run(() => api.confirmFileRelevance!(c.id, f.id))}>
                It is medically relevant
              </Button>
            )}
          </>
        )}
        {api.openFile && (
          <Button variant="secondary" disabled={pending} aria-label={`Open ${f.name}`}
            onClick={() => run(() => api.openFile!(c.id, f.id, as))}>
            Open
          </Button>
        )}
      </span>
    </li>
  );
}
