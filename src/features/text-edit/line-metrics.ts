/**
 * Measuring what a line of text looks like, and how the engine draws a
 * replacement for it.
 *
 * The engine does not report the font family of existing text, and a free-text
 * replacement is laid out inside a box with the engine's own metrics, so its
 * glyphs do not start exactly at the box' top-left corner. Both are measured
 * rather than guessed: the current bytes are opened once in a throwaway
 * document, one blank page is added, the line's text is drawn in every
 * candidate font at a known box, and the resulting glyph geometry is read back.
 *
 * That gives, per font, the width the text would occupy and the offsets
 * between the box and its glyphs. Comparing the widths to the width the text
 * actually occupies on the page identifies the font family; the offsets place
 * the replacement's box so its glyphs land where the original glyphs were.
 * Nothing here touches the user's document.
 */

import { openDocument } from "../../pdf/engine/pdf-engine-adapter.ts";

export interface MeasuredFont {
  /** What `fontFamily` takes to write with this font. */
  name: string;
  /** Glyph-run left minus box left, as a fraction of the type size. */
  dxRatio: number;
  /** Glyph-run top minus box top, as a fraction of the type size (negative
   * when the glyphs sit slightly above the box top). */
  dyTopRatio: number;
  /** How wide the font draws the text on one line, in points. */
  width: number;
  /** Visual height of the drawn text, in points. */
  height: number;
}

export interface LineMeasurement {
  /** The type size the probe used. */
  fontSize: number;
  /** Every candidate that drew the text, in candidate order. */
  fonts: MeasuredFont[];
  /** The font whose measured width is closest to the line's real width. */
  best: MeasuredFont | null;
  /** |best.width - observed width| / observed width; smaller is better. */
  fit: number;
}

export interface MeasureRequest {
  /** The document's current bytes: the copy is what gets probed. */
  bytes: Uint8Array;
  /** The line as text, exactly as the page reports it. */
  text: string;
  /** The line's type size. */
  fontSize: number;
  /** How wide the line's glyphs actually are on the page, in points. */
  width: number;
  /** Font names worth trying, most likely first. */
  fontNames: readonly string[];
}

/** Fallback offsets when the probe cannot run (an encrypted document, for
 * example): the engine's observed ratios for a standard font. */
export const FALLBACK_METRICS = {
  dxRatio: 0,
  dyTopRatio: -0.115,
} as const;

const cache = new Map<string, LineMeasurement>();

const cacheKey = (request: MeasureRequest): string =>
  [
    request.fontSize,
    request.width.toFixed(2),
    request.fontNames.join(","),
    request.text.replace(/\s+/g, " ").trim(),
  ].join("|");

/** Each probe band is this many type sizes tall, so bands cannot overlap. */
const PROBE_LINE_HEIGHT = 2.6;
const PROBE_INSET = 40;

/**
 * Measure every candidate font against this line, or `null` when the probe
 * could not run. Results are cached by text, size, observed width and
 * candidate list, so only the first edit of a given line pays for it.
 */
export async function measureLine(request: MeasureRequest): Promise<LineMeasurement | null> {
  const key = cacheKey(request);
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  if (request.fontNames.length === 0) return null;

  const size = request.fontSize > 0 ? request.fontSize : 11;
  const lineHeight = size * PROBE_LINE_HEIGHT;
  const pageWidth = Math.max(
    612,
    PROBE_INSET * 2 + Math.max(request.width, request.text.length * size * 0.6) + size * 4,
  );
  const pageHeight = PROBE_INSET * 2 + lineHeight * request.fontNames.length;

  let copy: Awaited<ReturnType<typeof openDocument>> | null = null;
  try {
    copy = await openDocument({ fileName: "measure-line.pdf", bytes: request.bytes });
    const before = await copy.listPages();
    await copy.insertBlankPage({ size: { width: pageWidth, height: pageHeight }, count: 1 }, "end");
    const pages = await copy.listPages();
    const probe = pages[pages.length - 1];
    if (probe === undefined || pages.length <= before.length) return null;
    const page = copy.page(probe.ref);

    const boxes = request.fontNames.map((_, index) => ({
      x: PROBE_INSET,
      y: PROBE_INSET + index * lineHeight,
      width: pageWidth - PROBE_INSET * 2,
      height: lineHeight,
    }));

    // Every font gets its own band on the one probe page: one flatten per
    // font, one layout read for all of them.
    for (const [index, name] of request.fontNames.entries()) {
      const box = boxes[index];
      if (box === undefined) continue;
      const created = await copy.createAnnotation(page.ref, {
        subtype: "free-text",
        box,
        contents: request.text,
        fontSize: size,
        fontFamily: name,
        textAlign: "left",
        fontColor: "#000000",
        color: "#ffffff",
        interiorColor: null,
        strokeWidth: 0,
        opacity: 1,
      } as never);
      await copy.flattenAnnotations(page.ref, [created.ref]);
    }

    const layout = await page.text.layout();
    const bands = request.fontNames.map(() => ({
      left: Number.POSITIVE_INFINITY,
      right: Number.NEGATIVE_INFINITY,
      top: Number.POSITIVE_INFINITY,
      bottom: Number.NEGATIVE_INFINITY,
    }));
    for (const run of layout.runs) {
      const box = run.rect;
      if (box.width <= 0 && box.height <= 0) continue;
      const center = box.y + box.height / 2;
      const index = Math.round((center - PROBE_INSET - lineHeight / 2) / lineHeight);
      if (index < 0 || index >= bands.length) continue;
      const band = bands[index];
      if (band === undefined) continue;
      // Only runs that belong to this band, so a wrapped line cannot leak into
      // its neighbour's measurement.
      if (box.y < PROBE_INSET + index * lineHeight - lineHeight / 2) continue;
      if (box.y > PROBE_INSET + (index + 1) * lineHeight) continue;
      band.left = Math.min(band.left, box.x);
      band.right = Math.max(band.right, box.x + box.width);
      band.top = Math.min(band.top, box.y);
      band.bottom = Math.max(band.bottom, box.y + box.height);
    }

    const fonts: MeasuredFont[] = [];
    for (const [index, name] of request.fontNames.entries()) {
      const band = bands[index];
      const box = boxes[index];
      if (band === undefined || box === undefined) continue;
      if (!Number.isFinite(band.left)) continue;
      fonts.push({
        name,
        dxRatio: (band.left - box.x) / size,
        dyTopRatio: (band.top - box.y) / size,
        width: band.right - band.left,
        height: band.bottom - band.top,
      });
    }
    if (fonts.length === 0) return null;

    let best: MeasuredFont | null = null;
    let fit = Number.POSITIVE_INFINITY;
    if (request.width > 0) {
      for (const font of fonts) {
        const error = Math.abs(font.width - request.width) / request.width;
        if (error < fit) {
          fit = error;
          best = font;
        }
      }
    }
    const measurement: LineMeasurement = { fontSize: size, fonts, best, fit };
    cache.set(key, measurement);
    return measurement;
  } catch {
    return null;
  } finally {
    await copy?.close().catch(() => undefined);
  }
}
