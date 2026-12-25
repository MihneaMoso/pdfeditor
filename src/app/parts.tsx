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

import type { DocumentSession } from "../features/documents/session.ts";
import type { Workspace } from "../features/documents/workspace.ts";
import { Button, IconButton } from "../components/ui/controls.tsx";
import { Dialog } from "../components/ui/dialog.tsx";
import { DocumentInfoDialog } from "../features/documents/document-info-dialog.tsx";
import { ShortcutsDialog } from "../features/settings/shortcuts-dialog.tsx";
import { useStore } from "../lib/store.ts";

/* ------------------------------------------------------------------ */
/* Opening documents                                                    */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Saving                                                              */
/* ------------------------------------------------------------------ */

export interface SaveDestinationsProps {
  session: DocumentSession;
  /** Hide the Ctrl+S hint where a shortcut key is not available (touch). */
  touch?: boolean;
  /** Called after a destination was chosen, so a shell can close its menu. */
  onDone?: () => void;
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
  onCloseInfo: () => void;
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

/** Render the body of one section, shared by both layouts. */
export function PanelBody({
  section,
  session,
  goToPage,
}: {
  section: string;
  session: DocumentSession;
  goToPage: (index: number) => void;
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
