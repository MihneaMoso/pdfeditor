/**
 * Reading the colour of text off a rendered page.
 *
 * The engine reports where glyphs are and how big they are, but not what
 * colour they were painted. So the page is rendered once more, larger than the
 * screen shows it, and the colour is sampled from those pixels: the darkest
 * cluster inside the line's box (or the brightest, for light text on a dark
 * background), which is the core of the glyph strokes rather than their
 * antialiased edges. Rendering at a few times the page size matters — at
 * screen resolution a 12 pt stem can be a single pixel with no fully covered
 * pixel at all, which reads too light.
 *
 * This is a sample, not a declaration: a render gives a colour a point or two
 * off the vector fill, which is invisible next to the original. When the
 * sample is ambiguous (no contrast in the region, a page that will not render)
 * the caller keeps its default colour.
 */

import type { PdfDocument } from "../../pdf/engine/pdf-engine-adapter.ts";
import type { PageBox, PageRef, PageSize } from "../../pdf/engine/types.ts";

/**
 * Pixels per page point to render when sampling.
 *
 * The number is chosen per line, not for the document: enough that a glyph stem
 * of this type size is a couple of pixels wide (so its core is fully covered
 * and the sample is the ink, not an antialiased edge), and no more — the raster
 * is copied across the worker boundary whole, so rendering a page at 2.5× to
 * read a few pixels of 28 pt text is the most expensive part of opening a line
 * for editing.
 */
const PIXELS_PER_STEM = 2;
/** A stem is this fraction of an em in a text face. */
const STEM_RATIO = 0.09;
/** At least this, so small text is still sampled finely. */
const MIN_SAMPLE_SCALE = 1.5;
/** Never render wider than this: the sample is a few pixels of ink. */
const MAX_SAMPLE_WIDTH = 2048;

/**
 * How far a channel may sit from its cluster's core, 0–255.
 *
 * Narrow: the cluster is the ink, not the antialiased edge of a stroke. A
 * wider cluster averages the edges in and reads visibly lighter than the text
 * was painted — which matters because this colour is what a replacement line is
 * written in.
 */
const CLUSTER_SPREAD = 8;

/** Below this, the region has no text to sample. */
const MIN_CONTRAST = 30;

/**
 * Ink and background must differ by at least this much luminance to be useful.
 * A sample closer than this is unreliable: writing text in it would vanish
 * against the page behind it.
 */
const MIN_INK_SEPARATION = 40;

/** Fewer than this many pixels is noise, not a stroke. */
const MIN_PIXELS = 6;

const toHex = (value: number): string =>
  Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, "0");

export interface SampledLineColors {
  /** The colour of the glyph strokes, or `null` when they cannot be read. */
  ink: string | null;
  /**
   * The colour behind the glyphs, the majority cluster of the rect. Replaced
   * with this colour when the line's glyphs are redacted, so a redaction over
   * a dark or coloured background does not leave a white box behind.
   */
  background: string | null;
}

/**
 * Sample the ink colour inside `rect` (page points, y down) from a raster of
 * the whole page, rendered upright at `scale` pixels per point.
 */
export function sampleInkColorFromRaster(
  raster: { width: number; height: number; stride: number; data: ArrayBuffer },
  rect: PageBox,
  scale: number,
): string | null {
  return sampleLineColorsFromRaster(raster, rect, scale)?.ink ?? null;
}

/**
 * Sample both the ink and the background colour inside `rect` (page points,
 * y down) from a raster of the whole page, rendered upright at `scale` pixels
 * per point.
 */
export function sampleLineColorsFromRaster(
  raster: { width: number; height: number; stride: number; data: ArrayBuffer },
  rect: PageBox,
  scale: number,
): SampledLineColors | null {
  if (scale <= 0 || rect.width <= 0 || rect.height <= 0) return null;

  const left = Math.max(0, Math.floor(rect.x * scale));
  const top = Math.max(0, Math.floor(rect.y * scale));
  const right = Math.min(raster.width, Math.ceil((rect.x + rect.width) * scale));
  const bottom = Math.min(raster.height, Math.ceil((rect.y + rect.height) * scale));
  const width = right - left;
  const height = bottom - top;
  if (width < 2 || height < 2) return null;

  const bytes = new Uint8Array(raster.data);
  const count = width * height;
  const luminance = new Float32Array(count);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (top + y) * raster.stride + (left + x) * 4;
      const alpha = bytes[offset + 3] ?? 255;
      const index = y * width + x;
      luminance[index] =
        alpha < 128
          ? Number.NaN
          : 0.2126 * (bytes[offset] ?? 0) +
            0.7152 * (bytes[offset + 1] ?? 0) +
            0.0722 * (bytes[offset + 2] ?? 0);
    }
  }

  const sorted = Array.from(luminance)
    .filter((value) => !Number.isNaN(value))
    .sort((a, b) => a - b);
  if (sorted.length < MIN_PIXELS) return null;
  const darkest = sorted[0] ?? 0;
  const brightest = sorted[sorted.length - 1] ?? 0;
  if (brightest - darkest < MIN_CONTRAST) return null;

  // The ink is the minority of the rect: the glyph strokes are thin over the
  // line's background. Comparing the two ends directly, rather than assuming
  // light paper, keeps the text's own colour on mid-tone and coloured
  // backgrounds — where the old "darkest on light paper" guess picked the
  // background instead and painted the replacement in that same colour.
  const cluster = (pickDark: boolean) => {
    let red = 0;
    let green = 0;
    let blue = 0;
    let count = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = y * width + x;
        const value = luminance[index] ?? Number.NaN;
        if (Number.isNaN(value)) continue;
        const inCluster = pickDark
          ? value <= darkest + CLUSTER_SPREAD
          : value >= brightest - CLUSTER_SPREAD;
        if (!inCluster) continue;
        const offset = (top + y) * raster.stride + (left + x) * 4;
        red += bytes[offset] ?? 0;
        green += bytes[offset + 1] ?? 0;
        blue += bytes[offset + 2] ?? 0;
        count++;
      }
    }
    return { red, green, blue, count };
  };
  const dark = cluster(true);
  const bright = cluster(false);
  // The ink is the minority cluster, the background the majority — even when
  // the ink is only a handful of pixels. A short or small line (a page number,
  // a single narrow glyph) can have fewer than MIN_PIXELS ink pixels, and
  // rejecting that cluster used to pick the background as the "ink": the
  // replacement was then written in the page's own colour and vanished. A tie
  // (a very tight box around heavy glyphs) falls back to the end farther from
  // the rect's median, which is the background.
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const darkDistance = Math.abs(darkest - median);
  const brightDistance = Math.abs(brightest - median);
  let picked: typeof dark;
  if (dark.count === 0 && bright.count === 0) return null;
  else if (dark.count === 0) picked = bright;
  else if (bright.count === 0) picked = dark;
  else if (dark.count !== bright.count) picked = dark.count < bright.count ? dark : bright;
  else picked = darkDistance >= brightDistance ? dark : bright;
  // The other cluster is the page behind the glyphs: the ink is the minority,
  // the background the majority. It is the fill the redaction over this line
  // must paint, or a light-on-dark line is wiped out by the redaction's
  // default white fill.
  const other = picked === dark ? bright : dark;

  const hex = (cluster: typeof dark): string =>
    `#${toHex(cluster.red / cluster.count)}${toHex(cluster.green / cluster.count)}${toHex(cluster.blue / cluster.count)}`;
  const luminanceOf = (hexColor: string): number => {
    const red = parseInt(hexColor.slice(1, 3), 16);
    const green = parseInt(hexColor.slice(3, 5), 16);
    const blue = parseInt(hexColor.slice(5, 7), 16);
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const inkHex = hex(picked);
  const background = other.count >= MIN_PIXELS ? hex(other) : null;
  // Never hand back ink that is as light (or as dark) as the page behind it:
  // that is the sample failing, and writing it would make the edited line
  // vanish. Fall back to the readable ink for that background instead.
  const inkLuminance = luminanceOf(inkHex);
  const backgroundLuminance = background === null ? null : luminanceOf(background);
  let ink = inkHex;
  if (backgroundLuminance === null) {
    // The redaction over the line will fill white, so light ink would vanish.
    if (inkLuminance > 200) ink = "#1a1712";
  } else if (Math.abs(inkLuminance - backgroundLuminance) < MIN_INK_SEPARATION) {
    ink = backgroundLuminance < 128 ? "#ffffff" : "#1a1712";
  }
  return { ink, background };
}

/**
 * Render the runs' own area upright once at the scale the smallest type needs,
 * and sample the ink colour inside every run's rect from that one raster.
 *
 * Only a small padded band around the line is rendered rather than the whole
 * page: a full-page raster of a large page is the slowest part of opening a
 * line for editing, and none of the rest of the page is sampled.
 */
export async function readLineColors(
  document: PdfDocument,
  page: PageRef,
  runs: readonly { rect: PageBox; fontSize: number }[],
  size: PageSize,
): Promise<Array<SampledLineColors | null>> {
  if (runs.length === 0) return [];
  const visible = runs.filter(
    (run) => run.rect.width > 0 && run.rect.height > 0 && size.width > 0 && size.height > 0,
  );
  if (visible.length === 0) return runs.map(() => null);
  const smallest = Math.min(
    ...visible.map((run) => (run.fontSize > 0 ? run.fontSize : run.rect.height)),
  );
  // Pad the sample area a little so antialiased glyph edges at the run band's
  // border are not clipped by the render target.
  const pad = Math.max(1, smallest * 0.2);
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const run of visible) {
    minX = Math.min(minX, run.rect.x);
    minY = Math.min(minY, run.rect.y);
    maxX = Math.max(maxX, run.rect.x + run.rect.width);
    maxY = Math.max(maxY, run.rect.y + run.rect.height);
  }
  const left = Math.max(0, minX - pad);
  const top = Math.max(0, minY - pad);
  const right = Math.min(size.width, maxX + pad);
  const bottom = Math.min(size.height, maxY + pad);
  const area: PageBox = {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
  if (area.width <= 0 || area.height <= 0) return runs.map(() => null);
  // Enough pixels per glyph stem, never more than the cap allows.
  const wanted = PIXELS_PER_STEM / (smallest * STEM_RATIO);
  const scale = Math.max(MIN_SAMPLE_SCALE, wanted);
  const width = Math.max(16, Math.min(MAX_SAMPLE_WIDTH, Math.round(area.width * scale)));
  try {
    // Rotation 0: the raster is upright, so page points map straight onto it.
    const raster = await document.renderRaster(page, width, area);
    const pixelScale = raster.width / area.width;
    return runs.map((run) => {
      if (run.rect.width <= 0 || run.rect.height <= 0) return null;
      return sampleLineColorsFromRaster(
        raster,
        {
          x: run.rect.x - area.x,
          y: run.rect.y - area.y,
          width: run.rect.width,
          height: run.rect.height,
        },
        pixelScale,
      );
    });
  } catch {
    return runs.map(() => null);
  }
}

/** Sample only the ink colour of each run; see `readLineColors`. */
export async function readInkColors(
  document: PdfDocument,
  page: PageRef,
  runs: readonly { rect: PageBox; fontSize: number }[],
  size: PageSize,
): Promise<Array<string | null>> {
  const colors = await readLineColors(document, page, runs, size);
  return colors.map((color) => color?.ink ?? null);
}

/**
 * The mean luminance (0–255) of the page inside `rect`, or `null` when the
 * area cannot be rendered or has no opaque pixels. Used to choose a readable
 * default ink for new text on a dark or coloured page.
 */
export async function readAreaLuminance(
  document: PdfDocument,
  page: PageRef,
  rect: PageBox,
  size: PageSize,
): Promise<number | null> {
  if (rect.width <= 0 || rect.height <= 0 || size.width <= 0 || size.height <= 0) return null;
  const pad = Math.max(2, Math.min(rect.width, rect.height) * 0.1);
  const left = Math.max(0, rect.x - pad);
  const top = Math.max(0, rect.y - pad);
  const right = Math.min(size.width, rect.x + rect.width + pad);
  const bottom = Math.min(size.height, rect.y + rect.height + pad);
  const area: PageBox = { x: left, y: top, width: right - left, height: bottom - top };
  if (area.width <= 0 || area.height <= 0) return null;
  const width = Math.max(16, Math.min(256, Math.round(area.width)));
  try {
    const raster = await document.renderRaster(page, width, area);
    const bytes = new Uint8Array(raster.data);
    let total = 0;
    let count = 0;
    for (let y = 0; y < raster.height; y++) {
      for (let x = 0; x < raster.width; x++) {
        const offset = y * raster.stride + x * 4;
        if ((bytes[offset + 3] ?? 255) < 128) continue;
        total +=
          0.2126 * (bytes[offset] ?? 0) +
          0.7152 * (bytes[offset + 1] ?? 0) +
          0.0722 * (bytes[offset + 2] ?? 0);
        count++;
      }
    }
    return count === 0 ? null : total / count;
  } catch {
    return null;
  }
}

/** Sample one rect's ink colour; see `readInkColors`. */
export async function readInkColor(
  document: PdfDocument,
  page: PageRef,
  rect: PageBox,
  size: PageSize,
  /** The line's type size: it decides how finely the page is rendered. */
  fontSize = rect.height,
): Promise<string | null> {
  const colors = await readInkColors(document, page, [{ rect, fontSize }], size);
  return colors[0] ?? null;
}
