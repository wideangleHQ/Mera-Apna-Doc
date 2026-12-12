"use client";

import { useRouter } from "next/navigation";
import { BankCard, Documents, IdentityCard, ProfileForm } from "@/components/doctor-profile";
import { QueryView } from "@/components/interactive";
import { ThemeToggle } from "@/components/theme";
import { Alert, Button, Card, LinkButton, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";

export default function Account() {
  const router = useRouter();
  const query = useQuery("account", api.getDoctor);
  const out = useAction();

  return (
    <>
      <PageHeader title="Profile & account" />
      <QueryView query={query}>
        {(d) => (
          <ProfileForm doctor={d} before={<IdentityCard d={d} />} after={
            <>
              <BankCard doctor={d} />
              {api.uploadDoctorFile && <Documents doctor={d} />}
              <Card title="Prescription letterhead" className="mb-3 break-inside-avoid sm:p-4!">
                <p className="mb-3 text-sm text-muted">Your printed details, standard advice and layout for new prescriptions.</p>
                <LinkButton href="/doctor/account/letterhead" variant="secondary">Create / Edit Prescription Letterhead</LinkButton>
              </Card>
              <Card title="Appearance" className="mb-3 break-inside-avoid sm:p-4!">
                <div className="space-y-3">
                  <ThemeToggle />
                  {out.error && <Alert tone="error" title={out.error} />}
                  <Button variant="secondary" pending={out.pending} onClick={async () => {
                    if (await out.run(() => api.signOut("doctor"))) router.push("/doctor/login");
                  }}>
                    Sign out
                  </Button>
                </div>
              </Card>
            </>
          } />
        )}
      </QueryView>
    </>
  );
}
