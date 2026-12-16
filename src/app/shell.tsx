/**
 * The application shell: top bar, side panel, stage, mobile toolbar.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { pickImageFile } from "../lib/download.ts";
import { useKeyboardShortcuts, useMediaQuery } from "../lib/hooks.ts";
import { useStore } from "../lib/store.ts";
import type { DocumentSession } from "../features/documents/session.ts";
import type { PanelId } from "../features/documents/workspace.ts";
import { ICONS } from "../components/ui/icons.tsx";
import { DocumentTabs } from "../features/documents/document-tabs.tsx";
import type { Workspace } from "../features/documents/workspace.ts";
import { scaleToPercent } from "../features/viewer/zoom.ts";
import { Button, IconButton } from "../components/ui/controls.tsx";
import { PdfError } from "../pdf/engine/errors.ts";
import { PdfStage } from "../features/viewer/pdf-stage.tsx";
import { Toolbar } from "../features/annotations/toolbar.tsx";
import { Navigation } from "../features/viewer/navigation.tsx";
import {
  DocumentOverlays,
  PanelBody,
  SaveDestinations,
  UndoRedo,
  useLibraryWhenIdle,
  useDocumentOpening,
} from "./parts.tsx";
import { MobileShell } from "./mobile-shell.tsx";

export interface ShellProps {
  workspace: Workspace;
}

export function Shell({ workspace }: ShellProps) {
  const state = useStore(workspace.store, (value) => value);
  // A phone gets its own layout: the desktop workspace is a fixed arrangement of
  // side panel + stage + tool column, which a thumb cannot reach across. The
  // mobile layout is a separate shell over the same session and mechanics.
  //
  // The width decides it. Touch alone does not: a laptop with a touchscreen,
  // used with a mouse and a keyboard on a large screen, is a desktop, and it
  // keeps the desktop layout; a touch device only gets the phone layout when its
  // screen is phone- or tablet-sized.
  const mobileLayout = useMediaQuery(
    "(max-width: 900px), (pointer: coarse) and (max-width: 1200px)",
  );
  const [infoOpen, setInfoOpen] = useState(false);

  const activeSession = useStore(workspace.store, (value) =>
    value.activeId === null
      ? null
      : (value.sessions.find((item) => item.store.get().id === value.activeId) ?? null),
  );
  const documentState = activeSession?.store.get().id === state.activeId ? activeSession : null;

  // Theme is applied on the document element so the whole page follows it.
  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
  }, [state.theme]);

  // Ask the browser to confirm before a reload or page leave discards edits.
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

  // Opening, the in-app library and drag-and-drop: one hook, so the mobile
  // layout reuses exactly the same mechanics.
  const opening = useDocumentOpening(workspace);
  const libraryDocs = useLibraryWhenIdle(opening, documentState === null);
  const openFromLibrary = opening.openFromLibrary;
  const removeFromLibrary = opening.removeFromLibrary;
  const openSample = opening.openSample;
  const pickDocuments = opening.pick;
  const dropActive = opening.dropActive;
  const savedAgo = opening.savedAgo;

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
            // Escape dismisses transient state first: search highlights, then
            // the selected annotation.
            if (active.store.get().search.matches.length > 0) {
              event.preventDefault();
              active.clearSearch();
              return;
            }
            active.selectAnnotation(null);
            return;
          }
          if (event.key === "Delete" || event.key === "Backspace") {
            const selected = active.store.get().selectedAnnotation;
            if (selected !== null) {
              event.preventDefault();
              const annotations = active.store.get().annotations ?? [];
              const annotation = annotations.find((item) => item.ref === selected);
              const pageRef = annotation?.page;
              const page =
                pageRef === undefined
                  ? undefined
                  : active.store.get().pages.find((item) => item.ref === pageRef);
              if (annotation !== undefined && page !== undefined) {
                void active.deleteAnnotation(page.ref, annotation.ref);
              }
            }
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
          // Ctrl+S saves inside the app: the file on disk is never touched by
          // the keyboard shortcut. Writing over the original is an explicit
          // choice in the save menu.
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
        const page = active.store.get().pages[active.store.get().currentPage];
        if (page === undefined) return;
        await active.createAnnotation(page.ref, {
          subtype: "stamp",
          rect: { x: 72, y: 300, width: signature ? 180 : 220, height: signature ? 60 : 160 },
          contents: signature ? "Visual signature" : "Image",
          opacity: active.store.get().toolStyle.opacity,
          resources: { image: { kind: "bytes", bytes } },
        } as never);
      } catch (error) {
        workspace.setNotice({
          text: error instanceof PdfError ? error.message : "That image could not be placed.",
          tone: "danger",
        });
      }
    },
    [workspace],
  );

  // Keep the active tool honest: image placement is an action, not a mode.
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

  if (mobileLayout) {
    return (
      <MobileShell
        workspace={workspace}
        opening={opening}
        libraryDocs={libraryDocs}
        openFromLibrary={openFromLibrary}
        removeFromLibrary={removeFromLibrary}
        openSample={openSample}
      />
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar__left">
          <span className="brand">PDF&nbsp;Editor</span>
          <DocumentTabs workspace={workspace} />
        </div>
        <div className="topbar__right">
          {activeSession !== null ? <DocumentStatus session={activeSession} /> : null}
          <button
            type="button"
            className="btn btn--ghost"
            onClick={pickDocuments}
            aria-label="Open PDF"
            title="Open PDF (Ctrl + O)"
          >
            <ICONS.open size={16} />
          </button>
          {opening.fileInput}
          <IconButton
            icon="keyboard"
            label="Keyboard shortcuts"
            size={16}
            onClick={() => workspace.toggleShortcuts(true)}
          />
          <IconButton
            icon="info"
            label="Document information"
            size={16}
            onClick={() => setInfoOpen(true)}
          />
        </div>
      </header>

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

      <div className="workspace">
        {documentState === null ? (
          <div className="empty-state">
            <h1>Open a PDF to start editing</h1>
            <p>
              Everything runs in this browser: your file is never uploaded, and nothing is sent to a
              server. Drop a PDF here, or use Open.
            </p>
            <div className="empty-state__actions">
              <Button variant="primary" icon="open" onClick={() => pickDocuments()}>
                Open PDF
              </Button>
              <Button icon="info" onClick={() => void openSample()}>
                Try a sample document
              </Button>
            </div>
            <p className="empty-state__hint">
              Editing, redaction and saving all operate on the PDF itself, and every save is
              reopened and verified before the app says it worked. Saving in this browser keeps the
              document on this device; exporting downloads a copy.
            </p>
            {libraryDocs.length > 0 ? (
              <section className="recent" aria-label="Saved in this browser">
                <h2>Saved in this browser</h2>
                <p className="recent__hint">
                  These documents live in this browser on this device. Deleting one here never
                  touches any file you downloaded or opened from disk.
                </p>
                <ul className="recent__list">
                  {libraryDocs.map((entry) => (
                    <li key={entry.id} className="recent__item">
                      <button
                        type="button"
                        className="recent__open"
                        onClick={() => void openFromLibrary(entry.id)}
                      >
                        <span className="recent__name">{entry.fileName}</span>
                        <span className="recent__time">Saved {savedAgo(entry.savedAt)}</span>
                      </button>
                      <IconButton
                        icon="trash"
                        label={`Delete ${entry.fileName} from this browser`}
                        size={15}
                        onClick={() => void removeFromLibrary(entry.id)}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : activeSession !== null ? (
          <DocumentWorkspace session={activeSession} workspace={workspace} />
        ) : null}
      </div>

      <DocumentOverlays
        workspace={workspace}
        session={activeSession}
        showInfo={infoOpen}
        onCloseInfo={() => setInfoOpen(false)}
      />

      {dropActive ? (
        <div className="drop-veil" aria-hidden="true">
          <p>Drop to open</p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The editor for one document.
 *
 * Unwraps the session's own store, so a page render, a pointer move or a dirty
 * flag re-renders this subtree only — never the whole application.
 */
/**
 * The document's own state in the top bar: dirty flag, undo/redo and save.
 * A separate component so a save progress tick does not rerender the stage.
 */
function DocumentStatus({ session }: { session: DocumentSession }) {
  const state = useStore(session.store, (value) => value);
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const lastSave = state.save.lastTargetLabel;

  // Dismiss the save menu on an outside click, like the other popovers.
  const menuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!saveMenuOpen) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target) === true) return;
      setSaveMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [saveMenuOpen]);

  return (
    <>
      <span
        className={`dirty-flag${state.dirty ? " is-dirty" : ""}`}
        role="status"
        aria-live="polite"
        title={lastSave ?? undefined}
      >
        {state.dirty ? "Unsaved changes" : "All changes saved"}
      </span>
      <UndoRedo session={session} />
      <div className="save-menu" ref={menuRef}>
        <Button
          variant="primary"
          size="small"
          icon="save"
          loading={state.save.saving}
          onClick={() => void session.saveToLibrary()}
          title="Save in this browser (Ctrl+S). The file on disk is not modified."
        >
          Save
        </Button>
        <button
          type="button"
          className="save-menu__trigger"
          aria-label="Save options"
          aria-haspopup="menu"
          aria-expanded={saveMenuOpen}
          onClick={() => setSaveMenuOpen((open) => !open)}
        >
          <ICONS.chevron size={14} />
        </button>
        {saveMenuOpen ? (
          <div className="save-menu__popover" role="menu" aria-label="Save options">
            <SaveDestinations session={session} onDone={() => setSaveMenuOpen(false)} />
          </div>
        ) : null}
      </div>
    </>
  );
}

/** An icon with no accessible name of its own: the tab's text is the name. */
function PanelIcon({ icon, active }: { icon: keyof typeof ICONS; active: boolean }) {
  const Icon = ICONS[icon];
  return (
    <span className={active ? "panel__icon is-active" : "panel__icon"} aria-hidden="true">
      <Icon size={16} />
    </span>
  );
}

function DocumentWorkspace({
  session,
  workspace,
}: {
  session: DocumentSession;
  workspace: Workspace;
}) {
  const state = useStore(session.store, (value) => value);
  const workspaceState = useStore(workspace.store, (value) => value);
  const openPanel = workspaceState.openPanel;

  // Search highlights are transient: clicking anywhere outside the search
  // panel dismisses them, and so does closing the panel.
  const hasMatches = state.search.matches.length > 0;
  useEffect(() => {
    if (!hasMatches) return;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Element && target.closest(".search") !== null) return;
      session.clearSearch();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [hasMatches, session]);

  useEffect(() => {
    if (openPanel === "search") return;
    if (session.store.get().search.matches.length > 0) session.clearSearch();
  }, [openPanel, session]);

  // Switching away from this document unmounts its stage, and with it any
  // in-place editor. The line open in that editor is written back rather than
  // dropped: its original glyphs were removed the moment it was opened.
  useEffect(() => {
    return () => {
      void session.commitLineEdit();
    };
  }, [session]);

  const panels: Array<{
    id: PanelId;
    label: string;
    icon: keyof typeof ICONS;
  }> = [
    { id: "pages", label: "Pages", icon: "pages" },
    { id: "organize", label: "Organize", icon: "organize" },
    { id: "annotations", label: "Annotations", icon: "annotate" },
    { id: "forms", label: "Forms", icon: "form" },
    { id: "search", label: "Search", icon: "search" },
    { id: "redaction", label: "Redact", icon: "redact" },
  ];

  return (
    <>
      <aside className={`panel${workspaceState.panelsOpen ? "" : " is-collapsed"}`}>
        <nav className="panel__menu" aria-label="Panels">
          {panels.map((panel) => (
            <button
              key={panel.id}
              type="button"
              className={`panel__item${openPanel === panel.id ? " is-active" : ""}`}
              aria-pressed={openPanel === panel.id}
              onClick={() => workspace.openPanel(panel.id)}
            >
              <PanelIcon icon={panel.icon} active={openPanel === panel.id} />
              <span>{panel.label}</span>
            </button>
          ))}
        </nav>
        <div className="panel__body">
          {openPanel !== null ? (
            <PanelBody
              section={openPanel}
              session={session}
              goToPage={(index) => session.setCurrentPage(index)}
            />
          ) : null}
        </div>
      </aside>

      <main className="stage-host">
        <PdfStage session={session} />
      </main>

      <footer className="contextbar">
        <Toolbar session={session} />
        <div className="contextbar__nav">
          <Navigation session={session} />
          <span className="contextbar__zoom">{scaleToPercent(state.scale)} %</span>
        </div>
      </footer>
    </>
  );
}
