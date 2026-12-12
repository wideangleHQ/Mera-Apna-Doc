"use client";

/* eslint-disable @next/next/no-img-element -- letterhead images are local data URLs */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { describeEntry, formatDate, formatNumber, label, toDigits } from "@/lib/rx/format";
import type { Language, PrescriptionSnapshot } from "@/lib/rx/types";
import { Button } from "./ui";

const PX_PER_MM = 96 / 25.4;
const PAGE_WIDTH = 210 * PX_PER_MM;
const NAVY = "#12385f";
const TEAL = "#1b6a71";
const LINE = "#cfdde8";
const MUTED = "#5b6b7b";
const GAP = 12;
const MARGIN_MM = 15;
const ODIA_FONTS = '"Noto Sans Oriya", "Nirmala UI", "Oriya Sangam MN", Kalinga';
const label7: CSSProperties = { fontSize: "0.7em", letterSpacing: "0.08em", textTransform: "uppercase", color: TEAL, fontWeight: 700 };

/** Splits long free text so it can flow across pages. Joined back, it is the original text. */
const chunks = (text: string) =>
  text.split("\n").flatMap((line) => line.match(/.{1,1500}(\s|$)|.{1,1500}/g) ?? [" "]);

const ALIGN_ITEMS = { left: "flex-start", center: "center", right: "flex-end" } as const;
const LOGO_PX = { small: 46, medium: 64, large: 86 };
const SPACE = { compact: 8, normal: GAP, relaxed: 18 };
const CURSIVE = '"Segoe Script", "Snell Roundhand", "Apple Chancery", "Dancing Script", cursive';

/**
 * One layout for every doctor: their letterhead choices only move and hide things within it. The A4 order is
 * identity, contact, patient panel, impression, Rx, advice, investigations, follow-up, signature, footer.
 */
function parts(s: PrescriptionSnapshot, language: Language) {
  const { template: tpl, rx, text } = s;
  const t = (code: string) => label(s.instructions, code, language);
  const translated = language.languageCode !== "en";
  const align = tpl.align ?? "left";
  const gap = SPACE[tpl.spacing ?? "normal"];
  const line = (tpl.dividers ?? true) ? `1px solid ${LINE}` : "1px solid transparent";

  const heading = (title: string) => <h3 style={{ ...label7, marginBottom: 3 }}>{title}</h3>;

  /** The doctor's own words: identical in every language, and marked as English. */
  const free = (title: string, value: string, key: string): ReactNode[] =>
    value.trim()
      ? chunks(value).map((piece, i) => (
          <div key={`${key}-${i}`}>
            {i === 0 && (
              <>
                {heading(title)}
                {translated && <p style={{ fontSize: "0.85em", color: MUTED }}>{t("inEnglish")}</p>}
              </>
            )}
            <p lang="en" style={{ whiteSpace: "pre-wrap", ...(translated && { borderLeft: "2px dashed #999", paddingLeft: 8 }) }}>
              {piece}
            </p>
          </div>
        ))
      : [];

  const gender = s.patient.gender ? s.patient.gender.charAt(0) + s.patient.gender.slice(1).toLowerCase() : "";
  const age = s.patient.age != null ? toDigits(String(s.patient.age), language) : "";
  const contact = [tpl.email, [tpl.clinicName, tpl.address].filter(Boolean).join(", "), tpl.phone, tpl.phone2].filter(Boolean);
  const facts = (entries: [code: string, value: string][]) => (
    <div style={{ flex: "1 1 180px" }}>
      {entries.filter(([, value]) => value).map(([code, value]) => (
        <p key={code} style={{ color: NAVY }}>
          <span style={{ color: MUTED }}>{t(code)}: </span><b>{value}</b>
        </p>
      ))}
    </div>
  );

  const header = (
    <div style={{ marginBottom: gap }}>
      <div style={{ display: "flex", flexDirection: tpl.logoSide === "left" ? "row-reverse" : "row", gap: 16, alignItems: "flex-start" }}>
        <div style={{ flex: 1, minWidth: 0, textAlign: align, overflowWrap: "anywhere" }}>
          <p style={{ fontSize: "1.7em", fontWeight: 700, color: NAVY, lineHeight: 1.15 }}>{tpl.doctorName}</p>
          {tpl.specialization && <p style={{ fontWeight: 700, color: NAVY }}>{tpl.specialization}</p>}
          {tpl.qualifications && <p style={{ color: NAVY }}>{tpl.qualifications}</p>}
          {[tpl.positions, tpl.fellowships, tpl.awards].map((group, i) =>
            group?.length ? <p key={i} style={{ color: MUTED, fontSize: "0.85em" }}>{group.join("; ")}</p> : null)}
          <p style={{ color: NAVY }}>{t("registration")}: <b>{tpl.registrationNumber}</b> ({tpl.council})</p>
        </div>
        {tpl.logo && <img src={tpl.logo} alt="" style={{ width: LOGO_PX[tpl.logoSize ?? "medium"], height: LOGO_PX[tpl.logoSize ?? "medium"], objectFit: "contain" }} />}
      </div>
      {contact.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: ALIGN_ITEMS[align], gap: "4px 20px", borderTop: line, borderBottom: line, padding: "6px 0", marginTop: 8, fontSize: "0.85em", color: NAVY }}>
          {contact.map((value) => <p key={value} style={{ whiteSpace: "pre-wrap", minWidth: 0, overflowWrap: "anywhere" }}>{value}</p>)}
        </div>
      )}
      {tpl.headerText && <p style={{ whiteSpace: "pre-wrap", color: MUTED, marginTop: 4 }}>{tpl.headerText}</p>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 24px", background: "#eef5fa", borderRadius: 6, padding: "8px 12px", marginTop: 8 }}>
        {facts([["patientName", s.patient.forName === "Self" ? t("self") : s.patient.forName], ["age", age], ["sex", gender]])}
        {facts([["patientId", s.patient.patientId ?? ""], ["consultationDate", formatDate(s.patient.consultationDate ?? s.issuedAt, language)], ["consultationId", s.patient.consultationId]])}
      </div>
    </div>
  );

  const fact = (term: string, value: string) => (
    <span key={term} style={{ minWidth: 60 }}>
      <span style={{ display: "block", fontSize: "0.7em", color: MUTED }}>{term}</span>
      <b style={{ color: NAVY }}>{value}</b>
    </span>
  );

  const blocks: ReactNode[] = [
    // Always present, with room to write, even when nothing was typed.
    ...(rx.diagnosis.trim() ? free(t("diagnosis"), rx.diagnosis, "dx") : [<div key="dx" style={{ minHeight: 48 }}>{heading(t("diagnosis"))}</div>]),
    ...rx.medicines.map((entry, i) => {
      const d = describeEntry(entry, s, language);
      const food = entry.food ? t(entry.food) : "";
      const extra = entry.instructions.map(t);
      return (
        <div key={entry.key} style={{ borderBottom: `1px solid ${LINE}`, paddingBottom: 6 }}>
          {i === 0 && (
            <h3 style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 6 }}>
              <span style={{ fontFamily: "Georgia, serif", fontSize: "1.8em", color: NAVY }}>Rx</span>
              <span style={label7}>{t("title")}</span>
            </h3>
          )}
          <div style={{ display: "flex", gap: 10 }}>
            <span style={{ flex: "none", width: 24, height: 24, borderRadius: 12, background: "#e1edf6", color: NAVY, fontWeight: 700, fontSize: "0.85em", display: "grid", placeItems: "center" }}>
              {formatNumber(i + 1, language)}
            </span>
            <div style={{ flex: "1 1 160px", minWidth: 0 }}>
              <p style={{ fontWeight: 700, color: NAVY }}>{d.title}</p>
              <p style={{ color: MUTED, fontSize: "0.85em" }}>{d.generic} · {d.brand}</p>
            </div>
            <div style={{ flex: "1 1 200px", display: "flex", flexWrap: "wrap", gap: "4px 14px" }}>
              {d.facts.slice(0, 2).map(([term, value]) => fact(term, value))}
              {food && fact(t("timing"), food)}
              {d.facts.slice(2).map(([term, value]) => fact(term, value))}
            </div>
          </div>
          {(extra.length > 0 || entry.remarks.trim()) && (
            <p style={{ paddingLeft: 34, fontSize: "0.9em", color: MUTED }}>
              {extra.join(" · ")}
              {entry.remarks.trim() && <> {extra.length > 0 && "· "}<span lang="en" style={{ whiteSpace: "pre-wrap" }}>{entry.remarks}</span></>}
            </p>
          )}
        </div>
      );
    }),
    ...free(t("notes"), text.prescription, "notes"),
    ...(rx.adviceCodes.length || text.advice.trim()
      ? [
          <div key="adv">
            {heading(t("advice"))}
            {rx.adviceCodes.length > 0 && (
              <ul style={{ listStyle: "disc", paddingLeft: 18 }}>
                {rx.adviceCodes.map((code) => <li key={code}>{t(code)}</li>)}
              </ul>
            )}
            {text.advice.trim() && <p lang="en" style={{ whiteSpace: "pre-wrap" }}>{text.advice}</p>}
          </div>,
        ]
      : []),
    ...free(t("investigations"), rx.investigations, "tests"),
    ...free(t("followUp"), text.followUp, "follow"),
    <div key="sign" style={{ display: "flex", justifyContent: ALIGN_ITEMS[tpl.signatureAlign ?? "right"], alignItems: "flex-end", gap: 24, paddingTop: 16 }}>
      {tpl.stamp && <img src={tpl.stamp} alt="Stamp" style={{ maxWidth: 96, maxHeight: 96 }} />}
      <div style={{ minWidth: 170 }}>
        {tpl.signature
          ? <img src={tpl.signature} alt="Signature" style={{ maxWidth: 180, maxHeight: 64 }} />
          : <div style={{ height: 40 }} />}
        {tpl.signatureText && <p style={{ fontFamily: CURSIVE, fontSize: "1.5em", color: NAVY }}>{tpl.signatureText}</p>}
        <p style={{ fontWeight: 700, color: NAVY }}>{tpl.doctorName}</p>
        {tpl.positions?.[0] && <p style={{ fontSize: "0.85em", color: MUTED }}>{tpl.positions[0]}</p>}
        <p style={{ fontSize: "0.85em", color: MUTED }}>{t("registration")}: {tpl.registrationNumber} ({tpl.council})</p>
      </div>
    </div>,
  ];

  const footer = (page: number, total: number) => (
    <div style={{ borderTop: line, paddingTop: 6, display: "flex", justifyContent: "space-between", gap: 16, fontSize: "0.8em", color: MUTED }}>
      <div style={{ minWidth: 0 }}>
        {tpl.footerText && <p style={{ whiteSpace: "pre-wrap" }}>{tpl.footerText}</p>}
        <p style={{ fontWeight: 700, color: TEAL }}>MeraApnaDoc</p>
      </div>
      <p style={{ whiteSpace: "nowrap" }}>{t("page")} {toDigits(`${page}/${total}`, language)}</p>
    </div>
  );

  return { header, footer, blocks, continued: t("continued") };
}

/** One language of a snapshot as real text on A4 pages. */
function A4Document({ snapshot, language, zoom }: { snapshot: PrescriptionSnapshot; language: Language; zoom: number }) {
  const { header, footer, blocks, continued } = parts(snapshot, language);
  const gap = SPACE[snapshot.template.spacing ?? "normal"];
  const measure = useRef<HTMLDivElement>(null);
  const [breaks, setBreaks] = useState<number[]>([0]);

  const style: CSSProperties = {
    fontFamily: `var(--font-manrope), ${ODIA_FONTS}, sans-serif`,
    fontSize: "10.5pt",
  };
  const block = { display: "flow-root", paddingBottom: gap };

  // Greedy pagination from real heights, so the screen preview and the print agree.
  useLayoutEffect(() => {
    const root = measure.current;
    if (!root) return;
    const paginate = () => {
      if (!root.offsetHeight) return; // hidden while printing: keep the screen pagination
      const [head, foot, ...body] = [...root.children] as HTMLElement[];
      const room = (297 - 2 * MARGIN_MM) * PX_PER_MM - head.offsetHeight - gap - foot.offsetHeight - 28;
      const next = [0];
      let used = 0;
      body.forEach((el, i) => {
        if (used && used + el.offsetHeight > room) {
          next.push(i);
          used = 0;
        }
        used += el.offsetHeight;
      });
      setBreaks((old) => (old.join() === next.join() ? old : next));
    };
    paginate();
    const observer = new ResizeObserver(paginate); // fires again once fonts and images load
    observer.observe(root);
    return () => observer.disconnect();
  });

  const total = breaks.length;
  return (
    <div lang={language.languageCode} className="rx-frame min-w-0">
      <div aria-hidden className="no-print relative h-0 w-0 overflow-hidden">
        <div ref={measure} className="rx-sheet invisible absolute" style={{ ...style, width: `${210 - 2 * MARGIN_MM}mm`, height: "auto", display: "block" }}>
          <div style={{ display: "flow-root" }}>{header}</div>
          <div style={{ display: "flow-root" }}>{footer(total, total)}</div>
          {blocks.map((node, i) => <div key={i} style={block}>{node}</div>)}
        </div>
      </div>
      <div className="rx-frame space-y-4" style={{ zoom }}>
        {breaks.map((start, page) => (
          <article key={page} className="rx-sheet shadow-md" style={{ ...style, padding: `${MARGIN_MM}mm` }}
            aria-label={`${language.languageName} prescription, page ${page + 1} of ${total}`}>
            {header}
            {page > 0 && <p style={{ ...label7, marginBottom: 6 }}>Rx {continued}</p>}
            <div style={{ flex: 1, minHeight: 0 }}>
              {blocks.slice(start, breaks[page + 1]).map((node, i) => <div key={i} style={block}>{node}</div>)}
            </div>
            {footer(page + 1, total)}
          </article>
        ))}
      </div>
    </div>
  );
}

/** The English prescription and the patient-language one, from the same data. */
export function PrescriptionPreview({ snapshot, printable = true }: { snapshot: PrescriptionSnapshot; printable?: boolean }) {
  const languages = snapshot.language.languageCode === "en" ? [snapshot.english] : [snapshot.english, snapshot.language];
  const [show, setShow] = useState("both");
  const [actual, setActual] = useState(false);
  const [width, setWidth] = useState(0);
  const area = useRef<HTMLDivElement>(null);
  const columns = useRef<HTMLDivElement>(null);
  const visible = show === "both" ? languages : languages.filter((l) => l.languageCode === show);

  useLayoutEffect(() => {
    const el = columns.current!;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Side by side only when each page stays readable.
  const side = visible.length > 1 && width >= 900;
  const zoom = actual ? 1 : Math.min(1, ((side ? (width - 16) / 2 : width) || PAGE_WIDTH) / PAGE_WIDTH);

  const print = () => {
    const el = area.current!;
    el.classList.add("rx-print");
    window.addEventListener("afterprint", () => el.classList.remove("rx-print"), { once: true });
    window.print();
  };

  const choice = (value: string, text: string) => (
    <Button key={value} variant={show === value ? "secondary" : "ghost"} aria-pressed={show === value} onClick={() => setShow(value)}>
      {text}
    </Button>
  );

  return (
    <div className="min-w-0 space-y-3">
      <div className="no-print flex flex-wrap items-center gap-2">
        {languages.length > 1 && [choice("both", "Both"), ...languages.map((l) => choice(l.languageCode, l.languageName))]}
        <Button variant="ghost" aria-pressed={actual} onClick={() => setActual(!actual)}>
          {actual ? "Fit to width" : "Actual size"}
        </Button>
        {printable && <Button variant="secondary" onClick={print}>Print / save PDF</Button>}
      </div>
      {snapshot.language.languageCode !== "en" && (
        <p className="no-print text-xs text-muted">
          {snapshot.language.languageName} labels are demo records awaiting clinical review. Text the doctor typed stays in
          English.
        </p>
      )}
      <div ref={area}>
        <div ref={columns} className={`rx-frame max-h-[80dvh] overflow-auto rounded-xl bg-surface-2 ${side ? "grid grid-cols-2 items-start gap-4" : "space-y-4"}`}>
          {visible.map((l) => <A4Document key={l.languageCode} snapshot={snapshot} language={l} zoom={zoom} />)}
        </div>
      </div>
    </div>
  );
}
