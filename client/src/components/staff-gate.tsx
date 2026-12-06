"use client";

import { useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { useAction, useIsClient } from "@/lib/hooks";
import { Alert, Button, Card, Input, PageHeader, Pending } from "./ui";

/** The mock has no staff accounts, so its staff screens are open; the backend requires a sign-in. */
export function StaffNote() {
  if (api.signInStaff) return null;
  return (
    <Pending id="roles">How backend staff and the platform owner sign in is not specified, so these screens are open in this preview.</Pending>
  );
}

/** Staff screens need a verifier / owner sign-in on the backend. The mock has none, so it shows the screens directly. */
export function StaffGate({ children }: { children: ReactNode }) {
  const isClient = useIsClient();
  const [, setTick] = useState(0);
  const action = useAction();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  if (!api.signInStaff || !api.isStaffSignedIn) return <>{children}</>;
  if (!isClient) return null;
  if (api.isStaffSignedIn()) return <>{children}</>;

  return (
    <>
      <PageHeader title="Staff sign-in" description="For backend verifiers and the platform owner." />
      <Card className="max-w-md">
        <form noValidate className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          if (await action.run(() => api.signInStaff!(email.trim(), password))) setTick((t) => t + 1);
        }}>
          <Input label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Input label="Password" type="password" autoComplete="current-password" value={password}
            onChange={(e) => setPassword(e.target.value)} />
          {action.error && <Alert tone="error" title={action.error} />}
          <Button type="submit" className="w-full" pending={action.pending}>Sign in</Button>
        </form>
      </Card>
    </>
  );
}
