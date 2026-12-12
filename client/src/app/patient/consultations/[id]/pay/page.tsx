"use client";

import { useParams } from "next/navigation";
import { QueryView } from "@/components/interactive";
import { OnboardingSteps, PaymentSuccess } from "@/components/onboarding";
import { PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useQuery } from "@/lib/hooks";

/** Everything a consultation needs before it starts; payment is the last step. */
export default function StartPage() {
  const { id } = useParams<{ id: string }>();
  const query = useQuery(`pay-${id}`, async () => {
    const c = await api.getConsultation(id, "patient");
    return { c, onboarding: c.status === "NOT_ACTIVATED" ? await api.getOnboarding(id) : null };
  });
  return (
    <>
      <PageHeader title="Start your consultation" />
      <QueryView query={query}>
        {({ c, onboarding }) => onboarding ? <OnboardingSteps key={c.id} c={c} data={onboarding} /> : <PaymentSuccess c={c} />}
      </QueryView>
    </>
  );
}
