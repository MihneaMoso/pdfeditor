/**
 * Redaction verification.
 *
 * The acceptance rule in the product brief is that secure redaction may only be
 * advertised once automated checks prove the content is gone and the output was
 * rewritten. This module runs those checks against the exported bytes with a
 * *freshly opened* document, so the engine cannot answer from its in-memory
 * state. The same code runs in the save flow before success is reported.
 *
 * What is checked, per mark:
 *
 * 1. the rewritten file reopens;
 * 2. the text that was inside the marked area is no longer returned by text
 *    extraction or search — the acceptance criterion for text;
 * 3. no character box remains inside the marked area, unless the mark was
 *    configured to paint a label, which is genuinely new text;
 * 4. a control: the page still holds text, so an empty page cannot pass.
 *
 * What is deliberately *not* claimed: pixel-level proof that image data was
 * destroyed. PDFium erases the pixels inside the marked area and the page is
 * re-rasterised, but "the pixels changed" does not prove the original image
 * XObject was rewritten, and "the pixels are gone" cannot be distinguished
 * from a black cover. The engine's documented behaviour is used, and
 * `docs/pdf-feature-support.md` says so.
 */

import type { PageBox, PdfPageInfo } from "../../pdf/engine/types.ts";
import { openBytes } from "../../pdf/engine/pdf-engine-adapter.ts";

export interface AppliedRegion {
  pageIndex: number;
  /** Page points, the area that was marked. */
  rect: PageBox;
  /** Whether the mark followed exact text geometry. */
  fromText: boolean;
  /**
   * The text that read out of the marked area before the mark was applied.
   * Empty for a purely graphical mark.
   */
  text: string;
  /** Whether the mark paints a label into the area, which adds new glyphs. */
  overlay: string | null;
}

export interface VerificationCheck {
  label: string;
  ok: boolean;
}

export interface VerificationReport {
  ok: boolean;
  checks: VerificationCheck[];
}

type Quad = {
  upperLeft: { x: number; y: number };
  lowerRight: { x: number; y: number };
};

/** The box inset, so a glyph that merely touches the edge is not counted. */
function inset(rect: PageBox, margin = 1.5): PageBox {
  return {
    x: rect.x + margin,
    y: rect.y + margin,
    width: Math.max(0, rect.width - margin * 2),
    height: Math.max(0, rect.height - margin * 2),
  };
}

function contains(box: PageBox, point: { x: number; y: number }): boolean {
  return (
    point.x >= box.x &&
    point.x <= box.x + box.width &&
    point.y >= box.y &&
    point.y <= box.y + box.height
  );
}

/** Read the text that a marked area covers, from a page's text layout. */
export async function readTextInRect(
  page: {
    text: {
      layout(): Promise<{
        charCount: number;
        charQuad(
          index: number,
        ): { upperLeft: { x: number; y: number }; lowerRight: { x: number; y: number } } | null;
      }>;
      slice(range: { start: number; count: number }): Promise<string>;
    };
  },
  rect: PageBox,
): Promise<string> {
  const layout = await page.text.layout();
  const area = inset(rect);
  let first = -1;
  let last = -1;
  for (let index = 0; index < layout.charCount; index++) {
    const quad = layout.charQuad(index);
    if (quad === null) continue;
    const centre = {
      x: (quad.upperLeft.x + quad.lowerRight.x) / 2,
      y: (quad.upperLeft.y + quad.lowerRight.y) / 2,
    };
    if (!contains(area, centre)) continue;
    if (first < 0) first = index;
    last = index;
  }
  if (first < 0) return "";
  return page.text.slice({ start: first, count: last - first + 1 });
}

/**
 * Reopen `bytes` and check every applied region.
 */
export async function verifyRedactedOutput(
  bytes: Uint8Array,
  regions: readonly AppliedRegion[],
): Promise<VerificationReport> {
  const checks: VerificationCheck[] = [];
  const reopened = await openBytes(bytes, "verify-rewrite.pdf");

  try {
    const pages: PdfPageInfo[] = await reopened.listPages();
    checks.push({
      label: "The rewritten file reopens as a PDF",
      ok: pages.length > 0,
    });

    const byPage = new Map<number, AppliedRegion[]>();
    for (const region of regions) {
      const list = byPage.get(region.pageIndex) ?? [];
      list.push(region);
      byPage.set(region.pageIndex, list);
    }

    for (const [pageIndex, pageRegions] of byPage) {
      const page = pages[pageIndex];
      if (page === undefined) {
        checks.push({ label: `Page ${pageIndex + 1} is still in the document`, ok: false });
        continue;
      }

      type PageLayout = {
        charCount: number;
        charQuad: (index: number) => Quad | null;
      };

      let layout: PageLayout | null = null;
      let pageText = "";
      try {
        layout = (await reopened.page(page.ref).text.layout()) as unknown as PageLayout;
        const text = await reopened.page(page.ref).text.get();
        pageText = text.text;
      } catch (error) {
        checks.push({
          label: `Page ${pageIndex + 1} could not be read back: ${String(error)}`,
          ok: false,
        });
        continue;
      }

      checks.push({
        label: `Page ${pageIndex + 1} still holds text elsewhere on the page`,
        ok: (layout?.charCount ?? 0) > 0 || pageText.length > 0,
      });

      for (const region of pageRegions) {
        // 1. The redacted text is not returned by extraction any more.
        if (region.text !== "") {
          checks.push({
            label: `Page ${pageIndex + 1}: the redacted text is no longer extracted`,
            ok: !pageText.includes(region.text),
          });
          checks.push({
            label: `Page ${pageIndex + 1}: searching for the redacted text finds nothing`,
            ok: !new RegExp(escapeForSearch(region.text)).test(pageText),
          });
        }

        // 2. No glyph remains in the marked area, unless the mark paints one.
        if (region.overlay === null) {
          const area = inset(region.rect);
          let inside = 0;
          for (let index = 0; index < (layout?.charCount ?? 0); index++) {
            const quad = layout?.charQuad(index) ?? null;
            if (quad === null) continue;
            const centre = {
              x: (quad.upperLeft.x + quad.lowerRight.x) / 2,
              y: (quad.upperLeft.y + quad.lowerRight.y) / 2,
            };
            if (contains(area, centre)) inside++;
          }
          checks.push({
            label: `Page ${pageIndex + 1}: no glyphs remain in the marked area`,
            ok: inside === 0,
          });
        }

        // 3. The page still renders — a broken rewrite must not pass.
        try {
          const image = await reopened.page(page.ref).render.image({
            viewport: { kind: "width", width: 480 },
          });
          checks.push({
            label: `Page ${pageIndex + 1} renders after the rewrite`,
            ok: image.width === 480,
          });
        } catch (error) {
          checks.push({
            label: `Page ${pageIndex + 1} renders after the rewrite: ${String(error)}`,
            ok: false,
          });
        }
      }
    }
  } finally {
    await reopened.close();
  }

  return { ok: checks.every((check) => check.ok), checks };
}

function escapeForSearch(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* ------------------------------------------------------------------ */
/* Byte-level checks that do not need the engine                       */
/* ------------------------------------------------------------------ */

/** The output must not be the input with an appended revision. */
export function hasNoEarlierRevision(bytes: Uint8Array, original: Uint8Array): boolean {
  if (bytes.byteLength <= original.byteLength) return false;
  // A rewrite is a whole new file; its header is at 0 and it is not a strict
  // superset of the bytes it was saved from.
  return !startsWith(bytes, original);
}

function startsWith(bytes: Uint8Array, prefix: Uint8Array): boolean {
  if (prefix.length > bytes.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

export function findPlainText(bytes: Uint8Array, needle: string): boolean {
  return new TextDecoder("latin1").decode(bytes).includes(needle);
}
