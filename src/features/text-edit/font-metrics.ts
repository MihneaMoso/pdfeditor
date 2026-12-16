/**
 * How the browser draws the resolved font, so an editor that replaces a page
 * line can put its text exactly where the page put the original line.
 *
 * A textarea lines its text up by ascent and descent; the engine lines a
 * replacement up by the same quantities for the same font family. Measuring
 * them here — from the real font the browser resolved, not from a table —
 * means the first line box of the editor starts on the line's own glyph origin,
 * so an unchanged line does not move while it is being edited.
 */

export interface FontBoxMetrics {
  /** The font's own line height: ascent plus descent, in pixels. */
  lineHeight: number;
  /** Ascent above the baseline, in pixels. */
  ascent: number;
}

/** Ratios used when the browser cannot report the font's real metrics
 * (an older browser, or a font the canvas refuses to measure). They are the
 * values the standard faces the engine writes with are built on. */
const FALLBACK_ASCENT_RATIO = 0.905;
const FALLBACK_DESCENT_RATIO = 0.212;

let probe: CanvasRenderingContext2D | null | undefined;

function metricsContext(): CanvasRenderingContext2D | null {
  if (probe !== undefined) return probe;
  if (typeof document === "undefined") {
    probe = null;
    return probe;
  }
  const canvas = document.createElement("canvas");
  probe = canvas.getContext("2d") ?? null;
  return probe;
}

/**
 * The line-height an element must use for `family` at `sizePx` so its text sits
 * where this font sits. Measured with a string that has ascenders, descenders
 * and marks above the line, because that is what a line of text is made of.
 */
export function fontBoxMetrics(
  family: string,
  weight: number,
  fontStyle: string,
  sizePx: number,
): FontBoxMetrics {
  const fallback = {
    lineHeight: sizePx * (FALLBACK_ASCENT_RATIO + FALLBACK_DESCENT_RATIO),
    ascent: sizePx * FALLBACK_ASCENT_RATIO,
  };
  const context = metricsContext();
  if (context === null) return fallback;
  try {
    context.font = `${fontStyle} ${weight} ${sizePx}px ${family}`;
    const measured = context.measureText("Hgxj\u00e9Z");
    const ascent = measured.fontBoundingBoxAscent;
    const descent = measured.fontBoundingBoxDescent;
    if (
      typeof ascent === "number" &&
      typeof descent === "number" &&
      ascent > 0 &&
      descent > 0 &&
      Number.isFinite(ascent) &&
      Number.isFinite(descent)
    ) {
      return { lineHeight: ascent + descent, ascent };
    }
    // A context that reports nothing usable: the standard ratios stand in.
    return fallback;
  } catch {
    return fallback;
  }
}
