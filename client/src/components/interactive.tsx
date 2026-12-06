"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Alert, Button, Loading } from "./ui";

/** Loading, error and success states for one `useQuery` result. */
export function QueryView<T>({ query, children }: {
  query: { data?: T; error?: string; loading: boolean; refetch: () => void };
  children: (data: T) => ReactNode;
}) {
  if (query.loading) return <Loading />;
  if (query.error !== undefined)
    return (
      <Alert tone="error" title={query.error}>
        <Button variant="secondary" className="mt-2" onClick={query.refetch}>Try again</Button>
      </Alert>
    );
  return <>{children(query.data as T)}</>;
}

/** Native modal dialog: focus trapping and Escape come from the browser. */
export function Modal({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
    if (!open) ref.current?.close();
  }, [open]);
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={onClose}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(28rem,calc(100%-1.5rem))] overflow-y-auto rounded-2xl border border-line p-5 shadow-xl sm:p-6">
      <h2 id={id} className="text-lg font-semibold">{title}</h2>
      <div className="mt-3 space-y-4 text-sm">{children}</div>
    </dialog>
  );
}
