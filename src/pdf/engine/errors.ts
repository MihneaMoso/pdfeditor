/**
 * Typed errors for the PDF layer.
 *
 * Engine failures are normalised into `PdfError` values that carry a stable
 * code the UI branches on plus a message written for a person. Diagnostic
 * detail is kept on `cause`/`detail` so it can be surfaced in a developer
 * console without leaking document content into the UI.
 */

import { EngineError, EngineErrorCode } from "@embedpdf/engine";

export type PdfErrorCode =
  | "engine-init-failed"
  | "doc-open-failed"
  | "doc-corrupt"
  | "password-required"
  | "password-incorrect"
  | "password-unsupported"
  | "not-open"
  | "forbidden"
  | "invalid-argument"
  | "conflict"
  | "not-found"
  | "payload-too-large"
  | "undo-unavailable"
  | "aborted"
  | "redaction-failed"
  | "save-failed"
  | "out-of-memory"
  | "unknown";

const CODE_MAP: Partial<Record<EngineErrorCode, PdfErrorCode>> = {
  DocOpenFailed: "doc-open-failed",
  DocPasswordRequired: "password-required",
  DocPasswordIncorrect: "password-incorrect",
  DocNotOpen: "not-open",
  Forbidden: "forbidden",
  InvalidArg: "invalid-argument",
  ChangeConflict: "conflict",
  NotFound: "not-found",
  PayloadTooLarge: "payload-too-large",
  UndoUnavailable: "undo-unavailable",
  Aborted: "aborted",
  NotImplemented: "invalid-argument",
  Unknown: "unknown",
};

const MESSAGES: Record<PdfErrorCode, string> = {
  "engine-init-failed": "The PDF engine could not start. Reload the page and try again.",
  "doc-open-failed":
    "That file could not be opened as a PDF. It may be corrupted or in an unsupported format.",
  "doc-corrupt": "That PDF is too damaged to open.",
  "password-required": "This document is password protected. Enter its password to open it.",
  "password-incorrect": "That password is incorrect. Try again.",
  "password-unsupported": "This document uses an encryption method the engine cannot open.",
  "not-open": "The document is no longer open.",
  forbidden: "This document does not allow that operation.",
  "invalid-argument": "The engine rejected that input.",
  conflict: "The document changed while you were working on it. Try again.",
  "not-found": "That item no longer exists in the document.",
  "payload-too-large": "That operation is too large for this document.",
  "undo-unavailable": "That change can no longer be undone.",
  aborted: "The operation was cancelled.",
  "redaction-failed":
    "Redaction could not be applied. The document is unchanged — nothing was removed.",
  "save-failed": "The document could not be saved. Your changes are still open in the editor.",
  "out-of-memory": "This document is too large to process in the available memory.",
  unknown: "Something went wrong while working on the document.",
};

export class PdfError extends Error {
  readonly code: PdfErrorCode;
  readonly retryable: boolean;
  /**
   * Diagnostic detail for developers, kept off the message so that nothing a
   * document happens to contain reaches the UI or a log line.
   */
  readonly detail: string | undefined;

  constructor(code: PdfErrorCode, detail?: string, options?: { cause?: unknown }) {
    super(MESSAGES[code]);
    this.name = "PdfError";
    this.code = code;
    this.detail = detail !== undefined && detail !== "" ? detail : undefined;
    this.retryable =
      code === "conflict" || code === "save-failed" || code === "aborted" || code === "unknown";
    if (options?.cause !== undefined) this.cause = options.cause;
  }
}

/** Whether the error means "the user must supply a password". */
export function isPasswordError(error: unknown): error is PdfError {
  return (
    error instanceof PdfError &&
    (error.code === "password-required" || error.code === "password-incorrect")
  );
}

export function normalizeError(error: unknown): PdfError {
  if (error instanceof PdfError) return error;
  if (EngineError.is(error, EngineErrorCode.DocPasswordRequired)) {
    return new PdfError("password-required", undefined, { cause: error });
  }
  if (EngineError.is(error, EngineErrorCode.DocPasswordIncorrect)) {
    return new PdfError("password-incorrect", describeError(error), { cause: error });
  }
  if (EngineError.is(error, EngineErrorCode.Aborted)) {
    return new PdfError("aborted", undefined, { cause: error });
  }
  if (isOutOfMemory(error)) {
    return new PdfError("out-of-memory", (error as Error | undefined)?.message, { cause: error });
  }
  if (isEngineError(error)) {
    return new PdfError(mapEngineErrorCode(error), describeError(error), { cause: error });
  }
  return new PdfError("unknown", (error as Error | undefined)?.message, { cause: error });
}

function isEngineError(error: unknown): error is EngineError {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
  );
}

function mapEngineErrorCode(error: EngineError): PdfErrorCode {
  return CODE_MAP[error.code as EngineErrorCode] ?? "unknown";
}

function describeError(error: EngineError): string {
  const details = (error as { details?: unknown }).details;
  if (details === undefined) return "";
  const text = typeof details === "string" ? details : JSON.stringify(details);
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

function isOutOfMemory(error: unknown): boolean {
  const name = (error as Error | undefined)?.name ?? "";
  const message = (error as Error | undefined)?.message ?? "";
  return (
    name === "RangeError" ||
    /out of memory|allocation failed|too large/i.test(message) ||
    /Array buffer allocation failed/i.test(message)
  );
}
