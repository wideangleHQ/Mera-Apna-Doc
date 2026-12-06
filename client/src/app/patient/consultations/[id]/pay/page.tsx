"use client";

import { useParams } from "next/navigation";
import { Steps } from "@/components/consultation";
import { QueryView } from "@/components/interactive";
import { Alert, Button, Card, LinkButton, PageHeader, Pending } from "@/components/ui";
import { api, usingBackend } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { CONSULTATION_FEE, PAYMENT_LABEL, rupees } from "@/lib/rules";
import type { ConsultationView } from "@/lib/types";

export default function PayPage() {
  const { id } = useParams<{ id: string }>();
  const query = useQuery(`pay-${id}`, () => api.getConsultation(id, "patient"));
  return (
    <>
      <PageHeader title="Payment" />
      <QueryView query={query}>
        {(c) => (
          <div className="max-w-xl space-y-5">
            <Steps status={c.status} submitted={!!c.submittedAt} />
            <Payment c={c} />
          </div>
        )}
      </QueryView>
    </>
  );
}

function Payment({ c }: { c: ConsultationView }) {
  const action = useAction();
  const waiting = c.payment === "INITIATED" || c.payment === "UNDER_VERIFICATION";

  if (c.status !== "NOT_ACTIVATED") {
    return (
      <>
        <Alert tone="success" title="Payment successful">
          Your consultation {c.publicId} with {c.doctorName} is active.
        </Alert>
        <LinkButton href={`/patient/consultations/${c.id}`}>Continue</LinkButton>
      </>
    );
  }

  return (
    <Card className="max-w-xl">
      <dl className="flex flex-wrap justify-between gap-3 text-sm">
        <div>
          <dt className="text-muted">Consultation with</dt>
          <dd className="font-medium">{c.doctorName}</dd>
        </div>
        <div>
          <dt className="text-muted">Amount</dt>
          <dd className="text-4xl font-bold tabular-nums">{rupees(CONSULTATION_FEE)}</dd>
        </div>
      </dl>
      <div className="mt-4 space-y-3">
        {c.payment === "FAILED" && (
          <Alert tone="error" title="Payment failed">
            The payment did not go through, so the consultation is not active. You can safely try again.
          </Alert>
        )}
        {waiting && (
          <>
            <Alert tone="warning" title={PAYMENT_LABEL[c.payment!]}>
              We have not been able to confirm this payment yet. Your consultation is not active until it is confirmed.
              Please do not pay again.
            </Alert>
            <Pending id="HOI-01">What happens if your bank has taken the money but no confirmation arrives is not decided.</Pending>
          </>
        )}
        {action.error && <Alert tone="error" title={action.error} />}
        {waiting ? (
          <Button pending={action.pending} onClick={() => action.run(() => api.refreshPayment(c.id))}>Check status</Button>
        ) : (
          <Button className="w-full sm:w-auto" pending={action.pending}
            onClick={() => action.run(() => api.payConsultation(c.id))}>
            {c.payment === "FAILED" ? "Try again" : `Pay ${rupees(CONSULTATION_FEE)}`}
          </Button>
        )}
        <p className="text-sm text-muted">
          {usingBackend
            ? "Payment opens in Razorpay's secure window. Your consultation activates once the payment is confirmed."
            : "Payment is handled by Razorpay. This preview does not open it and takes no money."}
        </p>
      </div>
    </Card>
  );
}
