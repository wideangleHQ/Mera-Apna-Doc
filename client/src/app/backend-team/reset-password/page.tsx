"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { StaffFrame } from "@/components/staff-gate";
import { Alert, Button, Input } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";

function Reset() {
  const token = useSearchParams().get("token");
  const action = useAction();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [done, setDone] = useState<"sent" | "changed">();
  const back = <Link href="/backend-team" className="font-semibold text-accent hover:underline">Back to sign in</Link>;

  if (!api.requestStaffReset || !api.confirmStaffReset) {
    return <StaffFrame title="Reset password" description="Needs the live server."><Alert tone="error" title="Not connected to the server" /></StaffFrame>;
  }
  if (done) {
    return (
      <StaffFrame title={done === "sent" ? "Check your email" : "Password changed"}
        description={done === "sent" ? "If that email belongs to the Backend Team account, a reset link is on its way. It works once, for 30 minutes."
          : "All sessions were signed out. Sign in with your new password."}>
        <p className="text-center text-sm">{back}</p>
      </StaffFrame>
    );
  }
  return token ? (
    <StaffFrame title="Choose a new password" description="At least 12 characters.">
      <form noValidate className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (await action.run(async () => {
          if (password.length < 12) throw new Error("Use at least 12 characters.");
          if (password !== again) throw new Error("The two passwords do not match.");
          await api.confirmStaffReset!(token, password);
        })) setDone("changed");
      }}>
        <Input label="New password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <Input label="Repeat new password" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
        {action.error && <Alert tone="error" title={action.error} />}
        <Button type="submit" className="w-full" pending={action.pending}>Change password</Button>
      </form>
    </StaffFrame>
  ) : (
    <StaffFrame title="Reset password" description="We will email a one-time link to the Backend Team address.">
      <form noValidate className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (await action.run(() => api.requestStaffReset!(email.trim()))) setDone("sent");
      }}>
        <Input label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        {action.error && <Alert tone="error" title={action.error} />}
        <Button type="submit" className="w-full" pending={action.pending}>Send reset link</Button>
        <p className="text-center text-sm">{back}</p>
      </form>
    </StaffFrame>
  );
}

export default function ResetPasswordPage() {
  return <Suspense><Reset /></Suspense>;
}
