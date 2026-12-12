import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';

/**
 * Minimal, dependency-free PDF 1.4 writer for server-generated documents (prescriptions).
 *
 * Scope, deliberately small:
 * - Standard Helvetica / Helvetica-Bold with WinAnsiEncoding → Latin-script text only. Characters outside WinAnsi are
 *   replaced by "?" and reported, so the caller can surface it (Indic scripts need an embedded Unicode font + shaping
 *   engine — see README "Multilingual PDFs").
 * - JPEG (passed through, DCTDecode) and 8-bit non-interlaced PNG (decoded; alpha becomes a soft mask) images.
 * - Compressed content streams, a correct cross-reference table, deterministic output for the same input + date.
 * - No JavaScript, actions, forms, links or embedded files.
 */

const PAGE_W = 595.28; // A4 in points
const PAGE_H = 841.89;

// Helvetica / Helvetica-Bold advance widths (Adobe AFM) for ASCII 32–126, in 1/1000 em.
// prettier-ignore
const HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
// prettier-ignore
const HELV_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

// Unicode → WinAnsi (cp1252) for the characters outside Latin-1 that cp1252 has.
const CP1252_EXTRA: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
  0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93,
  0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};
// Common symbols with no WinAnsi glyph, written as text.
const SUBSTITUTES: Record<string, string> = { '₹': 'Rs.', '×': 'x', '≤': '<=', '≥': '>=', '→': '->', ' ': ' ' };

export interface EncodedText {
  bytes: Buffer;
  unsupported: number; // characters that were replaced by "?"
}

/** Encode text for a standard-font PDF string. */
export function encodeWinAnsi(text: string): EncodedText {
  const out: number[] = [];
  let unsupported = 0;
  for (const ch of text.normalize('NFC')) {
    const sub = SUBSTITUTES[ch];
    if (sub) {
      for (const c of sub) out.push(c.charCodeAt(0));
      continue;
    }
    const cp = ch.codePointAt(0)!;
    if (cp === 0x09) out.push(0x20);
    else if (cp >= 0x20 && cp <= 0x7e) out.push(cp);
    else if (cp >= 0xa0 && cp <= 0xff) out.push(cp);
    else if (CP1252_EXTRA[cp]) out.push(CP1252_EXTRA[cp]);
    else if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) continue; // control characters are dropped
    else {
      out.push(0x3f);
      unsupported++;
    }
  }
  return { bytes: Buffer.from(out), unsupported };
}

export function textWidth(text: string, size: number, bold = false): number {
  const widths = bold ? HELV_BOLD : HELV;
  let w = 0;
  for (const b of encodeWinAnsi(text).bytes) w += b >= 32 && b <= 126 ? widths[b - 32] : 556;
  return (w * size) / 1000;
}

/** Greedy word wrap; words longer than the width are broken. */
export function wrapText(text: string, width: number, size: number, bold = false): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, size, bold) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      let rest = word;
      while (textWidth(rest, size, bold) > width) {
        let cut = rest.length - 1;
        while (cut > 1 && textWidth(rest.slice(0, cut), size, bold) > width) cut--;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

// ------------------------------------------------------------------------------------------------ images

export interface PdfImage {
  width: number;
  height: number;
  /** Image XObject dictionary entries (without Length) and stream data; optional soft mask. */
  dict: string;
  data: Buffer;
  smask?: { dict: string; data: Buffer };
}

/** Prepare a JPEG or 8-bit PNG for embedding. Returns null for formats this writer does not support. */
export function loadImage(buf: Buffer): PdfImage | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return loadJpeg(buf);
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return loadPng(buf);
  return null;
}

function loadJpeg(b: Buffer): PdfImage | null {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = b.readUInt16BE(i + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      const height = b.readUInt16BE(i + 5);
      const width = b.readUInt16BE(i + 7);
      const comps = b[i + 9];
      const cs = comps === 1 ? '/DeviceGray' : comps === 4 ? '/DeviceCMYK' : '/DeviceRGB';
      const decode = comps === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : '';
      return { width, height, data: b, dict: `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode${decode}` };
    }
    i += 2 + len;
  }
  return null;
}

function loadPng(b: Buffer): PdfImage | null {
  let pos = 8;
  let width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (pos + 8 <= b.length) {
    const len = b.readUInt32BE(pos);
    const type = b.toString('latin1', pos + 4, pos + 8);
    const data = b.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (depth !== 8 || interlace !== 0 || !width || !height || width * height > 16_000_000) return null;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels || (colorType === 3 && !palette)) return null;

  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch {
    return null;
  }
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) return null;
  const px = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? px[y * stride + x - channels] : 0;
      const up = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = y > 0 && x >= channels ? px[(y - 1) * stride + x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += up;
      else if (filter === 3) v += (a + up) >> 1;
      else if (filter === 4) {
        const p = a + up - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      } else if (filter !== 0) return null;
      px[y * stride + x] = v & 0xff;
    }
  }

  const color = colorType === 0 || colorType === 4 ? 1 : 3;
  const colorData = Buffer.alloc(width * height * color);
  let alpha: Buffer | null = null;
  if (colorType === 4 || colorType === 6 || (colorType === 3 && trns)) alpha = Buffer.alloc(width * height, 255);
  for (let i = 0; i < width * height; i++) {
    if (colorType === 3) {
      const idx = px[i];
      palette!.copy(colorData, i * 3, idx * 3, idx * 3 + 3);
      if (alpha && trns && idx < trns.length) alpha[i] = trns[idx];
    } else {
      px.copy(colorData, i * color, i * channels, i * channels + color);
      if (alpha) alpha[i] = px[i * channels + color];
    }
  }
  const cs = color === 1 ? '/DeviceGray' : '/DeviceRGB';
  return {
    width,
    height,
    data: deflateSync(colorData),
    dict: `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /FlateDecode`,
    smask: alpha
      ? { data: deflateSync(alpha), dict: `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode` }
      : undefined,
  };
}

// ------------------------------------------------------------------------------------------------ document

export interface TextStyle {
  size?: number;
  bold?: boolean;
  /** Times-Italic, used for the typed signature line. */
  script?: boolean;
  gray?: number; // 0 = black, 1 = white
}

export class PdfDocument {
  readonly width = PAGE_W;
  readonly height = PAGE_H;
  private pages: string[][] = [[]];
  private images: PdfImage[] = [];
  /** Characters that could not be printed (replaced by "?"). */
  unsupportedChars = 0;

  constructor(private readonly meta: { title: string; createdAt: Date }) {}

  get pageCount(): number {
    return this.pages.length;
  }

  addPage(): void {
    this.pages.push([]);
  }

  private get ops(): string[] {
    return this.pages[this.pages.length - 1];
  }

  /** Draw text with its baseline at (x, y), y measured from the TOP of the page. */
  text(x: number, y: number, str: string, style: TextStyle = {}, page?: number): void {
    const enc = encodeWinAnsi(str);
    this.unsupportedChars += enc.unsupported;
    const target = page === undefined ? this.ops : this.pages[page];
    target.push(
      `BT ${fmt(style.gray ?? 0)} g /${style.script ? 'F3' : style.bold ? 'F2' : 'F1'} ${fmt(style.size ?? 10)} Tf ${fmt(x)} ${fmt(PAGE_H - y)} Td ${pdfString(enc.bytes)} Tj ET`,
    );
  }

  line(x1: number, y1: number, x2: number, y2: number, width = 0.5, gray = 0.6): void {
    this.ops.push(`q ${fmt(gray)} G ${fmt(width)} w ${fmt(x1)} ${fmt(PAGE_H - y1)} m ${fmt(x2)} ${fmt(PAGE_H - y2)} l S Q`);
  }

  /** Register an image; returns its index for drawImage. */
  addImage(img: PdfImage): number {
    this.images.push(img);
    return this.images.length - 1;
  }

  /** Draw an image with its TOP-left corner at (x, y). */
  drawImage(index: number, x: number, y: number, w: number, h: number): void {
    this.ops.push(`q ${fmt(w)} 0 0 ${fmt(h)} ${fmt(x)} ${fmt(PAGE_H - y - h)} cm /Im${index} Do Q`);
  }

  toBuffer(): Buffer {
    const objects: Buffer[] = [];
    const add = (body: string | Buffer): number => {
      objects.push(typeof body === 'string' ? Buffer.from(body, 'latin1') : body);
      return objects.length;
    };
    const stream = (dict: string, data: Buffer) =>
      Buffer.concat([Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`, 'latin1'), data, Buffer.from('\nendstream', 'latin1')]);

    const catalogId = add(''); // placeholders, filled below
    const pagesId = add('');
    const font1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const font2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const font3 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic /Encoding /WinAnsiEncoding >>');
    const imageIds = this.images.map((img) => {
      const smaskId = img.smask ? add(stream(img.smask.dict, img.smask.data)) : null;
      return add(stream(img.dict + (smaskId ? ` /SMask ${smaskId} 0 R` : ''), img.data));
    });
    const xobjects = imageIds.length ? `/XObject << ${imageIds.map((id, i) => `/Im${i} ${id} 0 R`).join(' ')} >>` : '';
    const resources = `<< /Font << /F1 ${font1} 0 R /F2 ${font2} 0 R /F3 ${font3} 0 R >> ${xobjects} >>`;
    const pageIds = this.pages.map((ops) => {
      const content = add(stream('/Filter /FlateDecode', deflateSync(Buffer.from(ops.join('\n'), 'latin1'))));
      return add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${fmt(PAGE_W)} ${fmt(PAGE_H)}] /Resources ${resources} /Contents ${content} 0 R >>`);
    });
    objects[catalogId - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`, 'latin1');
    objects[pagesId - 1] = Buffer.from(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`, 'latin1');
    const infoId = add(
      `<< /Title ${pdfString(encodeWinAnsi(this.meta.title).bytes)} /Producer (MeraApnaDoc) /CreationDate (${pdfDate(this.meta.createdAt)}) >>`,
    );

    const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
    let offset = chunks[0].length;
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(offset);
      const obj = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')]);
      chunks.push(obj);
      offset += obj.length;
    });
    const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
    const id = createHash('md5').update(Buffer.concat(chunks)).digest('hex');
    chunks.push(
      Buffer.from(
        `${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R /ID [<${id}> <${id}>] >>\nstartxref\n${offset}\n%%EOF\n`,
        'latin1',
      ),
    );
    return Buffer.concat(chunks);
  }
}

const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

function pdfString(bytes: Buffer): string {
  let s = '(';
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) s += '\\' + String.fromCharCode(b);
    else s += String.fromCharCode(b);
  }
  return s + ')';
}

function pdfDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}
