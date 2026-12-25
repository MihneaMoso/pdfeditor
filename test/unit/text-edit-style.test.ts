/**
 * Unit tests: preserving a line's run styles across an edit, and tracking
 * where a written replacement may be read back from.
 */

import { describe, expect, it } from "vite-plus/test";

import {
  mapTextToRuns,
  type RunFormat,
  type StyledSourceRun,
} from "../../src/features/text-edit/line-style.ts";
import {
  replacementReadArea,
  replacementsAfter,
  type TextReplacement,
} from "../../src/features/text-edit/text-edit-verification.ts";

const plain: RunFormat = {
  fontName: "helvetica",
  family: "Helvetica",
  weight: 400,
  italic: false,
  fontSize: 12,
  letterSpacing: 0,
  horizontalScale: 1,
  color: "#030303",
};

const boldRed: RunFormat = {
  ...plain,
  fontName: "helvetica-bold",
  weight: 700,
  fontSize: 14,
  color: "#bf1b1b",
};

const sourceRuns = (parts: Array<[string, RunFormat]>): StyledSourceRun[] => {
  let offset = 0;
  return parts.map(([text, style]) => {
    const run = { offset, length: text.length, text, style };
    offset += text.length;
    return run;
  });
};

const plainText = (runs: Array<{ text: string }>): string => runs.map((run) => run.text).join("");

describe("line run style mapping", () => {
  const original = "Mixed plain bold red tail";
  const runs = sourceRuns([
    ["Mixed plain ", plain],
    ["bold red", boldRed],
    [" tail", plain],
  ]);

  it("keeps every run exactly when the text is unchanged", () => {
    const mapped = mapTextToRuns(original, original, runs);
    expect(mapped.map((run) => run.text)).toEqual(["Mixed plain ", "bold red", " tail"]);
    expect(mapped.map((run) => run.style)).toEqual([plain, boldRed, plain]);
  });

  it("gives appended text the style of the line's end", () => {
    const mapped = mapTextToRuns(`${original} edited`, original, runs);
    expect(plainText(mapped)).toBe(`${original} edited`);
    expect(mapped.map((run) => run.style.color)).toEqual(["#030303", "#bf1b1b", "#030303"]);
    expect(mapped[mapped.length - 1]?.text).toBe(" tail edited");
  });

  it("gives inserted middle text the style at the insertion point", () => {
    const mapped = mapTextToRuns("Mixed plain very bold red tail", original, runs);
    expect(plainText(mapped)).toBe("Mixed plain very bold red tail");
    const middle = mapped.find((run) => run.text.includes("very"));
    expect(middle?.style).toEqual(boldRed);
  });

  it("keeps a trailing run when the text before it changes", () => {
    const twoRuns = sourceRuns([
      ["Title: ", plain],
      ["Body", boldRed],
    ]);
    const mapped = mapTextToRuns("New: Body", "Title: Body", twoRuns);
    expect(mapped).toEqual([
      { text: "New: ", style: plain },
      { text: "Body", style: boldRed },
    ]);
  });

  it("returns no runs for an emptied line, and one run for a single-style line", () => {
    expect(mapTextToRuns("", original, runs)).toEqual([]);
    const single = sourceRuns([["Plain line", plain]]);
    const mapped = mapTextToRuns("Changed line", "Plain line", single);
    expect(mapped).toEqual([{ text: "Changed line", style: plain }]);
  });
});

describe("replacement read area", () => {
  const rect = { x: 72, y: 120, width: 150, height: 14 };

  it("grows downward for a longer replacement that wraps", () => {
    const area = replacementReadArea(
      rect,
      612,
      "The total is 1,234.56 dollars.",
      "A much longer replacement ".repeat(12),
    );
    expect(area.x).toBeLessThanOrEqual(rect.x);
    expect(area.width).toBeGreaterThan(rect.width);
    expect(area.height).toBeGreaterThan(rect.height * 3);
  });

  it("keeps an emptied line's read to its own tight box", () => {
    const area = replacementReadArea(rect, 612, "A line of text", "");
    expect(area).toEqual({
      x: rect.x - 4,
      y: rect.y - 4,
      width: rect.width + 8,
      height: rect.height + 8,
    });
  });
});

describe("superseding earlier replacements", () => {
  const line = { x: 72, y: 120, width: 200, height: 14 };
  const lowerLine = { x: 72, y: 168, width: 200, height: 14 };
  const earlier: TextReplacement = {
    pageIndex: 0,
    rect: line,
    oldText: "Earlier line",
    newText: "Earlier line with a long wrapped replacement",
    writtenArea: { x: 66, y: 114, width: 546, height: 90 },
  };

  it("drops an earlier replacement whose written area overlaps the next line", () => {
    const next: TextReplacement = {
      pageIndex: 0,
      rect: lowerLine,
      oldText: "Lower line",
      newText: "Lower edited",
    };
    expect(replacementsAfter([earlier], next)).toEqual([]);
  });

  it("keeps replacements on other lines and other pages", () => {
    const next: TextReplacement = {
      pageIndex: 0,
      rect: { x: 72, y: 400, width: 200, height: 14 },
      oldText: "Far line",
      newText: "Far edited",
    };
    expect(replacementsAfter([earlier], next)).toEqual([earlier]);
    expect(replacementsAfter([earlier], { ...next, pageIndex: 1 })).toEqual([earlier]);
  });
});
