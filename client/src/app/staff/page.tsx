"use client";

import { useState } from "react";
import { QueryView } from "@/components/interactive";
import { Alert, Button, Card, Details, Empty, PageHeader, Pending, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { doctorName } from "@/lib/rules";
import type { Doctor } from "@/lib/types";

export default function NmcQueue() {
  const query = useQuery("nmc", api.listNmcQueue);
  return (
    <>
      <PageHeader title="NMC verification" description="Check each registration on the NMC register, then record the result." />
      <Pending id="OPS-01">This list is a recommendation awaiting approval; recording the result is a confirmed requirement.</Pending>
      <QueryView query={query}>
        {(doctors) =>
          doctors.length === 0 ? <Empty title="No registrations waiting" /> :
            doctors.map((d) => <Review key={d.id} doctor={d} />)
        }
      </QueryView>
    </>
  );
}

function Review({ doctor }: { doctor: Doctor }) {
  const action = useAction();
  const [reason, setReason] = useState("");
  return (
    <Card title={doctorName(doctor.name)} className="max-w-3xl">
      <Details items={[
        ["Registration number", doctor.registrationNumber], ["State / authority", doctor.registrationAuthority],
        ["Department", doctor.department], ["Mobile number", doctor.mobile],
      ]} />
      <div className="mt-3 space-y-3">
        <Textarea label="Rejection reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)}
          hint="Required to reject: at least 10 characters, shown to the doctor. Rejection deletes the doctor's account." />
        <Pending id="OI-05">How the reason reaches the doctor after the account is deleted is not decided.</Pending>
        {action.error && <Alert tone="error" title={action.error} />}
        <div className="flex flex-wrap gap-2">
          <Button pending={action.pending} onClick={() => action.run(() => api.recordNmcResult(doctor.id, "VERIFIED"))}>
            Mark verified
          </Button>
          <Button variant="danger" disabled={action.pending || reason.trim().length < 10}
            onClick={() => action.run(() => api.recordNmcResult(doctor.id, "REJECTED", reason.trim()))}>
            Reject and delete account
          </Button>
        </div>
      </div>
    </Card>
  );
}
