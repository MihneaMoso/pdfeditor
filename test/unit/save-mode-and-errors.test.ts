/**
 * Unit tests: save-mode selection, filename handling, typed errors and the
 * fixture writer.
 */

import { describe, expect, it } from "vite-plus/test";

import { decideSaveMode, modeBreaksSignatures } from "../../src/pdf/serialization/save-mode.ts";
import { PdfError, isPasswordError, normalizeError } from "../../src/pdf/engine/errors.ts";
import { PDF_CAPABILITIES, PDF_CAPABILITY_NOTES } from "../../src/pdf/engine/types.ts";
import { sanitizeFileName, withSuffix } from "../../src/lib/download.ts";
import { validatePdf, validateXref } from "../../src/pdf/fixtures/validate.ts";
import { buildAllFixtures, FIXTURES } from "../../src/pdf/fixtures/fixtures.ts";

describe("save mode", () => {
  it("uses a full rewrite for redaction", () => {
    const decision = decideSaveMode("redaction");
    expect(decision.mode).toBe("rewrite");
    expect(decision.reason).toMatch(/revision/i);
  });

  it("uses a full rewrite for sanitization", () => {
    expect(decideSaveMode("sanitize").mode).toBe("rewrite");
  });

  it("uses an incremental save for ordinary edits", () => {
    expect(decideSaveMode("ordinary").mode).toBe("incremental");
  });

  it("knows a rewrite breaks existing signatures", () => {
    expect(modeBreaksSignatures("rewrite")).toBe(true);
    expect(modeBreaksSignatures("incremental")).toBe(false);
  });
});

describe("errors", () => {
  it("gives a password-required error a message written for a person", () => {
    const error = new PdfError("password-required");
    expect(error.message).toMatch(/password/i);
    expect(isPasswordError(error)).toBe(true);
  });

  it("normalizes an engine error into a typed application error", () => {
    const engineError = { name: "EngineError", code: "DocPasswordIncorrect", message: "no" };
    const normalized = normalizeError(engineError);
    expect(normalized.code).toBe("password-incorrect");
    expect(normalized.message).toMatch(/incorrect/i);
  });

  it("normalizes an abort into a cancelled operation", () => {
    const normalized = normalizeError({ code: "Aborted" });
    expect(normalized.code).toBe("aborted");
    expect(normalized.retryable).toBe(true);
  });

  it("does not leak document content into the message", () => {
    const normalized = normalizeError({ code: "NotFound", details: "SECRET VALUE" });
    expect(normalized.message).not.toContain("SECRET VALUE");
    expect(normalized.detail ?? "").toContain("SECRET");
  });

  it("falls back to the unknown code with the original message for diagnostics", () => {
    const normalized = normalizeError(new Error("odd failure"));
    expect(normalized.code).toBe("unknown");
    // The original message is kept as diagnostic detail, not in the UI text.
    expect(normalized.message).toMatch(/Something went wrong/);
    expect(normalized.detail).toBe("odd failure");
  });
});

describe("capabilities", () => {
  it("does not advertise native text editing", () => {
    expect(PDF_CAPABILITIES.nativeTextEditing).toBe(false);
    expect(PDF_CAPABILITY_NOTES.nativeTextEditing).toMatch(/no engine operation/i);
  });

  it("does not advertise cryptographic signing", () => {
    expect(PDF_CAPABILITIES.cryptographicSigning).toBe(false);
  });

  it("advertises only what the proof of concept verified", () => {
    for (const key of [
      "annotations",
      "textMarkupFromSelection",
      "freeText",
      "shapes",
      "imageStamps",
      "forms",
      "pageOperations",
      "mergeDocuments",
      "redaction",
      "rewriteSave",
      "metadata",
      "undoRedo",
      "encryption",
    ] as const) {
      expect(PDF_CAPABILITIES[key]).toBe(true);
      expect(PDF_CAPABILITY_NOTES[key].length).toBeGreaterThan(10);
    }
  });
});

describe("filenames", () => {
  it("strips characters a filesystem or browser would reject", () => {
    expect(sanitizeFileName("../../etc/pa:ss*wd?.pdf")).toBe("etcpasswd.pdf");
    expect(sanitizeFileName("   ")).toBe("document");
  });

  it("inserts a suffix before the extension", () => {
    expect(withSuffix("report.pdf", "-redacted")).toBe("report-redacted.pdf");
    expect(withSuffix("report", "-edited")).toBe("report-edited.pdf");
  });
});

describe("generated fixtures", () => {
  it("writes structurally valid PDFs", () => {
    for (const definition of FIXTURES) {
      const bytes = definition.build();
      const problems = validatePdf(definition.name, bytes);
      expect(problems, `${definition.name}: ${problems.join("; ")}`).toEqual([]);
    }
  });

  it("points every xref entry back at its object header", () => {
    for (const [, bytes] of buildAllFixtures()) {
      const result = validateXref(bytes);
      expect(result.ok, result.problems.join("; ")).toBe(true);
    }
  });

  it("creates an encrypted fixture that reports as encrypted", () => {
    const bytes = buildAllFixtures().get("password");
    expect(bytes).toBeDefined();
    const text = new TextDecoder("latin1").decode(bytes as Uint8Array);
    expect(text).toContain("/Encrypt");
    expect(text).toContain("/Filter /Standard");
  });
});
