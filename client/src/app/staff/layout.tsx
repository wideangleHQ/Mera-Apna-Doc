import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { StaffGate, StaffNote } from "@/components/staff-gate";

export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <Shell audience="owner">
      <StaffNote />
      <StaffGate>{children}</StaffGate>
    </Shell>
  );
}
