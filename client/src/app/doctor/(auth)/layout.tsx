import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl p-4 pb-24 sm:p-8">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="rounded-lg"><Logo /></Link>
        <ThemeToggle />
      </header>
      <main className="space-y-5">{children}</main>
    </div>
  );
}
