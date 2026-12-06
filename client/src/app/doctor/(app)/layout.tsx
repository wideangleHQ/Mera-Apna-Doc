import type { ReactNode } from "react";
import { Shell } from "@/components/shell";

export default function DoctorLayout({ children }: { children: ReactNode }) {
  return <Shell audience="doctor">{children}</Shell>;
}
