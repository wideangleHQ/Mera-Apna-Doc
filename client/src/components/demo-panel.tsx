"use client";

// Remove this component from the root layout when the real backend is connected.
import { useState } from "react";
import { usingBackend } from "@/lib/api";
import { demo } from "@/lib/api/mock";
import { useIsClient } from "@/lib/hooks";
import { PAYMENT_LABEL } from "@/lib/rules";
import type { PaymentState, ServiceStatus } from "@/lib/types";
import { Button, Select } from "./ui";

export function DemoPanel() {
  const isClient = useIsClient();
  const [open, setOpen] = useState(false);
  const [, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  if (!isClient || usingBackend) return null;
  const state = open ? demo.get() : undefined;

  return (
    <aside aria-label="Demo controls" className="no-print fixed right-3 bottom-20 z-40 md:bottom-3 flex max-w-[calc(100%-1.5rem)] flex-col items-end gap-2">
      {state && (
        <div className="max-h-[70dvh] w-72 max-w-full space-y-3 overflow-y-auto rounded-2xl border border-line-strong bg-elevated p-4 shadow-xl">
          <p className="text-sm text-muted">Sample data stored in this browser. No server is connected.</p>
          <Select label="Next gateway result" value={state.payment}
            onChange={(e) => { demo.set({ payment: e.target.value as PaymentState }); refresh(); }}>
            {Object.entries(PAYMENT_LABEL).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </Select>
          {state.service && (
            <Select label="Signed-in doctor's state" value={state.service}
              onChange={(e) => { demo.setService(e.target.value as ServiceStatus); refresh(); }}>
              {["TRIAL", "ACTIVE", "BUFFER", "HARD_PAUSED"].map((s) => <option key={s}>{s}</option>)}
            </Select>
          )}
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" checked={state.offline} onChange={(e) => { demo.set({ offline: e.target.checked }); refresh(); }} />
            Simulate connection failure
          </label>
          <p className="text-sm text-muted">A file with “flag” in its name triggers the content check.</p>
          <Button variant="secondary" className="w-full" onClick={() => demo.expireTestWindows()}>End open test windows</Button>
          {/* A full reload is intended: it discards every in-memory form. */}
          {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination */}
          <Button variant="secondary" className="w-full" onClick={() => { demo.reset(); sessionStorage.clear(); window.location.assign("/"); }}>Reset sample data</Button>
        </div>
      )}
      <Button variant="secondary" aria-expanded={open} onClick={() => setOpen(!open)} className="shadow-md">Demo</Button>
    </aside>
  );
}
