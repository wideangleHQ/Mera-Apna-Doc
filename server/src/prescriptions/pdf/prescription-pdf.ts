import { loadImage, PdfDocument, wrapText } from './pdf-writer';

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
    instructions: string | null;
  }[];
  investigations: string[];
  advice: string | null;
  followUp: string | null;
}

/** Who/for whom, frozen at issue time (what the PDF prints). */
export interface PrescriptionHeader {
  doctor: { name: string; department: string; registrationNumber: string; registrationAuthority: string };
  patient: { name: string; age: number | null; gender: string | null; relationship: string | null };
  consultationPublicId: string;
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

export class EnglishPrescriptionRenderer implements PrescriptionRenderer {
  supports(language: string): boolean {
    return language === 'en';
  }

  render(input: PrescriptionRenderInput): RenderedPdf {
    const { content: c, header: h } = input;
    const warnings: string[] = [];
    const doc = new PdfDocument({ title: `Prescription ${h.consultationPublicId} v${input.versionNo}`, createdAt: input.issuedAt });
    const width = doc.width - 2 * MARGIN;
    let y = MARGIN;

    const ensure = (needed: number) => {
      if (y + needed > doc.height - 70) {
        doc.addPage();
        y = MARGIN;
      }
    };
    const para = (text: string, opts: { size?: number; bold?: boolean; indent?: number; gap?: number } = {}) => {
      const size = opts.size ?? 10;
      const indent = opts.indent ?? 0;
      for (const line of wrapText(text, width - indent, size, opts.bold)) {
        ensure(size + 4);
        doc.text(MARGIN + indent, y + size, line, { size, bold: opts.bold });
        y += size + 4;
      }
      y += opts.gap ?? 0;
    };
    const section = (title: string) => {
      ensure(40);
      y += 8;
      doc.text(MARGIN, y + 11, title, { size: 11, bold: true });
      y += 15;
      doc.line(MARGIN, y, MARGIN + width, y, 0.4, 0.8);
      y += 6;
    };

    // ---- header
    doc.text(MARGIN, y + 16, `Dr. ${h.doctor.name}`, { size: 16, bold: true });
    const right = 'e-Prescription';
    doc.text(doc.width - MARGIN - 80, y + 14, right, { size: 12, bold: true, gray: 0.35 });
    y += 22;
    para(h.doctor.department, { size: 10 });
    para(`Reg. No. ${h.doctor.registrationNumber} (${h.doctor.registrationAuthority})`, { size: 9 });
    y += 4;
    doc.line(MARGIN, y, MARGIN + width, y, 1, 0.3);
    y += 12;

    // ---- patient / consultation block
    const age = h.patient.age !== null ? `${h.patient.age} yrs` : null;
    const who = [age, h.patient.gender ? titleCase(h.patient.gender) : null].filter(Boolean).join(', ');
    para(`Patient: ${h.patient.name}${who ? `  (${who})` : ''}`, { bold: true, size: 11 });
    para(`Consultation: ${h.consultationPublicId}    Date: ${IST.format(input.issuedAt)} IST    Version: ${input.versionNo}`, { size: 9 });
    if (input.versionNo > 1) {
      para(`Amended prescription - supersedes version ${input.versionNo - 1}. Reason: ${input.amendmentReason ?? '-'}`, { size: 9, bold: true });
    }

    if (c.diagnosis) {
      section('Diagnosis');
      para(c.diagnosis);
    }

    if (c.medicines.length) {
      section('Rx');
      c.medicines.forEach((m, i) => {
        ensure(48);
        const title = [m.name, m.strength, m.dosageForm].filter(Boolean).join('  ');
        para(`${i + 1}. ${title}`, { bold: true, size: 10.5 });
        const dosing = [m.dose && `Dose: ${m.dose}`, `Frequency: ${m.frequency}`, `Duration: ${m.duration}`, m.route && `Route: ${m.route}`]
          .filter(Boolean)
          .join('   |   ');
        para(dosing, { indent: 14, size: 9.5 });
        if (m.instructions) para(m.instructions, { indent: 14, size: 9.5 });
        y += 4;
      });
    }

    if (c.investigations.length) {
      section('Investigations advised');
      c.investigations.forEach((t) => para(`- ${t}`, { indent: 4 }));
    }
    if (c.advice) {
      section('Advice');
      para(c.advice);
    }
    if (c.followUp) {
      section('Follow-up');
      para(c.followUp);
    }

    // ---- signature block
    ensure(110);
    y += 18;
    const sigX = doc.width - MARGIN - 160;
    if (input.signature) {
      const img = loadImage(input.signature);
      if (img) {
        const scale = Math.min(150 / img.width, 50 / img.height);
        doc.drawImage(doc.addImage(img), sigX, y, img.width * scale, img.height * scale);
      } else {
        warnings.push('SIGNATURE_FORMAT_NOT_EMBEDDABLE');
      }
    } else {
      warnings.push('NO_SIGNATURE_ON_FILE');
    }
    y += 56;
    doc.text(sigX, y + 10, `Dr. ${h.doctor.name}`, { size: 10, bold: true });
    doc.text(sigX, y + 23, `Reg. No. ${h.doctor.registrationNumber}`, { size: 8.5 });

    // ---- footer on every page
    const pages = doc.pageCount;
    for (let p = 0; p < pages; p++) {
      const fy = doc.height - 40;
      doc.text(MARGIN, fy, `Issued through MeraApnaDoc on ${IST.format(input.issuedAt)} IST. Record ${input.contentSha256.slice(0, 16)}.`, { size: 7.5, gray: 0.4 }, p);
      doc.text(doc.width - MARGIN - 50, fy, `Page ${p + 1} of ${pages}`, { size: 7.5, gray: 0.4 }, p);
    }

    if (doc.unsupportedChars > 0) warnings.push(`UNPRINTABLE_CHARACTERS:${doc.unsupportedChars}`);
    return { pdf: doc.toBuffer(), warnings };
  }
}

function titleCase(s: string): string {
  return s.charAt(0) + s.slice(1).toLowerCase();
}
