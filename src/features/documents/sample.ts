/**
 * A first-run sample document.
 *
 * Built in the browser from the same pure-TypeScript PDF writer the test
 * fixtures use, so the workspace is never empty and no document has to be
 * shipped or downloaded to try the editor.
 */

import { createMultiPagePdf } from "../../pdf/fixtures/fixtures.ts";

let cached: Uint8Array | null = null;

/** Bytes for the sample document (three pages of synthetic text). */
export function sampleDocumentBytes(): Uint8Array {
  if (cached === null) cached = createMultiPagePdf(3);
  // A copy: the engine takes ownership of the buffer it is given.
  return cached.slice(0);
}

export const SAMPLE_NAME = "sample-document.pdf";
