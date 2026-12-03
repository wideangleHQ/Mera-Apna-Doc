import type { VerifiableMimeType } from '../file-storage/file-types';

/** Result of the automated content check on a patient upload (UPL-02). */
export type ContentCheckResult = 'NOT_CHECKED' | 'PASSED' | 'FLAGGED';

/**
 * Pluggable automated check that an upload looks like medical content (UPL-02). No vendor has been chosen, so the
 * only built-in provider is "none" (NOT_CHECKED) and production refuses to start with it (see env.ts).
 * A FLAGGED file is stored but hidden from the doctor until the patient confirms its medical relevance (UPL-03).
 */
export interface ContentChecker {
  readonly name: string;
  check(file: { buffer: Buffer; mimeType: VerifiableMimeType }): Promise<ContentCheckResult>;
}

export const CONTENT_CHECKER = Symbol('CONTENT_CHECKER');

export class NoContentChecker implements ContentChecker {
  readonly name = 'none';
  check(): Promise<ContentCheckResult> {
    return Promise.resolve('NOT_CHECKED');
  }
}
