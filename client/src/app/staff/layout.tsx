import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { Pending } from "@/components/ui";

export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <Shell audience="owner">
      <Pending id="roles">How backend staff and the platform owner sign in is not specified, so these screens are open in this preview.</Pending>
      {children}
    </Shell>
  );
}
