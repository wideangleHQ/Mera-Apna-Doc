"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { useAction, useQuery } from "@/lib/hooks";
import { GENDER_LABEL, RELATIONSHIP_LABEL, date } from "@/lib/rules";
import type { FamilyMember, Gender, Relationship } from "@/lib/types";
import { Alert, Button, Input, Select } from "./ui";

const EMPTY = { name: "", relationship: "" as Relationship | "", dateOfBirth: "", gender: "" as Gender | "" };
const today = () => new Date().toISOString().slice(0, 10);

export const describeMember = (m: FamilyMember) =>
  [RELATIONSHIP_LABEL[m.relationship], m.gender && GENDER_LABEL[m.gender], m.dateOfBirth && `Born ${date(m.dateOfBirth)}`]
    .filter(Boolean).join(" · ");

/** Adds a family member. Relationship is required; date of birth and gender are optional. */
export function FamilyMemberForm({ onAdded, submitLabel = "Add" }: { onAdded: (m: FamilyMember) => void; submitLabel?: string }) {
  const action = useAction();
  const [form, setForm] = useState(EMPTY);
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const valid = !!form.name.trim() && !!form.relationship && (!form.dateOfBirth || form.dateOfBirth <= today());

  async function add() {
    setTried(true);
    if (!valid) return;
    let added: FamilyMember | undefined;
    const ok = await action.run(async () => {
      added = await api.addFamilyMember({
        name: form.name.trim(), relationship: form.relationship as Relationship,
        dateOfBirth: form.dateOfBirth || undefined, gender: (form.gender || undefined) as Gender | undefined,
      });
    });
    if (ok && added) {
      setForm(EMPTY);
      setTried(false);
      onAdded(added);
    }
  }

  return (
    <div className="space-y-3">
      <Input label="Name" value={form.name} onChange={(e) => set({ name: e.target.value })}
        error={tried && !form.name.trim() ? "Enter the family member's name." : undefined} />
      <Select label="Relationship to you" value={form.relationship}
        onChange={(e) => set({ relationship: e.target.value as Relationship })}
        error={tried && !form.relationship ? "Choose the relationship." : undefined}>
        <option value="">Choose</option>
        {Object.entries(RELATIONSHIP_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </Select>
      <Input label="Date of birth" optional type="date" max={today()} value={form.dateOfBirth}
        onChange={(e) => set({ dateOfBirth: e.target.value })}
        error={tried && form.dateOfBirth > today() ? "The date of birth cannot be in the future." : undefined} />
      <Select label="Gender" optional value={form.gender} onChange={(e) => set({ gender: e.target.value as Gender })}>
        <option value="">Not specified</option>
        {Object.entries(GENDER_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </Select>
      {action.error && <Alert tone="error" title={action.error} />}
      <Button variant="secondary" pending={action.pending} onClick={add}>{submitLabel}</Button>
    </div>
  );
}

/** "Who is this consultation for?" — fixed when the consultation starts, before payment. */
export function PersonPicker({ value, onChange }: { value: string; onChange: (familyMemberId: string) => void }) {
  const family = useQuery("family", api.listFamily);
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-3">
      <Select label="Who is this consultation for?" value={adding ? "new" : value}
        hint="This cannot be changed after you pay. Each person needs their own consultation."
        onChange={(e) => {
          setAdding(e.target.value === "new");
          if (e.target.value !== "new") onChange(e.target.value);
        }}>
        <option value="">Myself</option>
        {family.data?.map((f) => <option key={f.id} value={f.id}>{f.name} ({RELATIONSHIP_LABEL[f.relationship]})</option>)}
        <option value="new">Add a family member…</option>
      </Select>
      {family.error && <Alert tone="error" title={family.error} />}
      {adding && (
        <div className="rounded-xl bg-surface-2 p-3">
          <FamilyMemberForm submitLabel="Add and select" onAdded={(m) => {
            setAdding(false);
            onChange(m.id);
          }} />
        </div>
      )}
    </div>
  );
}
