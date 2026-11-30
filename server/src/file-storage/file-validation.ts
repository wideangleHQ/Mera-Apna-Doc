import { createHash } from 'node:crypto';
import { VERIFIABLE_TYPES, VerifiableMimeType } from './file-types';

/** Upload policy for one file category (e.g. doctor photo). Values come from configuration. */
export interface UploadPolicy {
  allowedTypes: readonly VerifiableMimeType[];
  maxBytes: number;
}

/** What the HTTP layer hands us — the subset of a Multer file we use. All of it is client-controlled. */
export interface IncomingFile {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

export interface ValidatedFile {
  buffer: Buffer;
  mimeType: VerifiableMimeType; // detected from content
  storageExtension: string; // chosen by us, never taken from the client's filename
  sizeBytes: number;
  sha256: string;
  width: number;
  height: number;
}

export type UploadRejectionCode =
  | 'EMPTY_FILE'
  | 'FILE_TOO_LARGE'
  | 'INVALID_FILENAME'
  | 'UNSUPPORTED_FILE_TYPE'
  | 'FILE_TYPE_MISMATCH'
  | 'MALFORMED_FILE';

export class UploadRejectedError extends Error {
  constructor(
    readonly code: UploadRejectionCode,
    message: string,
  ) {
    super(message);
  }
}

// Declared types some clients send for the same content.
const MIME_ALIASES: Record<string, VerifiableMimeType> = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/x-png': 'image/png',
};
const UNKNOWN_DECLARED_TYPE = 'application/octet-stream';

/**
 * Validate one uploaded file against a policy. Checks, in order:
 * size (non-empty, within limit) → filename safety → real type from content → type allowed by policy →
 * declared MIME type and extension agree with the content → header structure parses (not truncated/malformed).
 */
export function validateUpload(file: IncomingFile, policy: UploadPolicy): ValidatedFile {
  const buffer = file.buffer;
  if (!buffer || buffer.length === 0 || file.size === 0) {
    throw new UploadRejectedError('EMPTY_FILE', 'The file is empty.');
  }
  if (buffer.length > policy.maxBytes) {
    throw new UploadRejectedError('FILE_TOO_LARGE', `The file is larger than the ${formatBytes(policy.maxBytes)} limit.`);
  }

  const extension = extensionOf(file.originalname);

  const detected = sniffType(buffer);
  if (!detected) {
    throw new UploadRejectedError(
      'UNSUPPORTED_FILE_TYPE',
      `This file type is not accepted. Allowed: ${describeTypes(policy.allowedTypes)}.`,
    );
  }
  if (!policy.allowedTypes.includes(detected)) {
    throw new UploadRejectedError(
      'UNSUPPORTED_FILE_TYPE',
      `This file type is not accepted. Allowed: ${describeTypes(policy.allowedTypes)}.`,
    );
  }

  const declared = (file.mimetype ?? '').toLowerCase().trim();
  const declaredNormalised: string = MIME_ALIASES[declared] ?? declared;
  if (declaredNormalised !== detected && declaredNormalised !== UNKNOWN_DECLARED_TYPE) {
    throw new UploadRejectedError('FILE_TYPE_MISMATCH', 'The file content does not match its declared type.');
  }
  if (!(VERIFIABLE_TYPES[detected].extensions as readonly string[]).includes(extension)) {
    throw new UploadRejectedError('FILE_TYPE_MISMATCH', 'The file content does not match its extension.');
  }

  const dims = readDimensions(detected, buffer);
  if (!dims || dims.width < 1 || dims.height < 1) {
    throw new UploadRejectedError('MALFORMED_FILE', 'The file is damaged or not a valid image.');
  }

  return {
    buffer,
    mimeType: detected,
    storageExtension: VERIFIABLE_TYPES[detected].storageExtension,
    sizeBytes: buffer.length,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    width: dims.width,
    height: dims.height,
  };
}

/** Lower-case extension of a client filename, after rejecting names that are unsafe or meaningless. */
function extensionOf(name: unknown): string {
  if (typeof name !== 'string' || name.length === 0 || name.length > 255) {
    throw new UploadRejectedError('INVALID_FILENAME', 'The file name is missing or too long.');
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f/\\]/.test(name) || name === '.' || name === '..') {
    throw new UploadRejectedError('INVALID_FILENAME', 'The file name contains characters that are not allowed.');
  }
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) {
    throw new UploadRejectedError('INVALID_FILENAME', 'The file name must have an extension.');
  }
  return name.slice(dot + 1).toLowerCase();
}

/** Identify the real type from magic bytes. Returns null for anything we do not support. */
export function sniffType(b: Buffer): VerifiableMimeType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/** Parse image dimensions from the header. Returns null if the structure is invalid or truncated. */
export function readDimensions(type: VerifiableMimeType, b: Buffer): { width: number; height: number } | null {
  try {
    switch (type) {
      case 'image/png': {
        // Signature, then the IHDR chunk must come first; the file must end with an IEND chunk.
        if (b.length < 33 || b.toString('latin1', 12, 16) !== 'IHDR') return null;
        if (b.toString('latin1', b.length - 8, b.length - 4) !== 'IEND') return null;
        return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
      }
      case 'image/jpeg': {
        // Walk the marker segments until a Start-Of-Frame marker gives the dimensions.
        let i = 2;
        while (i + 9 < b.length) {
          if (b[i] !== 0xff) return null;
          const marker = b[i + 1];
          if (marker === 0xff) {
            i += 1; // fill byte
            continue;
          }
          if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
            i += 2;
            continue;
          }
          if (marker === 0xd9 || marker === 0xda) return null; // end / start-of-scan before any frame header
          const segmentLength = b.readUInt16BE(i + 2);
          if (segmentLength < 2) return null;
          const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
          if (isSof) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
          i += 2 + segmentLength;
        }
        return null;
      }
      case 'image/webp': {
        const riffSize = b.readUInt32LE(4);
        if (riffSize + 8 > b.length || b.length < 30) return null;
        const chunk = b.toString('latin1', 12, 16);
        if (chunk === 'VP8 ') {
          if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null; // key-frame start code
          return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
        }
        if (chunk === 'VP8L') {
          if (b[20] !== 0x2f) return null;
          return {
            width: 1 + (((b[22] & 0x3f) << 8) | b[21]),
            height: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)),
          };
        }
        if (chunk === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
        return null;
      }
    }
  } catch {
    return null; // read past the end → truncated
  }
}

function describeTypes(types: readonly VerifiableMimeType[]): string {
  return types.map((t) => VERIFIABLE_TYPES[t].storageExtension.toUpperCase()).join(', ');
}

function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${+(n / (1024 * 1024)).toFixed(2)} MB`;
  if (n >= 1024) return `${+(n / 1024).toFixed(1)} KB`;
  return `${n} bytes`;
}
