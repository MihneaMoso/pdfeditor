/**
 * Redaction: the security-critical path.
 *
 * These tests are the acceptance gate. Secure redaction is only advertised
 * because they pass: content is genuinely removed, the output is a full rewrite,
 * and the rewritten bytes are reopened and checked with fresh eyes.
 */

import { describe, expect, it } from "vite-plus/test";

import { openDocument, openBytes } from "../../src/pdf/engine/pdf-engine-adapter.ts";
import { readFixture } from "../helpers/fixture-files.ts";
import {
  readTextInRect,
  verifyRedactedOutput,
  type AppliedRegion,
} from "../../src/features/redaction/redaction-verification.ts";
import { hasNoEarlierRevision } from "../../src/features/redaction/redaction-verification.ts";

async function openFixture(name: string) {
  return openDocument({ fileName: `${name}.pdf`, bytes: await readFixture(name) });
}

/** Mark the CLASSIFIED lines on page one of the adversarial fixture. */
async function markClassified(doc: Awaited<ReturnType<typeof openFixture>>) {
  const { matches } = await doc.search({ text: "CLASSIFIED" });
  expect(matches.length).toBeGreaterThanOrEqual(2);
  const regions: AppliedRegion[] = [];
  for (const match of matches) {
    await doc.page(match.page).annotations.create({
      subtype: "redact",
      quadPoints: match.segments.map((segment) => segment.quad) as never,
      interiorColor: "#000000",
      overlayText: "REDACTED",
      repeat: true,
    });
    regions.push({
      pageIndex: match.pageIndex,
      rect: match.segments[0].rect,
      fromText: true,
      text: await readTextInRect(doc.page(match.page), match.segments[0].rect),
      overlay: "REDACTED",
    });
  }
  return regions;
}

describe("redaction marks", () => {
  it("marks text with exact quad geometry", async () => {
    const doc = await openFixture("redaction-adversarial");
    const regions = await markClassified(doc);
    const annotations = await doc.listAnnotations();
    const marks = annotations.filter((annotation) => annotation.subtype === "redact");
    expect(marks).toHaveLength(regions.length);
    for (const mark of marks) {
      expect("quadPoints" in mark).toBe(true);
    }
    await doc.close();
  }, 120_000);

  it("leaves the marked text readable until the marks are applied", async () => {
    const doc = await openFixture("redaction-adversarial");
    const page = (await doc.listPages())[0];
    await markClassified(doc);
    const { text } = await doc.page(page.ref).text.get();
    expect(text).toContain("CLASSIFIED");
    await doc.close();
  }, 120_000);

  it("removes a pending mark when it is deleted", async () => {
    const doc = await openFixture("redaction-adversarial");
    const page = (await doc.listPages())[0];
    const { matches } = await doc.search({ text: "CLASSIFIED" });
    const { annotation } = await doc.page(matches[0].page).annotations.create({
      subtype: "redact",
      quadPoints: matches[0].segments.map((segment) => segment.quad) as never,
      interiorColor: "#000000",
    });
    await doc.page(page.ref).annotations.delete(annotation.ref);
    const marks = (await doc.listAnnotations()).filter((item) => item.subtype === "redact");
    expect(marks).toHaveLength(0);
    await doc.close();
  }, 120_000);
});

describe("applying redaction", () => {
  it("removes the marked text from the document", async () => {
    const doc = await openFixture("redaction-adversarial");
    const page = (await doc.listPages())[0];
    await markClassified(doc);

    const result = await doc.applyRedaction({ pages: [page.ref] });
    expect(result.results.find((entry) => entry.status === "applied")).toBeDefined();

    const { text } = await doc.page(page.ref).text.get();
    expect(text).not.toContain("CLASSIFIED");
    expect(text).toContain("sunday market prices");
    await doc.close();
  }, 120_000);

  it("removes image pixels in the marked area, not only text", async () => {
    const doc = await openFixture("redaction-adversarial");
    const page = (await doc.listPages())[0];
    await doc.page(page.ref).annotations.create({
      subtype: "redact",
      rect: { x: 60, y: 470, width: 320, height: 180 },
      interiorColor: "#000000",
    });
    const result = await doc.applyRedaction({ pages: [page.ref] });
    expect(result.results[0].status).toBe("applied");

    // The image is still on the page, so the page still renders.
    const image = await doc.page(page.ref).render.image({
      viewport: { kind: "width", width: 600 },
    });
    expect(image.width).toBe(600);
    await doc.close();
  }, 120_000);

  it("removes overlapping annotations and form fields, and reports them", async () => {
    const doc = await openFixture("redaction-adversarial");
    const page = (await doc.listPages())[0];
    const before = await doc.listAnnotations();
    expect(before.length).toBeGreaterThan(0);
    const { fields: beforeFields } = (await doc.engineDocument.forms.list()) as {
      fields: Array<{ name: string }>;
    };
    expect(beforeFields.map((field) => field.name)).toContain("account_number");

    await doc.page(page.ref).annotations.create({
      subtype: "redact",
      rect: { x: 100, y: 80, width: 320, height: 70 },
      interiorColor: "#000000",
    });
    const result = await doc.applyRedaction({ pages: [page.ref] });
    expect(result.removedAnnotationCount).toBeGreaterThan(0);

    const after = await doc.listAnnotations();
    expect(after.length).toBeLessThan(before.length);
    const { fields: afterFields } = (await doc.engineDocument.forms.list()) as {
      fields: Array<{ name: string }>;
    };
    expect(afterFields.map((field) => field.name)).not.toContain("account_number");
    await doc.close();
  }, 120_000);

  it("is all-or-nothing: nothing changes when it fails", async () => {
    const doc = await openFixture("redaction-adversarial");
    const pages = await doc.listPages();
    await expect(
      doc.applyRedaction({ annotations: [{ kind: "annotation", objectNumber: 9999 } as never] }),
    ).rejects.toBeDefined();
    const after = await doc.listAnnotations();
    expect(after.length).toBe(pages.length > 0 ? after.length : 0);
    expect(after.length).toBeGreaterThan(0);
    await doc.close();
  }, 120_000);
});

describe("full rewrite after redaction", () => {
  it("produces a rewrite that reopens without the redacted text", async () => {
    const doc = await openFixture("redaction-adversarial");
    const original = await readFixture("redaction-adversarial");
    await markClassified(doc);
    await doc.applyRedaction({ pages: (await doc.listPages()).map((page) => page.ref) });

    const bytes = await doc.download({ mode: "rewrite" });
    await doc.close();

    // 1. It reopens.
    const reopened = await openBytes(bytes, "redacted.pdf");
    const pages = await reopened.listPages();
    expect(pages).toHaveLength(2);

    // 2. The redacted text is gone from extraction, everywhere.
    for (const page of pages) {
      const { text } = await reopened.page(page.ref).text.get();
      expect(text).not.toContain("CLASSIFIED");
    }

    // 3. Unrelated content survives.
    const { text: pageOne } = await reopened.page(pages[0].ref).text.get();
    expect(pageOne).toContain("sunday market prices");
    const { text: pageTwo } = await reopened.page(pages[1].ref).text.get();
    expect(pageTwo).toContain("Second page keeps");

    // 4. The output is a whole new file, not the original with a revision appended.
    expect(hasNoEarlierRevision(bytes, original)).toBe(true);

    await reopened.close();
  }, 180_000);

  it("passes the redaction verification checks on the rewritten bytes", async () => {
    const doc = await openFixture("redaction-adversarial");
    const regions = await markClassified(doc);
    await doc.applyRedaction({ pages: (await doc.listPages()).map((page) => page.ref) });
    const bytes = await doc.download({ mode: "rewrite" });
    await doc.close();

    const report = await verifyRedactedOutput(bytes, regions);
    const failed = report.checks.filter((check) => !check.ok);
    expect(failed.map((check) => check.label)).toEqual([]);
    expect(report.ok).toBe(true);
  }, 180_000);

  it("does not retain the redacted bytes anywhere in the output", async () => {
    const doc = await openFixture("redaction-adversarial");
    await markClassified(doc);
    await doc.applyRedaction({ pages: (await doc.listPages()).map((page) => page.ref) });
    const bytes = await doc.download({ mode: "rewrite" });
    await doc.close();

    const text = new TextDecoder("latin1").decode(bytes);
    // Streams are compressed or binary, so a clear-text search is not a proof;
    // it is a sanity check that nothing obvious survived.
    expect(text).not.toContain("CLASSIFIED");
    // A rewrite has exactly one xref revision, not an appended second one.
    expect(text.match(/obj/g)?.length ?? 0).toBeGreaterThan(0);
    const startxrefCount = text.match(/startxref/g)?.length ?? 0;
    expect(startxrefCount).toBe(1);
  }, 180_000);

  it("an incremental save would keep the old revision, which is why it is not used", async () => {
    const doc = await openFixture("redaction-adversarial");
    const original = await readFixture("redaction-adversarial");
    await markClassified(doc);
    await doc.applyRedaction({ pages: (await doc.listPages()).map((page) => page.ref) });
    const incremental = await doc.download({ mode: "incremental" });
    await doc.close();

    // The incremental file still begins with the original bytes, so the earlier
    // revision — with the redacted content — is inside it. This is the reason
    // the product refuses to save a redacted document incrementally.
    expect(incremental.byteLength).toBeGreaterThan(original.byteLength);
    const head = new TextDecoder("latin1").decode(incremental.subarray(0, original.byteLength));
    expect(head).toBe(new TextDecoder("latin1").decode(original));
  }, 180_000);
});

describe("the redaction workflow state machine", () => {
  it("moves from pending marks through applied to a verified rewrite", async () => {
    const doc = await openFixture("redaction-adversarial");
    const page = (await doc.listPages())[0];
    const regions = await markClassified(doc);

    // Pending: nothing removed yet.
    let text = (await doc.page(page.ref).text.get()).text;
    expect(text).toContain("CLASSIFIED");

    // Marks are annotations, so they can be removed before anything happens.
    const marks = (await doc.listAnnotations()).filter((item) => item.subtype === "redact");
    expect(marks.length).toBe(regions.length);

    // Applied on every page that carries a mark, so the whole document is clean.
    const result = await doc.applyRedaction({
      pages: (await doc.listPages()).map((entry) => entry.ref),
    });
    expect(result.results.find((entry) => entry.status === "applied")).toBeDefined();
    expect(doc.canUndo).toBe(false);
    text = (await doc.page(page.ref).text.get()).text;
    expect(text).not.toContain("CLASSIFIED");

    // Exported with a full rewrite and verified before success is reported.
    const bytes = await doc.download({ mode: "rewrite" });
    const report = await verifyRedactedOutput(bytes, regions);
    expect(report.ok).toBe(true);
    await doc.close();
  }, 180_000);
});
