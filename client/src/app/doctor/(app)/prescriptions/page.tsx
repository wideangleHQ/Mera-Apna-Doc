"use client";

import { useState } from "react";
import { QueryView } from "@/components/interactive";
import { Alert, BackLink, Button, Empty, Input, LinkButton, PageHeader, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { useDebounced, useQuery } from "@/lib/hooks";
import { date, phone } from "@/lib/rules";
import type { HistoryRange } from "@/lib/types";

const RANGES: [HistoryRange, string][] = [["all", "All Time"], ["3m", "Last 3 Months"], ["6m", "Last 6 Months"], ["custom", "Custom range"]];

export default function PrescriptionHistory() {
  const [text, setText] = useState("");
  const q = useDebounced(text.trim(), 350);
  const [range, setRange] = useState<HistoryRange>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [page, setPage] = useState(1);

  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };
  const searchable = q.length >= 2 ? q : undefined;
  const customReady = range !== "custom" || (!!from && !!to && from <= to);
  const params = { q: searchable, range, from, to, sort, page };
  const query = useQuery(`history-${JSON.stringify(params)}`, () =>
    customReady ? api.listPrescriptionHistory(params) : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 20 }));

  return (
    <div className="space-y-5">
      <BackLink href="/doctor">Dashboard</BackLink>
      <PageHeader title="Prescription History" description="Prescriptions you issued, exactly as they were sent." />

      <Input label="Search patient by phone number" type="search" inputMode="search" autoComplete="off"
        placeholder="Search patient by phone number..." value={text} onChange={(e) => reset(setText)(e.target.value)}
        hint={text.trim().length === 1 ? "Type at least 2 characters." : undefined} />

      <div className="flex flex-wrap items-end gap-2">
        <div role="group" aria-label="Date range" className="flex flex-wrap gap-2">
          {RANGES.map(([id, label]) => (
            <Button key={id} variant={range === id ? "primary" : "secondary"} aria-pressed={range === id} onClick={() => reset(setRange)(id)}>{label}</Button>
          ))}
        </div>
        <div className="ml-auto min-w-40">
          <Select label="Sort by" value={sort} onChange={(e) => reset(setSort)(e.target.value as "newest" | "oldest")}>
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
          </Select>
        </div>
      </div>
      {range === "custom" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="From" type="date" value={from} max={to || undefined} onChange={(e) => reset(setFrom)(e.target.value)} />
          <Input label="To" type="date" value={to} min={from || undefined} onChange={(e) => reset(setTo)(e.target.value)} />
        </div>
      )}
      {!customReady && <Alert title="Choose both dates, with the start not after the end." />}

      <QueryView query={query}>
        {(data) => {
          const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
          if (!data.items.length) {
            return <Empty title={searchable || range !== "all" ? "No prescriptions match" : "No prescriptions yet"}>
              {searchable || range !== "all" ? "Try another number or date range." : "Prescriptions you send will appear here."}
            </Empty>;
          }
          return (
            <>
              <ul className="grid gap-3 @3xl:grid-cols-2" aria-label="Prescriptions">
                {data.items.map((i) => (
                  <li key={`${i.consultationId}-${i.versionNo}`} className="flex flex-col gap-2 card p-4 shadow-sm">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 truncate text-base font-semibold">{i.patientName}</p>
                      <p className="shrink-0 text-sm tabular-nums">{date(i.issuedAt)}</p>
                    </div>
                    <p className="text-sm text-ink-2 tabular-nums">{phone(i.patientMobile)}</p>
                    <p className="text-xs text-muted">{i.publicId} · Version {i.versionNo}</p>
                    <LinkButton href={`/doctor/prescriptions/${i.consultationId}/${i.versionNo}`} className="mt-1 w-full sm:w-auto sm:self-end">View Prescription</LinkButton>
                  </li>
                ))}
              </ul>
              {pages > 1 && (
                <nav aria-label="Pages" className="flex items-center justify-between gap-2">
                  <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
                  <span className="text-sm text-muted tabular-nums">Page {page} of {pages}</span>
                  <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
                </nav>
              )}
            </>
          );
        }}
      </QueryView>
    </div>
  );
}
