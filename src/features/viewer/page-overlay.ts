/**
 * Page-space to image-pixel geometry for overlays, shared by the stage and the
 * page surface.
 */

import { pageTransform, type PdfQuad, type PdfRotation } from "@embedpdf/engine";

import type { PdfPageInfo } from "../../pdf/engine/types.ts";
import type { PageBox } from "../../pdf/engine/types.ts";

/** The overlay matrix that maps page points to the image's own pixels. */
export function overlayMatrix(page: PdfPageInfo, renderWidth: number, rotation: PdfRotation) {
  return pageTransform(page, {
    viewport: { kind: "width", width: renderWidth },
    rotation,
  });
}

/** Convert a page box into image-pixel space for drawing in the overlay SVG. */
export function boxToPixels(
  transform: ReturnType<typeof overlayMatrix>,
  box: PageBox,
): { x: number; y: number; width: number; height: number } {
  return transform.pageToPixels(box);
}

/** Convert a quad into an SVG polygon path in image-pixel space. */
export function quadToPixels(transform: ReturnType<typeof overlayMatrix>, quad: PdfQuad): string {
  const points = transform.pageToPixels(quad);
  return `${points.upperLeft.x},${points.upperLeft.y} ${points.upperRight.x},${points.upperRight.y} ${points.lowerRight.x},${points.lowerRight.y} ${points.lowerLeft.x},${points.lowerLeft.y}`;
}
