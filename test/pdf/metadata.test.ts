/**
 * PDF integration tests: reading and clearing Info-dictionary metadata.
 *
 * Clearing metadata is the app's narrowly scoped sanitization action. It is
 * verified against freshly reopened exported bytes, never against the
 * in-memory document alone.
 */

import { describe, expect, it } from "vite-plus/test";

import { openDocument } from "../../src/pdf/engine/pdf-engine-adapter.ts";
import {
  isMetadataCleared,
  verifySanitizedOutput,
} from "../../src/features/documents/metadata-verification.ts";
import { readFixture } from "../helpers/fixture-files.ts";

describe("document metadata", () => {
  it("reads the standard fields and custom keys from a PDF", async () => {
    const doc = await openDocument({ fileName: "simple.pdf", bytes: await readFixture("simple") });
    try {
      await doc.engineDocument.metadata.custom.update({ reviewedBy: "Synthetic Reviewer" });
      const metadata = await doc.getMetadata();
      expect(metadata.title).toBe("Simple Text");
      expect(metadata.author).toBe("Fixture Generator");
      expect(metadata.producer).toBe("pdfeditor test fixtures");
      expect(metadata.custom.reviewedBy).toBe("Synthetic Reviewer");
    } finally {
      await doc.close();
    }
  });

  it("clears standard and custom fields, and the rewrite reopens cleared", async () => {
    const doc = await openDocument({ fileName: "simple.pdf", bytes: await readFixture("simple") });
    try {
      await doc.engineDocument.metadata.custom.update({ reviewedBy: "Synthetic Reviewer" });
      await doc.clearMetadata();
      expect(isMetadataCleared(await doc.getMetadata())).toBe(true);

      const bytes = await doc.download({ mode: "rewrite" });
      const report = await verifySanitizedOutput(bytes);
      expect(report.ok).toBe(true);
      expect(report.checks).toHaveLength(3);
      expect(report.checks.every((check) => check.ok)).toBe(true);

      const reopened = await openDocument({ fileName: "sanitized.pdf", bytes });
      try {
        const metadata = await reopened.getMetadata();
        expect(metadata.title).toBeNull();
        expect(metadata.author).toBeNull();
        expect(metadata.producer).toBeNull();
        expect(metadata.custom).toEqual({});
        expect(await reopened.listPages()).toHaveLength(1);
        expect(
          (await reopened.page((await reopened.listPages())[0].ref).text.get()).text,
        ).toContain("Jane Doe");
      } finally {
        await reopened.close();
      }

      // The rewrite should not carry the old Info values as plain text.
      const raw = new TextDecoder("latin1").decode(bytes);
      expect(raw).not.toContain("Fixture Generator");
      expect(raw).not.toContain("Synthetic Reviewer");
    } finally {
      await doc.close();
    }
  });

  it("does not report verification success when metadata is still present", async () => {
    const doc = await openDocument({ fileName: "simple.pdf", bytes: await readFixture("simple") });
    try {
      const bytes = await doc.download({ mode: "rewrite" });
      const report = await verifySanitizedOutput(bytes);
      expect(report.ok).toBe(false);
      expect(report.checks.find((check) => !check.ok)?.label).toMatch(/Info-dictionary/i);
    } finally {
      await doc.close();
    }
  });
});
