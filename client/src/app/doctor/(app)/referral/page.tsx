"use client";

import { InvitationList, InviteForm } from "@/components/invitations";
import { QueryView } from "@/components/interactive";
import { Alert, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useQuery } from "@/lib/hooks";
import { acceptsNewConsultations } from "@/lib/rules";

export default function Referral() {
  const query = useQuery("referral", api.getDoctor);
  return (
    <>
      <PageHeader title="Referral link" description="Send each patient their own link." />
      <QueryView query={query}>
        {(doctor) => (
          <div className="max-w-xl space-y-4">
            {!acceptsNewConsultations(doctor.service) && (
              <Alert tone="warning" title="Patients currently see “Currently Unavailable” when they open your links." />
            )}
            <InviteForm />
            <InvitationList />
          </div>
        )}
      </QueryView>
    </>
  );
}
