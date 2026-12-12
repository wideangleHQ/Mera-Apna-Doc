"use client";

import { LetterheadEditor } from "@/components/letterhead-editor";
import { QueryView } from "@/components/interactive";
import { LinkButton, PageHeader } from "@/components/ui";
import { api, signatureDataUrl } from "@/lib/api";
import { useQuery } from "@/lib/hooks";

export default function Letterhead() {
  const query = useQuery("letterhead", async () => {
    const doctor = await api.getDoctor();
    return { doctor, stored: await api.getLetterhead(), signature: await signatureDataUrl(doctor) };
  });

  return (
    <>
      <PageHeader title="Prescription letterhead" />
      <div className="mb-3"><LinkButton href="/doctor/account" variant="ghost">← Back to profile</LinkButton></div>
      <QueryView query={query}>{(d) => <LetterheadEditor {...d} />}</QueryView>
    </>
  );
}
