import { deflateSync, inflateSync } from 'node:zlib';
import { makeJpeg, makePng } from '../../test/fixtures/images';
import { checkPdf } from '../file-storage/file-validation';
import { encodeWinAnsi, loadImage, PdfDocument, textWidth, wrapText } from './pdf/pdf-writer';
import { EnglishPrescriptionRenderer, PrescriptionRenderInput } from './pdf/prescription-pdf';
import { contentHash, normaliseContent } from './prescriptions.service';

/** Every xref entry must point at "<n> 0 obj" — i.e. the file is structurally valid for any reader. */
function assertXrefValid(pdf: Buffer) {
  const s = pdf.toString('latin1');
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)![1]);
  expect(s.slice(startxref, startxref + 4)).toBe('xref');
  const [, count] = /xref\n0 (\d+)\n/.exec(s.slice(startxref))!;
  const entries = s.slice(startxref).split('\n').slice(3, 3 + Number(count) - 1);
  entries.forEach((e, i) => {
    const off = Number(e.slice(0, 10));
    expect(s.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
  });
}

/** Decompress all page content streams and join them (to search for drawn text). */
function pageText(pdf: Buffer): string {
  const s = pdf.toString('latin1');
  const out: string[] = [];
  const re = /<< \/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    out.push(inflateSync(pdf.subarray(start, start + Number(m[1]))).toString('latin1'));
  }
  return out.join('\n');
}

/** 2×2 RGBA PNG (colour type 6) ; row 1 is Sub-filtered so pixel 2 = raw + pixel 1. */
function rgbaPng(): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(t));
    return Buffer.concat([len, t, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  // row 0: filter None; row 1: filter Sub (exercises unfiltering)
  const raw = Buffer.from([0, 255, 0, 0, 255, 0, 255, 0, 255, 1, 0, 0, 255, 0, 10, 10, 0, 128]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const sampleInput = (over: Partial<PrescriptionRenderInput> = {}): PrescriptionRenderInput => ({
  content: normaliseContent({
    diagnosis: 'Acute viral fever',
    medicines: [
      { name: 'Paracetamol', strength: '500 mg', dosageForm: 'Tablet', dose: '1 tablet', frequency: 'Three times a day after food', duration: '5 days', route: 'Oral', instructions: 'Take with water (not on an empty stomach).' },
      { name: 'ORS', frequency: 'After each loose stool', duration: '3 days' },
    ],
    investigations: ['CBC', 'Dengue NS1'],
    advice: 'Rest, fluids. Return if fever > 102°F persists.',
    followUp: 'Review after 5 days',
  }),
  header: {
    doctor: { name: 'Asha Rao', department: 'General Medicine', registrationNumber: 'KMC-12345', registrationAuthority: 'Karnataka Medical Council' },
    patient: { name: 'Ravi Kumar', age: 34, gender: 'MALE', relationship: null },
    consultationPublicId: 'MAD-ABCDE-FGHJK',
  },
  versionNo: 1,
  amendmentReason: null,
  issuedAt: new Date('2026-12-05T09:30:00Z'),
  contentSha256: 'a'.repeat(64),
  signature: rgbaPng(),
  ...over,
});

describe('PDF writer', () => {
  it('encodes Latin text, maps typographic characters, flags unsupported scripts', () => {
    expect(encodeWinAnsi('Fever – 102°F “x”').unsupported).toBe(0);
    expect([...encodeWinAnsi('–').bytes]).toEqual([0x96]);
    expect(encodeWinAnsi('₹101').bytes.toString('latin1')).toBe('Rs.101');
    const hindi = encodeWinAnsi('रवि');
    expect(hindi.unsupported).toBe(3);
    expect(hindi.bytes.toString('latin1')).toBe('???');
    expect(encodeWinAnsi('a\u0000b').bytes.toString('latin1')).toBe('ab'); // control chars dropped
  });

  it('measures and wraps text within the width', () => {
    expect(textWidth('MMMM', 10, true)).toBeGreaterThan(textWidth('iiii', 10));
    const lines = wrapText('The quick brown fox jumps over the lazy dog '.repeat(5), 150, 10);
    expect(lines.length).toBeGreaterThan(3);
    lines.forEach((l) => expect(textWidth(l, 10)).toBeLessThanOrEqual(150));
    expect(wrapText('x'.repeat(300), 100, 10).every((l) => textWidth(l, 10) <= 100)).toBe(true);
  });

  it('loads JPEG and PNG (including alpha) and refuses other formats', () => {
    expect(loadImage(makeJpeg(8, 6))).toMatchObject({ width: 8, height: 6 });
    const png = loadImage(makePng(4, 3))!;
    expect([png.width, png.height]).toEqual([4, 3]);
    const rgba = loadImage(rgbaPng())!;
    expect(rgba.smask).toBeDefined();
    expect([...inflateSync(rgba.smask!.data)]).toEqual([255, 255, 0, 128]);
    expect([...inflateSync(rgba.data)]).toEqual([255, 0, 0, 0, 255, 0, 0, 0, 255, 10, 10, 255]);
    expect(loadImage(Buffer.from('RIFF....WEBPVP8 '))).toBeNull();
  });

  it('escapes parentheses and backslashes in strings and writes a valid xref', () => {
    const d = new PdfDocument({ title: 'T (x)', createdAt: new Date(0) });
    d.text(10, 10, 'a(b)c\\d');
    const pdf = d.toBuffer();
    assertXrefValid(pdf);
    expect(pageText(pdf)).toContain('(a\\(b\\)c\\\\d) Tj');
  });
});

describe('prescription PDF', () => {
  const r = new EnglishPrescriptionRenderer();

  it('renders a structurally valid PDF with the prescription content', () => {
    const { pdf, warnings } = r.render(sampleInput());
    expect(warnings).toEqual([]);
    expect(() => checkPdf(pdf)).not.toThrow(); // our own upload checks accept it: no scripts/actions
    assertXrefValid(pdf);
    const text = pageText(pdf);
    for (const s of ['Dr. Asha Rao', 'KMC-12345', 'Ravi Kumar', 'MAD-ABCDE-FGHJK', 'Paracetamol', 'Dengue NS1', 'Review after 5 days']) {
      expect(text).toContain(s);
    }
    expect(pdf.toString('latin1')).toContain('/SMask'); // signature with transparency embedded
  });

  it('marks amendments and flows long prescriptions onto more pages', () => {
    const many = sampleInput({
      versionNo: 2,
      amendmentReason: 'Dose corrected',
      content: normaliseContent({ medicines: Array.from({ length: 30 }, (_, i) => ({ name: `Medicine ${i + 1}`, frequency: 'Twice daily', duration: '7 days', instructions: 'After food. '.repeat(8) })) }),
    });
    const { pdf } = r.render(many);
    assertXrefValid(pdf);
    expect(pdf.toString('latin1')).toMatch(/\/Count [2-9]/);
    expect(pageText(pdf)).toContain('supersedes version 1. Reason: Dose corrected');
    expect(pageText(pdf)).toContain('Page 1 of');
  });

  it('reports what it could not print instead of failing', () => {
    const { warnings } = r.render(sampleInput({ signature: null, header: { ...sampleInput().header, patient: { name: 'रवि', age: null, gender: null, relationship: null } } }));
    expect(warnings).toEqual(expect.arrayContaining(['NO_SIGNATURE_ON_FILE', 'UNPRINTABLE_CHARACTERS:3']));
    expect(r.render(sampleInput({ signature: Buffer.from('RIFFxxxxWEBP') })).warnings).toContain('SIGNATURE_FORMAT_NOT_EMBEDDABLE');
  });

  it('only claims English', () => {
    expect(r.supports('en')).toBe(true);
    expect(r.supports('hi')).toBe(false);
  });
});

describe('prescription content', () => {
  it('normalises to a canonical shape with a stable hash', () => {
    const a = normaliseContent({ medicines: [{ name: 'X', frequency: 'OD', duration: '3 days' }] });
    expect(a).toEqual({
      diagnosis: null,
      medicines: [{ name: 'X', strength: null, dosageForm: null, dose: null, frequency: 'OD', duration: '3 days', route: null, instructions: null }],
      investigations: [],
      advice: null,
      followUp: null,
    });
    expect(contentHash(a)).toBe(contentHash(normaliseContent({ medicines: [{ frequency: 'OD', name: 'X', duration: '3 days' }] })));
    expect(contentHash(a)).not.toBe(contentHash(normaliseContent({ medicines: [{ name: 'X', frequency: 'BD', duration: '3 days' }] })));
  });
});
