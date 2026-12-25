/**
 * The workspace: which documents are open, which one is in front, and the
 * warnings the user must see before anything is silently discarded.
 */

import { createStore, type Store } from "../../lib/store.ts";
import type { PdfErrorCode } from "../../pdf/engine/errors.ts";
import type { DocumentSession } from "./session.ts";

export type PanelId = "pages" | "organize" | "annotations" | "forms" | "search" | "redaction";

export interface WorkspaceState {
  sessions: DocumentSession[];
  activeId: string | null;
  openPanel: PanelId | null;
  panelsOpen: boolean;
  theme: "light" | "dark";
  /** Set while a document is being read from disk. */
  opening: { fileName: string } | null;
  /** A non-blocking message, shown in the top bar. */
  notice: { text: string; tone: "info" | "warning" | "danger" } | null;
  /** The document the user is being asked about before something is discarded. */
  pendingClose: { id: string; fileName: string; dirty: boolean } | null;
  showShortcuts: boolean;
  error: { message: string; code: PdfErrorCode | null } | null;
}

export interface Workspace {
  readonly store: Store<WorkspaceState>;
  active: () => DocumentSession | null;
  openPanel: (id: PanelId | null) => void;
  setTheme: (theme: "light" | "dark") => void;
  setNotice: (notice: WorkspaceState["notice"]) => void;
  setError: (error: WorkspaceState["error"]) => void;
  add: (session: DocumentSession) => void;
  activate: (id: string) => void;
  /** Leave the editor for the home screen. Open documents stay open. */
  goHome: () => void;
  requestClose: (id: string) => void;
  resolveClose: (confirmed: boolean) => Promise<void>;
  toggleShortcuts: (show?: boolean) => void;
}

export function createWorkspace(): Workspace {
  const store = createStore<WorkspaceState>({
    sessions: [],
    activeId: null,
    openPanel: null,
    panelsOpen: true,
    theme: "light",
    opening: null,
    notice: null,
    pendingClose: null,
    showShortcuts: false,
    error: null,
  });

  const active = (): DocumentSession | null =>
    store.get().sessions.find((session) => session.store.get().id === store.get().activeId) ?? null;

  const subscriptions = new Map<DocumentSession, () => void>();

  return {
    store,
    active,

    openPanel(id) {
      const current = store.get();
      if (id === null) {
        store.set({ openPanel: null, panelsOpen: current.panelsOpen });
        return;
      }
      const same = current.openPanel === id && current.panelsOpen;
      store.set({ openPanel: same ? null : id, panelsOpen: same ? false : true });
    },

    setTheme(theme) {
      store.set({ theme });
    },

    setNotice(notice) {
      store.set({ notice });
    },

    setError(error) {
      store.set({ error });
    },

    add(session) {
      const state = store.get();
      store.set({
        sessions: [...state.sessions, session],
        activeId: session.store.get().id,
        openPanel: null,
        panelsOpen: true,
      });
      subscriptions.get(session)?.();
      subscriptions.set(
        session,
        session.store.subscribe(() => {
          const current = store.get();
          const live = current.sessions.find(
            (item) => item.store.get().id === session.store.get().id,
          );
          if (live === undefined) return;
          // Keep the tab list's dirty flags fresh.
          if (live !== session) store.set({ sessions: [...current.sessions] });
        }),
      );
    },

    activate(id) {
      store.set({ activeId: id });
    },

    goHome() {
      store.set({ activeId: null, openPanel: null });
    },

    requestClose(id) {
      const session = store.get().sessions.find((item) => item.store.get().id === id);
      if (session === undefined) return;
      const state = session.store.get();
      if (state.dirty && state.status !== "closed") {
        store.set({ pendingClose: { id, fileName: state.fileName, dirty: true } });
        return;
      }
      void this.resolveClose(true);
    },

    async resolveClose(confirmed) {
      const pending = store.get().pendingClose;
      store.set({ pendingClose: null });
      if (pending !== null && !confirmed) return;
      const id = pending?.id ?? store.get().activeId;
      if (id === null) return;
      const sessions = store.get().sessions;
      const target = sessions.find((session) => session.store.get().id === id);
      if (target === undefined) return;
      await target.close();
      const remaining = sessions.filter((session) => session !== target);
      const nextActive =
        store.get().activeId === id
          ? (remaining[remaining.length - 1]?.store.get().id ?? null)
          : store.get().activeId;
      store.set({ sessions: remaining, activeId: nextActive });
      subscriptions.get(target)?.();
      subscriptions.delete(target);
    },

    toggleShortcuts(show) {
      const current = store.get();
      store.set({ showShortcuts: show ?? !current.showShortcuts });
    },
  };
}
