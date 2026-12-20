/**
 * The phone layout.
 *
 * A separate shell for a small, touch-driven viewport, not a squeezed desktop:
 * the document fills the screen, the tools and the sections sit in the thumb
 * zone at the bottom, and every panel opens as a sheet over the page rather than
 * reflowing it. It is a different *layout*, never a different editor: the same
 * session, the same engine writes, the same in-place text editing, the same
 * named save destinations and the same panel components are used here as on the
 * desktop, so nothing a phone can do to a document changes what the document
 * gets.
 *
 * Nothing in this file changes the desktop shell.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { PdfStage } from "../features/viewer/pdf-stage.tsx";
import { Toolbar } from "../features/annotations/toolbar.tsx";
import { scaleToPercent } from "../features/viewer/zoom.ts";
import { useStore } from "../lib/store.ts";
import { Button, IconButton } from "../components/ui/controls.tsx";
import { ICONS } from "../components/ui/icons.tsx";
import type { DocumentSession } from "../features/documents/session.ts";
import type { Workspace } from "../features/documents/workspace.ts";
import {
  DocumentOverlays,
  PANEL_SECTIONS,
  PanelBody,
  SaveDestinations,
  UndoRedo,
  type DocumentOpening,
} from "./parts.tsx";

import "../styles/mobile.css";

export interface MobileShellProps {
  workspace: Workspace;
  opening: DocumentOpening;
  libraryDocs: readonly { id: string; fileName: string; savedAt: number }[];
  openFromLibrary(id: string): Promise<void>;
  removeFromLibrary(id: string): Promise<void>;
  openSample(): Promise<void>;
}

export function MobileShell({
  workspace,
  opening,
  libraryDocs,
  openFromLibrary,
  removeFromLibrary,
  openSample,
}: MobileShellProps) {
  const state = useStore(workspace.store, (value) => value);
  const [infoOpen, setInfoOpen] = useState(false);

  // A document opens on the page, not on a panel. The workspace opens its Pages
  // panel by default (which suits the desktop sidebar); on a phone that default
  // would cover the document with a sheet the moment it is opened.
  useEffect(() => {
    workspace.openPanel(null);
  }, [workspace, state.activeId]);
  const activeSession = useStore(workspace.store, (value) =>
    value.activeId === null
      ? null
      : (value.sessions.find((item) => item.store.get().id === value.activeId) ?? null),
  );

  return (
    <div className="mobile">
      <MobileTopBar
        workspace={workspace}
        session={activeSession}
        opening={opening}
        infoOpen={infoOpen}
        onOpenInfo={() => setInfoOpen((open) => !open)}
      />
      <MobileNotices workspace={workspace} />

      {activeSession === null ? (
        <MobileOpenScreen
          opening={opening}
          libraryDocs={libraryDocs}
          openFromLibrary={openFromLibrary}
          removeFromLibrary={removeFromLibrary}
          openSample={openSample}
        />
      ) : (
        <MobileDocument workspace={workspace} session={activeSession} />
      )}

      <DocumentOverlays
        workspace={workspace}
        session={activeSession}
        showInfo={infoOpen}
        onCloseInfo={() => setInfoOpen(false)}
        layout="sheet"
      />

      {state.opening !== null ? (
        <div className="mobile__veil" role="status">
          <p>Opening {state.opening.fileName}…</p>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Top bar and notices                                                 */
/* ------------------------------------------------------------------ */

function MobileTopBar({
  workspace,
  session,
  opening,
  infoOpen,
  onOpenInfo,
}: {
  workspace: Workspace;
  session: DocumentSession | null;
  opening: DocumentOpening;
  infoOpen: boolean;
  onOpenInfo(): void;
}) {
  const [saveOpen, setSaveOpen] = useState(false);

  return (
    <header className="mobile__bar">
      <div className="mobile__title">
        <span className="mobile__brand">PDF&nbsp;Editor</span>
        {session !== null ? (
          <MobileTitle session={session} />
        ) : (
          <span className="mobile__file mobile__file--idle">No document open</span>
        )}
      </div>
      <div className="mobile__actions">
        {session !== null ? <UndoRedo session={session} /> : null}
        {session !== null ? (
          <SaveButton session={session} open={saveOpen} onOpen={setSaveOpen} />
        ) : null}
        <IconButton
          icon="keyboard"
          label="Keyboard shortcuts"
          size={20}
          onClick={() => workspace.toggleShortcuts(true)}
        />
        {session !== null ? (
          <IconButton
            icon="info"
            label="Document information"
            size={20}
            onClick={onOpenInfo}
            active={infoOpen}
          />
        ) : null}
        <IconButton icon="open" label="Open PDF" size={20} onClick={() => void opening.pick()} />
      </div>
    </header>
  );
}

/** The open document's name and save state, from the session itself. */
function MobileTitle({ session }: { session: DocumentSession }) {
  const state = useStore(session.store, (value) => value);
  return (
    <>
      <span className="mobile__file" title={state.fileName}>
        {state.fileName}
      </span>
      {/* The same status the desktop top bar shows, because a phone user needs
          it just as much: whether the document is saved, and where it went. */}
      <span
        className={`mobile__status${state.dirty ? " is-dirty" : ""}`}
        role="status"
        aria-live="polite"
        title={state.save.lastTargetLabel ?? undefined}
      >
        {state.dirty ? "Unsaved changes" : "All changes saved"}
      </span>
    </>
  );
}

/**
 * Save, in the thumb zone: one button that saves in the browser, and a sheet
 * that names the other destinations. The destinations come from the same
 * component the desktop popover uses, so the words and the writes are the same.
 */
function SaveButton({
  session,
  open,
  onOpen,
}: {
  session: DocumentSession;
  open: boolean;
  onOpen(open: boolean): void;
}) {
  const state = useStore(session.store, (value) => value);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  // Escape closes it, and a tap anywhere outside does too: a sheet that only
  // its own button can dismiss leaves a phone user stuck.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onOpen(false);
    };
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      // The sheet's ref is attached below; without it this check would always
      // fail, closing the sheet on the first tap of a button inside it and
      // letting the rest of the tap land on whatever sits behind.
      if (sheetRef.current?.contains(target) === true) return;
      // The trigger toggles the sheet itself; let its click handler do that
      // instead of closing on pointerdown and reopening on the click.
      if (target instanceof Element && target.closest(".mobile__save-more") !== null) return;
      onOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open, onOpen]);

  return (
    <div className="mobile__save">
      <Button
        variant="primary"
        size="small"
        icon="save"
        loading={state.save.saving}
        onClick={() => void session.saveToLibrary()}
        title="Save in this browser. The file on disk is not modified."
      >
        Save
      </Button>
      <button
        type="button"
        className="mobile__save-more"
        aria-label="Save options"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpen(!open)}
      >
        <ICONS.chevron size={14} />
      </button>
      {open ? (
        <div
          ref={sheetRef}
          className="mobile__sheet mobile__sheet--sheetless"
          role="dialog"
          aria-label="Save options"
        >
          <div className="mobile__sheet-grabber" aria-hidden="true" />
          <header className="mobile__sheet-head">
            <h2>Save this document</h2>
            <IconButton
              icon="close"
              label="Close save options"
              size={18}
              onClick={() => onOpen(false)}
            />
          </header>
          <div className="mobile__sheet-body">
            <div className="mobile__destinations">
              <SaveDestinations session={session} touch onDone={() => onOpen(false)} />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Notices and errors, at the top where a phone user can see them. */
function MobileNotices({ workspace }: { workspace: Workspace }) {
  const state = useStore(workspace.store, (value) => value);
  if (state.error === null && state.notice === null) return null;
  return (
    <div className="mobile__notices">
      {state.error !== null ? (
        <p className="mobile__notice mobile__notice--danger" role="alert">
          {state.error.message}
        </p>
      ) : null}
      {state.notice !== null ? (
        <p className={`mobile__notice mobile__notice--${state.notice.tone}`} role="status">
          {state.notice.text}
        </p>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Open screen                                                        */
/* ------------------------------------------------------------------ */

function MobileOpenScreen({
  opening,
  libraryDocs,
  openFromLibrary,
  removeFromLibrary,
  openSample,
}: {
  opening: DocumentOpening;
  libraryDocs: readonly { id: string; fileName: string; savedAt: number }[];
  openFromLibrary(id: string): Promise<void>;
  removeFromLibrary(id: string): Promise<void>;
  openSample(): Promise<void>;
}) {
  return (
    <main className="mobile__open">
      <h1>Open a PDF to start editing</h1>
      <p>
        Everything runs in this browser: your file is never uploaded, and nothing is sent to a
        server.
      </p>
      <div className="mobile__open-actions">
        <Button variant="primary" icon="open" onClick={() => void opening.pick()}>
          Open PDF
        </Button>
        <Button icon="info" onClick={() => void openSample()}>
          Try a sample document
        </Button>
      </div>
      {libraryDocs.length > 0 ? (
        <section className="mobile__recent" aria-label="Saved in this browser">
          <h2>Saved in this browser</h2>
          <ul>
            {libraryDocs.map((entry) => (
              <li key={entry.id}>
                <button type="button" onClick={() => void openFromLibrary(entry.id)}>
                  <span>{entry.fileName}</span>
                  <span className="mobile__recent-time">
                    Saved {opening.savedAgo(entry.savedAt)}
                  </span>
                </button>
                <IconButton
                  icon="trash"
                  label={`Delete ${entry.fileName} from this browser`}
                  size={20}
                  onClick={() => void removeFromLibrary(entry.id)}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {opening.dropActive ? (
        <div className="mobile__veil" aria-hidden="true">
          <p>Drop to open</p>
        </div>
      ) : null}
      {/* The one real file input every Open path uses. */}
      {opening.fileInput}
    </main>
  );
}

/* ------------------------------------------------------------------ */
/* The document: stage, tools, sections                                */
/* ------------------------------------------------------------------ */

function MobileDocument({
  workspace,
  session,
}: {
  workspace: Workspace;
  session: DocumentSession;
}) {
  const state = useStore(session.store, (value) => value);
  const openPanel = useStore(workspace.store, (value) => value).openPanel;
  const percent = scaleToPercent(state.scale);

  const closePanel = useCallback(() => workspace.openPanel(null), [workspace]);

  // A phone shows the page fitted to its width: the desktop default (one page
  // point per CSS pixel at 96 dpi) would push the page out of a 390 px viewport.
  // The stage's own fit effect then keeps it fitted as the viewport changes, and
  // the zoom buttons still switch to a custom scale.
  useEffect(() => {
    session.setZoomMode("fit-width");
  }, [session]);

  return (
    <div className="mobile__document">
      <div className="mobile__stage">
        <PdfStage session={session} />
      </div>

      {/* The same tools, in the same order, with the same state: the toolbar
          component the desktop column shows, laid out for a thumb. */}
      <div className="mobile__tools">
        <Toolbar session={session} />
      </div>

      <div className="mobile__sectionbar">
        <nav className="mobile__tabs" aria-label="Panels">
          {PANEL_SECTIONS.map((section) => {
            const Icon = ICONS[section.icon];
            return (
              <button
                key={section.id}
                type="button"
                className={`mobile__tab${openPanel === section.id ? " is-active" : ""}`}
                aria-pressed={openPanel === section.id}
                onClick={() => workspace.openPanel(section.id as never)}
              >
                <Icon size={22} />
                <span>{section.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="mobile__pagebar">
          <IconButton
            icon="left"
            label="Previous page"
            size={20}
            disabled={state.currentPage === 0}
            onClick={() => session.setCurrentPage(state.currentPage - 1)}
          />
          <span className="mobile__pagecount">
            {state.currentPage + 1} / {state.pages.length}
          </span>
          <IconButton
            icon="right"
            label="Next page"
            size={20}
            disabled={state.currentPage >= state.pages.length - 1}
            onClick={() => session.setCurrentPage(state.currentPage + 1)}
          />
          <span className="mobile__zoom">
            <IconButton
              icon="zoomOut"
              label="Zoom out"
              size={20}
              onClick={() => session.zoomBy(-1)}
            />
            <span className="mobile__zoomvalue">{percent} %</span>
            <IconButton icon="zoomIn" label="Zoom in" size={20} onClick={() => session.zoomBy(1)} />
          </span>
        </div>
      </div>

      {openPanel !== null ? (
        <MobilePanel session={session} section={openPanel} onClose={closePanel} />
      ) : null}
    </div>
  );
}

/**
 * A section, as a sheet over the page.
 *
 * A modal `<dialog>`: the page behind is inert, Escape closes it, focus is
 * trapped and restored by the browser, and the sheet's body is a plain scroll
 * container holding the same panel component the desktop sidebar shows — so a
 * section behaves the same on a phone, and can do the same things to the
 * document.
 *
 * Search is the exception, deliberately: it floats above the controls without
 * dimming the page, because the point of searching is to see what was found and
 * where. Choosing a result closes it.
 */
function MobilePanel({
  session,
  section,
  onClose,
}: {
  session: DocumentSession;
  section: string;
  onClose(): void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const title = PANEL_SECTIONS.find((item) => item.id === section)?.label ?? "Panel";
  const float = section === "search";

  useEffect(() => {
    if (float) return;
    const node = dialogRef.current;
    if (node === null) return;
    if (!node.open) node.showModal();
    return () => {
      if (node.open) node.close();
    };
  }, [float]);

  // A floating sheet is dismissed by a tap anywhere outside it.
  useEffect(() => {
    if (!float) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (ref.current?.contains(event.target as Node) === true) return;
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [float, onClose]);

  const body = (
    <>
      <div className="mobile__sheet-grabber" aria-hidden="true" />
      <header className="mobile__sheet-head">
        <h2>{title}</h2>
        <IconButton icon="close" label={`Close ${title}`} size={20} onClick={onClose} />
      </header>
      <div className="mobile__sheet-body">
        <PanelBody
          section={section}
          session={session}
          goToPage={(index) => {
            session.setCurrentPage(index);
            // Jumping to a page is the end of what this sheet was for.
            if (section === "pages" || section === "search") onClose();
          }}
        />
      </div>
    </>
  );

  if (float) {
    return (
      <div
        className="mobile__sheet mobile__sheet--float"
        ref={ref}
        role="dialog"
        aria-label={title}
      >
        {body}
      </div>
    );
  }

  return (
    <dialog
      className="mobile__sheet"
      ref={dialogRef}
      aria-label={title}
      onClose={onClose}
      onPointerDown={(event) => {
        // A tap on the dimmed area around the sheet closes it, like a backdrop.
        if (event.target === dialogRef.current) onClose();
      }}
    >
      {body}
    </dialog>
  );
}
