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
import { NoticePopups } from "./notice-popups";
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
    { href: "/doctor/prescriptions", label: "Prescriptions", icon: "doc" },
    { href: "/doctor/referral", label: "Referral link", icon: "link" },
    { href: "/doctor/subscription", label: "Subscription", icon: "card" },
    { href: "/doctor/notifications", label: "Notifications", icon: "bell" },
    { href: "/doctor/account", label: "Profile", icon: "user" },
  ],
  patient: [
    { href: "/patient", label: "Consultations", short: "Consults", icon: "home" },
    { href: "/patient/family", label: "Family", icon: "users" },
    { href: "/patient/notifications", label: "Notifications", short: "Alerts", icon: "bell" },
    { href: "/patient/settings", label: "Settings", icon: "settings" },
  ],
  owner: [
    { href: "/backend-team", label: "NMC verification", icon: "shield" },
    { href: "/backend-team/payments", label: "Payments", icon: "card" },
    { href: "/backend-team/notifications", label: "Notifications", icon: "bell" },
  ],
};
/** Doctor destinations that live in the phone bottom bar; the rest stay in the menu, so none appears twice. */
const BOTTOM: Partial<Record<Audience, string[]>> = {
  doctor: ["/doctor", "/doctor/prescriptions", "/doctor/subscription", "/doctor/account"],
};
const BOTTOM_LABEL: Record<string, string> = { "/doctor": "Home", "/backend-team": "NMC", "/backend-team/notifications": "Alerts" };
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
  return { session, signedIn, items, notices: notices.data ?? [] };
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
                item.active ? "bg-teal/15 font-bold text-accent before:absolute before:inset-y-2.5 before:left-0 before:w-1 before:rounded-full before:bg-teal" : "text-ink-2 hover:bg-surface-2 hover:text-ink"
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

/** Phone quick navigation. `--bottom-nav` on the shell keeps sticky bars and page ends clear of it. */
function BottomNav({ items, className }: { items: ShellState["items"]; className: string }) {
  return (
    <nav aria-label="Main" className={`no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] shadow-pop backdrop-blur ${className}`}>
      <ul className="mx-auto grid max-w-lg auto-cols-fr grid-flow-col">
        {items.map((item) => (
          <li key={item.href} className="min-w-0">
            <Link href={item.href} aria-current={item.active ? "page" : undefined}
              className={`relative flex min-h-16 flex-col items-center justify-center gap-1 px-0.5 text-xs ${item.active ? "font-bold text-accent" : "font-medium text-ink-2"}`}>
              <span className={`rounded-full px-4 py-1 transition-colors ${item.active ? "bg-teal text-on-teal" : ""}`}><Icon name={item.icon} /></span>
              <span className="max-w-full truncate">{BOTTOM_LABEL[item.href] ?? item.short ?? item.label}</span>
              <Count value={item.badge} className="absolute top-1 left-1/2 ml-3" />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Doctor and backend team: collapsible sidebar on desktop; bottom bar plus a menu for the rest below 1024px. */
function WorkspaceShell({ audience, children }: { audience: Audience; children: ReactNode }) {
  const { session, signedIn, items, notices } = useShell(audience);
  const onNoticePage = usePathname().endsWith("/notifications");
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const drawer = useRef<HTMLDialogElement>(null);
  const close = () => drawer.current?.close();
  const bottom = BOTTOM[audience];
  const barItems = bottom ? items.filter((i) => bottom.includes(i.href)) : items;
  const menuItems = bottom ? items.filter((i) => !bottom.includes(i.href)) : [];
  // The backend team's three destinations all fit in the bar; its menu only holds the theme switch.
  return (
    <div className="min-h-dvh [--bottom-nav:calc(4rem+env(safe-area-inset-bottom))] lg:flex lg:[--bottom-nav:0px]">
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
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-line bg-surface/95 px-3 backdrop-blur py-2 pt-[max(0.5rem,env(safe-area-inset-top))] lg:hidden">
          <Link href="/" className="min-w-0 rounded-lg"><Logo /></Link>
          {signedIn && (
            <button type="button" onClick={() => drawer.current?.showModal()} aria-haspopup="dialog"
              className="relative flex size-11 shrink-0 items-center justify-center rounded-xl border border-line">
              <Icon name="menu" />
              <span className="sr-only">Open menu</span>
              <Count value={menuItems.reduce((n, i) => n + i.badge, 0)} className="absolute -top-1 -right-1" />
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
            <SideNav items={menuItems} onNavigate={close} />
            {audience === "owner" && <div className="mt-auto"><ThemeToggle /></div>}
          </div>
        </dialog>
        <main id="main" className="@container mx-auto w-full max-w-[100rem] space-y-5 p-3 pb-[calc(var(--bottom-nav)+6rem)] min-[375px]:p-4 min-[375px]:pb-[calc(var(--bottom-nav)+6rem)] sm:p-6 sm:pb-[calc(var(--bottom-nav)+6rem)] xl:px-8">
          <Content audience={audience} session={session} signedIn={signedIn}>{children}</Content>
        </main>
        {audience === "doctor" && signedIn && !onNoticePage && <NoticePopups notices={notices} />}
        {signedIn && <BottomNav items={barItems} className="lg:hidden" />}
      </div>
    </div>
  );
}

/** Patient: no sidebar. Top navigation on wider screens, bottom tabs on phones. */
function PatientShell({ children }: { children: ReactNode }) {
  const { session, signedIn, items } = useShell("patient");
  return (
    <div className="min-h-dvh [--bottom-nav:calc(4rem+env(safe-area-inset-bottom))] md:[--bottom-nav:0px]">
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
      <main id="main" className="mx-auto w-full max-w-5xl space-y-5 p-3 pb-[calc(var(--bottom-nav)+6rem)] min-[375px]:p-4 min-[375px]:pb-[calc(var(--bottom-nav)+6rem)] sm:p-6 sm:pb-[calc(var(--bottom-nav)+6rem)]">
        <Content audience="patient" session={session} signedIn={signedIn}>{children}</Content>
      </main>
      {signedIn && <BottomNav items={items} className="md:hidden" />}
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
    <div className="mx-auto max-w-md space-y-3 card p-6 text-center">
      <h1 className="text-xl font-bold">You are not signed in</h1>
      {audience === "doctor" ? (
        <LinkButton href="/doctor/login">Doctor sign in</LinkButton>
      ) : (
        <p className="text-sm text-ink-2">Patients enter through their doctor&apos;s referral link. Open the link your doctor sent you.</p>
      )}
    </div>
  );
}
