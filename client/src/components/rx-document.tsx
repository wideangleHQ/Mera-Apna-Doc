"use client";

/* eslint-disable @next/next/no-img-element -- letterhead images are local data URLs */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { describeEntry, formatDate, formatNumber, label, toDigits } from "@/lib/rx/format";
import type { Language, PrescriptionSnapshot, SectionId } from "@/lib/rx/types";
import { Button } from "./ui";

const PX_PER_MM = 96 / 25.4;
const PAGE_WIDTH = 210 * PX_PER_MM;
const ACCENT = { teal: "#1b6a71", burgundy: "#6c2539", black: "#14181a" };
const GAP = { compact: 6, normal: 12, relaxed: 18 };
const ODIA_FONTS = '"Noto Sans Oriya", "Nirmala UI", "Oriya Sangam MN", Kalinga';

/** Splits long free text so it can flow across pages. Joined back, it is the original text. */
const chunks = (text: string) =>
  text.split("\n").flatMap((line) => line.match(/.{1,1500}(\s|$)|.{1,1500}/g) ?? [" "]);

function parts(s: PrescriptionSnapshot, language: Language) {
  const { template: tpl, rx, text } = s;
  const t = (code: string) => label(s.instructions, code, language);
  const accent = ACCENT[tpl.accent];
  const translated = language.languageCode !== "en";

  const heading = (title: string) => (
    <h3 style={{ color: accent, fontWeight: 700, fontSize: "1.05em", marginBottom: 2 }}>{title}</h3>
  );

  /** The doctor's own words: identical in every language, and marked as English. */
  const free = (title: string, value: string, key: string): ReactNode[] =>
    value.trim()
      ? chunks(value).map((line, i) => (
          <div key={`${key}-${i}`}>
            {i === 0 && (
              <>
                {heading(title)}
                {translated && <p style={{ fontSize: "0.85em", color: "#555" }}>{t("inEnglish")} · Written in English</p>}
              </>
            )}
            <p lang="en" style={{ whiteSpace: "pre-wrap", ...(translated && { borderLeft: "2px dashed #999", paddingLeft: 8 }) }}>
              {line}
            </p>
          </div>
        ))
      : [];

  const facts: [boolean, string, string][] = [
    [tpl.patientFields.forName, t("patient"), s.patient.forName === "Self" ? t("self") : s.patient.forName],
    [tpl.patientFields.consultationId, t("consultationId"), s.patient.consultationId],
    [tpl.patientFields.date, t("date"), formatDate(s.issuedAt, language)],
    [tpl.patientFields.language, t("language"), s.language.nativeLanguageName],
  ];

  const sections: Record<SectionId, () => ReactNode[]> = {
    patient: () => [
      <div key="patient" style={{ display: "flex", flexWrap: "wrap", columnGap: 24, borderBottom: "1px solid #ccc", paddingBottom: 6 }}>
        {facts.filter(([show]) => show).map(([, term, value]) => (
          <p key={term}><span style={{ color: "#555" }}>{term}: </span><b>{value}</b></p>
        ))}
      </div>,
    ],
    diagnosis: () => free(t("diagnosis"), rx.diagnosis, "dx"),
    medicines: () => [
      ...rx.medicines.map((entry, i) => {
        const d = describeEntry(entry, s, language);
        return (
          <div key={entry.key}>
            {i === 0 && heading(t("medicines"))}
            <p><b>{formatNumber(i + 1, language)}. {d.title}</b></p>
            <div style={{ paddingLeft: 18 }}>
              <p style={{ color: "#555" }}>{t("generic")}: {d.generic} · {d.brand}</p>
              <p style={{ display: "flex", flexWrap: "wrap", columnGap: 16 }}>
                {d.facts.map(([term, value]) => <span key={term}>{term}: <b>{value}</b></span>)}
              </p>
              {d.instructions.length > 0 && <p>{t("instructions")}: {d.instructions.join(" · ")}</p>}
              {entry.remarks.trim() && (
                <p>
                  {t("remarks")}{translated && " (English)"}: <span lang="en" style={{ whiteSpace: "pre-wrap" }}>{entry.remarks}</span>
                </p>
              )}
            </div>
          </div>
        );
      }),
      ...free(rx.medicines.length ? t("notes") : t("title"), text.prescription, "notes"),
    ],
    investigations: () => free(t("investigations"), rx.investigations, "inv"),
    advice: () => [
      ...(rx.adviceCodes.length
        ? [
            <div key="codes">
              {heading(t("advice"))}
              <ul style={{ listStyle: "disc", paddingLeft: 18 }}>
                {rx.adviceCodes.map((code) => <li key={code}>{t(code)}</li>)}
              </ul>
            </div>,
          ]
        : []),
      ...free(t("advice"), text.advice, "advice"),
    ],
    followUp: () => free(t("followUp"), text.followUp, "follow"),
    signature: () => [
      <div key="sign" style={{ display: "flex", justifyContent: "flex-end", alignItems: "flex-end", gap: 24, paddingTop: 16 }}>
        {tpl.stamp && <img src={tpl.stamp} alt="Stamp" style={{ maxWidth: 96, maxHeight: 96 }} />}
        <div style={{ textAlign: "center", minWidth: 160 }}>
          {tpl.signature
            ? <img src={tpl.signature} alt="Signature" style={{ maxWidth: 180, maxHeight: 64, margin: "0 auto" }} />
            : <div style={{ height: 40 }} />}
          <p style={{ borderTop: "1px solid #999" }}><b>{tpl.doctorName}</b></p>
          <p style={{ color: "#555" }}>{t("signature")}</p>
        </div>
      </div>,
    ],
  };

  const header = (
    <div style={{ borderBottom: `2px solid ${accent}`, paddingBottom: 8, marginBottom: GAP[tpl.spacing], textAlign: tpl.align }}>
      {tpl.logo && (
        <img src={tpl.logo} alt="" style={{
          maxWidth: 160, maxHeight: 64, marginBottom: 4, display: "block",
          marginLeft: tpl.align === "left" ? 0 : "auto", marginRight: tpl.align === "right" ? 0 : "auto",
        }} />
      )}
      {tpl.clinicName && <p style={{ fontSize: "1.5em", fontWeight: 700, color: accent }}>{tpl.clinicName}</p>}
      <p style={{ fontSize: "1.2em", fontWeight: 700 }}>{tpl.doctorName}</p>
      <p>{[tpl.qualifications, tpl.specialization].filter(Boolean).join(" · ")}</p>
      <p>{t("registration")}: <b>{tpl.registrationNumber}</b> · {tpl.council}</p>
      {tpl.address && <p style={{ whiteSpace: "pre-wrap" }}>{tpl.address}</p>}
      {(tpl.phone || tpl.email) && (
        <p>{[tpl.phone && `${t("phone")}: ${tpl.phone}`, tpl.email].filter(Boolean).join(" · ")}</p>
      )}
      {tpl.headerText && <p style={{ whiteSpace: "pre-wrap", color: "#555" }}>{tpl.headerText}</p>}
    </div>
  );

  const footer = (page: number, total: number) => (
    <div style={{ borderTop: "1px solid #ccc", paddingTop: 6, display: "flex", justifyContent: "space-between", gap: 16, fontSize: "0.85em", color: "#555" }}>
      <p style={{ whiteSpace: "pre-wrap", minWidth: 0 }}>{tpl.footerText}</p>
      <p style={{ whiteSpace: "nowrap" }}>{t("page")} {toDigits(`${page}/${total}`, language)}</p>
    </div>
  );

  const blocks = tpl.sections.filter((x) => x.visible).flatMap((x) => sections[x.id]());
  return { header, footer, blocks };
}

/** One language of a snapshot as real text on A4 pages. */
function A4Document({ snapshot, language, zoom }: { snapshot: PrescriptionSnapshot; language: Language; zoom: number }) {
  const { template: tpl } = snapshot;
  const { header, footer, blocks } = parts(snapshot, language);
  const measure = useRef<HTMLDivElement>(null);
  const [breaks, setBreaks] = useState<number[]>([0]);

  const style: CSSProperties = {
    fontFamily: `${tpl.font === "serif" ? "Georgia, 'Times New Roman'" : "var(--font-manrope)"}, ${ODIA_FONTS}, sans-serif`,
    fontSize: `${tpl.fontSize}pt`,
  };
  const block = { display: "flow-root", paddingBottom: GAP[tpl.spacing] };

  // Greedy pagination from real heights, so the screen preview and the print agree.
  useLayoutEffect(() => {
    const root = measure.current;
    if (!root) return;
    const paginate = () => {
      if (!root.offsetHeight) return; // hidden while printing: keep the screen pagination
      const [head, foot, ...body] = [...root.children] as HTMLElement[];
      const room = (297 - 2 * tpl.marginMm) * PX_PER_MM - head.offsetHeight - GAP[tpl.spacing] - foot.offsetHeight - 4;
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
        <div ref={measure} className="rx-sheet invisible absolute" style={{ ...style, width: `${210 - 2 * tpl.marginMm}mm`, height: "auto", display: "block" }}>
          <div style={{ display: "flow-root" }}>{header}</div>
          <div style={{ display: "flow-root" }}>{footer(total, total)}</div>
          {blocks.map((node, i) => <div key={i} style={block}>{node}</div>)}
        </div>
      </div>
      <div className="rx-frame space-y-4" style={{ zoom }}>
        {breaks.map((start, page) => (
          <article key={page} className="rx-sheet shadow-md" style={{ ...style, padding: `${tpl.marginMm}mm` }}
            aria-label={`${language.languageName} prescription, page ${page + 1} of ${total}`}>
            {header}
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
