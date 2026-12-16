/**
 * Page navigation and zoom controls.
 */

import { useEffect, useState } from "react";

import { useStore } from "../../lib/store.ts";
import type { DocumentSession } from "../documents/session.ts";
import { scaleToPercent } from "./zoom.ts";
import { IconButton } from "../../components/ui/controls.tsx";
import { Field } from "../../components/ui/controls.tsx";
import { Segmented, type SegmentedOption } from "../../components/ui/controls.tsx";

const ZOOM_MODES: readonly SegmentedOption<"fit-width" | "fit-page" | "actual">[] = [
  { value: "fit-width", label: "Width", title: "Fit the page width to the window" },
  { value: "fit-page", label: "Page", title: "Fit the whole page in the window" },
  { value: "actual", label: "100 %", title: "Actual size (96 dpi)" },
];

export interface NavigationProps {
  session: DocumentSession;
  compact?: boolean;
}

export function Navigation({ session, compact = false }: NavigationProps) {
  const state = useStore(session.store, (value) => value);
  const [pageInput, setPageInput] = useState(String(state.currentPage + 1));

  useEffect(() => {
    setPageInput(String(state.currentPage + 1));
  }, [state.currentPage]);

  const pageCount = state.pages.length;
  const percent = scaleToPercent(state.scale);

  const commitPageInput = (): void => {
    const value = Number.parseInt(pageInput, 10);
    if (Number.isFinite(value)) session.setCurrentPage(value - 1);
    else setPageInput(String(state.currentPage + 1));
  };

  return (
    <div className={`nav${compact ? " nav--compact" : ""}`}>
      <div className="nav__pages">
        <IconButton
          icon="left"
          label="Previous page"
          size={16}
          disabled={state.currentPage <= 0}
          onClick={() => session.setCurrentPage(state.currentPage - 1)}
        />
        <label className="nav__pager">
          <span className="visually-hidden">Page number</span>
          <input
            className="nav__page-input"
            value={pageInput}
            inputMode="numeric"
            onChange={(event) => setPageInput(event.target.value.replace(/[^0-9]/g, ""))}
            onBlur={commitPageInput}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitPageInput();
            }}
            aria-label="Page number"
          />
        </label>
        <span className="nav__of">/ {pageCount}</span>
        <IconButton
          icon="right"
          label="Next page"
          size={16}
          disabled={state.currentPage >= pageCount - 1}
          onClick={() => session.setCurrentPage(state.currentPage + 1)}
        />
      </div>

      {compact ? null : (
        <div className="nav__zoom">
          <IconButton
            icon="zoomOut"
            label="Zoom out"
            size={16}
            onClick={() => session.zoomBy(-1)}
          />
          <span className="nav__zoom-value" aria-live="polite">
            {percent} %
          </span>
          <IconButton icon="zoomIn" label="Zoom in" size={16} onClick={() => session.zoomBy(1)} />
          <Field label="" htmlFor="zoom-select">
            <select
              id="zoom-select"
              className="nav__zoom-select"
              value={state.zoomMode}
              onChange={(event) => session.setZoomMode(event.target.value as never)}
              aria-label="Zoom mode"
            >
              <option value="fit-width">Fit width</option>
              <option value="fit-page">Fit page</option>
              <option value="actual">Actual size</option>
              <option value="custom">Custom</option>
            </select>
          </Field>
        </div>
      )}

      {compact ? null : (
        <Segmented
          label="Zoom mode"
          options={ZOOM_MODES}
          value={state.zoomMode === "custom" ? "actual" : state.zoomMode}
          onChange={(mode) => session.setZoomMode(mode)}
        />
      )}
    </div>
  );
}
