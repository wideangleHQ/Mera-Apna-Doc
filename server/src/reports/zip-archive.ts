import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * Minimal ZIP (PKWARE APPNOTE 2.0) writer and reader on Node's zlib — no third-party archive library.
 * Writer: deflate or store per entry, UTF-8 names, no ZIP64 (archives are capped well below 4 GiB / 65 535 entries).
 * Reader: used to VERIFY a finished archive before it is marked complete (central directory ↔ local headers,
 * CRC-32 and sizes of every entry, safe names). Entry names are always built by the server, never from input;
 * the reader still rejects absolute paths, "..", backslashes and drive letters (ZIP Slip).
 */

export class ZipError extends Error {}

const MAX_ENTRIES = 65_000;
const MAX_U32 = 0xffffffff;

/** A safe relative archive path: segments of [A-Za-z0-9._ -], no "." / ".." segments, ≤ 240 bytes. */
export function assertSafeEntryName(name: string): void {
  const ok =
    name.length > 0 &&
    Buffer.byteLength(name) <= 240 &&
    !name.startsWith('/') &&
    !name.includes('\\') &&
    !/^[a-zA-Z]:/.test(name) &&
    name.split('/').every((seg) => seg.length > 0 && seg !== '.' && seg !== '..' && /^[A-Za-z0-9._ -]+$/.test(seg));
  if (!ok) throw new ZipError(`Unsafe archive entry name`);
}

/** Turn any text into one safe path segment (used for file and folder names built from data). */
export function safeSegment(input: string, max = 80): string {
  const s = input
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[^A-Za-z0-9._ -]/g, '_')
    .replace(/^[.\s]+/, '')
    .trim()
    .slice(0, max)
    .replace(/[.\s]+$/, '');
  return s.length ? s : 'file';
}

function dosDateTime(d: Date): { time: number; date: number } {
  // Local wall-clock is not knowable for the reader; UTC is used (ZIP stores no timezone).
  const year = Math.max(1980, d.getUTCFullYear());
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

interface CentralEntry {
  name: Buffer;
  method: 0 | 8;
  crc: number;
  csize: number;
  usize: number;
  offset: number;
  time: number;
  date: number;
}

export class ZipWriter {
  private readonly chunks: Buffer[] = [];
  private readonly entries: CentralEntry[] = [];
  private readonly names = new Set<string>();
  private offset = 0;
  private finished = false;

  constructor(
    private readonly maxBytes: number,
    private readonly mtime = new Date(),
  ) {}

  get size(): number {
    return this.offset;
  }

  get count(): number {
    return this.entries.length;
  }

  has(name: string): boolean {
    return this.names.has(name);
  }

  /** Name not yet used: "a.pdf" → "a (2).pdf" … */
  uniqueName(name: string): string {
    if (!this.names.has(name)) return name;
    const dot = name.lastIndexOf('.');
    const [base, ext] = dot > name.lastIndexOf('/') ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    for (let i = 2; ; i++) {
      const candidate = `${base} (${i})${ext}`;
      if (!this.names.has(candidate)) return candidate;
    }
  }

  add(name: string, data: Buffer): void {
    if (this.finished) throw new ZipError('Archive already finished');
    assertSafeEntryName(name);
    if (this.names.has(name)) throw new ZipError('Duplicate archive entry');
    if (this.entries.length >= MAX_ENTRIES) throw new ZipError('Too many archive entries');
    const deflated = deflateRawSync(data, { level: 6 });
    const [method, body] = deflated.length < data.length ? ([8, deflated] as const) : ([0, data] as const);
    const nameBuf = Buffer.from(name, 'utf8');
    if (this.offset + 30 + nameBuf.length + body.length > Math.min(this.maxBytes, MAX_U32)) throw new ZipError('ARCHIVE_TOO_LARGE');
    const { time, date } = dosDateTime(this.mtime);
    const crc = crc32(data) >>> 0;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6); // UTF-8 names
    header.writeUInt16LE(method, 8);
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(date, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(body.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(nameBuf.length, 26);
    header.writeUInt16LE(0, 28);
    this.entries.push({ name: nameBuf, method, crc, csize: body.length, usize: data.length, offset: this.offset, time, date });
    this.names.add(name);
    this.chunks.push(header, nameBuf, body);
    this.offset += header.length + nameBuf.length + body.length;
  }

  finish(): Buffer {
    if (this.finished) throw new ZipError('Archive already finished');
    this.finished = true;
    const cdStart = this.offset;
    const cd: Buffer[] = [];
    for (const e of this.entries) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(20, 4);
      h.writeUInt16LE(20, 6);
      h.writeUInt16LE(0x0800, 8);
      h.writeUInt16LE(e.method, 10);
      h.writeUInt16LE(e.time, 12);
      h.writeUInt16LE(e.date, 14);
      h.writeUInt32LE(e.crc, 16);
      h.writeUInt32LE(e.csize, 20);
      h.writeUInt32LE(e.usize, 24);
      h.writeUInt16LE(e.name.length, 28);
      h.writeUInt32LE(e.offset, 42);
      cd.push(h, e.name);
    }
    const cdBuf = Buffer.concat(cd);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(cdBuf.length, 12);
    end.writeUInt32LE(cdStart, 16);
    return Buffer.concat([...this.chunks, cdBuf, end]);
  }
}

export interface ZipEntry {
  name: string;
  data: Buffer;
}

/** Parse and fully verify an archive (every entry is decompressed and checked). Throws ZipError if anything is off. */
export function readZip(buf: Buffer, opts: { maxUncompressedBytes?: number } = {}): ZipEntry[] {
  const limit = opts.maxUncompressedBytes ?? 1024 * 1024 * 1024;
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError('Not a ZIP archive (no end of central directory)');
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset + cdSize !== eocd) throw new ZipError('Central directory does not end where expected');
  const out: ZipEntry[] = [];
  const seen = new Set<string>();
  let total = 0;
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > eocd || buf.readUInt32LE(p) !== 0x02014b50) throw new ZipError('Corrupt central directory');
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    p += 46 + nlen + elen + clen;
    assertSafeEntryName(name);
    if (seen.has(name)) throw new ZipError('Duplicate entry');
    seen.add(name);
    if (local + 30 > cdOffset || buf.readUInt32LE(local) !== 0x04034b50) throw new ZipError('Corrupt local header');
    const lnlen = buf.readUInt16LE(local + 26);
    const lelen = buf.readUInt16LE(local + 28);
    if (buf.subarray(local + 30, local + 30 + lnlen).toString('utf8') !== name) throw new ZipError('Local and central names differ');
    const start = local + 30 + lnlen + lelen;
    if (start + csize > cdOffset) throw new ZipError('Entry data out of bounds');
    total += usize;
    if (total > limit) throw new ZipError('Archive expands beyond the allowed size');
    const raw = buf.subarray(start, start + csize);
    const data = method === 0 ? Buffer.from(raw) : method === 8 ? inflateRawSync(raw, { maxOutputLength: usize + 1 }) : null;
    if (!data) throw new ZipError('Unsupported compression method');
    if (data.length !== usize || (crc32(data) >>> 0) !== crc) throw new ZipError('Entry checksum mismatch');
    out.push({ name, data });
  }
  if (p !== eocd) throw new ZipError('Central directory size mismatch');
  return out;
}
