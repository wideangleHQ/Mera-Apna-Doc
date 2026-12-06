"use client";

import { QueryView } from "@/components/interactive";
import { Alert, Button, Card, Empty, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { CONSULTATION_FEE, date, rupees } from "@/lib/rules";

export default function PaymentQueue() {
  const query = useQuery("payment-queue", api.listPaymentsUnderVerification);
  const action = useAction();
  return (
    <>
      <PageHeader title="Payments under verification"
        description="The outcome always follows the payment gateway's status, never a manual choice." />
      {action.error && <Alert tone="error" title={action.error} />}
      <QueryView query={query}>
        {(items) =>
          items.length === 0 ? <Empty title="No payments waiting" /> : items.map((c) => (
            <Card key={c.id}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm">
                  <span className="block font-medium">{rupees(CONSULTATION_FEE)} · {c.doctorName}</span>
                  <span className="text-muted">Started {date(c.createdAt)}</span>
                </p>
                <Button variant="secondary" pending={action.pending} onClick={() => action.run(() => api.refreshPayment(c.id))}>
                  Check gateway status
                </Button>
              </div>
            </Card>
          ))
        }
      </QueryView>
    </>
  );
}
