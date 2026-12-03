/**
 * File types the server can verify from file *content* (magic bytes + header structure).
 * An upload policy may only allow types from this list — a type we cannot verify is never accepted.
 * Adding a type means adding a content check in file-validation.ts.
 */
export const VERIFIABLE_TYPES = {
  'image/jpeg': { extensions: ['jpg', 'jpeg'], storageExtension: 'jpg', kind: 'image' },
  'image/png': { extensions: ['png'], storageExtension: 'png', kind: 'image' },
  'image/webp': { extensions: ['webp'], storageExtension: 'webp', kind: 'image' },
  // Phase 7: patient documents (reports, prescriptions from elsewhere). Never allowed for doctor photo/signature.
  'application/pdf': { extensions: ['pdf'], storageExtension: 'pdf', kind: 'document' },
} as const;

export type VerifiableMimeType = keyof typeof VERIFIABLE_TYPES;

export const isVerifiableType = (t: string): t is VerifiableMimeType => Object.hasOwn(VERIFIABLE_TYPES, t);
export const isImageType = (t: VerifiableMimeType): boolean => VERIFIABLE_TYPES[t].kind === 'image';

/** Hard technical ceiling for any single upload, regardless of policy (memory safety). */
export const ABSOLUTE_MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
