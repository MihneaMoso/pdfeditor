/**
 * Page thumbnails.
 *
 * Rendered from the engine's dedicated thumbnail viewport, which is cheap by
 * construction: one image per page, 512 px on the long side, drawn in the
 * worker. A page's thumbnail is only requested once its tile is near the
 * visible part of the panel, so opening a 150-page document does not queue 150
 * worker renders and image decodes before the first page can be read.
 */

import { memo, useCallback, useEffect, useRef, useState } from "react";

import type { PdfDocument } from "../../pdf/engine/pdf-engine-adapter.ts";
import type { PdfPageInfo } from "../../pdf/engine/types.ts";
import { useStore } from "../../lib/store.ts";

interface ThumbnailProps {
  document: PdfDocument;
  page: PdfPageInfo;
  /** Changes whenever the page's content, annotations or form values change. */
  revision: number;
  active: boolean;
  selected: boolean;
  over: boolean;
  draggable: boolean;
  onActivate: (index: number) => void;
  onDragStart: (index: number) => void;
  onDragOver: (index: number) => void;
  onDragLeave: () => void;
  onDrop: (index: number) => void;
}

function ThumbnailImpl({
  document: pdfDocument,
  page,
  revision,
  active,
  selected,
  over,
  draggable,
  onActivate,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
}: ThumbnailProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [nearby, setNearby] = useState(() => typeof IntersectionObserver === "undefined");
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Only a tile close to the visible part of its scroll container asks the
  // engine to draw it.
  useEffect(() => {
    if (nearby) return;
    const node = buttonRef.current;
    if (node === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearby(true);
          observer.disconnect();
        }
      },
      { rootMargin: "240px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [nearby]);

  useEffect(() => {
    if (!nearby) return;
    let cancelled = false;
    let revoke: (() => void) | null = null;
    queueMicrotask(() => {
      if (cancelled) return;
      setError(null);
      setUrl(null);
    });
    void (async () => {
      try {
        const handle = await pdfDocument.page(page.ref).render.image({
          viewport: { kind: "thumbnail" },
          format: "webp",
          quality: 0.7,
          rotation: page.rotation as 0 | 90 | 180 | 270,
        });
        if (cancelled) {
          const released = await handle.objectUrl();
          released.revoke();
          return;
        }
        const result = await handle.objectUrl();
        if (cancelled) {
          result.revoke();
          return;
        }
        revoke = () => result.revoke();
        setUrl(result.url);
      } catch {
        if (!cancelled) setError("Preview unavailable");
      }
    })();
    return () => {
      cancelled = true;
      revoke?.();
    };
  }, [pdfDocument, page.ref, page.rotation, revision, nearby]);

  return (
    <div
      className={`thumb-strip__item${over ? " is-over" : ""}`}
      onDragOver={(event) => {
        if (!draggable) return;
        event.preventDefault();
        onDragOver(page.index);
      }}
      onDragLeave={onDragLeave}
      onDrop={() => onDrop(page.index)}
    >
      <button
        ref={buttonRef}
        type="button"
        className={`thumb${active ? " is-active" : ""}${selected ? " is-selected" : ""}`}
        onClick={() => onActivate(page.index)}
        draggable={draggable}
        onDragStart={() => onDragStart(page.index)}
        title={page.label ?? `Page ${page.index + 1}`}
      >
        <span className="thumb__frame">
          {!nearby ? (
            <span className="thumb__skeleton" />
          ) : error !== null ? (
            <span className="thumb__error">{error}</span>
          ) : url === null ? (
            <span className="thumb__skeleton" />
          ) : (
            <img src={url} alt="" draggable={false} decoding="async" />
          )}
        </span>
        <span className="thumb__label">{page.label ?? page.index + 1}</span>
        {page.rotation !== 0 ? <span className="thumb__rotation">{page.rotation}°</span> : null}
      </button>
    </div>
  );
}

const Thumbnail = memo(ThumbnailImpl);

export interface ThumbnailStripProps {
  session: import("../documents/session.ts").DocumentSession;
  onOpenPage: (index: number) => void;
  /** Selection mode for the page organizer. */
  selectionMode?: boolean;
  selected?: Set<number>;
  onToggleSelect?: (index: number) => void;
  draggable?: boolean;
  onReorder?: (from: number, to: number) => void;
}

export function ThumbnailStrip({
  session,
  onOpenPage,
  selectionMode = false,
  selected,
  onToggleSelect,
  draggable = false,
  onReorder,
}: ThumbnailStripProps) {
  const pages = useStore(session.store, (value) => value.pages);
  const pageRevisions = useStore(session.store, (value) => value.pageRevisions);
  const currentPage = useStore(session.store, (value) => value.currentPage);
  const dragIndexRef = useRef<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  // Item callbacks are stable, so scrolling the document only rerenders the
  // two thumbnails whose active highlight changed, not every page in the panel.
  const behaviorRef = useRef({
    selectionMode,
    selected,
    onToggleSelect,
    onOpenPage,
    draggable,
    onReorder,
  });
  useEffect(() => {
    behaviorRef.current = {
      selectionMode,
      selected,
      onToggleSelect,
      onOpenPage,
      draggable,
      onReorder,
    };
  });

  const activate = useCallback((index: number) => {
    const current = behaviorRef.current;
    if (current.selectionMode && current.onToggleSelect !== undefined) {
      current.onToggleSelect(index);
    } else {
      current.onOpenPage(index);
    }
  }, []);

  const beginDrag = useCallback((index: number) => {
    if (!behaviorRef.current.draggable) return;
    dragIndexRef.current = index;
  }, []);

  const dragOver = useCallback((index: number) => {
    setOverIndex((current) => (current === index ? current : index));
  }, []);

  const dragLeave = useCallback(() => {
    setOverIndex((current) => (current === null ? current : null));
  }, []);

  const drop = useCallback((index: number) => {
    const current = behaviorRef.current;
    const from = dragIndexRef.current;
    dragIndexRef.current = null;
    setOverIndex(null);
    if (current.draggable && from !== null && from !== index) {
      current.onReorder?.(from, index);
    }
  }, []);

  if (pages.length === 0) {
    return <p className="panel__empty">No pages to show.</p>;
  }

  return (
    <div className="thumb-strip">
      {pages.map((page) => (
        <Thumbnail
          key={page.index}
          document={session.document}
          page={page}
          revision={pageRevisions[page.index] ?? 0}
          active={page.index === currentPage}
          selected={selected?.has(page.index) ?? false}
          over={overIndex === page.index}
          draggable={draggable}
          onActivate={activate}
          onDragStart={beginDrag}
          onDragOver={dragOver}
          onDragLeave={dragLeave}
          onDrop={drop}
        />
      ))}
    </div>
  );
}
