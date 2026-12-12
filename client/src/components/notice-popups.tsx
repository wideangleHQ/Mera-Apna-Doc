"use client";

import Link from "next/link";
import { useState } from "react";
import { useIsClient } from "@/lib/hooks";
import type { Notice } from "@/lib/types";
import { Icon } from "./icons";

const KEY = "meraapnadoc-dismissed-popups";
const load = (): string[] => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
};

/**
 * Pop-ups for unread notifications. They read the list the shell already loads (no extra delivery or polling).
 * Closing one only hides it for this browser tab: it stays unread.
 */
export function NoticePopups({ notices }: { notices: Notice[] }) {
  const isClient = useIsClient();
  const [dismissed, setDismissed] = useState<string[]>(() => (typeof window === "undefined" ? [] : load()));
  if (!isClient) return null;
  const shown = notices.filter((n) => !n.read && !dismissed.includes(n.id))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 2);
  const close = (id: string) => {
    const next = [...dismissed, id];
    setDismissed(next);
    sessionStorage.setItem(KEY, JSON.stringify(next));
  };

  return (
    // Below the phone header at the top, so it never covers the bottom action bars.
    <div role="status" aria-live="polite"
      className="no-print pointer-events-none fixed inset-x-3 top-[4.5rem] z-40 flex flex-col gap-2 sm:left-auto sm:w-80 lg:top-4 lg:right-4">
      {shown.map((n) => (
        <div key={n.id} className="pointer-events-auto flex items-start gap-1 rounded-2xl border border-teal/60 bg-surface p-3 shadow-lg">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{n.title}</p>
            <p className="line-clamp-2 text-sm text-ink-2">{n.body}</p>
            <Link href={n.href ?? "/doctor/notifications"} onClick={() => close(n.id)}
              className="inline-flex min-h-8 items-center text-sm font-semibold text-accent hover:underline">
              Open
            </Link>
          </div>
          <button type="button" onClick={() => close(n.id)} aria-label={`Close notification: ${n.title}`}
            className="-mt-1 -mr-1 flex size-11 shrink-0 items-center justify-center rounded-xl hover:bg-surface-2">
            <Icon name="close" />
          </button>
        </div>
      ))}
    </div>
  );
}
