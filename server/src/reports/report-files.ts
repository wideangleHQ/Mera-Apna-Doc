import { PdfDocument, wrapText } from '../prescriptions/pdf/pdf-writer';

/** Integer paise → "1234.50" (no floating point anywhere). */
export function formatPaise(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0) throw new Error('Invalid amount');
  return `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;
}

/**
 * One CSV cell. Text cells that a spreadsheet could read as a formula (=, +, -, @, tab, CR) are prefixed with an
 * apostrophe (OWASP CSV injection guidance); every cell is quoted when needed. Amounts are passed as `number`
 * (already formatted with formatPaise → string) and are never neutralised.
 */
export function csvCell(value: string | null | undefined, opts: { raw?: boolean } = {}): string {
  let v = value ?? '';
  if (!opts.raw && /^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function csvRow(cells: Array<string | { raw: string }>): string {
  return cells.map((c) => (typeof c === 'string' ? csvCell(c) : csvCell(c.raw, { raw: true }))).join(',');
}

/** "2026-12-05 17:30" in the report timezone. */
export function localStamp(d: Date, timeZone: string): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}`;
}

export interface ReadmeFacts {
  doctorReference: string;
  doctorName: string;
  period: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  timezone: string;
  generatedAt: string;
  consultations: number;
  documents: number;
  missing: number;
  payments: number;
  total: string;
}

/** README.pdf: a one-page summary of what is (and is not) in the archive. No patient details. */
export function readmePdf(f: ReadmeFacts, createdAt: Date): Buffer {
  const pdf = new PdfDocument({ title: `MeraApnaDoc monthly report ${f.period}`, createdAt });
  let y = 60;
  const line = (text: string, size = 10, bold = false, gap = 16) => {
    for (const l of wrapText(text, pdf.width - 100, size, bold)) {
      pdf.text(50, y, l, { size, bold });
      y += gap;
    }
  };
  line('MeraApnaDoc — Monthly Report', 18, true, 28);
  line(`Dr. ${f.doctorName} (reference ${f.doctorReference})`, 12, true, 20);
  line(`Reporting month: ${f.periodLabel}`);
  line(`Period: ${f.periodStart} to ${f.periodEnd} (${f.timezone}; start inclusive, end exclusive)`);
  line(`Generated: ${f.generatedAt}`, 10, false, 26);
  line('Summary', 12, true, 20);
  line(`Consultations closed in the month: ${f.consultations}`);
  line(`Documents included: ${f.documents}`);
  if (f.missing > 0) line(`Documents not available (see Metadata/Report_Manifest.json): ${f.missing}`);
  line(`Payments in the ledger: ${f.payments}   Total received: INR ${f.total}`, 10, false, 26);
  line('Contents', 12, true, 20);
  line('Consultation_Reports/<consultation>/ — prescription PDFs issued by you (every issued version, and the patient-language copy where one was made).');
  line('Payment_Reports/Payment_Ledger.csv — verified consultation payments for these consultations (amounts in INR).');
  line('Payment_Reports/Consultations.csv — one row per consultation: closure date and type, prescription versions, tests requested.');
  line('Metadata/Report_Manifest.json — machine-readable list of every file with its SHA-256 checksum.', 10, false, 26);
  line('Not included', 12, true, 20);
  line('Patient-uploaded files and media (RET-03), subscription payments, data of other doctors. Consultations are identified by their reference only — no patient names.');
  line('This archive contains confidential medical and financial information. Store it securely.', 10, true);
  return pdf.toBuffer();
}
