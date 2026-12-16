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

/**
 * The area the edited line occupies, read back generously.
 *
 * A replacement is usually longer or shorter than the line it replaced, so the
 * read covers the whole band of the line — from the original line's left edge
 * to the edge of the page — rather than only the width the old glyphs had. The
 * line's own vertical band is kept tight, so neighbouring lines above and below
 * cannot satisfy the check.
 */
function lineArea(rect: PageBox, pageWidth: number, margin = 6): PageBox {
  const left = Math.max(0, rect.x - margin);
  return {
    x: left,
    y: Math.max(0, rect.y - margin),
    width: Math.max(margin * 2, pageWidth - left),
    height: rect.height + margin * 2,
  };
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
        inArea = normalizeText(
          await readTextInRect(enginePage, lineArea(replacement.rect, page.size.width)),
        );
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
      const area = `Page ${replacement.pageIndex + 1}`;

      if (wanted !== "") {
        checks.push({
          label: `${area}: replacement text is extracted from the edited line`,
          ok: inArea.includes(wanted),
        });
        checks.push({
          label: `${area}: searching for the replacement text finds it`,
          ok: pageText.includes(wanted),
        });
      } else {
        checks.push({
          label: `${area}: the deleted line no longer holds text`,
          ok: inArea === "",
        });
      }

      if (old !== "" && old !== wanted && !wanted.includes(old)) {
        // When the old line is contained in the new one (an edit that appended
        // or inserted text), extraction cannot distinguish the removed glyphs
        // from the surviving substring, so the presence check is vacuous.
        checks.push({
          label: `${area}: the original line is no longer extracted`,
          ok: !inArea.includes(old),
        });
      }

      try {
        const image = await enginePage.render.image({ viewport: { kind: "width", width: 480 } });
        checks.push({
          label: `${area} renders after the replacement`,
          ok: image.width === 480,
        });
      } catch (error) {
        checks.push({
          label: `${area} renders after the replacement: ${String(error)}`,
          ok: false,
        });
      }
    }
  } finally {
    await reopened.close();
  }

  return { ok: checks.every((check) => check.ok), checks };
}
