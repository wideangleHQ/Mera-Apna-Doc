"use client";

import { useId, useState } from "react";
import { api } from "@/lib/api";
import { UPLOAD_ACCEPT, rejectReason } from "@/lib/rules";
import type { FileMeta } from "@/lib/types";
import { Modal } from "./interactive";
import { Alert, Button, Pending } from "./ui";

/** Validates each file on its own (UPL-04). A flagged file needs the patient's confirmation (UPL-03). */
export function FilePicker({ files, onChange }: { files: FileMeta[]; onChange: (files: FileMeta[]) => void }) {
  const id = useId();
  const [rejected, setRejected] = useState<string[]>([]);
  const [flagged, setFlagged] = useState<FileMeta[]>([]);
  const [checking, setChecking] = useState(false);

  async function add(list: File[]) {
    setChecking(true);
    setRejected([]);
    const accepted: FileMeta[] = [];
    const held: FileMeta[] = [];
    for (const file of list) {
      const { name } = file;
      const reason = rejectReason(file);
      if (reason) {
        setRejected((r) => [...r, `${name}: ${reason}`]);
        continue;
      }
      try {
        ((await api.isFlagged(file)) ? held : accepted).push(file);
      } catch {
        setRejected((r) => [...r, `${name}: could not be checked. Add it again.`]);
      }
    }
    onChange([...files, ...accepted]);
    setFlagged(held);
    setChecking(false);
  }

  const answer = (keep: boolean) => {
    const [file, ...rest] = flagged;
    if (keep) onChange([...files, file]);
    else setRejected((r) => [...r, `${file.name}: not added.`]);
    setFlagged(rest);
  };

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium">Reports and images</label>
      <input id={id} type="file" multiple accept={UPLOAD_ACCEPT} disabled={checking || flagged.length > 0}
        className="block w-full min-w-0 text-sm file:mr-3 file:min-h-11 file:rounded-xl file:border file:border-line-strong file:bg-surface file:px-4 file:font-semibold file:text-ink"
        onChange={(e) => {
          void add(Array.from(e.target.files ?? []));
          e.target.value = "";
        }} />
      {checking && <p role="status" className="text-sm text-muted">Checking files…</p>}
      {rejected.length > 0 && (
        <Alert tone="error" title="Some files were not added">
          <ul>{rejected.map((r) => <li key={r}>{r}</li>)}</ul>
        </Alert>
      )}
      {files.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-2 px-3 py-1 text-sm">
              <span className="min-w-0">{f.name} <span className="text-muted">({Math.max(1, Math.round(f.size / 1024))} KB)</span></span>
              <Button variant="secondary" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))}>Remove</Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted">JPG, PNG or WebP images and PDF documents, up to 10 MB each. Video is not allowed.</p>
      <Pending id="OI-13">Allowed formats and size limits are not final.</Pending>
      <Modal open={flagged.length > 0} title="Is this file medically relevant?" onClose={() => flagged.length && answer(false)}>
        <p><strong>{flagged[0]?.name}</strong> was flagged by the automated check. Add it only if it is a medical image your doctor needs to see.</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => answer(true)}>Yes, it is medically relevant</Button>
          <Button variant="secondary" onClick={() => answer(false)}>Do not add it</Button>
        </div>
      </Modal>
    </div>
  );
}
