/**
 * The application shell: top bar, side panel, stage, mobile toolbar.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { pickImageFile } from "../lib/download.ts";
import { useKeyboardShortcuts, useMediaQuery } from "../lib/hooks.ts";
import { useStore } from "../lib/store.ts";
import { PdfStage } from "../features/viewer/pdf-stage.tsx";
import type { DocumentSession } from "../features/documents/session.ts";
import type { PanelId } from "../features/documents/workspace.ts";
import { ICONS } from "../components/ui/icons.tsx";
import { Navigation } from "../features/viewer/navigation.tsx";
import { Toolbar } from "../features/annotations/toolbar.tsx";
import { AnnotationPanel } from "../features/annotations/annotation-panel.tsx";
import { DocumentTabs } from "../features/documents/document-tabs.tsx";
import { openBytes, openFile } from "../features/documents/file-open.ts";
import { filesFromDrop } from "../features/documents/file-open.ts";
import type { Workspace } from "../features/documents/workspace.ts";
import { ThumbnailStrip } from "../features/viewer/thumbnails.tsx";
import { PageOrganizer } from "../features/page-organizer/page-organizer.tsx";
import { FormsPanel } from "../features/forms/forms-panel.tsx";
import { SearchPanel } from "../features/search/search-panel.tsx";
import { RedactionPanel } from "../features/redaction/redaction-panel.tsx";
import { DocumentInfoDialog } from "../features/documents/document-info-dialog.tsx";
import { ShortcutsDialog } from "../features/settings/shortcuts-dialog.tsx";
import { scaleToPercent } from "../features/viewer/zoom.ts";
import { Button, IconButton } from "../components/ui/controls.tsx";
import { Dialog } from "../components/ui/dialog.tsx";
import { PdfError } from "../pdf/engine/errors.ts";
import { SAMPLE_NAME, sampleDocumentBytes } from "../features/documents/sample.ts";
import {
  deleteFromLibrary,
  listLibrary,
  readFromLibrary,
  savedAgo,
  type LibraryEntryInfo,
} from "../features/documents/library.ts";
import { canOpenWithHandle, pickPdfWithHandle } from "../features/documents/disk-file.ts";
import type { DiskHandle } from "../features/documents/disk-file.ts";

export interface ShellProps {
  workspace: Workspace;
}

export function Shell({ workspace }: ShellProps) {
  const state = useStore(workspace.store, (value) => value);
  const touchLayout = useMediaQuery("(hover: none), (max-width: 820px)");
  const [dropActive, setDropActive] = useState(false);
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

  const openDocuments = useCallback(
    async (items: { file: File; diskHandle?: DiskHandle | null }[]) => {
      for (const item of items) {
        workspace.store.set({ opening: { fileName: item.file.name } });
        try {
          const { session: opened } = await openFile(item.file, {
            diskHandle: item.diskHandle ?? null,
          });
          workspace.add(opened);
          await opened.open();
        } catch (error) {
          workspace.setError({ message: (error as Error).message, code: null });
        } finally {
          workspace.store.set({ opening: null });
        }
      }
    },
    [workspace],
  );

  // One real file input drives both the Open button and automated tests.
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const openFiles = useCallback(
    async (files: File[] | FileList | null) => {
      if (files === null) return;
      const list = files instanceof FileList ? [...files] : files;
      if (list.length === 0) return;
      await openDocuments(list.map((file) => ({ file })));
    },
    [openDocuments],
  );

  /**
   * Open a document for editing. Where the browser supports it, the file is
   * picked through the File System Access API so the app can offer to save
   * back over the original later; elsewhere the plain file input is used.
   */
  const pickDocuments = useCallback(async () => {
    if (canOpenWithHandle()) {
      const picked = await pickPdfWithHandle();
      if (picked === null) {
        // Cancelled, or the picker is unusable: fall back to the file input.
        fileInputRef.current?.click();
        return;
      }
      await openDocuments([{ file: picked.file, diskHandle: picked.handle }]);
      return;
    }
    fileInputRef.current?.click();
  }, [openDocuments]);

  // ---- the in-app library ------------------------------------------------
  const [libraryDocs, setLibraryDocs] = useState<LibraryEntryInfo[]>([]);

  const refreshLibrary = useCallback(async () => {
    try {
      setLibraryDocs(await listLibrary());
    } catch {
      setLibraryDocs([]);
    }
  }, []);

  // The library changes whenever a document is saved or deleted; refresh it
  // when the open screen is showing, which is exactly when it is visible.
  useEffect(() => {
    if (documentState !== null) return;
    void refreshLibrary();
  }, [documentState, refreshLibrary]);

  const openFromLibrary = useCallback(
    async (id: string) => {
      const entry = await readFromLibrary(id);
      if (entry === null) {
        await refreshLibrary();
        return;
      }
      workspace.store.set({ opening: { fileName: entry.fileName } });
      try {
        const { session: opened } = await openBytes(entry.bytes, entry.fileName, { libraryId: id });
        workspace.add(opened);
        await opened.open();
      } catch (error) {
        workspace.setError({ message: (error as Error).message, code: null });
      } finally {
        workspace.store.set({ opening: null });
      }
    },
    [refreshLibrary, workspace],
  );

  const removeFromLibrary = useCallback(
    async (id: string) => {
      await deleteFromLibrary(id);
      await refreshLibrary();
    },
    [refreshLibrary],
  );

  // Drop target on the whole window.
  useEffect(() => {
    const onDragOver = (event: DragEvent): void => {
      if (event.dataTransfer === null) return;
      const hasPdf = [...(event.dataTransfer.types ?? [])].includes("Files");
      if (!hasPdf) return;
      event.preventDefault();
      setDropActive(true);
    };
    const onDragLeave = (): void => setDropActive(false);
    const onDrop = (event: DragEvent): void => {
      event.preventDefault();
      setDropActive(false);
      const files = filesFromDrop(event);
      if (files.length === 0) {
        workspace.setNotice({ text: "Drop a PDF file to open it.", tone: "info" });
        return;
      }
      void openDocuments(files.map((file) => ({ file })));
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [openDocuments, workspace]);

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

  return (
    <div className={`app${touchLayout ? " app--touch" : ""}`}>
      <header className="topbar">
        <div className="topbar__left">
          <span className="brand">PDF&nbsp;Editor</span>
          <DocumentTabs workspace={workspace} />
        </div>
        <div className="topbar__right">
          {activeSession !== null ? (
            <DocumentStatus session={activeSession} touchLayout={touchLayout} />
          ) : null}
          <button
            type="button"
            className="btn btn--ghost"
            onClick={pickDocuments}
            aria-label="Open PDF"
            title="Open PDF (Ctrl + O)"
          >
            <ICONS.open size={16} />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="visually-hidden"
            aria-label="Open a PDF document"
            data-e2e-open
            onChange={(event) => {
              void openFiles(event.target.files);
              event.target.value = "";
            }}
          />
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
              <Button
                icon="info"
                onClick={async () => {
                  // A first-run document, generated locally so the workspace is
                  // never empty and the user can try the tools straight away.
                  workspace.store.set({ opening: { fileName: "welcome.pdf" } });
                  try {
                    const { session: opened } = await openBytes(sampleDocumentBytes(), SAMPLE_NAME);
                    workspace.add(opened);
                    await opened.open();
                  } finally {
                    workspace.store.set({ opening: null });
                  }
                }}
              >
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
          <DocumentWorkspace
            session={activeSession}
            workspace={workspace}
            touchLayout={touchLayout}
          />
        ) : null}
      </div>

      {state.pendingClose !== null ? (
        <Dialog
          title="Close this document?"
          onClose={() => void workspace.resolveClose(false)}
          footer={
            <>
              <Button onClick={() => void workspace.resolveClose(false)}>Keep editing</Button>
              <Button
                variant="danger"
                data-autofocus
                onClick={() => void workspace.resolveClose(true)}
              >
                Discard changes and close
              </Button>
            </>
          }
        >
          <p>
            {state.pendingClose.fileName} has unsaved changes. Closing it discards them; use Save
            (in this browser) or Download a copy first if you want to keep them.
          </p>
        </Dialog>
      ) : null}

      {state.error !== null ? (
        <Dialog
          title="The document could not be opened"
          onClose={() => workspace.setError(null)}
          footer={
            <Button variant="primary" data-autofocus onClick={() => workspace.setError(null)}>
              Close
            </Button>
          }
        >
          <p>{state.error.message}</p>
        </Dialog>
      ) : null}

      {activeSession !== null && activeSession.store.get().password?.required === true ? (
        <PasswordDialog workspace={workspace} session={activeSession} />
      ) : null}

      {state.showShortcuts ? (
        <ShortcutsDialog onClose={() => workspace.toggleShortcuts(false)} />
      ) : null}

      {activeSession !== null && infoOpen ? (
        <DocumentInfoDialog session={activeSession} onClose={() => setInfoOpen(false)} />
      ) : null}

      {dropActive ? (
        <div className="drop-veil" aria-hidden="true">
          <p>Drop to open</p>
        </div>
      ) : null}

      {state.opening !== null ? (
        <div className="busy-veil" role="status">
          <p>Opening {state.opening.fileName}…</p>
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
function DocumentStatus({
  session,
  touchLayout,
}: {
  session: DocumentSession;
  touchLayout: boolean;
}) {
  const state = useStore(session.store, (value) => value);
  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const diskWritable = state.diskHandle !== null;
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
      <IconButton
        icon="undo"
        label="Undo"
        size={16}
        disabled={!state.canUndo}
        onClick={() => void session.undo()}
      />
      <IconButton
        icon="redo"
        label="Redo"
        size={16}
        disabled={!state.canRedo}
        onClick={() => void session.redo()}
      />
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
            <button
              type="button"
              role="menuitem"
              className="save-menu__item"
              onClick={() => {
                setSaveMenuOpen(false);
                void session.saveToLibrary();
              }}
            >
              <strong>Save in this browser</strong>
              <span>
                {touchLayout ? "" : "Ctrl+S. "}
                Keeps the document on this device. The file on disk is untouched.
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="save-menu__item"
              disabled={!diskWritable}
              onClick={() => {
                setSaveMenuOpen(false);
                void session.saveToDisk();
              }}
            >
              <strong>
                {diskWritable ? `Save over ${state.fileName}` : "Save over the original file"}
              </strong>
              <span>
                {diskWritable
                  ? "Writes the edited bytes back to the file you opened."
                  : "Unavailable: this document was not opened from a file this browser can write to."}
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="save-menu__item"
              onClick={() => {
                setSaveMenuOpen(false);
                void session.save("ordinary");
              }}
            >
              <strong>Download a copy</strong>
              <span>Downloads a new PDF; nothing on disk is changed.</span>
            </button>
            {state.save.error !== null ? (
              <p className="save-menu__error" role="alert">
                {state.save.error}
              </p>
            ) : null}
            {lastSave !== null ? <p className="save-menu__last">Last save: {lastSave}</p> : null}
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
  touchLayout,
}: {
  session: DocumentSession;
  workspace: Workspace;
  touchLayout: boolean;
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
          {openPanel === "pages" ? (
            <ThumbnailStrip
              session={session}
              onOpenPage={(index) => session.setCurrentPage(index)}
            />
          ) : null}
          {openPanel === "organize" ? (
            <PageOrganizer
              session={session}
              onGoToPage={(index) => session.setCurrentPage(index)}
              compact={touchLayout}
            />
          ) : null}
          {openPanel === "annotations" ? (
            <AnnotationPanel
              session={session}
              onGoToPage={(index) => session.setCurrentPage(index)}
            />
          ) : null}
          {openPanel === "forms" ? <FormsPanel session={session} /> : null}
          {openPanel === "search" ? (
            <SearchPanel session={session} onGoToPage={(index) => session.setCurrentPage(index)} />
          ) : null}
          {openPanel === "redaction" ? <RedactionPanel session={session} /> : null}
        </div>
      </aside>

      <main className="stage-host">
        <PdfStage session={session} />
      </main>

      <footer className="contextbar">
        <Toolbar session={session} compact={touchLayout} />
        <div className="contextbar__nav">
          <Navigation session={session} compact={touchLayout} />
          <span className="contextbar__zoom">{scaleToPercent(state.scale)} %</span>
        </div>
      </footer>
    </>
  );
}

function PasswordDialog({
  workspace,
  session,
}: {
  workspace: Workspace;
  session: NonNullable<ReturnType<Workspace["active"]>>;
}) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const sessionState = useStore(session.store, (value) => value);
  const incorrect = sessionState.password?.incorrect === true;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = useCallback(async () => {
    setBusy(true);
    const ok = await session.submitPassword(password);
    setBusy(false);
    if (ok) {
      workspace.setNotice({ text: `${sessionState.fileName} unlocked.`, tone: "info" });
    } else {
      setPassword("");
      inputRef.current?.focus();
    }
  }, [password, session, workspace]);

  return (
    <Dialog
      title={`${sessionState.fileName} is password protected`}
      onClose={() => {
        session.dismissPassword();
        workspace.requestClose(session.store.get().id);
      }}
      footer={
        <>
          <Button
            onClick={() => {
              session.dismissPassword();
              workspace.requestClose(session.store.get().id);
            }}
          >
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()} data-autofocus>
            Unlock
          </Button>
        </>
      }
    >
      <p>The document stays on your device; the password is only used locally to decrypt it.</p>
      {incorrect ? (
        <p className="dialog__error" role="alert">
          That password is incorrect. Try again.
        </p>
      ) : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          <span className="field__label">Password</span>
          <input
            ref={inputRef}
            className="input"
            type="password"
            value={password}
            autoComplete="off"
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
      </form>
    </Dialog>
  );
}
