import { previousPeriod, reportingWindow } from './monthly-report.service';
import { csvCell, csvRow, formatPaise, readmePdf } from './report-files';
import { ZipError, ZipWriter, assertSafeEntryName, readZip, safeSegment } from './zip-archive';

const IST = 'Asia/Kolkata';

describe('reporting period', () => {
  it('a month is [1st 00:00, next 1st 00:00) in IST', () => {
    const w = reportingWindow('2027-02', IST);
    expect(w.start.toISOString()).toBe('2027-01-31T18:30:00.000Z');
    expect(w.end.toISOString()).toBe('2027-02-28T18:30:00.000Z');
    expect(w.label).toBe('February 2027');
  });

  it('handles leap-year February and the December → January year change', () => {
    expect(reportingWindow('2028-02', IST).end.toISOString()).toBe('2028-02-29T18:30:00.000Z');
    const dec = reportingWindow('2026-12', IST);
    expect(dec.start.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(dec.end.toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });

  it('the previous period is computed in the reporting timezone, not the server clock', () => {
    // 2 Jan 2027 02:00 IST is still 1 Jan in UTC — the report covers December 2026 either way
    expect(previousPeriod(new Date('2027-01-01T20:30:00Z'), IST)).toBe('2026-12');
    // 31 Jan 23:45 UTC is already 1 Feb in IST
    expect(previousPeriod(new Date('2027-01-31T23:45:00Z'), IST)).toBe('2027-01');
    expect(previousPeriod(new Date('2027-01-31T23:45:00Z'), 'UTC')).toBe('2026-12');
  });

  it('rejects malformed periods', () => {
    expect(() => reportingWindow('2027-13', IST)).toThrow(/YYYY-MM/);
    expect(() => reportingWindow('27-01', IST)).toThrow(/YYYY-MM/);
  });
});

describe('ZIP writer / reader', () => {
  const sample = () => {
    const z = new ZipWriter(10_000_000, new Date('2026-12-05T10:00:00Z'));
    z.add('README.pdf', Buffer.from('%PDF-1.4 hello'));
    z.add('Consultation_Reports/Consultation_ABC/Prescription_v1.pdf', Buffer.alloc(5000, 'a')); // deflated
    z.add('Metadata/empty.txt', Buffer.alloc(0));
    return z;
  };

  it('round-trips entries with CRC and size checks', () => {
    const entries = readZip(sample().finish());
    expect(entries.map((e) => e.name)).toEqual(['README.pdf', 'Consultation_Reports/Consultation_ABC/Prescription_v1.pdf', 'Metadata/empty.txt']);
    expect(entries[1].data.equals(Buffer.alloc(5000, 'a'))).toBe(true);
    expect(entries[2].data.length).toBe(0);
  });

  it('detects corruption anywhere in the data', () => {
    const buf = sample().finish();
    const bad = Buffer.from(buf);
    bad[40] ^= 0xff; // inside the first entry's data
    expect(() => readZip(bad)).toThrow(ZipError);
    expect(() => readZip(buf.subarray(0, buf.length - 10))).toThrow(ZipError);
    expect(() => readZip(Buffer.from('not a zip at all, definitely not'))).toThrow(/Not a ZIP/);
  });

  it('refuses unsafe or duplicate names (ZIP Slip) and enforces the size cap', () => {
    for (const name of ['../evil.pdf', '/abs.pdf', 'a/../../b', 'C:/x.pdf', 'a\b.pdf', 'a//b', 'ok/./x', 'semi;colon.pdf', '']) {
      expect(() => assertSafeEntryName(name)).toThrow(ZipError);
    }
    const z = new ZipWriter(200);
    z.add('a.txt', Buffer.from('x'));
    expect(() => z.add('a.txt', Buffer.from('y'))).toThrow(/Duplicate/);
    expect(z.uniqueName('a.txt')).toBe('a (2).txt');
    expect(() => z.add('big.bin', Buffer.from(Array.from({ length: 400 }, (_, i) => i % 251)))).toThrow(/ARCHIVE_TOO_LARGE/);
  });

  it('sanitises data-derived names into safe segments', () => {
    expect(safeSegment('../../etc/passwd')).toBe('_.._etc_passwd');
    expect(safeSegment('CON-2026/12:x?')).toBe('CON-2026_12_x_');
    expect(safeSegment('हिन्दी')).toBe('file');
    expect(() => assertSafeEntryName(`Consultation_Reports/${safeSegment('..')}/x.pdf`)).not.toThrow();
  });
});

describe('CSV and money', () => {
  it('neutralises formula injection in text cells and quotes separators', () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe(`"'=HYPERLINK(""http://x"")"`);
    expect(csvCell('+91')).toBe("'+91");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvRow(['ref', { raw: '1234.50' }])).toBe('ref,1234.50');
  });

  it('formats integer paise without floating point', () => {
    expect(formatPaise(0)).toBe('0.00');
    expect(formatPaise(5)).toBe('0.05');
    expect(formatPaise(123450)).toBe('1234.50');
    expect(formatPaise(9007199254740991)).toBe('90071992547409.91');
    expect(() => formatPaise(1.5)).toThrow();
    expect(() => formatPaise(-1)).toThrow();
  });

  it('README is a PDF', () => {
    const pdf = readmePdf(
      { doctorReference: 'ABC', doctorName: 'Test', period: '2026-11', periodLabel: 'November 2026', periodStart: 's', periodEnd: 'e', timezone: IST, generatedAt: 'g', consultations: 1, documents: 2, missing: 1, payments: 1, total: '500.00' },
      new Date(),
    );
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
