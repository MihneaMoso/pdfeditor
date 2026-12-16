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

/** Render this many pixels per page point when sampling. */
const SAMPLE_SCALE = 2.5;

/** Never render wider than this: the sample is a few pixels of ink. */
const MAX_SAMPLE_WIDTH = 2048;

/** How far a channel may sit from its cluster's core, 0–255. */
const CLUSTER_SPREAD = 26;

/** Below this, the region has no text to sample. */
const MIN_CONTRAST = 30;

/** Fewer than this many pixels is noise, not a stroke. */
const MIN_PIXELS = 6;

const toHex = (value: number): string =>
  Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, "0");

/**
 * Sample the ink colour inside `rect` (page points, y down) from a raster of
 * the whole page, rendered upright at `scale` pixels per point.
 */
export function sampleInkColorFromRaster(
  raster: { width: number; height: number; stride: number; data: ArrayBuffer },
  rect: PageBox,
  scale: number,
): string | null {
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
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  if (brightest - darkest < MIN_CONTRAST) return null;

  // Light paper with dark ink is the common case; the reverse (dark artwork,
  // inverted scans) is handled by sampling the bright end instead.
  const pickDark = median >= 140;
  let red = 0;
  let green = 0;
  let blue = 0;
  let picked = 0;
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
      picked++;
    }
  }
  if (picked < MIN_PIXELS) return null;

  return `#${toHex(red / picked)}${toHex(green / picked)}${toHex(blue / picked)}`;
}

/**
 * Render the page upright at `SAMPLE_SCALE` and read the ink colour inside
 * `rect`. `null` when the page cannot be rendered or the sample is ambiguous.
 */
export async function readInkColor(
  document: PdfDocument,
  page: PageRef,
  rect: PageBox,
  size: PageSize,
): Promise<string | null> {
  if (size.width <= 0 || rect.width <= 0 || rect.height <= 0) return null;
  const width = Math.min(MAX_SAMPLE_WIDTH, Math.max(64, Math.round(size.width * SAMPLE_SCALE)));
  const scale = width / size.width;
  try {
    // Rotation 0: the raster is upright, so page points map straight onto it.
    const raster = await document.renderRaster(page, width);
    return sampleInkColorFromRaster(raster, rect, scale);
  } catch {
    return null;
  }
}
