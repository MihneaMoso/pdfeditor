/**
 * Line text editing through the real session: the engine cannot rewrite
 * existing text in place, so the session measures each line, removes its
 * glyphs and writes styled rich text back as page content. These tests reopen
 * the exported bytes to prove the original faces, sizes, ink, spacing,
 * rotation and geometry survived, and that a long wrapped replacement is
 * verified after export.
 */

import { describe, expect, it } from "vite-plus/test";

import { openBytes, openDocument } from "../../src/pdf/engine/pdf-engine-adapter.ts";
import type { PageBox } from "../../src/pdf/engine/types.ts";
import { createSession, type TextEditTarget } from "../../src/features/documents/session.ts";
import { readInkColors } from "../../src/features/text-edit/text-color.ts";
import { verifyTextReplacementsOutput } from "../../src/features/text-edit/text-edit-verification.ts";
import { readFixture } from "../helpers/fixture-files.ts";

interface Point {
  x: number;
  y: number;
}

interface ObservedGlyph {
  loose?: unknown;
}

function glyphOrigin(glyph: ObservedGlyph | undefined): Point | null {
  const loose = glyph?.loose as
    | { upperLeft?: Point; x?: number; y?: number; width?: number; height?: number }
    | null
    | undefined;
  if (loose === null || loose === undefined) return null;
  if (loose.upperLeft !== undefined) return { x: loose.upperLeft.x, y: loose.upperLeft.y };
  if (typeof loose.x === "number" && typeof loose.y === "number") {
    return { x: loose.x, y: loose.y };
  }
  return null;
}

function glyphCorners(glyph: ObservedGlyph | undefined): Point[] | null {
  const loose = glyph?.loose as
    | {
        upperLeft?: Point;
        upperRight?: Point;
        lowerLeft?: Point;
        lowerRight?: Point;
        x?: number;
        y?: number;
        width?: number;
        height?: number;
      }
    | null
    | undefined;
  if (loose === null || loose === undefined) return null;
  if (
    loose.upperLeft !== undefined &&
    loose.upperRight !== undefined &&
    loose.lowerLeft !== undefined
  ) {
    const lowerRight = loose.lowerRight ?? {
      x: loose.upperRight.x + loose.lowerLeft.x - loose.upperLeft.x,
      y: loose.upperRight.y + loose.lowerLeft.y - loose.upperLeft.y,
    };
    return [loose.upperLeft, loose.upperRight, lowerRight, loose.lowerLeft];
  }
  if (typeof loose.x === "number" && typeof loose.y === "number") {
    const width = loose.width ?? 0;
    const height = loose.height ?? 0;
    return [
      { x: loose.x, y: loose.y },
      { x: loose.x + width, y: loose.y },
      { x: loose.x + width, y: loose.y + height },
      { x: loose.x, y: loose.y + height },
    ];
  }
  return null;
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

async function openFixture(name: string) {
  return openDocument({ fileName: `${name}.pdf`, bytes: await readFixture(name) });
}

/** Mirror the stage: collect the line's own runs with their real glyph geometry. */
async function targetForLine(
  document: Awaited<ReturnType<typeof openFixture>>,
  pageIndex: number,
  needle: string,
): Promise<TextEditTarget> {
  const { matches } = await document.search({ text: needle });
  const match = matches[0];
  if (match === undefined) throw new Error(`no match for ${needle}`);
  const pages = await document.listPages();
  const page = pages[pageIndex]!;
  const enginePage = document.page(page.ref);
  const layout = await enginePage.text.layout();
  const centre = {
    x: match.segments[0]!.rect.x + match.segments[0]!.rect.width / 2,
    y: match.segments[0]!.rect.y + match.segments[0]!.rect.height / 2,
  };
  const line = layout.lineAt(centre);
  if (line === null) throw new Error(`no line at ${needle}`);
  const text = await enginePage.text.slice(line);
  const segments = layout.segments(line);
  const rect = segments
    .map((segment) => segment.rect)
    .reduce<PageBox>(
      (union, segment) => ({
        x: Math.min(union.x, segment.x),
        y: Math.min(union.y, segment.y),
        width:
          Math.max(union.x + union.width, segment.x + segment.width) - Math.min(union.x, segment.x),
        height:
          Math.max(union.y + union.height, segment.y + segment.height) -
          Math.min(union.y, segment.y),
      }),
      segments[0]!.rect,
    );
  let fontSize = 0;
  const runs: TextEditTarget["runs"][number][] = [];
  const layoutRuns = layout.runs as ReadonlyArray<{
    start: number;
    glyphs: readonly unknown[];
    fontSize?: number;
    rotation?: number;
    rect: PageBox;
  }>;
  for (const run of layoutRuns) {
    const from = Math.max(line.start, run.start);
    const to = Math.min(line.start + line.count, run.start + run.glyphs.length);
    if (to <= from || run.fontSize === undefined || run.fontSize < 2) continue;
    const runText = text.slice(from - line.start, to - line.start);
    if (runText.trim() === "") continue;
    fontSize = Math.max(fontSize, run.fontSize);
    const glyphs = run.glyphs.slice(from - run.start, to - run.start);
    const first = glyphs.find((glyph) => glyphOrigin(glyph as ObservedGlyph) !== null);
    runs.push({
      offset: from - line.start,
      length: to - from,
      text: runText,
      fontSize: run.fontSize,
      rotation: run.rotation ?? 0,
      glyphs,
      rect: run.rect,
      anchor: glyphOrigin(first as ObservedGlyph) ?? { x: run.rect.x, y: run.rect.y },
    });
  }
  return {
    pageIndex,
    rect,
    quadPoints: segments.map((segment) => segment.quad),
    text,
    fontSize,
    runs,
  };
}

/** Glyphs of an original target laid out by absolute character offset. */
function originalGlyphs(target: TextEditTarget): Array<ObservedGlyph | undefined> {
  const glyphs: Array<ObservedGlyph | undefined> = [];
  for (const run of target.runs) {
    for (let index = 0; index < run.glyphs.length; index++) {
      glyphs[run.offset + index] = run.glyphs[index] as ObservedGlyph;
    }
  }
  return glyphs;
}

interface ReopenedRun {
  start: number;
  length: number;
  text: string;
  fontSize: number;
  rotation: number;
  rect: PageBox;
  glyphs: readonly ObservedGlyph[];
}

/** All reopened layout runs of the line holding `needle`, with line offsets. */
async function reopenedLineRuns(
  document: Awaited<ReturnType<typeof openFixture>>,
  pageIndex: number,
  needle: string,
): Promise<{ text: string; runs: ReopenedRun[] }> {
  const { matches } = await document.search({ text: needle });
  const match = matches[0];
  if (match === undefined) throw new Error(`no reopened match for ${needle}`);
  const page = (await document.listPages())[pageIndex]!;
  const enginePage = document.page(page.ref);
  const layout = await enginePage.text.layout();
  const centre = {
    x: match.segments[0]!.rect.x + match.segments[0]!.rect.width / 2,
    y: match.segments[0]!.rect.y + match.segments[0]!.rect.height / 2,
  };
  const line = layout.lineAt(centre);
  if (line === null) throw new Error(`no reopened line for ${needle}`);
  const lineText = await enginePage.text.slice(line);
  const runs: ReopenedRun[] = [];
  const layoutRuns = layout.runs as ReadonlyArray<{
    start: number;
    glyphs: readonly ObservedGlyph[];
    fontSize?: number;
    rotation?: number;
    rect: PageBox;
  }>;
  for (const run of layoutRuns) {
    const from = Math.max(line.start, run.start);
    const to = Math.min(line.start + line.count, run.start + run.glyphs.length);
    if (to <= from) continue;
    const text = lineText.slice(from - line.start, to - line.start);
    if (text === "") continue;
    runs.push({
      start: from - line.start,
      length: to - from,
      text,
      fontSize: run.fontSize ?? 0,
      rotation: run.rotation ?? 0,
      rect: run.rect,
      glyphs: run.glyphs.slice(from - run.start, to - run.start),
    });
  }
  return { text: lineText, runs };
}

function linearGlyphs(runs: readonly ReopenedRun[]): Array<ObservedGlyph | undefined> {
  const glyphs: Array<ObservedGlyph | undefined> = [];
  for (const run of runs) {
    for (let index = 0; index < run.glyphs.length; index++) {
      glyphs[run.start + index] = run.glyphs[index];
    }
  }
  return glyphs;
}

function colorDistance(a: string, b: string): number {
  const parse = (hex: string): number[] => {
    const value = hex.replace("#", "");
    return [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
  };
  const left = parse(a);
  const right = parse(b);
  return Math.max(...left.map((value, index) => Math.abs(value - (right[index] ?? 0))));
}

describe("line edits through the session", () => {
  it("preserves each formatted line's runs, geometry, colour and rotation after reopen", async () => {
    const document = await openFixture("formatted");
    const session = createSession({
      document,
      fileName: "formatted.pdf",
      fileSize: 1,
      id: "formatted-session",
    });
    await session.open();
    const lines = [
      "System Heading in Times Bold",
      "Blue Helvetica with spacing",
      "Courier scaled and tracked",
      "Italic Times line",
      "Second plain line target",
      "Mixed plain bold red tail",
      "Rotated line on page",
    ];
    const edited: Array<{
      oldText: string;
      newText: string;
      target: TextEditTarget;
      style: NonNullable<ReturnType<typeof session.store.get>["textEdit"]["style"]>;
    }> = [];
    for (const line of lines) {
      const target = await targetForLine(document, 0, line);
      const original = originalGlyphs(target);
      expect(await session.beginLineEdit(target, 0)).toBe(true);
      const style = session.store.get().textEdit.style;
      expect(style).not.toBeNull();
      if (style === null) throw new Error("no measured style");
      expect(style.measured).toBe(true);
      const newText = `${line} edited`;
      session.setTextEditValue(newText);
      expect(await session.commitLineEdit()).toBe(true);
      expect(session.store.get().textEdit.error).toBeNull();
      edited.push({ oldText: line, newText, target, style });
      // Remember the original glyphs for the geometry comparison below.
      (edited[edited.length - 1] as { original?: Array<ObservedGlyph | undefined> }).original =
        original;
    }
    const replacements = session.store.get().textEdit.replacements;
    expect(replacements).toHaveLength(lines.length);
    const bytes = await document.download({ mode: "rewrite" });
    await session.close();
    await document.close();

    const report = await verifyTextReplacementsOutput(bytes, replacements);
    expect(report.checks.filter((check) => !check.ok)).toEqual([]);
    expect(report.ok).toBe(true);

    const reopened = await openBytes(bytes, "formatted-edited.pdf");
    try {
      const page = (await reopened.listPages())[0]!;
      const allText = (await reopened.page(page.ref).text.get()).text;
      for (const entry of edited) {
        expect(allText).toContain(entry.newText);
        const { text, runs } = await reopenedLineRuns(reopened, 0, entry.newText);
        expect(text).toBe(entry.newText);

        const glyphs = linearGlyphs(runs);
        const original = (entry as unknown as { original: Array<ObservedGlyph | undefined> })
          .original;
        for (let index = 0; index < entry.oldText.length; index++) {
          const before = glyphCorners(original[index]);
          const after = glyphCorners(glyphs[index]);
          if (before === null || after === null) continue;
          expect(before.length).toBe(after.length);
          for (let corner = 0; corner < before.length; corner++) {
            expect(distance(before[corner]!, after[corner]!)).toBeLessThan(0.2);
          }
        }

        // Each reopened run carries the size, rotation and ink of the original
        // run at its character offset; appended characters keep the last run's.
        const source = entry.style.runs;
        const styleAt = (offset: number) => {
          const clamped = Math.min(offset, entry.oldText.length - 1);
          return (
            source.find((run) => clamped >= run.offset && clamped < run.offset + run.length) ??
            source[source.length - 1]!
          );
        };
        const visibleRuns = runs.filter((run) => run.text.trim() !== "");
        const colors = await readInkColors(
          reopened,
          page.ref,
          visibleRuns.map((run) => ({
            rect: run.rect,
            fontSize: run.fontSize > 0 ? run.fontSize : entry.target.fontSize,
          })),
          page.size,
        );
        for (let index = 0; index < visibleRuns.length; index++) {
          const run = visibleRuns[index]!;
          const expected = styleAt(run.start).style;
          const expectedRotation = entry.target.runs[0]?.rotation ?? 0;
          expect(Math.abs(run.fontSize - expected.fontSize)).toBeLessThan(0.05);
          expect(Math.abs(run.rotation - expectedRotation)).toBeLessThan(0.05);
          const color = colors[index];
          expect(color).not.toBeNull();
          if (color !== null && color !== undefined) {
            expect(
              colorDistance(color, expected.color),
              `${entry.newText}: ${run.text}`,
            ).toBeLessThan(12);
          }
        }
      }
    } finally {
      await reopened.close();
    }
  }, 120_000);

  it("verifies a long replacement that wraps onto several lines", async () => {
    const document = await openFixture("simple");
    const session = createSession({
      document,
      fileName: "simple.pdf",
      fileSize: 1,
      id: "simple-long-session",
    });
    await session.open();
    const longText =
      "A much longer replacement sentence that cannot fit on the original line " +
      "and must wrap onto more than one line of the page so the read-back area " +
      "has to follow the written text downwards instead of only the old band.";
    const target = await targetForLine(document, 0, "The total is");
    expect(await session.beginLineEdit(target, 0)).toBe(true);
    session.setTextEditValue(longText);
    expect(await session.commitLineEdit()).toBe(true);
    expect(session.store.get().textEdit.error).toBeNull();
    const replacements = session.store.get().textEdit.replacements;
    expect(replacements).toHaveLength(1);
    const bytes = await document.download({ mode: "rewrite" });
    await session.close();
    await document.close();

    const report = await verifyTextReplacementsOutput(bytes, replacements);
    expect(report.checks.filter((check) => !check.ok)).toEqual([]);
    expect(report.ok).toBe(true);

    const reopened = await openBytes(bytes, "wrapped-edited.pdf");
    try {
      const page = (await reopened.listPages())[0]!;
      const text = (await reopened.page(page.ref).text.get()).text;
      expect(text.replace(/\s+/g, " ")).toContain(longText);
      expect(text).not.toContain("1,234.56");
      const { matches } = await reopened.search({ text: "read-back area" });
      expect(matches.length).toBe(1);
    } finally {
      await reopened.close();
    }
  }, 120_000);
});

/** A one-page PDF: a filled background and one line of text on top of it. */
function backgroundPdf(background: string, ink: string, text: string, size = 14): Uint8Array {
  const channel = (value: string): string => {
    const parts = [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16) / 255);
    return parts.map((part) => part.toFixed(3)).join(" ");
  };
  const content =
    `${channel(background)} rg 0 0 400 300 re f\n` +
    `${channel(ink)} rg BT /F1 ${size} Tf 40 200 Td (${text}) Tj ET\n`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(out.length);
    out += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

function rasterHistogram(raster: {
  width: number;
  height: number;
  stride: number;
  data: ArrayBuffer;
}): {
  top: Array<{ rgb: [number, number, number]; count: number }>;
  brightest: number;
  darkest: number;
} {
  const bytes = new Uint8Array(raster.data);
  const counts = new Map<string, { rgb: [number, number, number]; count: number }>();
  let brightest = 0;
  let darkest = 255;
  for (let y = 0; y < raster.height; y++) {
    for (let x = 0; x < raster.width; x++) {
      const offset = y * raster.stride + x * 4;
      if ((bytes[offset + 3] ?? 255) < 128) continue;
      const rgb: [number, number, number] = [
        bytes[offset] ?? 0,
        bytes[offset + 1] ?? 0,
        bytes[offset + 2] ?? 0,
      ];
      brightest = Math.max(brightest, rgb[0], rgb[1], rgb[2]);
      darkest = Math.min(darkest, rgb[0], rgb[1], rgb[2]);
      const key = rgb.join(",");
      const entry = counts.get(key);
      if (entry === undefined) counts.set(key, { rgb, count: 1 });
      else entry.count++;
    }
  }
  return { top: [...counts.values()].sort((a, b) => b.count - a.count), brightest, darkest };
}

describe("line edits keep a non-white page background", () => {
  it("preserves a dark background and keeps white replacement text visible", async () => {
    const bytes = backgroundPdf("#111111", "#ffffff", "White on dark");
    const document = await openDocument({ fileName: "dark-bg.pdf", bytes });
    const session = createSession({
      document,
      fileName: "dark-bg.pdf",
      fileSize: bytes.byteLength,
      id: "dark-bg-session",
    });
    await session.open();
    const target = await targetForLine(document, 0, "White on dark");
    const page = session.store.get().pages[0]!;
    const area = {
      x: Math.max(0, target.rect.x - 10),
      y: Math.max(0, target.rect.y - 10),
      width: target.rect.width + 20,
      height: target.rect.height + 20,
    };

    expect(await session.beginLineEdit(target, 0)).toBe(true);
    const style = session.store.get().textEdit.style;
    expect(style).not.toBeNull();
    expect(colorDistance(style!.background ?? "#000000", "#111111")).toBeLessThan(4);

    // The redaction that removed the glyphs must leave the dark background,
    // not paint its default white box over it.
    const afterRedact = rasterHistogram(await document.renderRaster(page.ref, 800, area));
    expect(afterRedact.top[0]!.rgb[0]).toBeLessThan(40);
    expect(afterRedact.top[0]!.rgb[1]).toBeLessThan(40);
    expect(afterRedact.top[0]!.rgb[2]).toBeLessThan(40);
    expect(colorDistance(style!.runs[0]!.style.color, "#ffffff")).toBeLessThan(6);

    session.setTextEditValue("Edited line");
    expect(await session.commitLineEdit()).toBe(true);
    expect(session.store.get().textEdit.error).toBeNull();
    const afterWrite = rasterHistogram(await document.renderRaster(page.ref, 800, area));
    // The background is still dark, and the rewritten glyphs are light pixels
    // on it, not light ink lost on a white box.
    expect(afterWrite.top[0]!.rgb[0]).toBeLessThan(40);
    expect(afterWrite.brightest).toBeGreaterThan(240);

    await session.close();
    await document.close();
  }, 60_000);

  it("keeps a small short line's dark ink instead of sampling its white paper", async () => {
    // A page number or a single narrow glyph: the line has only a few dark
    // pixels, and the old sampler took the majority white paper as its ink.
    const bytes = backgroundPdf("#ffffff", "#333333", "1", 8);
    const document = await openDocument({ fileName: "small-line.pdf", bytes });
    const session = createSession({
      document,
      fileName: "small-line.pdf",
      fileSize: bytes.byteLength,
      id: "small-line-session",
    });
    await session.open();
    const target = await targetForLine(document, 0, "1");
    const page = session.store.get().pages[0]!;
    const area = {
      x: Math.max(0, target.rect.x - 10),
      y: Math.max(0, target.rect.y - 10),
      width: target.rect.width + 20,
      height: target.rect.height + 20,
    };

    expect(await session.beginLineEdit(target, 0)).toBe(true);
    const style = session.store.get().textEdit.style;
    expect(style).not.toBeNull();
    expect(colorDistance(style!.runs[0]!.style.color, "#333333")).toBeLessThan(20);

    session.setTextEditValue("Edited");
    expect(await session.commitLineEdit()).toBe(true);
    const afterWrite = rasterHistogram(await document.renderRaster(page.ref, 800, area));
    // The page is still white and the rewritten glyphs are dark on it.
    expect(afterWrite.top[0]!.rgb[0]).toBeGreaterThan(240);
    expect(afterWrite.darkest).toBeLessThan(100);

    await session.close();
    await document.close();
  }, 60_000);
});
