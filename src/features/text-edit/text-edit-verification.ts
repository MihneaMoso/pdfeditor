/**
 * Text replacement verification.
 *
 * A replacement is only reported as successful after the exported bytes are
 * reopened and checked. The engine performs two real writes per line:
 *
 * 1. a redaction removes the original glyphs inside the line's quad geometry;
 * 2. a free-text appearance is flattened into the page content, so the new
 *    text is content (extractable and searchable), not an overlay.
 *
 * This module proves both halves against a fresh document: the replacement is
 * extractable in the same area and the old line is not. Only the last write to
 * a line is checked — an earlier edit of the same line was overwritten by it —
 * so the session keeps one replacement per line.
 */

import type { PageBox, PdfPageInfo } from "../../pdf/engine/types.ts";
import { openBytes } from "../../pdf/engine/pdf-engine-adapter.ts";
import { readTextInRect } from "../redaction/redaction-verification.ts";

export interface TextReplacement {
  pageIndex: number;
  /** Page points of the line that was replaced. */
  rect: PageBox;
  oldText: string;
  newText: string;
  /**
   * The page area the replacement can be read back from, including any lines
   * a longer replacement wraps onto. Computed by `replacementReadArea`; older
   * or hand-built replacements without it are computed on demand.
   */
  writtenArea?: PageBox;
}

export interface TextEditCheck {
  label: string;
  ok: boolean;
}

export interface TextEditVerificationReport {
  ok: boolean;
  checks: TextEditCheck[];
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

const boxesOverlap = (a: PageBox, b: PageBox): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** How many lines a paragraph needs when wrapped at `capacity` characters. */
function wrappedLineCount(text: string, capacity: number): number {
  const words = normalizeText(text)
    .split(" ")
    .filter((word) => word !== "");
  if (words.length === 0) return 1;
  let lines = 1;
  let used = 0;
  for (const word of words) {
    if (word.length > capacity) {
      if (used > 0) {
        lines++;
        used = 0;
      }
      const chunks = Math.ceil(word.length / capacity);
      lines += chunks - 1;
      used = word.length % capacity;
      if (used === 0) used = capacity;
      continue;
    }
    if (used === 0) {
      used = word.length;
    } else if (used + 1 + word.length <= capacity) {
      used += 1 + word.length;
    } else {
      lines++;
      used = word.length;
    }
  }
  return lines;
}

/**
 * The area a replacement is read back from.
 *
 * A replacement is usually longer or shorter than the line it replaced, so the
 * read covers the whole width of the line — and the engine's box lets glyphs
 * run a little past the page edge — rather than only the width the old glyphs
 * had. A longer replacement wraps downwards, estimated from the text and the
 * old line's character width, generously enough to hold every wrapped line. A
 * rotated line grows along its own direction instead, so that direction's
 * growth is added to the box. The old text's disappearance is checked
 * separately in the original line's tight box, so widening this read cannot
 * satisfy that check with a neighbour.
 *
 * A deleted line is read from its original box only: text a column over, on
 * the same line, is not the deleted line.
 */
function lineArea(
  rect: PageBox,
  pageWidth: number,
  replacement: TextReplacement,
  rotation: number,
  margin = 6,
): PageBox {
  const lineHeight = Math.max(rect.height, 10);
  const leftEdge = Math.max(0, rect.x - margin);
  let top = Math.max(0, rect.y - margin);
  const oldChars = Math.max(1, normalizeText(replacement.oldText).length);
  const charWidth = Math.max(0.5, rect.width / oldChars);
  const usableWidth = Math.max(1, pageWidth - rect.x + lineHeight * 2);
  const capacity = Math.max(1, Math.floor(usableWidth / (charWidth * 1.1)));
  let wrappedLines = 0;
  for (const line of replacement.newText.split("\n")) {
    wrappedLines += wrappedLineCount(line, capacity);
  }
  const estimatedHeight = Math.max(
    rect.height + margin * 2,
    Math.max(1, wrappedLines) * lineHeight + margin * 2,
  );
  let left = leftEdge;
  let right = pageWidth + lineHeight * 2 + margin;
  let bottom = top + estimatedHeight;

  if (rotation !== 0) {
    // A longer replacement continues along the line's own baseline direction.
    const oldLength = normalizeText(replacement.oldText).length;
    const newLength = normalizeText(replacement.newText).length;
    if (oldLength > 0 && newLength > oldLength) {
      const advance = Math.hypot(rect.width, rect.height) / oldLength;
      const growth = (newLength - oldLength) * advance;
      const theta = (rotation * Math.PI) / 180;
      const dx = Math.cos(theta) * growth;
      const dy = Math.sin(theta) * growth;
      if (dx >= 0) right += dx;
      else left = Math.max(0, left + dx);
      if (dy >= 0) bottom += dy;
      else top = Math.max(0, top + dy);
    }
  }

  return {
    x: left,
    y: top,
    width: Math.max(margin * 2, right - left),
    height: Math.max(margin * 2, bottom - top),
  };
}

/** The line's original box, for checking that it holds no text any more. */
function lineBox(rect: PageBox, margin = 4): PageBox {
  return {
    x: Math.max(0, rect.x - margin),
    y: Math.max(0, rect.y - margin),
    width: rect.width + margin * 2,
    height: rect.height + margin * 2,
  };
}

/**
 * The area a replacement is read back from, and that an overlapping later
 * edit supersedes. An emptied line is read from its own tight box; a written
 * replacement from the full line band, estimated down far enough for wrapped
 * lines.
 */
export function replacementReadArea(
  rect: PageBox,
  pageWidth: number,
  oldText: string,
  newText: string,
  /** Content rotation in degrees clockwise; 0 for an upright line. */
  rotation = 0,
): PageBox {
  if (normalizeText(newText) === "") return lineBox(rect);
  const replacement: TextReplacement = { pageIndex: 0, rect, oldText, newText };
  return lineArea(rect, pageWidth, replacement, rotation);
}

/**
 * The earlier replacements still present after `next`.
 *
 * Editing a line again supersedes its earlier replacement. Editing a line
 * whose glyphs sit inside the area a wrapped earlier replacement wrote also
 * supersedes that replacement, because its redaction removes some of those
 * new glyphs. Only writes still fully in the document can be verified.
 */
export function replacementsAfter(
  previous: readonly TextReplacement[],
  next: TextReplacement,
): TextReplacement[] {
  return previous.filter(
    (entry) =>
      !(
        entry.pageIndex === next.pageIndex &&
        boxesOverlap(entry.writtenArea ?? entry.rect, next.rect)
      ),
  );
}

/**
 * Reopen `bytes` and verify every replacement. The page must still render;
 * the new text must be readable inside the replaced line; the old line must
 * not be.
 */
export async function verifyTextReplacementsOutput(
  bytes: Uint8Array,
  replacements: readonly TextReplacement[],
): Promise<TextEditVerificationReport> {
  const checks: TextEditCheck[] = [];
  const reopened = await openBytes(bytes, "verify-text-edit.pdf");

  try {
    const pages: PdfPageInfo[] = await reopened.listPages();
    checks.push({ label: "The exported file reopens as a PDF", ok: pages.length > 0 });

    for (const replacement of replacements) {
      const page = pages[replacement.pageIndex];
      if (page === undefined) {
        checks.push({
          label: `Page ${replacement.pageIndex + 1} is still in the document`,
          ok: false,
        });
        continue;
      }

      const enginePage = reopened.page(page.ref);
      let inArea = "";
      let pageText = "";
      try {
        pageText = normalizeText((await enginePage.text.get()).text);
      } catch (error) {
        checks.push({
          label: `Page ${replacement.pageIndex + 1} could not be read back: ${String(error)}`,
          ok: false,
        });
        continue;
      }

      const wanted = normalizeText(replacement.newText);
      const old = normalizeText(replacement.oldText);
      const where = `Page ${replacement.pageIndex + 1}`;
      // The text of the edited line is read back from its area, which grows
      // down far enough for a longer replacement to wrap onto several lines. A
      // line that was emptied is read from its own tight box, so text a
      // neighbouring column places on that line is not mistaken for what was
      // deleted.
      const readArea =
        replacement.writtenArea ??
        replacementReadArea(
          replacement.rect,
          page.size.width,
          replacement.oldText,
          replacement.newText,
        );

      if (wanted === "") {
        try {
          inArea = normalizeText(await readTextInRect(enginePage, readArea));
        } catch (error) {
          checks.push({
            label: `${where}: the emptied line could not be read back: ${String(error)}`,
            ok: false,
          });
          continue;
        }
        checks.push({
          label: `${where}: the deleted line no longer holds text`,
          ok: inArea === "",
        });
      } else {
        try {
          inArea = normalizeText(await readTextInRect(enginePage, readArea));
        } catch (error) {
          checks.push({
            label: `${where}: the edited line could not be read back: ${String(error)}`,
            ok: false,
          });
          continue;
        }
        checks.push({
          label: `${where}: replacement text is extracted from the edited line`,
          ok: inArea.includes(wanted),
        });
        checks.push({
          label: `${where}: searching for the replacement text finds it`,
          ok: pageText.includes(wanted),
        });
      }

      if (old !== "" && old !== wanted && !wanted.includes(old)) {
        // When the old line is contained in the new one (an edit that appended
        // or inserted text), extraction cannot distinguish the removed glyphs
        // from the surviving substring, so the presence check is vacuous.
        // Otherwise read the original line's tight box: the widened read area
        // above is for finding a wrapped replacement, not for proving removal.
        try {
          const oldInBox = normalizeText(
            await readTextInRect(enginePage, lineBox(replacement.rect)),
          );
          checks.push({
            label: `${where}: the original line is no longer extracted`,
            ok: !oldInBox.includes(old),
          });
        } catch (error) {
          checks.push({
            label: `${where}: the original line could not be checked: ${String(error)}`,
            ok: false,
          });
        }
      }

      try {
        const image = await enginePage.render.image({ viewport: { kind: "width", width: 480 } });
        checks.push({
          label: `${where} renders after the replacement`,
          ok: image.width === 480,
        });
      } catch (error) {
        checks.push({
          label: `${where} renders after the replacement: ${String(error)}`,
          ok: false,
        });
      }
    }
  } finally {
    await reopened.close();
  }

  return { ok: checks.every((check) => check.ok), checks };
}
