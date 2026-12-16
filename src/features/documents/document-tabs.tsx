/**
 * Document tabs.
 *
 * Each tab is a live document. Switching documents never closes one, and a tab
 * with unsaved changes is marked rather than silently discarded.
 */

import { useStore } from "../../lib/store.ts";
import type { Workspace } from "./workspace.ts";
import { IconButton } from "../../components/ui/controls.tsx";

export interface DocumentTabsProps {
  workspace: Workspace;
}

export function DocumentTabs({ workspace }: DocumentTabsProps) {
  const state = useStore(workspace.store, (value) => value);

  if (state.sessions.length === 0) return null;

  return (
    <div className="tabs" role="tablist" aria-label="Open documents">
      {state.sessions.map((session) => {
        const value = session.store.get();
        const active = value.id === state.activeId;
        return (
          <div
            key={value.id}
            className={`tabs__tab${active ? " is-active" : ""}${value.dirty ? " is-dirty" : ""}`}
            role="tab"
            aria-selected={active}
          >
            <button
              type="button"
              className="tabs__label"
              onClick={() => workspace.activate(value.id)}
              title={`${value.fileName}${value.dirty ? " — unsaved changes" : ""}`}
            >
              <span className="tabs__name">{value.fileName}</span>
              <span className="tabs__state">
                {value.dirty ? "● unsaved" : value.status === "loading" ? "opening" : ""}
              </span>
            </button>
            <IconButton
              icon="close"
              label={`Close ${value.fileName}`}
              size={14}
              onClick={() => workspace.requestClose(value.id)}
            />
          </div>
        );
      })}
    </div>
  );
}
