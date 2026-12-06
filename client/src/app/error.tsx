"use client";

import { Button } from "@/components/ui";

export default function ErrorBoundary({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main role="alert" className="mx-auto max-w-md space-y-3 p-6 text-center">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="text-sm text-muted">This screen could not be shown. Your saved information is not affected.</p>
      <Button onClick={() => retry()}>Try again</Button>
    </main>
  );
}
