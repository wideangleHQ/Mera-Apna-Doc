"use client";

import { useState } from "react";
import { QueryView } from "@/components/interactive";
import { Badge, Card, Empty, Input, Select, type Tone } from "@/components/ui";
import { api } from "@/lib/api";
import { useQuery } from "@/lib/hooks";
import { date, rupees } from "@/lib/rules";
import type { SubscriptionCard } from "@/lib/types";

const TONE: Record<SubscriptionCard["status"], Tone> = { ACTIVE: "success", UPCOMING: "info", EXPIRED: "neutral", PAID: "success" };
const LABEL: Record<SubscriptionCard["status"], string> = { ACTIVE: "Active", UPCOMING: "Starts later", EXPIRED: "Expired", PAID: "Paid" };
const RANK: Record<SubscriptionCard["status"], number> = { ACTIVE: 0, UPCOMING: 1, EXPIRED: 2, PAID: 2 };
const FILTERS = [["ALL", "All"], ["ACTIVE", "Active"], ["EXPIRED", "Expired"], ["ONBOARDING", "Onboarding fee"]] as const;
type Filter = (typeof FILTERS)[number][0];

/** What the doctor has paid for. Statuses come from the server; nothing here grants or extends access. */
export function SubscriptionHistory() {
  const query = useQuery("subscription-history", api.getSubscriptionHistory);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("ALL");

  return (
    <Card title="Subscription history">
      <QueryView query={query}>
        {({ cards, pending }) => {
          const term = q.trim().toLowerCase();
          const shown = cards
            .filter((c) => (filter === "ALL" || (filter === "ONBOARDING" ? c.kind === "ONBOARDING" : filter === "ACTIVE" ? c.status === "ACTIVE" : c.status === "EXPIRED")))
            .filter((c) => !term || c.name.toLowerCase().includes(term) || c.reference.toLowerCase().includes(term))
            .sort((a, b) => RANK[a.status] - RANK[b.status] || Date.parse(b.paidAt) - Date.parse(a.paidAt));
          return (
            <div className="space-y-4">
              {pending.length > 0 && (
                <ul className="space-y-2">
                  {pending.map((p) => (
                    <li key={p.reference} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-line-strong p-3 text-sm">
                      <span>{p.name} · {rupees(p.amountPaise / 100)}</span>
                      <Badge tone="warning">Pending</Badge>
                      <span className="w-full text-muted">Waiting for the payment gateway to confirm. It counts only once confirmed.</span>
                    </li>
                  ))}
                </ul>
              )}
              {cards.length > 1 && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input label="Search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Plan or payment reference" />
                  <Select label="Show" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
                    {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </Select>
                </div>
              )}
              {cards.length === 0 && pending.length === 0 && <Empty title="No payments yet">Your plan and onboarding payments will appear here.</Empty>}
              {cards.length > 0 && shown.length === 0 && <Empty title="Nothing matches">Try a different search or filter.</Empty>}
              <ul className="space-y-3">
                {shown.map((c) => <HistoryCard key={c.reference} c={c} />)}
              </ul>
            </div>
          );
        }}
      </QueryView>
    </Card>
  );
}

function HistoryCard({ c }: { c: SubscriptionCard }) {
  const active = c.status === "ACTIVE";
  return (
    <li className={`rounded-xl border p-4 ${active ? "border-teal bg-teal/8" : "border-line"} ${c.status === "EXPIRED" ? "opacity-80" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold">{c.name}</p>
          <p className="text-sm text-muted">
            {c.kind === "ONBOARDING" ? "One-time fee, not a subscription" : `${c.durationMonths ?? "?"} months`} · {rupees(c.amountPaise / 100)}
          </p>
        </div>
        <Badge tone={TONE[c.status]}>{LABEL[c.status]}</Badge>
      </div>
      <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        <div><dt className="text-xs font-medium text-muted">Paid on</dt><dd>{date(c.paidAt)}</dd></div>
        {c.start && <div><dt className="text-xs font-medium text-muted">Starts</dt><dd>{date(c.start)}</dd></div>}
        {c.end && <div><dt className="text-xs font-medium text-muted">Valid until</dt><dd>{date(c.end)}</dd></div>}
        <div className="sm:col-span-3"><dt className="text-xs font-medium text-muted">Payment reference</dt><dd className="font-mono text-xs wrap-anywhere">{c.reference}</dd></div>
      </dl>
    </li>
  );
}
