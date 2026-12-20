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

/**
 * The pages within the viewport, plus up to `overscan` pages on each side.
 *
 * Overscan is counted in pages, not pixels: a neighbouring page is mounted and
 * rasterised while it is still off screen, so scrolling into it shows the page
 * rather than a skeleton. Tall pages are therefore pre-rendered as reliably as
 * short ones.
 */
export function visibleRange(
  layout: PageLayout,
  scrollTop: number,
  viewportHeight: number,
  overscan = 2,
): { first: number; last: number } {
  const placements = layout.placements;
  if (placements.length === 0) return { first: 0, last: -1 };

  const viewTop = Math.max(0, scrollTop);
  const viewBottom = viewTop + Math.max(0, viewportHeight);

  let firstVisible = placements.findIndex(
    (placement) => placement.top + placement.cssHeight >= viewTop,
  );
  if (firstVisible === -1) firstVisible = placements.length - 1;

  let lastVisible = -1;
  for (let i = placements.length - 1; i >= firstVisible; i--) {
    if (placements[i].top <= viewBottom) {
      lastVisible = i;
      break;
    }
  }
  if (lastVisible === -1) lastVisible = firstVisible;

  const margin = Math.max(0, Math.floor(overscan));
  return {
    first: Math.max(0, firstVisible - margin),
    last: Math.min(placements.length - 1, lastVisible + margin),
  };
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
