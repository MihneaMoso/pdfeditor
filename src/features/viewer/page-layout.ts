/**
 * Virtualised page layout.
 *
 * A document with hundreds of pages must not build hundreds of canvases, so the
 * stage lays every page out on paper (cheap arithmetic) and mounts only the
 * pages the viewport actually touches.
 */

import type { PdfPageInfo } from "../../pdf/engine/types.ts";
import { displayedSize, renderWidthFor } from "./zoom.ts";

export const PAGE_GAP = 16;

export interface PagePlacement {
  index: number;
  page: PdfPageInfo;
  top: number;
  cssWidth: number;
  cssHeight: number;
  /** Device pixels the page should be rasterised at. */
  renderWidth: number;
}

export interface PageLayout {
  placements: PagePlacement[];
  totalHeight: number;
  contentWidth: number;
}

export function layoutPages(
  pages: readonly PdfPageInfo[],
  scale: number,
  devicePixelRatio: number,
): PageLayout {
  const placements: PagePlacement[] = [];
  let top = 0;
  let contentWidth = 0;
  for (let index = 0; index < pages.length; index++) {
    const page = pages[index];
    const size = displayedSize(page, scale);
    placements.push({
      index,
      page,
      top,
      cssWidth: size.width,
      cssHeight: size.height,
      renderWidth: renderWidthFor(size.width, devicePixelRatio),
    });
    contentWidth = Math.max(contentWidth, size.width);
    top += size.height + PAGE_GAP;
  }
  return { placements, totalHeight: Math.max(0, top - PAGE_GAP), contentWidth };
}

/** The pages whose boxes intersect the viewport, plus `overscan` on each side. */
export function visibleRange(
  layout: PageLayout,
  scrollTop: number,
  viewportHeight: number,
  overscan = 2,
): { first: number; last: number } {
  if (layout.placements.length === 0) return { first: 0, last: -1 };
  const from = scrollTop - PAGE_GAP * overscan;
  const to = scrollTop + viewportHeight + PAGE_GAP * overscan;

  let first = 0;
  let last = layout.placements.length - 1;
  for (let i = 0; i < layout.placements.length; i++) {
    const placement = layout.placements[i];
    if (placement.top + placement.cssHeight >= from) {
      first = i;
      break;
    }
  }
  for (let i = layout.placements.length - 1; i >= first; i--) {
    const placement = layout.placements[i];
    if (placement.top <= to) {
      last = i;
      break;
    }
  }
  return { first, last };
}

/** The index of the page that owns a scroll offset. */
export function pageAtOffset(layout: PageLayout, scrollTop: number): number {
  if (layout.placements.length === 0) return 0;
  for (let i = layout.placements.length - 1; i >= 0; i--) {
    if (layout.placements[i].top <= scrollTop) return i;
  }
  return 0;
}

/** The scroll offset that puts a page at the top of the viewport. */
export function offsetForPage(layout: PageLayout, index: number): number {
  const placement = layout.placements[Math.max(0, Math.min(index, layout.placements.length - 1))];
  return placement === undefined ? 0 : placement.top;
}
