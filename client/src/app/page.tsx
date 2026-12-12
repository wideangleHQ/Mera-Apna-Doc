import Link from "next/link";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme";
import { LinkButton, buttonClass } from "@/components/ui";
import { TRIAL_DAYS } from "@/lib/rules";
import { LANGUAGE_MASTER } from "@/lib/rx/masters";

const STEPS = [
  ["Open your doctor's link", "Consultations start only from the link your doctor sends you."],
  ["Pay the consultation fee", "A single payment starts your consultation."],
  ["Share your problem", "Describe your symptoms and add reports or images for your doctor."],
  ["Receive your prescription", "Get it in English and in your own language, to view, download and share."],
] as const;

const wrap = "mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8";
export default function Home() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-line">
        <div className={`${wrap} flex items-center justify-between gap-3 py-3`}>
          <Link href="/" aria-label="MeraApnaDoc home"><Logo /></Link>
          <LinkButton href="/doctor/login" variant="ghost">Doctor sign in</LinkButton>
        </div>
      </header>

      <main className="flex-1">
        <section className="border-b border-line bg-surface-2">
          <div className={`${wrap} grid items-center gap-8 py-10 sm:py-14 lg:py-20`}>
            <div className="min-w-0">
              <p className="mb-3 text-sm font-semibold text-burgundy">Online consultations with your own doctor</p>
              <h1 className="text-[clamp(2rem,1.4rem+3vw,3.5rem)] leading-[1.1] font-bold tracking-tight text-balance">
                Consult the doctor you already know
              </h1>
              <p className="mt-4 max-w-prose text-base text-ink-2 sm:text-lg">
                Your doctor sends you a link. You pay, share your problem, and receive your prescription online, in
                English and in your own language.
              </p>
              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <LinkButton href="/patient" className="w-full sm:w-auto sm:min-w-52">View my consultations</LinkButton>
                <LinkButton href="/doctor/register" variant="secondary" className="w-full sm:w-auto">Register as a doctor</LinkButton>
              </div>
              <p className="mt-4 text-sm text-muted">New here? Ask your doctor for their link to start a consultation.</p>
            </div>
          </div>
        </section>

        <section aria-labelledby="facts" className={`${wrap} py-10 sm:py-14`}>
          <h2 id="facts" className="sr-only">At a glance</h2>
          <dl className="grid grid-cols-1 divide-y divide-line card sm:grid-cols-2 sm:divide-x sm:divide-y-0 *:p-5 sm:*:p-6">
            {[
              [String(LANGUAGE_MASTER.length), "prescription languages to choose from"],
              [`${TRIAL_DAYS} days`, "free trial for new doctors"],
            ].map(([value, text]) => (
              <div key={text} className="min-w-0">
                <dt className="text-3xl leading-tight font-bold tabular-nums sm:text-4xl">{value}</dt>
                <dd className="mt-1 text-sm text-ink-2">{text}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section aria-labelledby="langs" className={`${wrap} pb-10 sm:pb-14`}>
          <h2 id="langs" className="text-2xl font-bold tracking-tight sm:text-3xl">Your prescription, in your language</h2>
          <p className="mt-2 max-w-prose text-sm text-ink-2">
            Choose your language once. Dates and numbers appear in that language&apos;s script beside the English copy.
          </p>
          <ul className="mt-5 flex flex-wrap gap-2">
            {LANGUAGE_MASTER.map((l) => (
              <li key={l.languageCode} lang={l.languageCode}
                className="rounded-full border border-line bg-surface px-4 py-2 text-sm font-medium">{l.nativeLanguageName}</li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="how" className={`${wrap} pb-10 sm:pb-14`}>
          <h2 id="how" className="text-2xl font-bold tracking-tight sm:text-3xl">How a consultation works</h2>
          <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map(([title, text], i) => (
              <li key={title} className="min-w-0 card p-5">
                <span className="text-3xl font-bold text-accent tabular-nums">{i + 1}</span>
                <h3 className="mt-2 text-base font-semibold">{title}</h3>
                <p className="mt-1 text-sm text-ink-2">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="who" className={`${wrap} pb-12 sm:pb-16`}>
          <h2 id="who" className="sr-only">Choose how you use MeraApnaDoc</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <article className="flex min-w-0 flex-col card p-5 sm:p-6">
              <h3 className="text-xl font-semibold">For patients</h3>
              <p className="mt-2 mb-5 text-sm text-ink-2">
                See your consultations, upload test results, and open your prescriptions. Your doctor&apos;s link signs
                you in.
              </p>
              <LinkButton href="/patient" className="mt-auto w-full sm:w-auto sm:self-start">My consultations</LinkButton>
            </article>
            <article className="flex min-w-0 flex-col card p-5 sm:p-6">
              <h3 className="text-xl font-semibold">For doctors</h3>
              <p className="mt-2 mb-5 text-sm text-ink-2">
                Register, share your referral link, and attend consultations. Your registration is verified with the
                NMC after you submit it.
              </p>
              <div className="mt-auto flex flex-col gap-2 sm:flex-row">
                <LinkButton href="/doctor/login" className="w-full sm:w-auto">Sign in</LinkButton>
                <Link href="/doctor/register" className={`${buttonClass("secondary")} w-full sm:w-auto`}>Register</Link>
              </div>
            </article>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className={`${wrap} flex flex-wrap items-center justify-between gap-4 py-5`}>
          <p className="text-sm text-muted">© MeraApnaDoc</p>
          <ThemeToggle />
        </div>
      </footer>
    </div>
  );
}
