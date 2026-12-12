import { defaultLetterhead, type Hideable, type PrintedLetterhead } from '../../doctors/letterhead.dto';
import { LOGO_PNG } from './logo';
import { loadImage, PdfDocument, textWidth, wrapText, type TextStyle } from './pdf-writer';

/** Validated prescription content — the authoritative medical record (stored verbatim in each version). */
export interface PrescriptionContent {
  diagnosis: string | null;
  medicines: {
    name: string;
    strength: string | null;
    dosageForm: string | null;
    dose: string | null;
    frequency: string;
    duration: string;
    route: string | null;
    /** Before/after food and the like. Absent on versions issued before it existed. */
    timing?: string;
    instructions: string | null;
  }[];
  investigations: string[];
  advice: string | null;
  followUp: string | null;
}

/** Who/for whom, frozen at issue time (what the PDF prints). */
export interface PrescriptionHeader {
  doctor: {
    name: string; department: string; registrationNumber: string; registrationAuthority: string;
    /** Added with the Phase 3 profile; versions issued earlier do not have them. */
    qualifications?: string | null; clinicName?: string | null; clinicAddress?: string | null; clinicPhone?: string | null; email?: string | null;
  };
  patient: { name: string; age: number | null; gender: string | null; relationship: string | null; id?: string };
  consultationPublicId: string;
  consultationDate?: string;
  /** The doctor's published letterhead as it was at issue time; absent = print the profile details above. */
  letterhead?: PrintedLetterhead | null;
}

export interface PrescriptionRenderInput {
  content: PrescriptionContent;
  header: PrescriptionHeader;
  versionNo: number;
  amendmentReason: string | null;
  issuedAt: Date;
  contentSha256: string;
  /** Doctor's signature image bytes (JPEG/PNG), if any. */
  signature: Buffer | null;
}

export interface RenderedPdf {
  pdf: Buffer;
  /** Things the reader should know (e.g. characters that could not be printed, signature not embedded). */
  warnings: string[];
}

/**
 * Turns a prescription into a PDF in one language. The built-in renderer handles English (Latin script).
 * Other languages need a renderer with Unicode fonts + a reviewed translation — plugged in here once approved.
 */
export interface PrescriptionRenderer {
  supports(language: string): boolean;
  render(input: PrescriptionRenderInput, language: string): RenderedPdf;
}

export const PRESCRIPTION_RENDERERS = Symbol('PRESCRIPTION_RENDERERS');

const MARGIN = 50;
const IST = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});
const DAY = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
const LOGO_PT = { small: 34, medium: 48, large: 64 };
const GAP = { compact: 0.6, normal: 1, relaxed: 1.5 };

export class EnglishPrescriptionRenderer implements PrescriptionRenderer {
  supports(language: string): boolean {
    return language === 'en';
  }

  render(input: PrescriptionRenderInput): RenderedPdf {
    const { content: c, header: h } = input;
    const lh = h.letterhead ?? defaultLetterhead(h.doctor);
    const shown = (key: Hideable) => !lh.hidden.includes(key);
    const gap = GAP[lh.spacing];
    const warnings: string[] = [];
    const doc = new PdfDocument({ title: `Prescription ${h.consultationPublicId} v${input.versionNo}`, createdAt: input.issuedAt });
    const width = doc.width - 2 * MARGIN;
    let y = MARGIN;

    const rule = (weight = 0.4, gray = 0.8) => {
      if (lh.dividers) doc.line(MARGIN, y, MARGIN + width, y, weight, gray);
    };
    const ensure = (needed: number) => {
      if (y + needed > doc.height - 80) {
        doc.addPage();
        y = MARGIN;
        // Continuation page: repeat who and what, so a loose page is never anonymous.
        doc.text(MARGIN, y + 11, `${lh.name}  |  Patient: ${h.patient.name}  |  ${h.consultationPublicId}  (continued)`, { size: 9, bold: true, gray: 0.3 });
        y += 18;
        rule();
        y += 10;
      }
    };
    /** Wrapped text inside [x, x + w], placed left, centre or right of that box. */
    const para = (text: string, opts: TextStyle & { x?: number; w?: number; align?: 'left' | 'center' | 'right' } = {}) => {
      const size = opts.size ?? 10;
      const x = opts.x ?? MARGIN;
      const w = opts.w ?? width - (x - MARGIN);
      for (const line of wrapText(text, w, size, opts.bold)) {
        ensure(size + 4);
        const free = w - textWidth(line, size, opts.bold);
        const offset = opts.align === 'center' ? free / 2 : opts.align === 'right' ? free : 0;
        doc.text(x + offset, y + size, line, opts);
        y += size + 4;
      }
    };
    const section = (title: string) => {
      ensure(40);
      y += 8 * gap;
      doc.text(MARGIN, y + 11, title, { size: 11, bold: true });
      y += 15;
      rule();
      y += 6 * gap;
    };

    // ---- doctor identity, with the mark beside it
    let textX = MARGIN;
    let textW = width;
    let logoBottom = y;
    if (shown('logo')) {
      const logo = loadImage(LOGO_PNG);
      if (logo) {
        const side = LOGO_PT[lh.logoSize];
        doc.drawImage(doc.addImage(logo), lh.logoSide === 'left' ? MARGIN : MARGIN + width - side, y, side, side);
        textW = width - side - 12;
        if (lh.logoSide === 'left') textX = MARGIN + side + 12;
        logoBottom = y + side;
      }
    }
    const identity = { x: textX, w: textW, align: lh.align };
    para(lh.name, { ...identity, size: 18, bold: true });
    if (shown('specialization') && lh.specialization) para(lh.specialization, { ...identity, size: 11, bold: true });
    if (shown('qualifications') && lh.qualifications.length) para(lh.qualifications.join(', '), { ...identity, size: 10 });
    for (const key of ['positions', 'fellowships', 'awards'] as const) {
      if (shown(key) && lh[key].length) para(lh[key].join('; '), { ...identity, size: 8.5, gray: 0.25 });
    }
    para(`Reg. No. ${lh.registrationNumber} (${h.doctor.registrationAuthority})`, { ...identity, size: 9.5, bold: true });
    y = Math.max(y, logoBottom) + 4 * gap;

    const contact = [
      shown('email') && lh.email,
      shown('location') && lh.location,
      shown('phone1') && lh.phone1,
      shown('phone2') && lh.phone2,
    ].filter(Boolean).join('   |   ');
    if (contact) para(contact, { size: 9, align: lh.align });
    y += 4;
    rule(1, 0.3);
    y += 10 * gap;

    // ---- patient and consultation, from the records; empty values are left out
    const facts = (entries: (false | null | undefined | string)[][], x: number) => {
      let at = y;
      for (const [label, value] of entries) {
        if (!value) continue;
        doc.text(x, at + 9.5, `${label}:`, { size: 9, gray: 0.35 });
        doc.text(x + 90, at + 9.5, String(value), { size: 9.5, bold: true });
        at += 14;
      }
      return at;
    };
    ensure(50);
    const left = facts([
      ['Patient Name', h.patient.name],
      ['Age', h.patient.age !== null && `${h.patient.age} yrs`],
      ['Sex', h.patient.gender && titleCase(h.patient.gender)],
    ], MARGIN);
    const right = facts([
      ['Patient ID', h.patient.id],
      ['Consultation Date', h.consultationDate ? DAY.format(new Date(h.consultationDate)) : DAY.format(input.issuedAt)],
      ['Consultation ID', h.consultationPublicId],
    ], MARGIN + width / 2);
    y = Math.max(left, right) + 4;
    rule();
    if (input.versionNo > 1) {
      para(`Amended prescription - supersedes version ${input.versionNo - 1}. Reason: ${input.amendmentReason ?? '-'}`, { size: 9, bold: true });
    }

    section('Clinical Impression / Diagnosis');
    const impressionTop = y;
    if (c.diagnosis) para(c.diagnosis);
    y = Math.max(y, impressionTop + 28 * gap);

    if (c.medicines.length) {
      section('Rx   Prescription');
      c.medicines.forEach((m, i) => {
        ensure(48);
        const title = [m.name, m.strength, m.dosageForm].filter(Boolean).join('  ');
        para(`${i + 1}. ${title}`, { bold: true, size: 10.5 });
        const dosing = [m.dose && `Dosage: ${m.dose}`, `Frequency: ${m.frequency}`, m.timing && `Timing: ${m.timing}`, m.route && `Route: ${m.route}`, `Duration: ${m.duration}`]
          .filter(Boolean)
          .join('   |   ');
        para(dosing, { x: MARGIN + 14, size: 9.5 });
        if (m.instructions) para(m.instructions, { x: MARGIN + 14, size: 9.5 });
        y += 4 * gap;
      });
    }

    if (c.advice) {
      section('Advice');
      para(c.advice);
    }
    if (c.investigations.length) {
      section('Investigations');
      c.investigations.forEach((t) => para(`- ${t}`, { x: MARGIN + 4 }));
    }
    if (c.followUp) {
      section('Follow-up');
      para(c.followUp);
    }

    // ---- signature block
    ensure(120);
    y += 18 * gap;
    const boxW = 170;
    const box = { x: lh.signatureAlign === 'left' ? MARGIN : lh.signatureAlign === 'center' ? MARGIN + (width - boxW) / 2 : MARGIN + width - boxW, w: boxW };
    if (input.signature) {
      const img = loadImage(input.signature);
      if (img) {
        const scale = Math.min(150 / img.width, 50 / img.height);
        doc.drawImage(doc.addImage(img), box.x, y, img.width * scale, img.height * scale);
      } else {
        warnings.push('SIGNATURE_FORMAT_NOT_EMBEDDABLE');
      }
    } else {
      warnings.push('NO_SIGNATURE_ON_FILE');
    }
    y += 54;
    if (shown('signatureText') && lh.signatureText) para(lh.signatureText, { ...box, size: 16, script: true });
    para(lh.name, { ...box, size: 10, bold: true });
    if (shown('positions') && lh.positions[0]) para(lh.positions[0], { ...box, size: 8.5 });
    para(`Reg. No. ${lh.registrationNumber}`, { ...box, size: 8.5 });

    // ---- footer on every page: the doctor's text (up to two lines), then branding and the record reference
    const pages = doc.pageCount;
    const note = shown('footerText') && lh.footerText ? wrapText(lh.footerText, width, 7.5).slice(0, 2) : [];
    for (let p = 0; p < pages; p++) {
      const fy = doc.height - 40;
      note.forEach((line, i) => doc.text(MARGIN, fy - 10 * (note.length - i), line, { size: 7.5, gray: 0.4 }, p));
      doc.text(MARGIN, fy, `Issued through MeraApnaDoc on ${IST.format(input.issuedAt)} IST. Record ${input.contentSha256.slice(0, 16)}. Version ${input.versionNo}.`, { size: 7.5, gray: 0.4 }, p);
      doc.text(doc.width - MARGIN - 50, fy, `Page ${p + 1} of ${pages}`, { size: 7.5, gray: 0.4 }, p);
    }

    if (doc.unsupportedChars > 0) warnings.push(`UNPRINTABLE_CHARACTERS:${doc.unsupportedChars}`);
    return { pdf: doc.toBuffer(), warnings };
  }
}

function titleCase(s: string): string {
  return s.charAt(0) + s.slice(1).toLowerCase();
}
