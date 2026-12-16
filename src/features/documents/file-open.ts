/**
 * Opening a local PDF.
 *
 * The File API is the only requirement: no File System Access API, no upload,
 * no server. Every failure is a typed `PdfError` the workspace can explain.
 */

import { openDocument, type EmbedPdfDocument } from "../../pdf/engine/pdf-engine-adapter.ts";
import { PdfError } from "../../pdf/engine/errors.ts";
import type { DiskHandle } from "./disk-file.ts";
import type { DocumentSession } from "./session.ts";
import { createSession } from "./session.ts";

export const MAX_PDF_BYTES = 512 * 1024 * 1024;

/** Read a File as bytes, refusing anything too large before touching memory. */
export async function fileToBytes(file: File): Promise<Uint8Array> {
  if (file.size > MAX_PDF_BYTES) {
    throw new PdfError("out-of-memory", "the file is larger than 512 MB");
  }
  const header = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  const looksLikePdf =
    header[0] === 0x25 && header[1] === 0x50 && header[2] === 0x44 && header[3] === 0x46;
  if (!looksLikePdf) {
    throw new PdfError("doc-corrupt", "the file does not start with a %PDF header");
  }
  return new Uint8Array(await file.arrayBuffer());
}

export interface OpenResult {
  session: DocumentSession;
  engineDocument: EmbedPdfDocument;
}

/**
 * Open a file: bytes are read, the engine document is created, and the session
 * is left in its `loading` state until `session.open()` succeeds. When the
 * browser kept a handle to the file, the session can write back over it; the
 * handle is optional so the plain File API stays the baseline.
 */
export async function openFile(
  file: File,
  options: { diskHandle?: DiskHandle | null; libraryId?: string | null } = {},
): Promise<OpenResult> {
  const bytes = await fileToBytes(file);
  const engineDocument = await openDocument({ fileName: file.name, bytes });
  const session = createSession({
    document: engineDocument,
    fileName: file.name,
    fileSize: file.size,
    id: engineDocument.id,
    diskHandle: options.diskHandle ?? null,
    libraryId: options.libraryId ?? null,
  });
  return { session, engineDocument };
}

/** Open raw bytes (used by tests, the library and inserting pages). */
export async function openBytes(
  bytes: Uint8Array,
  fileName: string,
  options: { libraryId?: string | null } = {},
): Promise<OpenResult> {
  const engineDocument = await openDocument({ fileName, bytes });
  const session = createSession({
    document: engineDocument,
    fileName,
    fileSize: bytes.byteLength,
    id: engineDocument.id,
    libraryId: options.libraryId ?? null,
  });
  return { session, engineDocument };
}

/** The files dropped on the drop target, ignoring anything that is not a PDF. */
export function filesFromDrop(event: DragEvent): File[] {
  const items = event.dataTransfer?.items;
  if (items === undefined) return [];
  const files: File[] = [];
  for (const item of items) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file === null) continue;
    if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") files.push(file);
  }
  return files;
}
