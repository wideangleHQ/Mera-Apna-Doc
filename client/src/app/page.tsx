import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme";
import { LinkButton } from "@/components/ui";

export default function Home() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-10 p-4 pb-24 sm:p-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <Logo />
        <ThemeToggle />
      </header>
      <main className="space-y-8">
        <div>
          <h1 className="text-[clamp(1.75rem,1.2rem+2.5vw,2.75rem)] leading-tight font-bold tracking-tight">
            Consult a doctor you already know
          </h1>
          <p className="mt-3 max-w-prose text-ink-2">
            Your doctor sends you a link. You pay, share your problem and receive your prescription online.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <section className="rounded-2xl border border-line bg-surface p-6">
            <h2 className="text-xl font-semibold">For patients</h2>
            <p className="mt-2 mb-5 text-sm text-ink-2">
              Consultations start only from your doctor&apos;s link. Return here to see them.
            </p>
            <LinkButton href="/patient">My consultations</LinkButton>
          </section>
          <section className="rounded-2xl border border-line bg-surface p-6">
            <h2 className="text-xl font-semibold">For doctors</h2>
            <p className="mt-2 mb-5 text-sm text-ink-2">Register, share your referral link and attend consultations.</p>
            <div className="flex flex-wrap gap-2">
              <LinkButton href="/doctor/login" variant="secondary">Sign in</LinkButton>
              <LinkButton href="/doctor/register" variant="ghost">Register</LinkButton>
            </div>
          </section>
        </div>
      </main>
      <footer className="mt-auto">
        <LinkButton href="/staff" variant="ghost">Backend team</LinkButton>
      </footer>
    </div>
  );
}
