/**
 * Page thumbnails.
 *
 * Rendered from the engine's dedicated thumbnail viewport, which is cheap by
 * construction: one image per page, 512 px on the long side, drawn in the
 * worker.
 */

import { memo, useEffect, useState } from "react";

import type { PdfDocument } from "../../pdf/engine/pdf-engine-adapter.ts";
import type { PdfPageInfo } from "../../pdf/engine/types.ts";
import { useStore } from "../../lib/store.ts";

interface ThumbnailProps {
  document: PdfDocument;
  page: PdfPageInfo;
  active: boolean;
  selected: boolean;
  onClick(): void;
  draggable?: boolean;
  onDragStart?: () => void;
  onDragOver?: (event: React.DragEvent) => void;
  onDrop?: () => void;
}

function ThumbnailImpl({
  document: pdfDocument,
  page,
  active,
  selected,
  onClick,
  draggable,
  onDragStart,
  onDragOver,
  onDrop,
}: ThumbnailProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let revoke: (() => void) | null = null;
    void (async () => {
      try {
        const handle = await pdfDocument.page(page.ref).render.image({
          viewport: { kind: "thumbnail" },
          format: "webp",
          quality: 0.7,
          rotation: page.rotation as 0 | 90 | 180 | 270,
        });
        if (cancelled) {
          const { revoke: r } = await handle.objectUrl();
          r();
          return;
        }
        const result = await handle.objectUrl();
        revoke = result.revoke;
        setUrl(result.url);
      } catch {
        if (!cancelled) setError("Preview unavailable");
      }
    })();
    return () => {
      cancelled = true;
      revoke?.();
    };
  }, [pdfDocument, page.ref, page.rotation]);

  return (
    <button
      type="button"
      className={`thumb${active ? " is-active" : ""}${selected ? " is-selected" : ""}`}
      onClick={onClick}
      draggable={draggable === true}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      title={page.label ?? `Page ${page.index + 1}`}
    >
      <span className="thumb__frame">
        {error !== null ? (
          <span className="thumb__error">{error}</span>
        ) : url === null ? (
          <span className="thumb__skeleton" />
        ) : (
          <img src={url} alt="" draggable={false} />
        )}
      </span>
      <span className="thumb__label">{page.label ?? page.index + 1}</span>
      {page.rotation !== 0 ? <span className="thumb__rotation">{page.rotation}°</span> : null}
    </button>
  );
}

const Thumbnail = memo(ThumbnailImpl);

export interface ThumbnailStripProps {
  session: import("../documents/session.ts").DocumentSession;
  onOpenPage(index: number): void;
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
  const state = useStore(session.store, (value) => value);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  if (state.pages.length === 0) {
    return <p className="panel__empty">No pages to show.</p>;
  }

  return (
    <div className="thumb-strip">
      {state.pages.map((page) => (
        <div
          key={page.index}
          className={`thumb-strip__item${overIndex === page.index ? " is-over" : ""}`}
          onDragOver={(event) => {
            if (!draggable) return;
            event.preventDefault();
            setOverIndex(page.index);
          }}
          onDragLeave={() => setOverIndex(null)}
          onDrop={() => {
            setOverIndex(null);
            if (dragIndex !== null && dragIndex !== page.index) onReorder?.(dragIndex, page.index);
            setDragIndex(null);
          }}
        >
          <Thumbnail
            document={session.document}
            page={page}
            active={page.index === state.currentPage}
            selected={selected?.has(page.index) ?? false}
            draggable={draggable}
            onDragStart={() => setDragIndex(page.index)}
            onClick={() => {
              if (selectionMode && onToggleSelect !== undefined) onToggleSelect(page.index);
              else onOpenPage(page.index);
            }}
          />
        </div>
      ))}
    </div>
  );
}
