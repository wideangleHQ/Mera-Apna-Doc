"use client";

import { useState } from "react";
import { QueryView } from "@/components/interactive";
import { SubscriptionHistory } from "@/components/subscription-history";
import { Alert, Badge, Button, Card, Metric, PageHeader, Pending } from "@/components/ui";
import { api, usingBackend } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { DAY, ONBOARDING_FEE, PLANS, TRIAL_DAYS, acceptsNewConsultations, date, rupees } from "@/lib/rules";
import type { Doctor, PlanId, ServiceStatus } from "@/lib/types";

const STATE: Record<ServiceStatus, string> = {
  TRIAL: "Free trial",
  ACTIVE: "Active",
  BUFFER: "1-day buffer",
  HARD_PAUSED: "Paused",
};

export default function Subscription() {
  const query = useQuery("subscription", api.getDoctor);
  return (
    <>
      <PageHeader title="Subscription" />
      <QueryView query={query}>{(doctor) => <Billing doctor={doctor} />}</QueryView>
    </>
  );
}

function Billing({ doctor }: { doctor: Doctor }) {
  const action = useAction();
  const [paid, setPaid] = useState("");
  const pay = async (item: "ONBOARDING" | PlanId, done: string) => {
    setPaid("");
    if (await action.run(() => api.payDoctorDue(item))) setPaid(done);
  };
  // Due 30 days after the free trial ends (BR-12); the backend supplies the date.
  const onboardingDue = doctor.onboardingDueAt ?? new Date(Date.parse(doctor.trialEndsAt) + TRIAL_DAYS * DAY).toISOString();

  return (
    <>
      <Card title="Account status" actions={<Badge tone={acceptsNewConsultations(doctor.service) ? "success" : "warning"}>{STATE[doctor.service]}</Badge>}>
        <p className="text-sm">
          {acceptsNewConsultations(doctor.service)
            ? "You can receive new consultations."
            : "New consultations are blocked. Existing consultations continue, and patients see “Currently Unavailable”."}
        </p>
        <dl className="mt-4 flex flex-wrap gap-x-12 gap-y-4">
          <Metric label="Free trial ends" value={date(doctor.trialEndsAt)} />
          {doctor.planEndsAt && <Metric label="Plan runs until about" value={date(doctor.planEndsAt)} />}
        </dl>
      </Card>
      {action.error && <Alert tone="error" title={action.error} />}
      {paid && <Alert tone="success" title={paid} />}
      <Card title="One-time onboarding fee">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            <span className="text-3xl font-bold tabular-nums">{rupees(ONBOARDING_FEE)}</span>{" "}
            {doctor.onboardingPaid ? "Paid. It is never charged again." : `Due ${date(onboardingDue)}.`}
          </p>
          {!doctor.onboardingPaid && (
            <Button pending={action.pending} onClick={() => pay("ONBOARDING", "Onboarding fee paid.")}>
              Pay onboarding fee
            </Button>
          )}
        </div>
        <div className="mt-3">
          <Pending id="OI-07, OI-08">
            Whether a buffer or pause applies to this fee, and the reminder schedule, are not decided.
          </Pending>
        </div>
      </Card>
      <Card title="Plans">
        <ul className="grid gap-3 @xl:grid-cols-3">
          {PLANS.map((p) => (
            <li key={p.id} className={`rounded-xl border p-4 ${doctor.plan === p.id ? "border-teal bg-teal/8" : "border-line"}`}>
              <p className="text-sm font-medium text-ink-2">{p.label}{doctor.plan === p.id && " · Current"}</p>
              <p className="my-2 text-3xl font-bold tabular-nums">{rupees(p.price)}</p>
              <Button variant="secondary" className="w-full" disabled={action.pending}
                aria-label={`${doctor.plan === p.id ? "Renew" : "Choose"} ${p.label} plan`}
                onClick={() => pay(p.id, `Payment received for the ${p.label} plan.`)}>
                {doctor.plan === p.id ? "Renew" : "Choose"}
              </Button>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-muted">A missed renewal gives a 1-day buffer, then new consultations pause.</p>
        <div className="mt-3 space-y-2">
          <Pending id="OI-01">When a recurring plan starts is not decided.</Pending>
          {usingBackend
            ? <p className="text-sm text-muted">Payments open in Razorpay&apos;s secure window and count once Razorpay confirms them.</p>
            : <Pending id="OI-07">The payment gateway for doctor fees is not decided, so payments here are simulated.</Pending>}
        </div>
      </Card>
      <SubscriptionHistory />
    </>
  );
}
