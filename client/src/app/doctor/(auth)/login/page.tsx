"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, Input, PageHeader } from "@/components/ui";
import { api, usingBackend } from "@/lib/api";
import { demo } from "@/lib/api/mock";
import { useAction } from "@/lib/hooks";
import { isMobile } from "@/lib/rules";

export default function DoctorLogin() {
  const router = useRouter();
  const action = useAction();
  const [mobile, setMobile] = useState("");
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);

  return (
    <>
      <PageHeader title="Doctor sign in" />
      <Card>
        <form noValidate className="space-y-4" onSubmit={async (e) => {
          e.preventDefault();
          setTried(true);
          if (!isMobile(mobile) || !password) return;
          if (await action.run(() => api.signInDoctor(mobile, password))) router.push("/doctor");
        }}>
          <Input label="Mobile number" type="tel" inputMode="tel" autoComplete="tel" value={mobile}
            onChange={(e) => setMobile(e.target.value)}
            error={tried && !isMobile(mobile) ? "Enter a 10-digit mobile number." : undefined} />
          <Input label="Password" type="password" autoComplete="current-password" value={password}
            onChange={(e) => setPassword(e.target.value)} error={tried && !password ? "Enter your password." : undefined} />
          {action.error && <Alert tone="error" title={action.error} />}
          <Button type="submit" className="w-full" pending={action.pending}>Sign in</Button>
        </form>
        <p className="mt-4 flex flex-wrap justify-between gap-2 text-sm">
          <Link className="font-semibold text-accent hover:underline" href="/doctor/reset-password">Forgot password?</Link>
          <Link className="font-semibold text-accent hover:underline" href="/doctor/register">Register as a doctor</Link>
        </p>
      </Card>
      {!usingBackend && (
        <Alert title="Sample account">
          Mobile {demo.accounts.doctorMobile}, password {demo.accounts.doctorPassword}
        </Alert>
      )}
    </>
  );
}
