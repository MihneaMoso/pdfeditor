/**
 * The page organizer.
 *
 * Every action here goes through the engine's page operations, so it changes
 * the PDF's structure rather than the order of the thumbnails on screen.
 */

import { useCallback, useState } from "react";

import { useStore } from "../../lib/store.ts";
import type { DocumentSession } from "../documents/session.ts";
import { ThumbnailStrip } from "../viewer/thumbnails.tsx";
import { Button, IconButton } from "../../components/ui/controls.tsx";
import { pickPdfFiles } from "../../lib/download.ts";

export interface PageOrganizerProps {
  session: DocumentSession;
  onGoToPage: (index: number) => void;
  compact?: boolean;
}

export function PageOrganizer({ session, onGoToPage, compact = false }: PageOrganizerProps) {
  const state = useStore(session.store, (value) => value);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const pages = state.pages;

  const toggle = useCallback((index: number) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, []);

  const targetRefs = useCallback((): readonly never[] => {
    const indexes = [...selected].sort((a, b) => a - b);
    if (indexes.length === 0 && pages.length > 0) indexes.push(state.currentPage);
    return indexes.map((index) => pages[index]?.ref ?? []).map((value) => value as never);
  }, [pages, selected, state.currentPage]);

  const rotate = (delta: number): void => {
    const indexes = [...selected].sort((a, b) => a - b);
    if (indexes.length === 0 && pages.length > 0) indexes.push(state.currentPage);
    void (async () => {
      for (const index of indexes) {
        const page = pages[index];
        if (page === undefined) continue;
        const rotation = (((page.rotation + delta) % 360) + 360) % 360;
        await session.rotatePages([page.ref], rotation);
      }
    })();
  };

  const insertAnother = async (): Promise<void> => {
    const files = await pickPdfFiles(false);
    const file = files[0];
    if (file === undefined) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    await session.insertFromBytes(bytes, file.name);
  };

  return (
    <div className="organizer">
      <div className="organizer__bar">
        <span className="organizer__count">
          {selected.size === 0
            ? `Page ${state.currentPage + 1} of ${pages.length}`
            : `${selected.size} of ${pages.length} selected`}
        </span>
        <div className="organizer__actions">
          <IconButton icon="rotate" label="Rotate left" size={16} onClick={() => rotate(-90)} />
          <IconButton icon="rotate" label="Rotate right" size={16} onClick={() => rotate(90)} />
          <IconButton
            icon="copy"
            label="Duplicate pages"
            size={16}
            onClick={() => {
              void session.duplicatePages(targetRefs());
            }}
          />
          <IconButton
            icon="trash"
            label="Delete pages"
            size={16}
            onClick={() => {
              if (pages.length <= 1) return;
              void session.deletePages(targetRefs());
              setSelected(new Set());
            }}
          />
        </div>
      </div>

      <div className="organizer__hint">
        Drag a thumbnail to move it. Click to select for the actions above.
      </div>

      <ThumbnailStrip
        session={session}
        onOpenPage={onGoToPage}
        selectionMode
        selected={selected}
        onToggleSelect={toggle}
        draggable
        onReorder={(from, to) => {
          const page = pages[from];
          const target = pages[to];
          if (page === undefined || target === undefined) return;
          const before = from < to ? pages[to + 1] : undefined;
          const position = before === undefined ? "end" : { before: before.ref };
          void session.reorderPages([page.ref], position);
        }}
      />

      {compact ? null : (
        <div className="organizer__footer">
          <Button
            size="small"
            icon="plus"
            onClick={() => void session.insertBlankPage({ width: 612, height: 792 })}
          >
            Blank page
          </Button>
          <Button size="small" icon="open" onClick={() => void insertAnother()}>
            Insert PDF
          </Button>
          <Button
            size="small"
            icon="file"
            onClick={() => {
              const refs = targetRefs();
              if (refs.length > 0) void session.extractPages(refs);
            }}
          >
            Extract
          </Button>
        </div>
      )}
      {state.busy !== null ? <p className="organizer__busy">{state.busy}…</p> : null}
    </div>
  );
}
