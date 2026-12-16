/**
 * Metadata-sanitization verification.
 *
 * The sanitize action clears the Info dictionary and saves with a full
 * rewrite. Before success is reported, the exported bytes are reopened with a
 * fresh document and their metadata is read back. This only verifies the Info
 * dictionary, which is the documented scope of the action; it makes no claim
 * about XMP, attachments, outlines, layers or scripts.
 */

import { openBytes } from "../../pdf/engine/pdf-engine-adapter.ts";
import type { PdfDocumentMetadata } from "../../pdf/engine/types.ts";
import type { VerificationCheck, VerificationReport } from "../redaction/redaction-verification.ts";

const STANDARD_FIELDS: ReadonlyArray<keyof Omit<PdfDocumentMetadata, "custom" | "trapped">> = [
  "title",
  "author",
  "subject",
  "keywords",
  "producer",
  "creator",
  "createdAt",
  "modifiedAt",
];

/** Whether every field the sanitize action clears is empty. */
export function isMetadataCleared(metadata: PdfDocumentMetadata): boolean {
  return (
    STANDARD_FIELDS.every((field) => metadata[field] === null || metadata[field] === "") &&
    Object.keys(metadata.custom).length === 0
  );
}

/** Field labels for the document-information view. */
export const METADATA_FIELD_LABELS: Record<
  keyof Omit<PdfDocumentMetadata, "custom" | "trapped">,
  string
> = {
  title: "Title",
  author: "Author",
  subject: "Subject",
  keywords: "Keywords",
  creator: "Creator",
  producer: "Producer",
  createdAt: "Created",
  modifiedAt: "Modified",
};

export async function verifySanitizedOutput(bytes: Uint8Array): Promise<VerificationReport> {
  const checks: VerificationCheck[] = [];
  const reopened = await openBytes(bytes, "verify-sanitized.pdf");
  try {
    const pages = await reopened.listPages();
    checks.push({
      label: "The rewritten file reopens as a PDF",
      ok: pages.length > 0,
    });
    const metadata = await reopened.getMetadata();
    checks.push({
      label: "The standard Info-dictionary fields are cleared",
      ok: STANDARD_FIELDS.every((field) => metadata[field] === null || metadata[field] === ""),
    });
    checks.push({
      label: "Custom Info-dictionary keys are cleared",
      ok: Object.keys(metadata.custom).length === 0,
    });
  } finally {
    await reopened.close();
  }
  return { ok: checks.every((check) => check.ok), checks };
}
