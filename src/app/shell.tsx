/**
 * Application root component: workspace routing between the home screen and
 * the editor, global shortcuts, file opening and the shared overlays.
 */

import { useCallback, useEffect, useState } from "react";

import { pickImageFile } from "../lib/download.ts";
import { useKeyboardShortcuts, useMediaQuery } from "../lib/hooks.ts";
import { useStore } from "../lib/store.ts";
import type { Workspace } from "../features/documents/workspace.ts";
import { IconButton } from "../components/ui/controls.tsx";
import { PdfError } from "../pdf/engine/errors.ts";
import { DocumentOverlays } from "./parts.tsx";
import { useDocumentOpening, useLibraryWhenIdle } from "./document-opening.tsx";
import { Editor } from "./editor.tsx";
import { HomeScreen } from "./home-screen.tsx";

export interface ShellProps {
  workspace: Workspace;
}

/** Read a raster image's natural size in the browser. */
async function imageDimensions(bytes: Uint8Array): Promise<{ width: number; height: number }> {
  const blob = new Blob([bytes.slice()], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      // A browser that cannot decode still reports dimensions once loaded.
    }
    return {
      width: image.naturalWidth > 0 ? image.naturalWidth : 220,
      height: image.naturalHeight > 0 ? image.naturalHeight : 160,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function Shell({ workspace }: ShellProps) {
  const state = useStore(workspace.store, (value) => value);
  const mobileLayout = useMediaQuery(
    "(max-width: 900px), (pointer: coarse) and (max-width: 1200px)",
  );
  const [infoOpen, setInfoOpen] = useState(false);

  const activeSession = useStore(workspace.store, (value) =>
    value.activeId === null
      ? null
      : (value.sessions.find((item) => item.store.get().id === value.activeId) ?? null),
  );

  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
  }, [state.theme]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      const dirty = workspace.store.get().sessions.some((session) => {
        const value = session.store.get();
        return value.dirty && value.status !== "closed";
      });
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [workspace]);

  const opening = useDocumentOpening(workspace);
  const libraryDocs = useLibraryWhenIdle(opening, activeSession === null);
  const openFromLibrary = opening.openFromLibrary;
  const removeFromLibrary = opening.removeFromLibrary;
  const openSample = opening.openSample;
  const pickDocuments = opening.pick;

  // Shortcuts.
  useKeyboardShortcuts(
    useCallback(
      (event: KeyboardEvent) => {
        const active = workspace.active();
        if (active === null) return;
        const withoutModifier = !event.metaKey && !event.ctrlKey && !event.altKey;
        const withModifier = event.metaKey || event.ctrlKey;

        if (withoutModifier) {
          const map: Record<string, () => void> = {
            v: () => active.setTool("select"),
            h: () => active.setTool("pan"),
            e: () => active.setTool("textedit"),
            t: () => active.setTool("freetext"),
            r: () => active.setTool("square"),
            o: () => active.setTool("circle"),
            l: () => active.setTool("line"),
            p: () => active.setTool("ink"),
            i: () => active.setTool("stamp"),
            g: () => active.setTool("signature"),
            x: () => active.setTool("redact"),
            "1": () => active.setTool("highlight"),
            "2": () => active.setTool("underline"),
            "3": () => active.setTool("strikeout"),
            "?": () => workspace.toggleShortcuts(true),
          };
          const action = map[event.key.toLowerCase()];
          if (action !== undefined) {
            event.preventDefault();
            action();
            return;
          }
          if (event.key === "PageDown" || event.key === "ArrowDown") {
            event.preventDefault();
            active.setCurrentPage(active.store.get().currentPage + 1);
            return;
          }
          if (event.key === "PageUp" || event.key === "ArrowUp") {
            event.preventDefault();
            active.setCurrentPage(active.store.get().currentPage - 1);
            return;
          }
          if (event.key === "Home") {
            event.preventDefault();
            active.setCurrentPage(0);
            return;
          }
          if (event.key === "End") {
            event.preventDefault();
            active.setCurrentPage(active.store.get().pages.length - 1);
            return;
          }
          if (event.key === "+" || event.key === "=") {
            event.preventDefault();
            active.zoomBy(1);
            return;
          }
          if (event.key === "-") {
            event.preventDefault();
            active.zoomBy(-1);
            return;
          }
          if (event.key === "0") {
            event.preventDefault();
            active.setZoomMode("actual");
            return;
          }
          if (event.key === "Escape") {
            const current = active.store.get();
            if (current.search.matches.length > 0) {
              event.preventDefault();
              active.clearSearch();
              return;
            }
            if (current.selectedAnnotation !== null) {
              event.preventDefault();
              active.selectAnnotation(null);
              return;
            }
            return;
          }
          if (event.key === "Delete" || event.key === "Backspace") {
            const current = active.store.get();
            const selected = current.selectedAnnotation;
            if (selected === null) return;
            const annotations = current.annotations ?? [];
            const key = JSON.stringify(selected);
            const annotation = annotations.find((item) => JSON.stringify(item.ref) === key);
            if (annotation === undefined) return;
            if (annotation.subtype === "redact") return;
            event.preventDefault();
            void active.deleteAnnotation(annotation.page, annotation.ref);
          }
          return;
        }

        if (withModifier && event.key.toLowerCase() === "z" && !event.shiftKey) {
          event.preventDefault();
          void active.undo();
          return;
        }
        if (
          withModifier &&
          (event.key.toLowerCase() === "y" || (event.key.toLowerCase() === "z" && event.shiftKey))
        ) {
          event.preventDefault();
          void active.redo();
          return;
        }
        if (withModifier && event.key.toLowerCase() === "s") {
          event.preventDefault();
          void active.saveToLibrary();
          return;
        }
        if (withModifier && event.key.toLowerCase() === "o") {
          event.preventDefault();
          void pickDocuments();
          return;
        }
        if (withModifier && event.key.toLowerCase() === "f") {
          event.preventDefault();
          workspace.openPanel("search");
          return;
        }
      },
      [workspace, pickDocuments],
    ),
  );

  const placeImage = useCallback(
    async (signature: boolean) => {
      const active = workspace.active();
      if (active === null) return;
      try {
        const file = await pickImageFile();
        if (file === null) return;
        const bytes = new Uint8Array(await file.arrayBuffer());
        const current = active.store.get();
        const page = current.pages[current.currentPage];
        if (page === undefined) return;
        const size = await imageDimensions(bytes);
        const maxWidth = Math.min(page.size.width * 0.45, 280);
        const maxHeight = page.size.height * 0.45;
        const ratio = Math.min(maxWidth / size.width, maxHeight / size.height);
        const width = Math.max(24, size.width * ratio);
        const height = Math.max(24, size.height * ratio);
        const x = Math.max(12, (page.size.width - width) / 2 + page.size.width * 0.05);
        const y = Math.max(12, Math.min(page.size.height - height - 12, page.size.height * 0.32));
        await active.createAnnotation(
          page.ref,
          {
            subtype: "stamp",
            box: { x, y, width, height },
            contents: signature ? "Visual signature" : file.name,
            opacity: current.toolStyle.opacity,
            fit: "contain",
          } as never,
          { resources: { appearance: bytes } },
        );
      } catch (error) {
        workspace.setNotice({
          text: error instanceof PdfError ? error.message : "That image could not be placed.",
          tone: "danger",
        });
      }
    },
    [workspace],
  );

  // Image and signature are actions, not modes: pick the file, place it on
  // the current page, then return to Select so the placed image can be moved.
  useEffect(() => {
    if (activeSession === null) return;
    const tool = activeSession.store.get().activeTool;
    if (tool === "stamp" || tool === "signature") {
      const id = window.setTimeout(() => {
        void placeImage(tool === "signature");
        activeSession.setTool("select");
      }, 0);
      return () => window.clearTimeout(id);
    }
  }, [activeSession, placeImage]);

  return (
    <>
      {activeSession === null ? (
        <HomeScreen
          workspace={workspace}
          opening={opening}
          libraryDocs={libraryDocs}
          openFromLibrary={openFromLibrary}
          removeFromLibrary={removeFromLibrary}
          openSample={openSample}
          savedAgo={opening.savedAgo}
          mobile={mobileLayout}
        />
      ) : (
        <Editor
          workspace={workspace}
          session={activeSession}
          opening={opening}
          mobile={mobileLayout}
          infoOpen={infoOpen}
          onOpenInfo={() => setInfoOpen((open) => !open)}
        />
      )}

      {state.notice !== null ? (
        <div className={`notice notice--${state.notice.tone}`} role="status">
          <span>{state.notice.text}</span>
          <IconButton
            icon="close"
            label="Dismiss"
            size={14}
            onClick={() => workspace.setNotice(null)}
          />
        </div>
      ) : null}

      <DocumentOverlays
        workspace={workspace}
        session={activeSession}
        showInfo={infoOpen}
        onCloseInfo={() => setInfoOpen(false)}
        layout={mobileLayout ? "sheet" : "dialog"}
      />

      {opening.dropActive ? (
        <div className="drop-veil" aria-hidden="true">
          <p>Drop to open</p>
        </div>
      ) : null}
    </>
  );
}
