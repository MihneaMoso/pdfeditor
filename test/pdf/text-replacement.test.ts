/**
 * Text replacement: editing existing page text.
 *
 * The engine cannot rewrite the glyphs of an existing text object in place, so
 * the product replaces a line in two real steps: a redaction removes the
 * original glyphs inside the line's quad geometry, then a free-text appearance
 * carrying the new text is flattened into the page content. These tests are the
 * acceptance gate for that flow: the old line is gone from extraction, the new
 * line is real, searchable page content, and the exported bytes are reopened
 * and verified before a save is reported.
 */

import { describe, expect, it } from "vite-plus/test";

import type { AnnotationRef } from "@embedpdf/engine";
import { openDocument, openBytes } from "../../src/pdf/engine/pdf-engine-adapter.ts";
import { readFixture } from "../helpers/fixture-files.ts";
import { verifyTextReplacementsOutput } from "../../src/features/text-edit/text-edit-verification.ts";

async function openFixture(name: string) {
  return openDocument({ fileName: `${name}.pdf`, bytes: await readFixture(name) });
}

/** Replace the whole line that holds `needle`, mirroring the session's flow. */
async function replaceLine(
  doc: Awaited<ReturnType<typeof openFixture>>,
  needle: string,
  newText: string,
) {
  const { matches } = await doc.search({ text: needle });
  expect(matches.length).toBeGreaterThanOrEqual(1);
  const match = matches[0];
  const page = doc.page(match.page);
  const layout = await page.text.layout();
  const centre = {
    x: match.segments[0].rect.x + match.segments[0].rect.width / 2,
    y: match.segments[0].rect.y + match.segments[0].rect.height / 2,
  };
  const line = layout.lineAt(centre);
  expect(line).not.toBeNull();
  const segments = layout.segments(line!);
  const oldText = await page.text.slice(line!);

  await page.annotations.create({
    subtype: "redact",
    quadPoints: segments.map((segment) => segment.quad) as never,
    interiorColor: null,
    overlayText: null,
    repeat: false,
  } as never);
  const applied = await doc.applyRedaction({ pages: [match.page] });
  expect(applied.removedAnnotationCount).toBe(0);

  if (newText.trim() !== "") {
    const rect = segments
      .map((segment) => segment.rect)
      .reduce(
        (union, rect) => ({
          x: Math.min(union.x, rect.x),
          y: Math.min(union.y, rect.y),
          width: Math.max(union.x + union.width, rect.x + rect.width) - Math.min(union.x, rect.x),
          height:
            Math.max(union.y + union.height, rect.y + rect.height) - Math.min(union.y, rect.y),
        }),
        segments[0].rect,
      );
    const created = await page.annotations.create({
      subtype: "free-text",
      box: rect,
      contents: newText,
      fontSize: 11,
      fontFamily: "helvetica",
      textAlign: "left",
      fontColor: "#1a1712",
      color: "#ffffff",
      interiorColor: null,
      strokeWidth: 0,
      opacity: 1,
    } as never);
    const ref = (created as { annotation: { ref: AnnotationRef } }).annotation.ref;
    await page.annotations.flatten([ref]);
  }

  return {
    pageIndex: match.pageIndex,
    rect: segments[0].rect,
    oldText,
    newText,
  };
}

describe("replacing existing text", () => {
  it("removes the original line and writes the replacement as page content", async () => {
    const doc = await openFixture("simple");
    const pages = await doc.listPages();
    const before = (await doc.page(pages[0].ref).text.get()).text;
    expect(before).toContain("Jane Doe");

    await replaceLine(doc, "Jane Doe", "John Smith signed");

    const after = (await doc.page(pages[0].ref).text.get()).text;
    expect(after).not.toContain("Jane Doe");
    expect(after).toContain("John Smith signed");

    const { matches } = await doc.search({ text: "John Smith" });
    expect(matches.length).toBeGreaterThanOrEqual(1);
    await doc.close();
  }, 120_000);

  it("deletes a line when the replacement is empty", async () => {
    const doc = await openFixture("simple");
    const pages = await doc.listPages();
    await replaceLine(doc, "The total is", "");
    const after = (await doc.page(pages[0].ref).text.get()).text;
    expect(after).not.toContain("The total is");
    expect(after).toContain("Sample Document");
    await doc.close();
  }, 120_000);

  it("keeps neighbouring lines untouched", async () => {
    const doc = await openFixture("simple");
    const pages = await doc.listPages();
    await replaceLine(doc, "This fixture contains", "A rewritten sentence stands here.");
    const after = (await doc.page(pages[0].ref).text.get()).text;
    expect(after).toContain("Sample Document");
    expect(after).toContain("A rewritten sentence stands here.");
    await doc.close();
  }, 120_000);

  it("the replacement survives an export, a reopen and independent extraction", async () => {
    const doc = await openFixture("simple");
    const pages = await doc.listPages();
    const replacement = await replaceLine(doc, "signed the agreement", "Countersigned by QA");

    const bytes = await doc.download({ mode: "rewrite" });
    expect(bytes.byteLength).toBeGreaterThan(0);

    const report = await verifyTextReplacementsOutput(bytes, [replacement]);
    const failed = report.checks.filter((check) => !check.ok);
    expect(failed).toEqual([]);
    expect(report.ok).toBe(true);

    const reopened = await openBytes(bytes, "reopened.pdf");
    try {
      const text = (await reopened.page(pages[0].ref).text.get()).text;
      expect(text).toContain("Countersigned by QA");
      expect(text).not.toContain("signed the agreement");
      const { matches } = await reopened.search({ text: "Countersigned by QA" });
      expect(matches.length).toBe(1);
    } finally {
      await reopened.close();
    }
  }, 120_000);

  it("verification fails when the old line is still readable in its area", async () => {
    // A control: point the verifier at a replacement that never happened.
    const doc = await openFixture("simple");
    const pages = await doc.listPages();
    const layout = await doc.page(pages[0].ref).text.layout();
    const word = layout.wordAt({ x: 90, y: 95 });
    expect(word).not.toBeNull();
    const rect = layout.segments(word!)[0].rect;
    const text = await doc.page(pages[0].ref).text.slice(word!);
    await doc.close();

    const bytes = await readFixture("simple");
    const report = await verifyTextReplacementsOutput(bytes, [
      { pageIndex: 0, rect, oldText: text, newText: "not-written-anywhere" },
    ]);
    expect(report.ok).toBe(false);
    expect(report.checks.some((check) => check.ok === false)).toBe(true);
  }, 120_000);

  it("the replaced area still reads back through its geometry", async () => {
    const doc = await openFixture("simple");
    const pages = await doc.listPages();
    await replaceLine(doc, "Jane Doe", "Jane Doe-Replaced");
    const { matches } = await doc.search({ text: "Jane Doe-Replaced" });
    expect(matches.length).toBe(1);
    const layout = await doc.page(pages[0].ref).text.layout();
    const centre = {
      x: matches[0].segments[0].rect.x + matches[0].segments[0].rect.width / 2,
      y: matches[0].segments[0].rect.y + matches[0].segments[0].rect.height / 2,
    };
    const line = layout.lineAt(centre);
    expect(line).not.toBeNull();
    const text = await doc.page(pages[0].ref).text.slice(line!);
    expect(text).toContain("Jane Doe-Replaced");
    await doc.close();
  }, 120_000);

  it("writes Romanian diacritics as real glyphs, not missing-glyph boxes", async () => {
    const romanian = "România: Școală cu ș și ț, ă â î";
    const doc = await openFixture("simple");
    // The configured engine has a Unicode fallback covering these characters,
    // rather than promising a replacement that PDFium would draw as boxes.
    const resolved = await doc.engineDocument.fonts.resolve({
      runs: [{ text: romanian, fontFamily: "helvetica" }],
    });
    expect(resolved.missingCharacters).toEqual([]);

    const replacement = await replaceLine(doc, "Jane Doe", romanian);
    const bytes = await doc.download({ mode: "rewrite" });

    const report = await verifyTextReplacementsOutput(bytes, [replacement]);
    expect(report.checks.filter((check) => !check.ok)).toEqual([]);
    expect(report.ok).toBe(true);

    const reopened = await openBytes(bytes, "romanian.pdf");
    try {
      const pages = await reopened.listPages();
      const text = (await reopened.page(pages[0].ref).text.get()).text;
      expect(text).toContain(romanian);
      const { matches } = await reopened.search({ text: "Școală cu ș și ț" });
      expect(matches.length).toBe(1);
      // The flattened appearance embeds the fallback font subset, so the
      // glyphs survive in any PDF reader without the app's font registered.
      const fonts = await reopened.listFonts();
      expect(
        fonts.some((font) => font.source === "document" && /open sans/i.test(font.familyName)),
      ).toBe(true);
    } finally {
      await reopened.close();
      await doc.close();
    }

    // A missing-glyph box renders the same for every unsupported character;
    // the two Romanian letters must draw visibly different glyph pixels.
    async function renderChar(char: string) {
      const probe = await openFixture("simple");
      try {
        const replacementInfo = await replaceLine(probe, "Jane Doe", char);
        const page = (await probe.listPages())[0];
        const area = {
          x: Math.max(0, replacementInfo.rect.x - 4),
          y: Math.max(0, replacementInfo.rect.y - 4),
          width: replacementInfo.rect.width + 24,
          height: replacementInfo.rect.height + 8,
        };
        return await probe.renderRaster(page.ref, Math.round(area.width * 3), area);
      } finally {
        await probe.close();
      }
    }
    const sComma = await renderChar("ș");
    const tComma = await renderChar("ț");
    expect(sComma.width).toBe(tComma.width);
    expect(sComma.height).toBe(tComma.height);
    const a = new Uint8Array(sComma.data);
    const b = new Uint8Array(tComma.data);
    let differing = 0;
    for (let index = 0; index < a.length; index += 4) {
      if (Math.abs((a[index] ?? 0) - (b[index] ?? 0)) > 16) differing++;
    }
    expect(differing).toBeGreaterThan(10);
  }, 120_000);
});
