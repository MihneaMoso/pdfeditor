/**
 * The editor.
 *
 * One responsive layout, not two separate shells: a top bar, a tool strip, the
 * document stage and one contextual panel. On a phone the tool strip and the
 * panel tabs move to the thumb zone at the bottom, and panels open as sheets.
 * The session, the engine writes and the in-place text editor are identical in
 * both layouts.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { Button, IconButton } from "../components/ui/controls.tsx";
import { ICONS } from "../components/ui/icon-set.ts";
import { DocumentTabs } from "../features/documents/document-tabs.tsx";
import type { DocumentSession } from "../features/documents/session.ts";
import type { PanelId, Workspace } from "../features/documents/workspace.ts";
import { Toolbar } from "../features/annotations/toolbar.tsx";
import { Navigation } from "../features/viewer/navigation.tsx";
import { PdfStage } from "../features/viewer/pdf-stage.tsx";
import { scaleToPercent } from "../features/viewer/zoom.ts";
import { useStore } from "../lib/store.ts";
import { PANEL_SECTIONS } from "./sections.ts";
import { PanelBody, SaveDestinations, UndoRedo } from "./parts.tsx";
import type { DocumentOpening } from "./document-opening.tsx";

export interface EditorProps {
  workspace: Workspace;
  session: DocumentSession;
  opening: DocumentOpening;
  mobile: boolean;
  infoOpen: boolean;
  onOpenInfo: () => void;
}

export function Editor({ workspace, session, opening, mobile, infoOpen, onOpenInfo }: EditorProps) {
  const state = useStore(session.store, (value) => value);
  const openPanel = useStore(workspace.store, (value) => value.openPanel);

  // Search highlights are transient: clicking anywhere outside the search
  // panel dismisses them, and so does closing the panel.
  const hasMatches = state.search.matches.length > 0;
  useEffect(() => {
    if (!hasMatches) return;
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (
        target instanceof Element &&
        (target.closest(".search") !== null || target.closest(".mobile__sheet") !== null)
      ) {
        return;
      }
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

  // A phone fits the page to its width; the stage's own fit effect keeps it
  // fitted as the viewport changes, and the zoom controls still work.
  useEffect(() => {
    if (mobile) session.setZoomMode("fit-width");
  }, [mobile, session]);

  const closePanel = useCallback(() => workspace.openPanel(null), [workspace]);
  const sectionTitle = PANEL_SECTIONS.find((item) => item.id === openPanel)?.label ?? "Panel";

  return (
    <div className={`app-shell${mobile ? " mobile" : ""}`}>
      <header className="topbar mobile__bar">
        <div className="topbar__left">
          <button
            type="button"
            className="home-btn"
            onClick={() => workspace.goHome()}
            aria-label="Back to home"
            title="Back to home"
          >
            <ICONS.home size={18} />
            <span className="home-btn__label">Home</span>
          </button>
          <span className="brand">
            PDF<span className="brand__accent">Editor</span>
          </span>
          {!mobile ? (
            <div className="topbar__tabs">
              <DocumentTabs workspace={workspace} />
            </div>
          ) : null}
        </div>

        <div className="topbar__doc">
          <span className="mobile__file" title={state.fileName}>
            {state.fileName}
          </span>
          <DocumentStatus session={session} />
        </div>

        <div className="topbar__right">
          <UndoRedo session={session} />
          <SaveControl session={session} mobile={mobile} />
          {!mobile ? (
            <>
              <IconButton
                icon="open"
                label="Open PDF"
                size={18}
                onClick={() => void opening.pick()}
              />
              <IconButton
                icon="keyboard"
                label="Keyboard shortcuts"
                size={18}
                onClick={() => workspace.toggleShortcuts(true)}
              />
              <IconButton
                icon="info"
                label="Document information"
                size={18}
                active={infoOpen}
                onClick={onOpenInfo}
              />
            </>
          ) : null}
        </div>
      </header>

      <div className="editor">
        {!mobile ? (
          <nav className="rail" aria-label="Panels">
            {PANEL_SECTIONS.map((section) => {
              const Icon = ICONS[section.icon];
              const active = openPanel === section.id;
              return (
                <button
                  key={section.id}
                  type="button"
                  className={`rail__item panel__item${active ? " is-active" : ""}`}
                  aria-pressed={active}
                  onClick={() => workspace.openPanel(section.id)}
                >
                  <Icon size={19} />
                  <span>{section.label}</span>
                </button>
              );
            })}
          </nav>
        ) : null}

        {!mobile && openPanel !== null ? (
          <aside className="panel" aria-label={sectionTitle}>
            <header className="panel__head">
              <h2>{sectionTitle}</h2>
              <IconButton
                icon="close"
                label={`Close ${sectionTitle}`}
                size={16}
                onClick={closePanel}
              />
            </header>
            <div className="panel__body">
              <PanelBody
                section={openPanel}
                session={session}
                goToPage={(index) => session.setCurrentPage(index)}
              />
            </div>
          </aside>
        ) : null}

        <main className="editor__main">
          {!mobile ? (
            <div className="editor__tools">
              <Toolbar session={session} />
            </div>
          ) : null}

          <div className="stage-host">
            <PdfStage session={session} />
          </div>

          {!mobile ? (
            <footer className="statusbar">
              <Navigation session={session} />
              <span className="statusbar__hint">
                Click text to edit it. Click a text box or image to move and resize it.
              </span>
            </footer>
          ) : null}
        </main>
      </div>

      {mobile ? (
        <div className="mobile__sectionbar">
          <div className="mobile__tools">
            <Toolbar session={session} />
          </div>
          <nav className="mobile__tabs" aria-label="Panels">
            {PANEL_SECTIONS.map((section) => {
              const Icon = ICONS[section.icon];
              const active = openPanel === section.id;
              return (
                <button
                  key={section.id}
                  type="button"
                  className={`mobile__tab panel__item${active ? " is-active" : ""}`}
                  aria-pressed={active}
                  onClick={() => workspace.openPanel(section.id)}
                >
                  <Icon size={20} />
                  <span>{section.label}</span>
                </button>
              );
            })}
          </nav>
          <div className="mobile__pagebar">
            <Navigation session={session} compact />
            <span className="mobile__zoom">
              <IconButton
                icon="zoomOut"
                label="Zoom out"
                size={18}
                onClick={() => session.zoomBy(-1)}
              />
              <span className="mobile__zoomvalue">{scaleToPercent(state.scale)} %</span>
              <IconButton
                icon="zoomIn"
                label="Zoom in"
                size={18}
                onClick={() => session.zoomBy(1)}
              />
            </span>
          </div>
        </div>
      ) : null}

      {mobile && openPanel !== null ? (
        openPanel === "search" ? (
          <div
            className="mobile__sheet mobile__sheet--float"
            role="dialog"
            aria-label={sectionTitle}
          >
            <MobileSheetBody
              title={sectionTitle}
              onClose={closePanel}
              session={session}
              section={openPanel}
              goToPage={(index) => session.setCurrentPage(index)}
            />
          </div>
        ) : (
          <MobilePanelSheet
            title={sectionTitle}
            onClose={closePanel}
            session={session}
            section={openPanel}
            goToPage={(index) => {
              session.setCurrentPage(index);
              if (openPanel === "pages") closePanel();
            }}
          />
        )
      ) : null}

      {opening.fileInput}
    </div>
  );
}

function DocumentStatus({ session }: { session: DocumentSession }) {
  const state = useStore(session.store, (value) => value);
  const lastSave = state.save.lastTargetLabel;
  return (
    <span
      className={`dirty-flag mobile__status${state.dirty ? " is-dirty" : ""}`}
      role="status"
      aria-live="polite"
      title={lastSave ?? undefined}
    >
      {state.dirty ? "Unsaved changes" : "All changes saved"}
    </span>
  );
}

/**
 * Save: one primary button that saves in this browser, plus a menu (desktop)
 * or a sheet (phone) that names every destination.
 */
function SaveControl({ session, mobile }: { session: DocumentSession; mobile: boolean }) {
  const state = useStore(session.store, (value) => value);
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || mobile) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target) === true) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open, mobile]);

  return (
    <div className="save-menu" ref={menuRef}>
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
        className="save-menu__trigger"
        aria-label="Save options"
        aria-haspopup={mobile ? "dialog" : "menu"}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <ICONS.chevron size={14} />
      </button>
      {open && !mobile ? (
        <div className="save-menu__popover" role="menu" aria-label="Save options">
          <SaveDestinations session={session} onDone={() => setOpen(false)} />
        </div>
      ) : null}
      {open && mobile ? <MobileSaveSheet session={session} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

/** The phone save sheet: a native modal dialog in the top layer. */
function MobileSaveSheet({ session, onClose }: { session: DocumentSession; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const node = dialogRef.current;
    if (node === null) return;
    if (!node.open) node.showModal();
    return () => {
      if (node.open) node.close();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="mobile__sheet mobile__sheet--save"
      aria-label="Save options"
      onClose={() => onCloseRef.current()}
      onPointerDown={(event) => {
        if (event.target === dialogRef.current) onCloseRef.current();
      }}
    >
      <div className="mobile__sheet-inner">
        <div className="mobile__sheet-grabber" aria-hidden="true" />
        <header className="mobile__sheet-head">
          <h2>Save this document</h2>
          <IconButton icon="close" label="Close save options" size={18} onClick={onClose} />
        </header>
        <div className="mobile__sheet-body">
          <div className="mobile__destinations">
            <SaveDestinations session={session} touch onDone={onClose} />
          </div>
        </div>
      </div>
    </dialog>
  );
}

interface SheetBodyProps {
  title: string;
  onClose: () => void;
  session: DocumentSession;
  section: PanelId;
  goToPage: (index: number) => void;
}

function MobileSheetBody({ title, onClose, session, section, goToPage }: SheetBodyProps) {
  return (
    <>
      <div className="mobile__sheet-grabber" aria-hidden="true" />
      <header className="mobile__sheet-head">
        <h2>{title}</h2>
        <IconButton icon="close" label={`Close ${title}`} size={20} onClick={onClose} />
      </header>
      <div className="mobile__sheet-body">
        <PanelBody section={section} session={session} goToPage={goToPage} />
      </div>
    </>
  );
}

function MobilePanelSheet({ title, onClose, session, section, goToPage }: SheetBodyProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const node = dialogRef.current;
    if (node === null) return;
    if (!node.open) node.showModal();
    return () => {
      if (node.open) node.close();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="mobile__sheet"
      aria-label={title}
      onClose={() => onCloseRef.current()}
      onPointerDown={(event) => {
        if (event.target === dialogRef.current) onCloseRef.current();
      }}
    >
      <div className="mobile__sheet-inner">
        <MobileSheetBody
          title={title}
          onClose={onClose}
          session={session}
          section={section}
          goToPage={goToPage}
        />
      </div>
    </dialog>
  );
}
