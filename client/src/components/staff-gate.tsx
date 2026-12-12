"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { useAction, useIsClient } from "@/lib/hooks";
import { Logo } from "./logo";
import { Shell } from "./shell";
import { ThemeToggle } from "./theme";
import { Alert, Button, Card, Input } from "./ui";

/** Standalone page for the Backend Team sign-in and reset screens: no navigation until signed in. */
export function StaffFrame({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 p-4 sm:p-6">
        <Link href="/" className="rounded-lg" aria-label="MeraApnaDoc home"><Logo /></Link>
        <ThemeToggle />
      </header>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 pb-16 sm:px-6">
        <p className="text-sm font-semibold text-burgundy">Backend team</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
        <p className="mt-2 mb-6 text-sm text-ink-2">{description}</p>
        <Card>{children}</Card>
      </main>
    </div>
  );
}

function SignInForm({ onDone }: { onDone(): void }) {
  const action = useAction();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  return (
    <StaffFrame title="Sign in" description="Restricted to the MeraApnaDoc Backend Team account.">
      <form noValidate className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (await action.run(() => api.signInStaff!(email.trim(), password))) onDone();
      }}>
        <Input label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Input label="Password" type="password" autoComplete="current-password" value={password}
          onChange={(e) => setPassword(e.target.value)} />
        {action.error && <Alert tone="error" title={action.error} />}
        <Button type="submit" className="w-full" pending={action.pending}>Sign in</Button>
        <p className="text-center text-sm">
          <Link href="/backend-team/reset-password" className="font-semibold text-accent hover:underline">Forgot password?</Link>
        </p>
      </form>
    </StaffFrame>
  );
}

/** Everything under the Backend Team needs its own sign-in. Patient and doctor sessions do not count. */
export function StaffGate({ children }: { children: ReactNode }) {
  const isClient = useIsClient();
  const [, setTick] = useState(0);
  const action = useAction();
  useEffect(() => api.subscribe(() => setTick((t) => t + 1)), []);

  if (!isClient) return null;
  if (!api.signInStaff || !api.isStaffSignedIn) {
    return (
      <StaffFrame title="Sign-in unavailable" description="The Backend Team area needs the live server.">
        <Alert tone="error" title="Not connected to the server">Set NEXT_PUBLIC_API_URL and restart the app.</Alert>
      </StaffFrame>
    );
  }
  if (!api.isStaffSignedIn()) return <SignInForm onDone={() => setTick((t) => t + 1)} />;

  return (
    <Shell audience="owner">
      <div className="mb-4 flex justify-end">
        <Button variant="secondary" pending={action.pending} onClick={() => action.run(() => api.signOutStaff!())}>Sign out</Button>
      </div>
      {children}
    </Shell>
  );
}
