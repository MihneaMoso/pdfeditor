/**
 * Pieces both shells are built from.
 *
 * The desktop shell and the mobile shell are different layouts over the same
 * mechanics: opening documents (file picker, file handle, drag and drop, the
 * in-app library), the three named save destinations, the dirty flag and the
 * document overlays. They live here so the two layouts cannot drift apart, and
 * so a change to how a save is labelled or which bytes it writes happens once.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { openBytes, openFile } from "../features/documents/file-open.ts";
import { filesFromDrop } from "../features/documents/file-open.ts";
import type { DocumentSession } from "../features/documents/session.ts";
import type { PanelId, Workspace } from "../features/documents/workspace.ts";
import {
  deleteFromLibrary,
  listLibrary,
  readFromLibrary,
  sameEntries,
  savedAgo,
  type LibraryEntryInfo,
} from "../features/documents/library.ts";
import { canOpenWithHandle, pickPdfWithHandle } from "../features/documents/disk-file.ts";
import type { DiskHandle } from "../features/documents/disk-file.ts";
import { SAMPLE_NAME, sampleDocumentBytes } from "../features/documents/sample.ts";
import { Button, IconButton } from "../components/ui/controls.tsx";
import { Dialog } from "../components/ui/dialog.tsx";
import { ICONS } from "../components/ui/icons.tsx";
import { DocumentInfoDialog } from "../features/documents/document-info-dialog.tsx";
import { ShortcutsDialog } from "../features/settings/shortcuts-dialog.tsx";
import { useStore } from "../lib/store.ts";

/* ------------------------------------------------------------------ */
/* Opening documents                                                    */
/* ------------------------------------------------------------------ */

export interface DocumentOpening {
  /** The file input every "Open" path ends up using. */
  fileInput: React.ReactElement;
  /** Open through the file-system handle where the browser allows it. */
  pick(): Promise<void>;
  /** Open the bytes of a dropped or chosen file. */
  openFiles(files: File[] | FileList | null): Promise<void>;
  /** Open a document stored in this app's library. */
  openFromLibrary(id: string): Promise<void>;
  /** Forget a stored document, without touching any file. */
  removeFromLibrary(id: string): Promise<void>;
  /** Open the built-in sample document. */
  openSample(): Promise<void>;
  /** The stored documents, refreshed whenever nothing is open. */
  libraryDocs: LibraryEntryInfo[];
  refreshLibrary(): Promise<void>;
  /** Whether a PDF is being dragged over the window. */
  dropActive: boolean;
  savedAgo(savedAt: number): string;
}

/**
 * Everything that puts a document into the workspace, so a shell only decides
 * *where* the Open button is.
 */
export function useDocumentOpening(workspace: Workspace): DocumentOpening {
  const [dropActive, setDropActive] = useState(false);
  const [libraryDocs, setLibraryDocs] = useState<LibraryEntryInfo[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const openFiles = useCallback(
    async (files: File[] | FileList | null) => {
      if (files === null) return;
      const list = files instanceof FileList ? [...files] : files;
      if (list.length === 0) return;
      await openDocuments(list.map((file) => ({ file })));
    },
    [openDocuments],
  );

  const refreshLibrary = useCallback(async () => {
    try {
      const next = await listLibrary();
      // Replace the list only when it actually differs. `listLibrary` builds a
      // fresh array every call, so an unconditional set is a state update with a
      // new identity — which renders the shell, which refreshes again, forever.
      setLibraryDocs((current) => (sameEntries(current, next) ? current : next));
    } catch {
      setLibraryDocs((current) => (current.length === 0 ? current : []));
    }
  }, []);

  const openFromLibrary = useCallback(
    async (id: string) => {
      let entry: Awaited<ReturnType<typeof readFromLibrary>>;
      try {
        entry = await readFromLibrary(id);
      } catch (error) {
        workspace.setError({ message: (error as Error).message, code: null });
        await refreshLibrary();
        return;
      }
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
      try {
        await deleteFromLibrary(id);
      } catch (error) {
        workspace.setError({ message: (error as Error).message, code: null });
      }
      await refreshLibrary();
    },
    [refreshLibrary, workspace],
  );

  const openSample = useCallback(async () => {
    workspace.store.set({ opening: { fileName: SAMPLE_NAME } });
    try {
      const { session: opened } = await openBytes(sampleDocumentBytes(), SAMPLE_NAME);
      workspace.add(opened);
      await opened.open();
    } catch (error) {
      workspace.setError({ message: (error as Error).message, code: null });
    } finally {
      workspace.store.set({ opening: null });
    }
  }, [workspace]);

  const pick = useCallback(async () => {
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

  return {
    fileInput: (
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
    ),
    pick,
    openFiles,
    openFromLibrary,
    removeFromLibrary,
    openSample,
    libraryDocs,
    refreshLibrary,
    dropActive,
    savedAgo,
  };
}

/**
 * The stored documents while nothing is open, which is when they show.
 *
 * The dependency is the refresh function itself, not the `opening` object that
 * carries it: that object is rebuilt on every render, so depending on it would
 * re-run this effect on every render — including the renders its own state
 * update causes, which is a loop that never stops while nothing is open. The
 * refresh is idempotent, so an extra call costs nothing.
 */
export function useLibraryWhenIdle(opening: DocumentOpening, idle: boolean): LibraryEntryInfo[] {
  const refresh = opening.refreshLibrary;
  useEffect(() => {
    if (!idle) return;
    void refresh();
  }, [idle, refresh]);
  return opening.libraryDocs;
}

/* ------------------------------------------------------------------ */
/* Saving                                                              */
/* ------------------------------------------------------------------ */

export interface SaveDestinationsProps {
  session: DocumentSession;
  /** Hide the Ctrl+S hint where a shortcut key is not available (touch). */
  touch?: boolean;
  /** Called after a destination was chosen, so a shell can close its menu. */
  onDone?(): void;
}

/**
 * The three places a save can put the bytes, each named.
 *
 * One component, so the labels, the disabled explanation and the actions are
 * identical in the desktop popover and on a phone.
 */
export function SaveDestinations({ session, touch = false, onDone }: SaveDestinationsProps) {
  const state = useStore(session.store, (value) => value);
  const diskWritable = state.diskHandle !== null;
  const lastSave = state.save.lastTargetLabel;

  return (
    <>
      <button
        type="button"
        role="menuitem"
        className="save-menu__item"
        onClick={() => {
          onDone?.();
          void session.saveToLibrary();
        }}
      >
        <strong>Save in this browser</strong>
        <span>
          {touch ? "" : "Ctrl+S. "}
          Keeps the document on this device. The file on disk is untouched.
        </span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="save-menu__item"
        disabled={!diskWritable}
        onClick={() => {
          onDone?.();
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
          onDone?.();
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
    </>
  );
}

/** Undo and redo, for a bar that has room for two icons. */
export function UndoRedo({ session }: { session: DocumentSession }) {
  const state = useStore(session.store, (value) => value);
  return (
    <>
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
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Overlays                                                           */
/* ------------------------------------------------------------------ */

export interface DocumentOverlaysProps {
  workspace: Workspace;
  session: DocumentSession | null;
  showInfo: boolean;
  onCloseInfo(): void;
  /** `sheet` lays the dialogs out as full-height phone sheets. */
  layout?: "dialog" | "sheet";
}

/** The dialogs that belong to the open document, wherever the shell puts them. */
export function DocumentOverlays({
  workspace,
  session,
  showInfo,
  onCloseInfo,
  layout = "dialog",
}: DocumentOverlaysProps) {
  const state = useStore(workspace.store, (value) => value);
  return (
    <>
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

      {session !== null && session.store.get().password?.required === true ? (
        <PasswordDialog workspace={workspace} session={session} layout={layout} />
      ) : null}

      {state.showShortcuts ? (
        <ShortcutsDialog onClose={() => workspace.toggleShortcuts(false)} />
      ) : null}

      {session !== null && showInfo ? (
        <DocumentInfoDialog session={session} onClose={onCloseInfo} />
      ) : null}

      {state.opening !== null ? (
        <div className="busy-veil" role="status">
          <p>Opening {state.opening.fileName}…</p>
        </div>
      ) : null}
    </>
  );
}

interface PasswordDialogProps {
  workspace: Workspace;
  session: DocumentSession;
  /** `sheet` shows the prompt as a phone sheet instead of a centred card. */
  layout?: "dialog" | "sheet";
}

/** The password prompt for a locked document. */
function PasswordDialog({ workspace, session, layout = "dialog" }: PasswordDialogProps) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const state = useStore(session.store, (value) => value);
  const incorrect = state.password?.incorrect === true;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = useCallback(async () => {
    setBusy(true);
    const ok = await session.submitPassword(password);
    setBusy(false);
    if (ok) {
      workspace.setNotice({ text: `${state.fileName} unlocked.`, tone: "info" });
    } else {
      setPassword("");
      inputRef.current?.focus();
    }
  }, [password, session, state.fileName, workspace]);

  return (
    <Dialog
      title={`${state.fileName} is password protected`}
      variant={layout === "sheet" ? "sheet" : undefined}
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

/* ------------------------------------------------------------------ */
/* Sections                                                           */
/* ------------------------------------------------------------------ */

export interface PanelSection {
  id: PanelId;
  label: string;
  icon: keyof typeof ICONS;
}

/** The sections both shells open one at a time. */
export const PANEL_SECTIONS: readonly PanelSection[] = [
  { id: "pages", label: "Pages", icon: "pages" },
  { id: "organize", label: "Organize", icon: "organize" },
  { id: "annotations", label: "Annotate", icon: "annotate" },
  { id: "forms", label: "Forms", icon: "form" },
  { id: "search", label: "Search", icon: "search" },
  { id: "redaction", label: "Redact", icon: "redact" },
];

/** Render the body of one section, shared by both layouts. */
export function PanelBody({
  section,
  session,
  goToPage,
}: {
  section: string;
  session: DocumentSession;
  goToPage(index: number): void;
}) {
  switch (section) {
    case "pages":
      return <ThumbnailStrip session={session} onOpenPage={goToPage} />;
    case "organize":
      return <PageOrganizer session={session} onGoToPage={goToPage} compact />;
    case "annotations":
      return <AnnotationPanel session={session} onGoToPage={goToPage} />;
    case "forms":
      return <FormsPanel session={session} />;
    case "search":
      return <SearchPanel session={session} onGoToPage={goToPage} />;
    case "redaction":
      return <RedactionPanel session={session} />;
    default:
      return null;
  }
}

import { AnnotationPanel } from "../features/annotations/annotation-panel.tsx";
import { FormsPanel } from "../features/forms/forms-panel.tsx";
import { PageOrganizer } from "../features/page-organizer/page-organizer.tsx";
import { RedactionPanel } from "../features/redaction/redaction-panel.tsx";
import { SearchPanel } from "../features/search/search-panel.tsx";
import { ThumbnailStrip } from "../features/viewer/thumbnails.tsx";
