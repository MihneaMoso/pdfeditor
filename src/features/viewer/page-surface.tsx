/**
 * One page on the stage.
 *
 * The page image comes from the engine, drawn in its Web Worker. Overlays
 * (selection, pending redaction, the annotation being dragged) are positioned
 * with the same transform the engine used to rasterise, so page-space geometry
 * and screen geometry never disagree.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { pageTransform, type PdfQuad, type PdfRotation } from "@embedpdf/engine";

import type { PageBox, PagePoint, PdfPageInfo } from "../../pdf/engine/types.ts";
import type { PdfDocument } from "../../pdf/engine/pdf-engine-adapter.ts";
import type { PagePlacement } from "./page-layout.ts";
import type { ToolId, ToolStyle } from "../annotations/tools.ts";

export interface PageInteraction {
  /** The page point under a pointer event, in PDF page space. */
  toPagePoint(event: PointerEvent | React.PointerEvent): PagePoint;
}

export interface PageSurfaceProps {
  document: PdfDocument;
  placement: PagePlacement;
  viewRotation: PdfRotation;
  /**
   * The page's content revision: when it changes, this page's image is drawn
   * again. Pages are drawn independently, so a write to one page never
   * re-rasterises its neighbours.
   */
  revision: number;
  /** Called once the image for `revision` is decoded and on screen. */
  onImageReady?(revision: number): void;
  /** Overlay content, in image-pixel coordinates. */
  children?: React.ReactNode;
  /** HTML overlay used for form widgets and in-place editors. */
  htmlOverlay?: React.ReactNode;
  onPointerDown?(event: React.PointerEvent, pagePoint: PagePoint): void;
  onPointerMove?(event: React.PointerEvent, pagePoint: PagePoint): void;
  onPointerUp?(event: React.PointerEvent, pagePoint: PagePoint): void;
  onPointerCancel?(event: React.PointerEvent, pagePoint: PagePoint): void;
  onDoubleClick?(event: React.MouseEvent, pagePoint: PagePoint): void;
}

interface PageImageState {
  url: string | null;
  error: string | null;
  loading: boolean;
}

interface ImageHandle {
  revoke(): void;
}

/**
 * Renders the page image and its overlay.
 */
function PageSurfaceImpl({
  document: pdfDocument,
  placement,
  viewRotation,
  revision,
  onImageReady,
  children,
  htmlOverlay,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onDoubleClick,
}: PageSurfaceProps) {
  const page = placement.page;
  const { ref } = page;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [image, setImage] = useState<PageImageState>({ url: null, error: null, loading: true });
  const handleRef = useRef<ImageHandle | null>(null);
  const onImageReadyRef = useRef(onImageReady);
  onImageReadyRef.current = onImageReady;

  // The transform of the image the engine will produce for this page.
  const transform = useMemo(
    () =>
      pageTransform(page, {
        viewport: { kind: "width", width: placement.renderWidth },
        rotation: viewRotation as 0 | 90 | 180 | 270,
      }),
    [page, placement.renderWidth, viewRotation],
  );

  useEffect(() => {
    let cancelled = false;
    const enginePage = pdfDocument.page(ref);
    // Keep the image already on screen (an older revision of this page) while
    // the new revision is drawn in the worker. Blanking the page here is what
    // made entering and leaving a line edit flash white on slow devices; the
    // old pixels stay until the new, already-decoded ones can replace them.
    setImage((current) =>
      current.url === null
        ? { url: null, error: null, loading: true }
        : { url: current.url, error: null, loading: false },
    );
    const pending = enginePage.render.image({
      viewport: { kind: "width", width: placement.renderWidth },
      rotation: viewRotation,
      format: "webp",
      quality: 0.85,
    });
    void (async () => {
      try {
        const handle = await pending;
        if (cancelled) {
          // The page left the viewport before it was drawn: release it.
          const { revoke } = await handle.objectUrl();
          revoke();
          return;
        }
        const { url, revoke } = await handle.objectUrl();
        if (cancelled) {
          revoke();
          return;
        }
        // Decode before publishing the new URL, so the browser swaps from the
        // old bitmap to the new one without ever showing an empty frame.
        const decoded = typeof Image === "undefined" ? null : new Image();
        if (decoded !== null) {
          decoded.src = url;
          try {
            await decoded.decode();
          } catch {
            // A browser that cannot decode() still loads the image normally.
          }
        }
        if (cancelled) {
          revoke();
          return;
        }
        const previous = handleRef.current;
        handleRef.current = { revoke };
        setImage({ url, error: null, loading: false });
        previous?.revoke();
        onImageReadyRef.current?.(revision);
      } catch (error) {
        if (cancelled) return;
        const name = (error as { code?: string } | null)?.code;
        if (name === "Aborted") {
          // A newer revision replaced this request; its own effect owns the
          // image now. Never throw away the picture already on screen.
          setImage((current) =>
            current.url === null ? { url: null, error: null, loading: false } : current,
          );
          return;
        }
        const previous = handleRef.current;
        handleRef.current = null;
        previous?.revoke();
        setImage({
          url: null,
          error: (error as Error)?.message ?? "This page could not be rendered.",
          loading: false,
        });
      }
    })();
    return () => {
      cancelled = true;
      pending.abort();
    };
    // `revision` is the page's own content counter: a new one means the engine's
    // pixels for this page are stale, so the page is drawn again. Anything that
    // did not change this page leaves the drawn image in place.
  }, [pdfDocument, ref, placement.renderWidth, viewRotation, revision]);

  // Release the last object URL when the page unmounts.
  useEffect(
    () => () => {
      handleRef.current?.revoke();
      handleRef.current = null;
    },
    [],
  );

  const toPagePoint = useCallback(
    (event: React.PointerEvent | React.MouseEvent): PagePoint => {
      const container = containerRef.current;
      if (container === null) return { x: 0, y: 0 };
      const box = container.getBoundingClientRect();
      const scaleX = transform.width / box.width;
      const scaleY = transform.height / box.height;
      return transform.pixelsToPage({
        x: (event.clientX - box.left) * scaleX,
        y: (event.clientY - box.top) * scaleY,
      });
    },
    [transform],
  );

  const handlePointerDown = useCallback(
    (event: React.PointerEvent) => {
      if (onPointerDown !== undefined) onPointerDown(event, toPagePoint(event));
    },
    [onPointerDown, toPagePoint],
  );
  const handlePointerMove = useCallback(
    (event: React.PointerEvent) => {
      if (onPointerMove !== undefined) onPointerMove(event, toPagePoint(event));
    },
    [onPointerMove, toPagePoint],
  );
  const handlePointerUp = useCallback(
    (event: React.PointerEvent) => {
      if (onPointerUp !== undefined) onPointerUp(event, toPagePoint(event));
    },
    [onPointerUp, toPagePoint],
  );
  const handlePointerCancel = useCallback(
    (event: React.PointerEvent) => {
      if (onPointerCancel !== undefined) onPointerCancel(event, toPagePoint(event));
    },
    [onPointerCancel, toPagePoint],
  );
  const handleDoubleClick = useCallback(
    (event: React.MouseEvent) => {
      if (onDoubleClick !== undefined) onDoubleClick(event, toPagePoint(event));
    },
    [onDoubleClick, toPagePoint],
  );

  return (
    <div
      className="page"
      data-page-index={placement.index}
      style={{
        top: placement.top,
        width: placement.cssWidth,
        height: placement.cssHeight,
      }}
    >
      <div
        ref={containerRef}
        className="page__canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onDoubleClick={handleDoubleClick}
        role="presentation"
      >
        {image.error === null ? (
          <img
            className="page__image"
            src={image.url ?? undefined}
            alt={`Page ${placement.index + 1}`}
            draggable={false}
            style={{ opacity: image.url === null ? 0 : 1 }}
            width={Math.round(transform.width)}
            height={Math.round(transform.height)}
          />
        ) : (
          <div className="page__error" role="alert">
            {image.error}
          </div>
        )}
        {children !== undefined ? (
          <svg
            className="page__overlay"
            viewBox={`0 0 ${transform.width} ${transform.height}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {children}
          </svg>
        ) : null}
        {image.loading ? <div className="page__skeleton" aria-hidden="true" /> : null}
      </div>
      {htmlOverlay !== undefined ? <div className="page__html-overlay">{htmlOverlay}</div> : null}
    </div>
  );
}

export const PageSurface = memo(PageSurfaceImpl);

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

export type { ToolId, ToolStyle };
