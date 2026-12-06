"use client";

import { useState } from "react";
import { QueryView } from "@/components/interactive";
import { Alert, Button, Card, Empty, Input, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";

export default function Family() {
  const query = useQuery("family", api.listFamily);
  const action = useAction();
  const [form, setForm] = useState({ name: "", details: "" });
  const [added, setAdded] = useState("");

  return (
    <>
      <PageHeader title="Family members" description="Each consultation for a family member is separate and paid separately." />
      <div className="grid items-start gap-5 md:grid-cols-2">
      <QueryView query={query}>
        {(members) =>
          members.length === 0 ? <Empty title="No family members added" /> : (
            <Card>
              <ul className="divide-y divide-line">
                {members.map((m) => (
                  <li key={m.id} className="py-2">
                    <p className="font-medium">{m.name}</p>
                    <p className="text-sm text-muted">{m.details}</p>
                  </li>
                ))}
              </ul>
            </Card>
          )
        }
      </QueryView>
      <Card title="Add a family member">
        <form className="space-y-3" onSubmit={async (e) => {
          e.preventDefault();
          setAdded("");
          if (await action.run(() => api.addFamilyMember(form.name.trim(), form.details.trim()))) {
            setAdded(form.name.trim());
            setForm({ name: "", details: "" });
          }
        }}>
          <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input label="Basic details" hint="For example relationship and age." value={form.details}
            onChange={(e) => setForm({ ...form, details: e.target.value })} />
          {action.error && <Alert tone="error" title={action.error} />}
          {added && <Alert tone="success" title={`${added} added.`} />}
          <Button type="submit" pending={action.pending} disabled={!form.name.trim()}>Add</Button>
        </form>
      </Card>
      </div>
    </>
  );
}
