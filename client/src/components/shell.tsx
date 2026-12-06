"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, type ReactNode } from "react";
import { api } from "@/lib/api";
import { useQuery } from "@/lib/hooks";
import { useSidebarCollapsed } from "@/lib/prefs";
import type { Audience } from "@/lib/types";
import { Icon, type IconName } from "./icons";
import { QueryView } from "./interactive";
import { Logo } from "./logo";
import { ThemeToggle } from "./theme";
import { LinkButton } from "./ui";

interface Item {
  href: string;
  label: string;
  short?: string;
  icon: IconName;
}

const NAV: Record<Audience, Item[]> = {
  doctor: [
    { href: "/doctor", label: "Dashboard", icon: "home" },
    { href: "/doctor/referral", label: "Referral link", icon: "link" },
    { href: "/doctor/subscription", label: "Subscription", icon: "card" },
    { href: "/doctor/notifications", label: "Notifications", icon: "bell" },
    { href: "/doctor/account", label: "Account", icon: "user" },
  ],
  patient: [
    { href: "/patient", label: "Consultations", short: "Consults", icon: "home" },
    { href: "/patient/family", label: "Family", icon: "users" },
    { href: "/patient/notifications", label: "Notifications", short: "Alerts", icon: "bell" },
    { href: "/patient/settings", label: "Settings", icon: "settings" },
  ],
  owner: [
    { href: "/staff", label: "NMC verification", icon: "shield" },
    { href: "/staff/payments", label: "Payments", icon: "card" },
    { href: "/staff/notifications", label: "Notifications", icon: "bell" },
  ],
};
const AREA: Record<Audience, string> = { doctor: "Doctor workspace", patient: "Patient", owner: "Backend team" };

function useShell(audience: Audience) {
  const path = usePathname();
  // Visual routing only. Real authentication and authorisation must be enforced by the backend.
  const session = useQuery("session", api.getSession);
  const notices = useQuery(`notices-${audience}`, () => api.listNotices(audience));
  const signedIn =
    audience === "owner" || !!(audience === "doctor" ? session.data?.doctorId : session.data?.patientId);
  const unread = notices.data?.filter((n) => !n.read).length ?? 0;
  const items = NAV[audience].map((item, index) => ({
    ...item,
    active: index === 0 ? path === item.href || path.startsWith(`${item.href}/consultations`) : path.startsWith(item.href),
    badge: item.icon === "bell" ? unread : 0,
  }));
  return { session, signedIn, items };
}

const Count = ({ value, className = "" }: { value: number; className?: string }) =>
  value > 0 ? (
    <span className={`min-w-5 rounded-full bg-burgundy px-1.5 text-center text-xs leading-5 font-bold text-canvas tabular-nums ${className}`}>
      {value}
      <span className="sr-only"> unread</span>
    </span>
  ) : null;

function Content({ audience, session, signedIn, children }: {
  audience: Audience;
  session: ReturnType<typeof useShell>["session"];
  signedIn: boolean;
  children: ReactNode;
}) {
  return <QueryView query={session}>{() => (signedIn ? children : <SignedOut audience={audience} />)}</QueryView>;
}

const SkipLink = () => (
  <a href="#main" className="sr-only z-50 rounded-lg bg-elevated p-3 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
    Skip to content
  </a>
);

type ShellState = ReturnType<typeof useShell>;

function SideNav({ items, collapsed, onNavigate }: { items: ShellState["items"]; collapsed?: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label="Main">
      <ul className="space-y-1">
        {items.map((item) => (
          <li key={item.href}>
            <Link href={item.href} onClick={onNavigate} aria-current={item.active ? "page" : undefined}
              title={collapsed ? item.label : undefined}
              className={`relative flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors ${
                item.active ? "bg-teal/15 text-accent" : "text-ink-2 hover:bg-surface-2 hover:text-ink"
              } ${collapsed ? "justify-center" : ""}`}>
              <Icon name={item.icon} />
              <span className={collapsed ? "sr-only" : "flex-1"}>{item.label}</span>
              <Count value={item.badge} className={collapsed ? "absolute top-0 right-0" : ""} />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Doctor and backend team: collapsible sidebar on desktop, drawer below 1024px. */
function WorkspaceShell({ audience, children }: { audience: Audience; children: ReactNode }) {
  const { session, signedIn, items } = useShell(audience);
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const drawer = useRef<HTMLDialogElement>(null);
  const close = () => drawer.current?.close();

  return (
    <div className="min-h-dvh lg:flex">
      <SkipLink />
      <aside className={`no-print sticky top-0 hidden h-dvh shrink-0 flex-col gap-4 overflow-y-auto border-r border-line bg-surface p-3 lg:flex ${collapsed ? "w-[4.5rem]" : "w-64"}`}>
        <div className={collapsed ? "flex justify-center" : "px-2 pt-1"}>
          <Link href="/" className="inline-flex rounded-lg"><Logo wordmark={!collapsed} /></Link>
          {!collapsed && <p className="mt-1 text-xs font-medium text-muted">{AREA[audience]}</p>}
        </div>
        {signedIn && <SideNav items={items} collapsed={collapsed} />}
        <div className="mt-auto space-y-3">
          {audience === "owner" && !collapsed && <ThemeToggle />}
          <button type="button" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}
            className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium text-ink-2 hover:bg-surface-2 ${collapsed ? "justify-center" : ""}`}>
            <Icon name="sidebar" />
            <span className={collapsed ? "sr-only" : ""}>{collapsed ? "Expand sidebar" : "Collapse sidebar"}</span>
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-line bg-surface px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] lg:hidden">
          <Link href="/" className="min-w-0 rounded-lg"><Logo /></Link>
          {signedIn && (
            <button type="button" onClick={() => drawer.current?.showModal()} aria-haspopup="dialog"
              className="relative flex size-11 shrink-0 items-center justify-center rounded-xl border border-line">
              <Icon name="menu" />
              <span className="sr-only">Open menu</span>
              <Count value={items.reduce((n, i) => n + i.badge, 0)} className="absolute -top-1 -right-1" />
            </button>
          )}
        </header>
        <dialog ref={drawer} aria-label="Menu" onClick={(e) => e.target === e.currentTarget && close()}
          className="m-0 h-dvh max-h-none w-[min(18rem,85vw)] rounded-r-2xl border-r border-line p-0 lg:hidden">
          <div className="flex h-full flex-col gap-4 overflow-y-auto p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center justify-between gap-2">
              <p className="px-2 text-sm font-semibold">{AREA[audience]}</p>
              <button type="button" onClick={close} className="flex size-11 items-center justify-center rounded-xl hover:bg-surface-2">
                <Icon name="close" />
                <span className="sr-only">Close menu</span>
              </button>
            </div>
            <SideNav items={items} onNavigate={close} />
            {audience === "owner" && <div className="mt-auto"><ThemeToggle /></div>}
          </div>
        </dialog>
        <main id="main" className="@container w-full space-y-5 p-4 pb-24 sm:p-6 sm:pb-24 xl:px-8">
          <Content audience={audience} session={session} signedIn={signedIn}>{children}</Content>
        </main>
      </div>
    </div>
  );
}

/** Patient: no sidebar. Top navigation on wider screens, bottom tabs on phones. */
function PatientShell({ children }: { children: ReactNode }) {
  const { session, signedIn, items } = useShell("patient");
  return (
    <div className="min-h-dvh">
      <SkipLink />
      <header className="no-print border-b border-line bg-surface pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/" className="rounded-lg"><Logo /></Link>
          {signedIn && (
            <nav aria-label="Main" className="hidden md:block">
              <ul className="flex gap-1">
                {items.map((item) => (
                  <li key={item.href}>
                    <Link href={item.href} aria-current={item.active ? "page" : undefined}
                      className={`flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-medium ${item.active ? "bg-teal/15 text-accent" : "text-ink-2 hover:bg-surface-2"}`}>
                      {item.label}
                      <Count value={item.badge} />
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-5xl space-y-5 p-4 pb-40 sm:p-6 sm:pb-40 md:pb-24">
        <Content audience="patient" session={session} signedIn={signedIn}>{children}</Content>
      </main>
      {signedIn && (
        <nav aria-label="Main" className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
          <ul className="grid grid-cols-4">
            {items.map((item) => (
              <li key={item.href} className="min-w-0">
                <Link href={item.href} aria-current={item.active ? "page" : undefined}
                  className={`relative flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-medium ${item.active ? "text-accent" : "text-ink-2"}`}>
                  <span className={`rounded-full px-3 py-0.5 ${item.active ? "bg-teal/15" : ""}`}><Icon name={item.icon} /></span>
                  <span className="max-w-full truncate">{item.short ?? item.label}</span>
                  <Count value={item.badge} className="absolute top-1 left-1/2 ml-2" />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}

export function Shell({ audience, children }: { audience: Audience; children: ReactNode }) {
  return audience === "patient" ? (
    <PatientShell>{children}</PatientShell>
  ) : (
    <WorkspaceShell audience={audience}>{children}</WorkspaceShell>
  );
}

function SignedOut({ audience }: { audience: Audience }) {
  return (
    <div className="mx-auto max-w-md space-y-3 rounded-2xl border border-line bg-surface p-6 text-center">
      <h1 className="text-xl font-bold">You are not signed in</h1>
      {audience === "doctor" ? (
        <LinkButton href="/doctor/login">Doctor sign in</LinkButton>
      ) : (
        <p className="text-sm text-ink-2">Patients enter through their doctor&apos;s referral link. Open the link your doctor sent you.</p>
      )}
    </div>
  );
}
