"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { date, isMobile } from "@/lib/rules";
import type { Invitation } from "@/lib/types";
import { Modal, QueryView } from "./interactive";
import { Alert, Badge, Button, Card, Empty, Input, buttonClass } from "./ui";

/** Personal links, one patient each: only the mobile number entered here can sign in with the link. */
export function InviteForm() {
  const action = useAction();
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [tried, setTried] = useState(false);
  const [created, setCreated] = useState<Invitation>();
  const nameOk = /[A-Za-z]/.test(name) && name.trim().length <= 100;

  return (
    <Card title="Invite a patient">
      <p className="mb-3 text-sm text-muted">
        Enter the patient&apos;s name and mobile number to get a personal link. Only that mobile number can sign in with it.
      </p>
      <form noValidate className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        setTried(true);
        if (!nameOk || !isMobile(mobile)) return;
        let made: Invitation | undefined;
        if (await action.run(async () => { made = await api.createInvitation(name, mobile); })) {
          setCreated(made);
          setName("");
          setMobile("");
          setTried(false);
        }
      }}>
        <Input label="Patient's name" required autoComplete="off" value={name} onChange={(e) => setName(e.target.value)}
          error={tried && !nameOk ? "Enter the patient's name." : undefined} />
        <Input label="Patient's mobile number" required type="tel" inputMode="tel" autoComplete="off" value={mobile}
          onChange={(e) => setMobile(e.target.value)}
          error={tried && !isMobile(mobile) ? "Enter a 10-digit mobile number." : undefined} />
        {action.error && <Alert tone="error" title={action.error} />}
        <Button type="submit" className="w-full sm:w-auto" pending={action.pending}>Create link</Button>
      </form>
      {created && <CreatedLink invitation={created} />}
    </Card>
  );
}

function CreatedLink({ invitation }: { invitation: Invitation }) {
  const [copied, setCopied] = useState("");
  return (
    <div className="mt-4 space-y-2 rounded-xl border border-line p-3">
      <p className="text-sm font-semibold">Link for {invitation.patientName} is ready</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button onClick={() => navigator.clipboard.writeText(invitation.link).then(
          () => setCopied("Link copied."),
          () => setCopied("Could not copy. Use Send on WhatsApp instead."),
        )}>
          Copy link
        </Button>
        <a className={buttonClass("secondary")} href={invitation.whatsappShareUrl} target="_blank" rel="noopener noreferrer">
          Send on WhatsApp
        </a>
      </div>
      <p role="status" className="text-sm text-muted">{copied}</p>
    </div>
  );
}

export function InvitationList() {
  const query = useQuery("invitations", api.listInvitations);
  const action = useAction();
  const [revoking, setRevoking] = useState<Invitation>();

  return (
    <Card title="Sent invitations">
      <QueryView query={query}>
        {(list) => list.length === 0 ? <Empty title="No invitations yet" /> : (
          <ul className="divide-y divide-line">
            {list.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-semibold">{inv.patientName}</span>{" "}
                  <span className="text-muted">{inv.mobile.replace(/^\+91/, "")} · {date(inv.createdAt)}</span>
                </span>
                <span className="flex items-center gap-2">
                  {inv.status === "REVOKED" ? <Badge>Revoked</Badge>
                    : inv.firstUsedAt ? <Badge tone="success">Used</Badge> : <Badge tone="info">Not used yet</Badge>}
                  {inv.status === "ACTIVE" && <Button variant="secondary" onClick={() => setRevoking(inv)}>Revoke</Button>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
      <Modal open={!!revoking} title="Revoke this invitation?" onClose={() => setRevoking(undefined)}>
        <p>The link for <strong>{revoking?.patientName}</strong> will stop working. Consultations already started are not affected.</p>
        {action.error && <Alert tone="error" title={action.error} />}
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" pending={action.pending} onClick={async () => {
            if (revoking && await action.run(() => api.revokeInvitation(revoking.id))) setRevoking(undefined);
          }}>
            Revoke link
          </Button>
          <Button variant="secondary" onClick={() => setRevoking(undefined)}>Keep it</Button>
        </div>
      </Modal>
    </Card>
  );
}
