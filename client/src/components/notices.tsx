"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { date } from "@/lib/rules";
import type { Audience } from "@/lib/types";
import { QueryView } from "./interactive";
import { Alert, Badge, Button, Empty, PageHeader, Pending } from "./ui";

export function Notices({ audience }: { audience: Audience }) {
  const query = useQuery(`notices-${audience}`, () => api.listNotices(audience));
  const action = useAction();
  const [permission, setPermission] = useState(() =>
    typeof Notification === "undefined" ? "unsupported" : Notification.permission,
  );

  return (
    <>
      <PageHeader title="Notifications" actions={
        <Button variant="secondary" pending={action.pending} disabled={!query.data?.some((n) => !n.read)}
          onClick={() => action.run(() => api.markNoticesRead(audience))}>
          Mark all as read
        </Button>
      } />
      {action.error && <Alert tone="error" title={action.error} />}
      {permission === "default" && (
        <Alert title="Browser notifications are off">
          <Button variant="secondary" className="mt-2" onClick={() => Notification.requestPermission().then(setPermission)}>
            Allow browser notifications
          </Button>
        </Alert>
      )}
      <QueryView query={query}>
        {(items) =>
          items.length === 0 ? <Empty title="No notifications yet" /> : (
            <ul className="max-w-3xl space-y-2">
              {items.map((n) => (
                <li key={n.id} className={`rounded-2xl border bg-surface p-4 ${n.read ? "border-line" : "border-teal/60"}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">{n.title}</p>
                    <span className="flex items-center gap-2 text-xs text-muted">{!n.read && <Badge tone="info">New</Badge>}{date(n.at)}</span>
                  </div>
                  <p className="mt-1 text-sm text-ink-2">{n.body}</p>
                  {n.href && <Link href={n.href} className="mt-1 inline-flex min-h-10 items-center text-sm font-semibold text-accent hover:underline">Open</Link>}
                </li>
              ))}
            </ul>
          )
        }
      </QueryView>
      <Pending id="NOT-10">Keeping an in-app list of missed notifications is recommended but not yet confirmed.</Pending>
    </>
  );
}
