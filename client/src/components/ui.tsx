// Presentational building blocks. No "use client": usable from Server and Client Components.
import Link from "next/link";
import { useId, type ComponentProps, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";

const buttonBase =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition-[background-color,border-color,box-shadow,transform] duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50 disabled:active:translate-y-0";
const variants = {
  primary: "border-teal bg-teal text-on-teal shadow-card hover:border-teal-hover hover:bg-teal-hover hover:shadow-pop disabled:shadow-none",
  secondary: "border-line-strong bg-surface text-ink hover:bg-surface-2",
  ghost: "border-transparent text-accent hover:bg-surface-2",
  danger: "border-error bg-surface text-error hover:bg-error/10",
};
type Variant = keyof typeof variants;

export const buttonClass = (variant: Variant = "primary", className = "") =>
  `${buttonBase} ${variants[variant]} ${className}`;

export function Button({
  variant = "primary", pending, children, className = "", disabled, type = "button", ...props
}: ComponentProps<"button"> & { variant?: Variant; pending?: boolean }) {
  return (
    <button type={type} {...props} disabled={disabled || pending} aria-busy={pending} className={buttonClass(variant, className)}>
      {pending ? "Please wait…" : children}
    </button>
  );
}

export function LinkButton({ variant = "primary", className = "", ...props }: ComponentProps<typeof Link> & { variant?: Variant }) {
  return <Link {...props} className={buttonClass(variant, className)} />;
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="-ml-1 inline-flex min-h-10 items-center gap-1.5 rounded-lg px-1 text-sm font-semibold text-accent hover:underline">
      <Icon name="back" className="size-4" />
      {children}
    </Link>
  );
}

export function Card({ title, actions, children, className = "" }: { title?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 card p-4 sm:p-6 ${className}`}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-base font-bold tracking-tight sm:text-lg">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** A meaningful number with its label close by. */
export function Metric({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sm font-medium text-ink-2">{label}</dt>
      <dd className="mt-1 text-3xl leading-tight font-bold tabular-nums sm:text-4xl">{value}</dd>
      {note && <dd className="mt-1 text-xs text-muted">{note}</dd>}
    </div>
  );
}

/** Label/value pairs. */
export function Details({ items, className = "sm:grid-cols-2" }: { items: [string, ReactNode][]; className?: string }) {
  return (
    <dl className={`grid gap-x-6 gap-y-4 text-sm ${className}`}>
      {items.map(([term, value]) => (
        <div key={term} className="min-w-0">
          <dt className="text-xs font-medium text-muted">{term}</dt>
          <dd className="mt-0.5 font-medium whitespace-pre-wrap wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const control =
  "mt-1.5 block w-full min-h-11 min-w-0 rounded-xl border border-line-strong bg-surface px-3 py-2 text-base text-ink transition-[border-color,box-shadow] hover:border-teal/70 focus:border-teal focus:shadow-[0_0_0_3px_rgb(51_168_176/0.18)] aria-invalid:border-error disabled:bg-surface-2 read-only:bg-surface-2 file:mr-3 file:rounded-lg file:border-0 file:bg-surface-2 file:px-3 file:py-1 file:text-sm file:font-semibold file:text-ink";

interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
  optional?: boolean;
  required?: boolean;
}

function Wrap({ id, label, hint, error, optional, required, children }: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
        {optional && <span className="font-normal text-muted"> (optional)</span>}
        {required && <span aria-hidden className="text-error"> *</span>}
      </label>
      {children}
      {hint && !error && <p id={`${id}-note`} className="mt-1 text-xs text-muted">{hint}</p>}
      {error && (
        <p id={`${id}-note`} className="mt-1 flex items-start gap-1.5 text-sm text-error">
          <Icon name="alert" className="mt-0.5 size-4" />
          {error}
        </p>
      )}
    </div>
  );
}

const aria = (id: string, p: FieldProps) => ({
  id,
  "aria-invalid": p.error ? true : undefined,
  "aria-describedby": p.error || p.hint ? `${id}-note` : undefined,
});

export function Input({ label, hint, error, optional, ...props }: FieldProps & ComponentProps<"input">) {
  const id = useId();
  const field = { label, hint, error, optional, required: props.required };
  return (
    <Wrap id={id} {...field}>
      <input {...props} {...aria(id, field)} className={control} />
    </Wrap>
  );
}

export function Textarea({ label, hint, error, optional, ...props }: FieldProps & ComponentProps<"textarea">) {
  const id = useId();
  const field = { label, hint, error, optional, required: props.required };
  return (
    <Wrap id={id} {...field}>
      <textarea rows={4} {...props} {...aria(id, field)} className={control} />
    </Wrap>
  );
}

export function Select({ label, hint, error, optional, children, ...props }: FieldProps & ComponentProps<"select">) {
  const id = useId();
  const field = { label, hint, error, optional, required: props.required };
  return (
    <Wrap id={id} {...field}>
      <select {...props} {...aria(id, field)} className={control}>{children}</select>
    </Wrap>
  );
}

export type Tone = "neutral" | "info" | "success" | "warning" | "error";

const badgeTone: Record<Tone, string> = {
  neutral: "bg-surface-2 text-ink-2",
  info: "bg-teal/15 text-accent",
  success: "bg-success/12 text-success",
  warning: "bg-warning/12 text-warning",
  error: "bg-error/12 text-error",
};

/** Status is always spelled out; the colour and dot only reinforce it. */
export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${badgeTone[tone]}`}>
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}

const alertTone: Record<Exclude<Tone, "neutral">, [string, string, IconName]> = {
  info: ["border-teal/40 bg-teal/8", "text-accent", "info"],
  success: ["border-success/40 bg-success/8", "text-success", "check"],
  warning: ["border-warning/40 bg-warning/8", "text-warning", "alert"],
  error: ["border-error/40 bg-error/8", "text-error", "alert"],
};

export function Alert({ title, children, tone = "info" }: { title?: string; children?: ReactNode; tone?: Exclude<Tone, "neutral"> }) {
  const [box, accent, icon] = alertTone[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`flex gap-3 rounded-xl border p-3 text-sm sm:p-4 ${box}`}>
      <Icon name={icon} className={`mt-0.5 size-5 ${accent}`} />
      <div className="min-w-0 space-y-1">
        {title && <p className={`font-semibold ${accent}`}>{title}</p>}
        {children && <div className="text-ink">{children}</div>}
      </div>
    </div>
  );
}

/** Marks behaviour the documentation leaves undecided. */
export function Pending({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-line-strong px-3 py-2 text-xs leading-relaxed text-muted">
      <span className="font-semibold text-burgundy">Pending confirmation ({id}):</span> {children}
    </p>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <title>{`${title} · MeraApnaDoc`}</title>
      <div className="min-w-0">
        <h1 className="text-[clamp(1.5rem,1.25rem+1vw,2rem)] leading-tight font-bold tracking-tight">{title}</h1>
        {description && <p className="mt-1 max-w-prose text-sm text-ink-2">{description}</p>}
      </div>
      {actions}
    </header>
  );
}

export function Loading() {
  return (
    <div role="status" aria-label="Loading" className="space-y-3">
      <div className="h-8 w-48 max-w-full animate-pulse rounded-lg bg-surface-2" />
      {[0, 1].map((i) => (
        <div key={i} className="h-28 animate-pulse rounded-2xl border border-line bg-surface-2" />
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-line-strong bg-surface/60 p-6 text-center">
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  );
}
