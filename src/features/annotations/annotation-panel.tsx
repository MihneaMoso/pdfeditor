/**
 * The annotations panel: everything the document holds, grouped by kind, with
 * the page it is on and an edit affordance for each.
 */

import { useCallback, useEffect } from "react";

import { useStore } from "../../lib/store.ts";
import type { DocumentSession } from "../documents/session.ts";
import type { Annotation, AnnotationRef, PageRef } from "../../pdf/engine/types.ts";

const KIND_LABELS: Record<string, string> = {
  highlight: "Highlight",
  underline: "Underline",
  squiggly: "Squiggly",
  strikeout: "Strikethrough",
  freetext: "Free text",
  "free-text": "Text box",
  square: "Rectangle",
  circle: "Ellipse",
  line: "Line",
  ink: "Drawing",
  stamp: "Image",
  redact: "Redaction mark",
  text: "Note",
  polygon: "Polygon",
  polyline: "Polyline",
  caret: "Caret",
  link: "Link",
  unsupported: "Not editable here",
};

export interface AnnotationPanelProps {
  session: DocumentSession;
  onGoToPage: (index: number) => void;
}

export function AnnotationPanel({ session, onGoToPage }: AnnotationPanelProps) {
  const state = useStore(session.store, (value) => value);
  const annotations = state.annotations ?? [];
  const pageIndexOf = useCallback(
    (ref: PageRef | undefined): number => {
      if (ref === undefined) return 0;
      const key = JSON.stringify(ref);
      const index = state.pages.findIndex((page) => JSON.stringify(page.ref) === key);
      return index < 0 ? 0 : index;
    },
    [state.pages],
  );

  useEffect(() => {
    if (state.status === "ready") void session.refreshAnnotations();
  }, [session, state.status, state.dirty]);

  const counts = new Map<string, number>();
  for (const annotation of annotations) {
    counts.set(annotation.subtype, (counts.get(annotation.subtype) ?? 0) + 1);
  }

  if (annotations.length === 0) {
    return (
      <p className="panel__empty">
        This document has no annotations. Pick a tool and drag on a page to add one.
      </p>
    );
  }

  const selectedKey =
    state.selectedAnnotation === null ? null : JSON.stringify(state.selectedAnnotation);

  return (
    <div className="annotation-list">
      <p className="annotation-list__summary">
        {annotations.length} annotation{annotations.length === 1 ? "" : "s"}
        {counts.size > 0
          ? ` · ${[...counts]
              .map(([kind, count]) => `${KIND_LABELS[kind] ?? kind} ×${count}`)
              .join(", ")}`
          : ""}
      </p>
      <ul className="annotation-list__items">
        {annotations.map((annotation: Annotation) => {
          const key = JSON.stringify(annotation.ref as AnnotationRef);
          return (
            <li
              key={key}
              className={`annotation-list__item${selectedKey === key ? " is-selected" : ""}`}
            >
              <button
                type="button"
                className="annotation-list__main"
                onClick={() => {
                  session.selectAnnotation(annotation.ref);
                  onGoToPage(pageIndexOf(annotation.page));
                }}
              >
                <span
                  className={`annotation-list__kind annotation-list__kind--${annotation.subtype}`}
                >
                  {KIND_LABELS[annotation.subtype] ?? annotation.subtype}
                </span>
                <span className="annotation-list__meta">
                  Page {pageIndexOf(annotation.page) + 1}
                  {annotation.contents !== undefined && annotation.contents !== ""
                    ? ` · ${String(annotation.contents).slice(0, 60)}`
                    : ""}
                </span>
              </button>
              <div className="annotation-list__tools">
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    const page = state.pages[pageIndexOf(annotation.page)];
                    if (page !== undefined)
                      void session.duplicateAnnotation(page.ref, annotation.ref);
                  }}
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  className="link-btn link-btn--danger"
                  onClick={() => {
                    const page = state.pages[pageIndexOf(annotation.page)];
                    if (page !== undefined) void session.deleteAnnotation(page.ref, annotation.ref);
                  }}
                >
                  Delete
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
