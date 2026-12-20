/**
 * Unit tests: coordinate transforms, zoom and page layout maths.
 */

import { describe, expect, it } from "vite-plus/test";

import {
  BASE_PX_PER_POINT,
  clampScale,
  displayedSize,
  fitScale,
  MAX_SCALE,
  nextZoomStep,
  percentToScale,
  renderWidthFor,
  scaleToPercent,
} from "../../src/features/viewer/zoom.ts";
import {
  layoutPages,
  offsetForPage,
  pageAtOffset,
  visibleRange,
  PAGE_GAP,
} from "../../src/features/viewer/page-layout.ts";
import type { PdfPageInfo } from "../../src/pdf/engine/types.ts";

function page(index: number, width: number, height: number, rotation = 0): PdfPageInfo {
  return {
    ref: { kind: "objectNumber", objectNumber: index + 1 } as never,
    index,
    label: null,
    size: { width, height },
    rotation,
  };
}

describe("zoom", () => {
  it("treats 100 % as 96 CSS pixels per inch", () => {
    expect(scaleToPercent(BASE_PX_PER_POINT)).toBe(100);
    expect(percentToScale(100)).toBeCloseTo(BASE_PX_PER_POINT);
    expect(percentToScale(200)).toBeCloseTo(BASE_PX_PER_POINT * 2);
  });

  it("clamps scales to a usable range", () => {
    expect(clampScale(0)).toBeGreaterThan(0);
    expect(clampScale(Number.NaN)).toBeGreaterThan(0);
    expect(clampScale(1000)).toBe(MAX_SCALE);
  });

  it("steps through the zoom presets in both directions", () => {
    const up = nextZoomStep(percentToScale(100), 1);
    expect(scaleToPercent(up)).toBeGreaterThan(100);
    const down = nextZoomStep(percentToScale(100), -1);
    expect(scaleToPercent(down)).toBeLessThan(100);
  });

  it("swaps width and height for a quarter-turned page", () => {
    const turned = displayedSize(page(0, 612, 792, 90), 1);
    expect(turned.width).toBe(792);
    expect(turned.height).toBe(612);
    const upright = displayedSize(page(0, 612, 792, 0), 1);
    expect(upright.width).toBe(612);
    expect(upright.height).toBe(792);
  });

  it("fits the widest page for fit-width and the largest page for fit-page", () => {
    const pages = [page(0, 200, 400), page(1, 600, 800)];
    const byWidth = fitScale(pages, { width: 800, height: 600 }, "fit-width");
    const byPage = fitScale(pages, { width: 800, height: 600 }, "fit-page");
    expect(byWidth).toBeGreaterThan(byPage);
    // fit-width is driven by the widest page, so it fits the 600 pt page exactly.
    expect(byWidth).toBeCloseTo((800 - 32) / 600, 5);
  });

  it("caps the device pixel ratio so high-DPI screens do not explode memory", () => {
    expect(renderWidthFor(100, 3)).toBe(200);
    expect(renderWidthFor(100, 2)).toBe(200);
    expect(renderWidthFor(100, 1)).toBe(100);
  });
});

describe("page layout", () => {
  const pages = [page(0, 200, 400), page(1, 300, 600), page(2, 200, 400)];

  it("stacks pages with a gap and reports the total height", () => {
    const layout = layoutPages(pages, 1, 1);
    expect(layout.placements[0].top).toBe(0);
    expect(layout.placements[1].top).toBe(400 + PAGE_GAP);
    expect(layout.placements[2].top).toBe(400 + PAGE_GAP + 600 + PAGE_GAP);
    expect(layout.totalHeight).toBe(400 + 600 + 400 + PAGE_GAP * 2);
  });

  it("keeps only the pages the viewport touches, plus an overscan", () => {
    const layout = layoutPages(pages, 1, 1);
    const range = visibleRange(layout, 0, 500, 1);
    expect(range.first).toBe(0);
    expect(range.last).toBeGreaterThanOrEqual(0);
    expect(range.last).toBeLessThan(3);
  });

  it("counts overscan in pages on both sides of the viewport", () => {
    const many = Array.from({ length: 10 }, (_, index) => page(index, 200, 400));
    const layout = layoutPages(many, 1, 1);
    // At the top, page 0 is visible and two following pages are pre-mounted.
    expect(visibleRange(layout, 0, 100, 2)).toEqual({ first: 0, last: 2 });
    // In the middle, two pages above and below the sole visible page mount.
    const middle = layout.placements[5].top + 10;
    expect(visibleRange(layout, middle, 100, 2)).toEqual({ first: 3, last: 7 });
    // At the bottom, the last two pages above the final page stay mounted.
    const bottom = layout.totalHeight - 100;
    expect(visibleRange(layout, bottom, 100, 2)).toEqual({ first: 7, last: 9 });
  });

  it("scales placement sizes with the zoom level", () => {
    const layout = layoutPages(pages, 2, 1);
    expect(layout.placements[0].cssWidth).toBe(400);
    // At a device pixel ratio of 1 the render is the same width in pixels.
    expect(layout.placements[0].renderWidth).toBe(400);
  });

  it("renders more pixels than CSS pixels on a high-density screen", () => {
    const layout = layoutPages(pages, 2, 2);
    expect(layout.placements[0].renderWidth).toBe(800);
  });

  it("maps a scroll offset back to a page and a page back to an offset", () => {
    const layout = layoutPages(pages, 1, 1);
    expect(pageAtOffset(layout, 0)).toBe(0);
    expect(pageAtOffset(layout, 400 + PAGE_GAP + 10)).toBe(1);
    expect(offsetForPage(layout, 2)).toBe(layout.placements[2].top);
  });

  it("handles an empty document without dividing by zero", () => {
    const layout = layoutPages([], 1, 1);
    expect(layout.totalHeight).toBe(0);
    expect(visibleRange(layout, 0, 600).last).toBe(-1);
  });
});
