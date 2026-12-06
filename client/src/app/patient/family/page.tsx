"use client";

import { useState } from "react";
import { FamilyMemberForm, describeMember } from "@/components/family";
import { QueryView } from "@/components/interactive";
import { Alert, Card, Empty, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useQuery } from "@/lib/hooks";

export default function Family() {
  const query = useQuery("family", api.listFamily);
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
                      <p className="text-sm text-muted">{describeMember(m)}</p>
                    </li>
                  ))}
                </ul>
              </Card>
            )
          }
        </QueryView>
        <Card title="Add a family member">
          <FamilyMemberForm onAdded={(m) => setAdded(m.name)} />
          {added && <div className="mt-3"><Alert tone="success" title={`${added} added.`} /></div>}
        </Card>
      </div>
    </>
  );
}
