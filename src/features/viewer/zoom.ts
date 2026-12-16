/**
 * Zoom and page-geometry maths.
 *
 * Everything is expressed in one unit, *CSS pixels per PDF point*, so page
 * layout, overlays and the engine's transforms all agree.
 */

import type { PdfPageInfo } from "../../pdf/engine/types.ts";

/** 1 point is 1/72 inch; browsers lay out at 96 CSS pixels per inch. */
export const BASE_PX_PER_POINT = 96 / 72;

/** Device-pixel ratios above this waste memory without becoming visible. */
export const MAX_DEVICE_PIXEL_RATIO = 2;

export type ZoomMode = "fit-width" | "fit-page" | "actual" | "custom";

export const ZOOM_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4] as const;

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 8;

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return MIN_SCALE;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/** The percentage the UI shows for a scale, where 100 % is 96 dpi. */
export function scaleToPercent(scale: number): number {
  return Math.round((scale / BASE_PX_PER_POINT) * 100);
}

export function percentToScale(percent: number): number {
  return clampScale((percent / 100) * BASE_PX_PER_POINT);
}

export function nextZoomStep(scale: number, direction: 1 | -1): number {
  const percents = ZOOM_PRESETS.map((preset) => Math.round(preset * 100));
  const current = scaleToPercent(scale);
  const index = percents.indexOf(current);
  if (index >= 0) {
    const next = percents[Math.min(percents.length - 1, Math.max(0, index + direction))];
    return percentToScale(next);
  }
  return percentToScale(
    direction > 0
      ? (percents.find((value) => value > current) ?? percents[percents.length - 1])
      : ([...percents].reverse().find((value) => value < current) ?? percents[0]),
  );
}

/** The on-screen size of a page in CSS pixels, rotation applied. */
export function displayedSize(
  page: PdfPageInfo,
  scale: number,
): {
  width: number;
  height: number;
} {
  const turned = page.rotation === 90 || page.rotation === 270;
  const width = turned ? page.size.height : page.size.width;
  const height = turned ? page.size.width : page.size.height;
  return { width: width * scale, height: height * scale };
}

/** Scale so that every page fits the given container in the requested mode. */
export function fitScale(
  pages: readonly PdfPageInfo[],
  container: { width: number; height: number },
  mode: "fit-width" | "fit-page",
  padding = 16,
): number {
  if (pages.length === 0 || container.width <= 0 || container.height <= 0) {
    return BASE_PX_PER_POINT;
  }
  let scale = 0;
  for (const page of pages) {
    const size = displayedSize(page, 1);
    const forWidth = (container.width - padding * 2) / size.width;
    const forHeight = (container.height - padding * 2) / size.height;
    const candidate = mode === "fit-width" ? forWidth : Math.min(forWidth, forHeight);
    scale = scale === 0 ? candidate : Math.min(scale, candidate);
  }
  return clampScale(scale);
}

/** Render width in device pixels for a CSS width, honouring the DPR cap. */
export function renderWidthFor(cssWidth: number, devicePixelRatio: number): number {
  const ratio = Math.max(1, Math.min(MAX_DEVICE_PIXEL_RATIO, devicePixelRatio || 1));
  return Math.max(1, Math.round(cssWidth * ratio));
}

/** The pixel-per-CSS-pixel ratio a render was made for. */
export function renderRatio(cssWidth: number, devicePixelRatio: number): number {
  if (cssWidth <= 0) return 1;
  return renderWidthFor(cssWidth, devicePixelRatio) / cssWidth;
}
