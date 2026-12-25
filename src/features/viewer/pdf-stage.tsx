/**
 * The document stage.
 *
 * Virtualised, so a 150-page fixture mounts only the pages the viewport touches.
 * Owns the pointer interactions that turn a drag into a real PDF edit, and the
 * overlay geometry that shows selection, pending redactions and search results.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Annotation, AnnotationRef, PdfQuad, PdfRotation, TextLayout } from "@embedpdf/engine";

import { useStore } from "../../lib/store.ts";
import { ICONS } from "../../components/ui/icon-set.ts";
import type { PageBox, PagePoint, PdfPageInfo } from "../../pdf/engine/types.ts";
import { widgetRectOf } from "../../pdf/engine/types.ts";
import type { DocumentSession, ResolvedLineStyle, TextEditTarget } from "../documents/session.ts";
import { fontBoxMetrics } from "../text-edit/font-metrics.ts";
import type { ObservedLineRun } from "../text-edit/line-metrics.ts";
import { mapTextToRuns, type StyledTextRun } from "../text-edit/line-style.ts";
import {
  layoutPages,
  offsetForPage,
  pageAtOffset,
  visibleRange,
  type PagePlacement,
} from "./page-layout.ts";
import { FormWidget } from "../forms/form-widget.tsx";
import { PageSurface } from "./page-surface.tsx";
import { overlayMatrix, quadToPixels } from "./page-overlay.ts";
import { fontFaceCss } from "../annotations/tools.ts";
import { readAreaLuminance } from "../text-edit/text-color.ts";

export interface PdfStageProps {
  session: DocumentSession;
  /** Set while a drag is in progress, so the page organizer can disable itself. */
  onBusyChange?: (busy: boolean) => void;
}

type DragState =
  | { kind: "none" }
  | {
      kind: "drag";
      tool: string;
      pageIndex: number;
      start: PagePoint;
      current: PagePoint;
      points: PagePoint[];
    }
  | {
      kind: "pan";
      startY: number;
      startX: number;
      scrollTop: number;
      scrollLeft: number;
    };

interface PageText {
  layout: TextLayout | null;
  loading: boolean;
}

/** Annotation kinds that a click on the page selects as an object. */
const OBJECT_KINDS = new Set([
  "free-text",
  "freetext",
  "square",
  "circle",
  "line",
  "ink",
  "stamp",
  "highlight",
  "underline",
  "strikeout",
]);

/** Kinds whose box can be resized by dragging a corner handle. */
const RESIZABLE_KINDS = new Set(["free-text", "freetext", "square", "circle", "stamp"]);

interface ObjectDragState {
  pageIndex: number;
  ref: AnnotationRef;
  annotation: Annotation;
  mode: "move" | "resize";
  handle: "nw" | "ne" | "sw" | "se";
  startClient: { x: number; y: number };
  startRect: PageBox;
  preview: PageBox;
}

/** Convert a screen-pixel delta into page points for one placement. */
function clientDeltaToPage(placement: PagePlacement, dxCss: number, dyCss: number): PagePoint {
  const origin = pagePointToCss(placement, { x: 0, y: 0 });
  const ex = pagePointToCss(placement, { x: 1, y: 0 });
  const ey = pagePointToCss(placement, { x: 0, y: 1 });
  const vx = { x: ex.left - origin.left, y: ex.top - origin.top };
  const vy = { x: ey.left - origin.left, y: ey.top - origin.top };
  const ax = (dxCss * vx.x + dyCss * vx.y) / (vx.x * vx.x + vx.y * vx.y || 1);
  const ay = (dxCss * vy.x + dyCss * vy.y) / (vy.x * vy.x + vy.y * vy.y || 1);
  return { x: ax, y: ay };
}

/** Keep an object's box inside the page and at a usable minimum size. */
function clampBox(box: PageBox, pageSize: { width: number; height: number }): PageBox {
  const width = Math.max(8, Math.min(box.width, pageSize.width));
  const height = Math.max(8, Math.min(box.height, pageSize.height));
  return {
    x: Math.max(0, Math.min(box.x, pageSize.width - width)),
    y: Math.max(0, Math.min(box.y, pageSize.height - height)),
    width,
    height,
  };
}

/** The smallest box that covers every segment of a line. */
function unionOfRects(rects: readonly PageBox[]): PageBox {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const rect of rects) {
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** The largest font size among the layout runs a character range touches. */
function fontSizeForRange(layout: TextLayout, range: { start: number; count: number }): number {
  let size = 0;
  const runs = layout.runs as ReadonlyArray<{
    start: number;
    glyphs: readonly unknown[];
    fontSize?: number;
  }>;
  const from = range.start;
  const to = range.start + range.count;
  for (const run of runs) {
    const runEnd = run.start + run.glyphs.length;
    if (runEnd <= from || run.start >= to) continue;
    if (run.fontSize !== undefined) size = Math.max(size, run.fontSize);
  }
  return size > 0 ? size : 11;
}

/** The loose upper-left corner of one layout glyph, when it has geometry. */
function glyphUpperLeft(glyph: unknown): PagePoint | null {
  if (glyph === null || typeof glyph !== "object") return null;
  const loose = (glyph as { loose?: unknown }).loose;
  if (loose === null || loose === undefined || typeof loose !== "object") return null;
  if ("upperLeft" in loose) {
    const corner = (loose as { upperLeft?: { x?: unknown; y?: unknown } }).upperLeft;
    if (typeof corner?.x === "number" && typeof corner?.y === "number") {
      return { x: corner.x, y: corner.y };
    }
    return null;
  }
  if ("x" in loose && "y" in loose) {
    const rect = loose as { x?: unknown; y?: unknown };
    if (typeof rect.x === "number" && typeof rect.y === "number") {
      return { x: rect.x, y: rect.y };
    }
  }
  return null;
}

/**
 * The line's own layout runs, clipped to its character range, with their
 * glyph geometry. The session measures each run's face, colour and spacing
 * from this before anything is redacted.
 */
function observedRunsForLine(
  layout: TextLayout,
  line: { start: number; count: number },
  text: string,
): ObservedLineRun[] {
  const runs: ObservedLineRun[] = [];
  const lineEnd = line.start + line.count;
  const layoutRuns = layout.runs as ReadonlyArray<{
    start: number;
    glyphs: readonly unknown[];
    fontSize?: number;
    rotation?: number;
    rect: PageBox;
  }>;
  for (const run of layoutRuns) {
    const from = Math.max(line.start, run.start);
    const to = Math.min(lineEnd, run.start + run.glyphs.length);
    if (to <= from) continue;
    if (run.fontSize === undefined || run.fontSize < 2) continue;
    const runText = text.slice(from - line.start, to - line.start);
    const glyphs = run.glyphs.slice(from - run.start, to - run.start);
    if (runText.trim() === "") continue;
    const firstGlyph = glyphs.find((glyph) => glyphUpperLeft(glyph) !== null);
    const anchor =
      firstGlyph === undefined
        ? { x: run.rect.x, y: run.rect.y }
        : (glyphUpperLeft(firstGlyph) ?? { x: run.rect.x, y: run.rect.y });
    runs.push({
      offset: from - line.start,
      length: to - from,
      text: runText,
      fontSize: run.fontSize,
      rotation: run.rotation ?? 0,
      glyphs,
      rect: run.rect,
      anchor,
    });
  }
  return runs;
}

/** Map a page-space box to CSS pixels for one page placement, rotation included. */
function pageBoxToCss(
  placement: PagePlacement,
  rect: PageBox,
): {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Degrees the page's reading direction is turned on screen. */
  angle: number;
} {
  const transform = overlayMatrix(
    placement.page,
    placement.renderWidth,
    placement.page.rotation as PdfRotation,
  );
  // renderWidth is device pixels; the page element is CSS pixels.
  const ratio = placement.renderWidth / placement.cssWidth;
  const toCss = (point: PagePoint): { x: number; y: number } => {
    const pixel = transform.pageToPixels(point);
    return { x: pixel.x / ratio, y: pixel.y / ratio };
  };
  const tl = toCss({ x: rect.x, y: rect.y });
  const tr = toCss({ x: rect.x + rect.width, y: rect.y });
  const bl = toCss({ x: rect.x, y: rect.y + rect.height });
  return {
    left: tl.x,
    top: tl.y,
    width: Math.hypot(tr.x - tl.x, tr.y - tl.y),
    height: Math.hypot(bl.x - tl.x, bl.y - tl.y),
    angle: (Math.atan2(tr.y - tl.y, tr.x - tl.x) * 180) / Math.PI,
  };
}

/** Map one page-space point to CSS pixels for a page placement, rotation included. */
function pagePointToCss(placement: PagePlacement, point: PagePoint): { left: number; top: number } {
  const transform = overlayMatrix(
    placement.page,
    placement.renderWidth,
    placement.page.rotation as PdfRotation,
  );
  const ratio = placement.renderWidth / placement.cssWidth;
  const pixel = transform.pageToPixels(point);
  return { left: pixel.x / ratio, top: pixel.y / ratio };
}

export function PdfStage({ session, onBusyChange }: PdfStageProps) {
  const state = useStore(session.store, (value) => value);
  const document = session.document;
  const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  const layout = useMemo(
    () => layoutPages(state.pages, state.scale, dpr),
    [state.pages, state.scale, dpr],
  );
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [range, setRange] = useState({ first: 0, last: -1 });
  const rangeRef = useRef(range);
  const layoutRef = useRef(layout);
  const viewportRef = useRef(viewport);
  const [drag, setDrag] = useState<DragState>({ kind: "none" });
  const [texts, setTexts] = useState<Map<string, PageText>>(new Map());
  const [selection, setSelection] = useState<{
    pageIndex: number;
    segments: Array<{ rect: PageBox; quad: PdfQuad }>;
  } | null>(null);
  const [editingBox, setEditingBox] = useState<{
    pageIndex: number;
    ref: AnnotationRef | null;
    rect: PageBox;
  } | null>(null);
  const [editingText, setEditingText] = useState("");
  const [editingInk, setEditingInk] = useState("#101828");
  // An annotation being moved or resized on the page. The engine write lands
  // on release, so dragging stays at frame rate and the page redraws once.
  const [objectDrag, setObjectDrag] = useState<ObjectDragState | null>(null);
  const objectDragRef = useRef<ObjectDragState | null>(null);
  // One line of existing text, open for editing in place. Its text, measured
  // look and caret position live in the session, because the write back is a
  // document operation every path (save, close, unmount) can trigger.
  const textEdit = state.textEdit.editing;
  const textEditStyle = state.textEdit.style;
  const textEditValue = state.textEdit.value;
  const textEditError = state.textEdit.error;
  const textEditBusy = state.textEdit.replacing;
  const textEditCaret = state.textEdit.caret;
  // Once a committed line leaves the editor, the page's new raster may still
  // be drawing. Keeping the line's own text painted at its own geometry until
  // that raster is ready closes the visible gap where the line would vanish.
  const [ghostEdit, setGhostEdit] = useState<{
    pageIndex: number;
    revision: number;
    target: TextEditTarget;
    style: ResolvedLineStyle | null;
    value: string;
  } | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  /** Tracks page changes that came from the user scrolling, not navigation. */
  const navigatedPageRef = useRef(0);
  const scrollDrivenPageRef = useRef<number | null>(null);
  /** The last page revision whose decoded image is on screen, per page. */
  const readyRevisionsRef = useRef<Map<number, number>>(new Map());
  /** Fingers currently down on the stage, for pinch/scroll awareness. */
  const activeTouchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  /** True from the moment a second finger touches until every finger lifts. */
  const multiTouchRef = useRef(false);
  /** A touch that may still become a tap-to-edit if it never moves. */
  const touchTapRef = useRef<{
    pointerId: number;
    pageIndex: number;
    point: PagePoint;
    clientX: number;
    clientY: number;
  } | null>(null);
  // ---- page layout ------------------------------------------------------
  useEffect(() => {
    layoutRef.current = layout;
    viewportRef.current = viewport;
  });

  useEffect(() => {
    const node = scrollRef.current;
    if (node === null) return;
    const measure = (): void => setViewport({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Keep fit modes correct when the container changes size or the mode changes.
  useEffect(() => {
    if (viewport.width > 0 && viewport.height > 0) {
      session.applyFit({ width: viewport.width, height: viewport.height });
    }
  }, [session, viewport.width, viewport.height, layout.placements.length, state.zoomMode]);

  // Follow the active search result. Jump straight there: an animated scroll
  // across a long document mounts and unmounts pages the whole way and makes
  // the result feel late.
  useEffect(() => {
    const { matches, activeIndex } = state.search;
    if (matches.length === 0) return;
    const match = matches[activeIndex];
    if (match === undefined) return;
    const node = scrollRef.current;
    if (node === null) return;
    const target = offsetForPage(layout, match.pageIndex);
    if (target < node.scrollTop || target > node.scrollTop + node.clientHeight * 0.4) {
      node.scrollTo({ top: target, behavior: "auto" });
    }
  }, [state.search, layout]);

  // Follow an explicit page change (page-number input, previous/next, thumbnail
  // or a search jump), while leaving scroll-driven page changes alone.
  useEffect(() => {
    if (state.currentPage === navigatedPageRef.current) return;
    if (scrollDrivenPageRef.current === state.currentPage) {
      scrollDrivenPageRef.current = null;
      navigatedPageRef.current = state.currentPage;
      return;
    }
    navigatedPageRef.current = state.currentPage;
    const node = scrollRef.current;
    if (node === null) return;
    node.scrollTo({ top: offsetForPage(layout, state.currentPage), behavior: "auto" });
  }, [state.currentPage, layout]);

  const OVERSCAN_PAGES = 2;

  /**
   * Mounted pages change only when a page boundary crosses the viewport, not
   * on every pixel of scroll: ordinary scrolling inside the same range never
   * re-renders the stage at all.
   */
  const syncRange = useCallback((scrollTop: number): void => {
    const next = visibleRange(
      layoutRef.current,
      scrollTop,
      viewportRef.current.height || 800,
      OVERSCAN_PAGES,
    );
    if (next.first === rangeRef.current.first && next.last === rangeRef.current.last) return;
    rangeRef.current = next;
    setRange(next);
  }, []);

  useEffect(() => {
    const node = scrollRef.current;
    syncRange(node?.scrollTop ?? 0);
  }, [layout, viewport.height, syncRange]);

  const onScroll = useCallback(() => {
    const node = scrollRef.current;
    if (node === null) return;
    syncRange(node.scrollTop);
    const index = pageAtOffset(layoutRef.current, node.scrollTop);
    if (index !== session.store.get().currentPage) {
      scrollDrivenPageRef.current = index;
      session.setCurrentPage(index);
    }
  }, [session, syncRange]);

  // ---- text layouts, loaded once per page and page revision ---------------
  // A write (a replacement, a redaction) changes a page's text geometry, so the
  // cache is keyed by the page's own revision as well: hit-testing can never
  // use a layout from a revision the page no longer has.
  const loadLayout = useCallback(
    async (page: PdfPageInfo, pageIndex: number): Promise<TextLayout | null> => {
      const key = `${JSON.stringify(page.ref)}|${state.pageRevisions[pageIndex] ?? 0}`;
      const cached = texts.get(key);
      if (cached !== undefined) return cached.layout;
      setTexts((current) => new Map(current).set(key, { layout: null, loading: true }));
      try {
        const layoutForPage = await document.page(page.ref).text.layout();
        setTexts((current) => new Map(current).set(key, { layout: layoutForPage, loading: false }));
        return layoutForPage;
      } catch {
        setTexts((current) => new Map(current).set(key, { layout: null, loading: false }));
        return null;
      }
    },
    [document, state.pageRevisions, texts],
  );

  /**
   * Read the visual line under the pointer and open the in-place editor, with
   * the caret at the character nearest the click — like placing the text
   * cursor in a word processor. The whole line is targeted on commit, so
   * replacing it cannot leave half a word behind.
   *
   * The line is read from the engine on every click, never from a cached
   * layout: a write (this session's own replacement, an undo) changes the
   * page's text, and an editor opened on geometry that no longer exists would
   * ask the session to redact the wrong area.
   */
  const beginTextEdit = useCallback(
    async (pageIndex: number, point: PagePoint): Promise<void> => {
      const page = state.pages[pageIndex];
      if (page === undefined) return;
      // A click that just committed another line has started that write. Wait
      // for it to land, so the line is read as the document now has it.
      for (let spin = 0; spin < 150 && session.store.get().textEdit.replacing; spin++) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      let pageLayout: TextLayout;
      let line: { start: number; count: number };
      let text: string;
      try {
        pageLayout = await document.page(page.ref).text.layout();
        const found = pageLayout.lineAt(point);
        if (found === null) return;
        line = found;
        text = await document.page(page.ref).text.slice(line);
      } catch {
        return;
      }
      const segments = pageLayout.segments(line);
      if (segments.length === 0) return;
      // An empty line at the click point means the two reads straddled a
      // write; there is nothing to edit if the line has no text left.
      if (text.trim() === "") return;
      const rect = unionOfRects(segments.map((segment) => segment.rect));
      // Place the caret before the character under the pointer; clicking in a
      // gap between glyphs falls back to the end of the line.
      let initialCaret = text.length;
      const charIndex = pageLayout.charAt(point);
      if (charIndex !== null) {
        const offset = charIndex - line.start;
        if (offset >= 0 && offset <= text.length) initialCaret = offset;
      }
      const target: TextEditTarget = {
        pageIndex,
        rect,
        quadPoints: segments.map((segment) => segment.quad),
        text,
        fontSize: fontSizeForRange(pageLayout, line),
        runs: observedRunsForLine(pageLayout, line, text),
      };
      setSelection(null);
      // The session measures the line, removes its glyphs and opens the
      // editor: the page then draws exactly this line's text, in its own font,
      // colour and position, and the user types over it.
      await session.beginLineEdit(target, initialCaret);
    },
    [document, session, state.pages],
  );

  /**
   * Write the open line back. Every path that could leave a line half written
   * calls this: clicking away, Enter or Escape in the editor, unmounting the
   * workspace, closing the session, saving.
   */
  const commitTextEdit = useCallback(async (): Promise<void> => {
    const before = session.store.get().textEdit;
    const target = before.editing;
    if (target === null) return;
    // Paint the committed line at its own geometry straight away, before the
    // editor unmounts: the page's new raster is drawn in the worker after the
    // write, and this keeps the written text visible until that raster lands.
    const expected = (session.store.get().pageRevisions[target.pageIndex] ?? 0) + 1;
    setGhostEdit({
      pageIndex: target.pageIndex,
      revision: expected,
      target,
      style: before.style,
      value: before.value,
    });
    const committed = await session.commitLineEdit();
    if (!committed) {
      setGhostEdit((current) =>
        current !== null && current.pageIndex === target.pageIndex ? null : current,
      );
      return;
    }
    const revision = session.store.get().pageRevisions[target.pageIndex] ?? expected;
    if ((readyRevisionsRef.current.get(target.pageIndex) ?? -1) >= revision) {
      setGhostEdit((current) =>
        current !== null && current.pageIndex === target.pageIndex ? null : current,
      );
    }
  }, [session]);

  const handlePageImageReady = useCallback((pageIndex: number, revision: number): void => {
    readyRevisionsRef.current.set(pageIndex, revision);
    setGhostEdit((current) => {
      if (current === null || current.pageIndex !== pageIndex) return current;
      return revision >= current.revision ? null : current;
    });
  }, []);

  // ---- annotations, loaded lazily for the overlay -----------------------
  useEffect(() => {
    if (state.status === "ready") void session.refreshAnnotations();
  }, [session, state.status]);

  // ---- pointer interactions ---------------------------------------------
  const beginDrag = useCallback(
    (pageIndex: number, point: PagePoint, tool: string) => {
      setDrag({ kind: "drag", tool, pageIndex, start: point, current: point, points: [point] });
      onBusyChange?.(true);
    },
    [onBusyChange],
  );

  const handlePointerDown = useCallback(
    (event: React.PointerEvent, pageIndex: number, point: PagePoint) => {
      const tool = state.activeTool;
      if (event.button !== 0 && event.pointerType === "mouse") return;
      // A second finger is a pinch or a two-finger gesture, never a drag: let
      // the browser handle it (the stage allows pinch-zoom) instead of
      // starting a selection rectangle under the pinch.
      if (event.pointerType === "touch") {
        if (activeTouchesRef.current.size > 1 || multiTouchRef.current) return;
      } else {
        (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
      }

      if (tool === "pan") {
        // Touch panning is the browser's own scroll (the stage allows it with
        // touch-action), so a finger never drives a manual drag.
        if (event.pointerType === "touch") return;
        const node = scrollRef.current;
        setDrag({
          kind: "pan",
          startY: event.clientY,
          startX: event.clientX,
          scrollTop: node?.scrollTop ?? 0,
          scrollLeft: node?.scrollLeft ?? 0,
        });
        onBusyChange?.(true);
        return;
      }
      if (tool === "textedit") {
        // The editor opens on the line under the pointer; no drag is needed.
        if (event.pointerType === "touch") {
          // Defer to the tap's end so a pinch that starts with one finger
          // does not open an editor on whatever the first finger touched.
          touchTapRef.current = {
            pointerId: event.pointerId,
            pageIndex,
            point,
            clientX: event.clientX,
            clientY: event.clientY,
          };
          return;
        }
        event.preventDefault();
        void beginTextEdit(pageIndex, point);
        return;
      }
      if (tool === "select") {
        setSelection(null);
        if (event.pointerType === "touch") {
          // On a touch screen a single finger scrolls the page (the browser
          // owns that gesture) and a tap edits the line under it. A drag does
          // not paint a selection rectangle over the page.
          touchTapRef.current = {
            pointerId: event.pointerId,
            pageIndex,
            point,
            clientX: event.clientX,
            clientY: event.clientY,
          };
          return;
        }
        beginDrag(pageIndex, point, "select");
        return;
      }
      if (
        tool === "highlight" ||
        tool === "underline" ||
        tool === "strikeout" ||
        tool === "redact"
      ) {
        setSelection(null);
        beginDrag(pageIndex, point, tool);
        return;
      }
      beginDrag(pageIndex, point, tool);
    },
    [beginDrag, beginTextEdit, onBusyChange, state.activeTool],
  );

  /** Double-clicking existing text edits it, in the read-oriented tools. */
  const handleDoubleClick = useCallback(
    (event: React.MouseEvent, pageIndex: number, point: PagePoint) => {
      const tool = state.activeTool;
      if (tool !== "select" && tool !== "pan" && tool !== "textedit") return;
      event.preventDefault();
      void beginTextEdit(pageIndex, point);
    },
    [beginTextEdit, state.activeTool],
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent, pageIndex: number, point: PagePoint) => {
      setDrag((current) => {
        if (current.kind === "pan") {
          const node = scrollRef.current;
          if (node !== null) {
            node.scrollTop = current.scrollTop - (event.clientY - current.startY);
            node.scrollLeft = current.scrollLeft - (event.clientX - current.startX);
          }
          return current;
        }
        if (current.kind !== "drag" || current.pageIndex !== pageIndex) return current;
        if (current.tool === "ink") {
          return { ...current, current: point, points: [...current.points, point] };
        }
        return { ...current, current: point };
      });
    },
    [],
  );

  /** The object annotation under a page point, if any. */
  const annotationAt = useCallback(
    (pageIndex: number, point: PagePoint): Annotation | null => {
      const page = state.pages[pageIndex];
      const annotations = session.store.get().annotations ?? [];
      if (page === undefined) return null;
      const pageKey = JSON.stringify(page.ref);
      for (let index = annotations.length - 1; index >= 0; index--) {
        const annotation = annotations[index];
        if (annotation === undefined) continue;
        if (!OBJECT_KINDS.has(annotation.subtype)) continue;
        if (JSON.stringify(annotation.page) !== pageKey) continue;
        const rect = annotation.rect;
        const pad = 4;
        if (
          point.x >= rect.x - pad &&
          point.x <= rect.x + rect.width + pad &&
          point.y >= rect.y - pad &&
          point.y <= rect.y + rect.height + pad
        ) {
          return annotation;
        }
      }
      return null;
    },
    [session, state.pages],
  );

  const beginObjectDrag = useCallback(
    (
      event: React.PointerEvent,
      placement: PagePlacement,
      annotation: Annotation,
      mode: ObjectDragState["mode"],
      handle: ObjectDragState["handle"],
    ): void => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      event.preventDefault();
      event.stopPropagation();
      try {
        (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      } catch {
        // Capture is a nicety; dragging still works through bubbling events.
      }
      const next: ObjectDragState = {
        pageIndex: placement.index,
        ref: annotation.ref,
        annotation,
        mode,
        handle,
        startClient: { x: event.clientX, y: event.clientY },
        startRect: { ...annotation.rect },
        preview: { ...annotation.rect },
      };
      objectDragRef.current = next;
      setObjectDrag(next);
    },
    [],
  );

  const moveObjectDrag = useCallback(
    (event: React.PointerEvent, placement: PagePlacement): void => {
      const current = objectDragRef.current;
      if (current === null) return;
      const delta = clientDeltaToPage(
        placement,
        event.clientX - current.startClient.x,
        event.clientY - current.startClient.y,
      );
      const start = current.startRect;
      let next: PageBox;
      if (current.mode === "move") {
        next = { ...start, x: start.x + delta.x, y: start.y + delta.y };
      } else {
        let x = start.x;
        let y = start.y;
        let width = start.width;
        let height = start.height;
        if (current.handle === "nw" || current.handle === "sw") {
          const right = start.x + start.width;
          x = start.x + delta.x;
          width = right - x;
          if (width < 8) {
            x = right - 8;
            width = 8;
          }
        } else {
          width = start.width + delta.x;
          if (width < 8) width = 8;
        }
        if (current.handle === "nw" || current.handle === "ne") {
          const bottom = start.y + start.height;
          y = start.y + delta.y;
          height = bottom - y;
          if (height < 8) {
            y = bottom - 8;
            height = 8;
          }
        } else {
          height = start.height + delta.y;
          if (height < 8) height = 8;
        }
        next = { x, y, width, height };
      }
      next = clampBox(next, placement.page.size);
      const previous = current.preview;
      if (
        Math.abs(previous.x - next.x) < 0.01 &&
        Math.abs(previous.y - next.y) < 0.01 &&
        Math.abs(previous.width - next.width) < 0.01 &&
        Math.abs(previous.height - next.height) < 0.01
      ) {
        return;
      }
      const updated = { ...current, preview: next };
      objectDragRef.current = updated;
      setObjectDrag(updated);
    },
    [],
  );

  const endObjectDrag = useCallback(
    async (event: React.PointerEvent): Promise<void> => {
      const current = objectDragRef.current;
      objectDragRef.current = null;
      try {
        (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
      } catch {
        // The browser releases the pointer on its own at pointerup.
      }
      setObjectDrag(null);
      if (current === null) return;
      const before = current.startRect;
      const after = current.preview;
      if (
        Math.abs(before.x - after.x) < 0.05 &&
        Math.abs(before.y - after.y) < 0.05 &&
        Math.abs(before.width - after.width) < 0.05 &&
        Math.abs(before.height - after.height) < 0.05
      ) {
        return;
      }
      await session.updateAnnotation(current.annotation.page, current.ref, { rect: after });
    },
    [session],
  );

  const finishDrag = useCallback(
    async (event: React.PointerEvent, pageIndex: number, point: PagePoint) => {
      if (event.pointerType === "touch") {
        const tap = touchTapRef.current;
        if (tap !== null && tap.pointerId === event.pointerId) {
          touchTapRef.current = null;
          const moved = Math.hypot(event.clientX - tap.clientX, event.clientY - tap.clientY);
          // A tap (not a scroll or pinch) selects an object, or else edits the
          // line of text under it.
          if (!multiTouchRef.current && moved < 8) {
            const hit = annotationAt(tap.pageIndex, tap.point);
            if (hit !== null) session.selectAnnotation(hit.ref);
            else {
              session.selectAnnotation(null);
              void beginTextEdit(tap.pageIndex, tap.point);
            }
          }
          return;
        }
        if (multiTouchRef.current || activeTouchesRef.current.size > 1) {
          setDrag((current) => (current.kind === "none" ? current : { kind: "none" }));
          onBusyChange?.(false);
          return;
        }
      }
      const current = drag;
      setDrag({ kind: "none" });
      onBusyChange?.(false);
      if (current.kind !== "drag") return;
      const page = state.pages[pageIndex];
      if (page === undefined) return;
      const style = state.toolStyle;
      const { tool, start, points } = current;
      const end = point;

      const box: PageBox = {
        x: Math.min(start.x, end.x),
        y: Math.min(start.y, end.y),
        width: Math.abs(end.x - start.x),
        height: Math.abs(end.y - start.y),
      };

      if (
        tool === "select" ||
        tool === "highlight" ||
        tool === "underline" ||
        tool === "strikeout" ||
        tool === "redact"
      ) {
        // A click (no drag) with the select tool selects an object under
        // the pointer, or enters in-place editing on the text under it — no
        // tool switch, no dialog.
        if (tool === "select" && box.width < 2 && box.height < 2) {
          const hit = annotationAt(pageIndex, point);
          if (hit !== null) {
            session.selectAnnotation(hit.ref);
            return;
          }
          session.selectAnnotation(null);
          void beginTextEdit(pageIndex, point);
          return;
        }
        const pageLayout = await loadLayout(page, pageIndex);
        if (pageLayout === null) return;
        const from = pageLayout.charAt(start);
        const to = pageLayout.charAt(end);
        let range = null;
        if (from !== null && to !== null) {
          range = { start: Math.min(from, to), count: Math.abs(to - from) + 1 };
        } else if (from !== null) {
          const word = pageLayout.wordAt(from);
          if (word !== null) range = word;
        }
        if (range === null) {
          if (tool === "redact" && box.width > 2 && box.height > 2) {
            await session.addRedactionMark({
              pageIndex,
              rect: box,
              fromText: false,
            });
          }
          return;
        }
        const segments = pageLayout.segments(range).map((segment) => ({
          rect: segment.rect,
          quad: segment.quad,
        }));
        setSelection({ pageIndex, segments });
        if (tool === "select") return;

        if (tool === "redact") {
          await session.addRedactionMark({
            pageIndex,
            rect: box,
            fromText: true,
            quadPoints: segments.map((segment) => segment.quad),
          });
          return;
        }

        const subtype =
          tool === "highlight" ? "highlight" : tool === "underline" ? "underline" : "strikeout";
        await session.createAnnotation(page.ref, {
          subtype,
          quadPoints: segments.map((segment) => segment.quad) as never,
          color: subtype === "highlight" ? "#ffd400" : style.color,
        } as never);
        return;
      }

      if (tool === "freetext") {
        // Clicking with the text tool adds a ready-to-type box; dragging
        // sets its own width and height.
        const click = box.width < 6 && box.height < 6;
        const width = click ? Math.min(200, Math.max(40, page.size.width - 16)) : box.width;
        const height = click ? 36 : box.height;
        const targetBox: PageBox = click
          ? {
              x: Math.max(8, Math.min(start.x, page.size.width - width - 8)),
              y: Math.max(8, Math.min(start.y, page.size.height - height - 8)),
              width,
              height,
            }
          : box;
        // The text is going on the page itself, so its default colour has to
        // contrast with the page at that spot, not with the app's theme: a
        // dark page must get light text or the new box would be invisible.
        let fontColor = "#101828";
        try {
          const luminance = await readAreaLuminance(document, page.ref, targetBox, page.size);
          if (luminance !== null && luminance < 128) fontColor = "#ffffff";
        } catch {
          // Keep the default ink when the page cannot be sampled.
        }
        const created = await session.createAnnotation(page.ref, {
          subtype: "free-text",
          box: targetBox,
          contents: "",
          fontSize: style.fontSize,
          fontFamily: style.fontFamily,
          textAlign: style.textAlign,
          fontColor,
          color: style.color,
          strokeWidth: 0,
        } as never);
        if (created !== null) {
          setEditingBox({ pageIndex, ref: created.ref, rect: targetBox });
          setEditingText("");
          setEditingInk(fontColor);
        }
        return;
      }

      if (box.width < 2 || box.height < 2) return;

      if (tool === "square" || tool === "circle") {
        await session.createAnnotation(page.ref, {
          subtype: tool,
          box,
          color: style.color,
          interiorColor: style.fillColor,
          strokeWidth: style.strokeWidth,
          opacity: style.opacity,
        } as never);
        return;
      }

      if (tool === "line") {
        await session.createAnnotation(page.ref, {
          subtype: "line",
          linePoints: { start, end },
          color: style.color,
          strokeWidth: style.strokeWidth,
        } as never);
        return;
      }

      if (tool === "ink") {
        if (points.length < 2) return;
        await session.createAnnotation(page.ref, {
          subtype: "ink",
          inkList: [points],
          color: style.color,
          strokeWidth: style.strokeWidth,
          opacity: style.opacity,
        } as never);
        return;
      }

      if (tool === "redact") {
        await session.addRedactionMark({ pageIndex, rect: box, fromText: false });
        return;
      }

      if (tool === "stamp" || tool === "signature") {
        // Images are placed through the toolbar's file picker, not by dragging.
        return;
      }
    },
    [
      annotationAt,
      beginTextEdit,
      document,
      drag,
      loadLayout,
      onBusyChange,
      session,
      state.pages,
      state.toolStyle,
    ],
  );

  /** A browser-owned scroll/pinch or a lost touch cancels whatever was dragging. */
  const cancelPointerGesture = useCallback((): void => {
    touchTapRef.current = null;
    setDrag((current) => (current.kind === "none" ? current : { kind: "none" }));
    onBusyChange?.(false);
  }, [onBusyChange]);

  const handleTouchPointerDown = useCallback(
    (event: React.PointerEvent): void => {
      if (event.pointerType !== "touch") return;
      activeTouchesRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (activeTouchesRef.current.size > 1) {
        multiTouchRef.current = true;
        cancelPointerGesture();
      }
    },
    [cancelPointerGesture],
  );

  const handleTouchPointerEnd = useCallback((event: React.PointerEvent): void => {
    if (event.pointerType !== "touch") return;
    activeTouchesRef.current.delete(event.pointerId);
    if (activeTouchesRef.current.size === 0) multiTouchRef.current = false;
  }, []);

  // ---- overlays ---------------------------------------------------------
  const renderOverlay = useCallback(
    (placement: PagePlacement): React.ReactNode => {
      if (placement.page.size.width === 0) return null;
      const transform = overlayMatrix(
        placement.page,
        placement.renderWidth,
        placement.page.rotation as PdfRotation,
      );
      const parts: React.ReactNode[] = [];

      // Search highlights
      for (const [index, match] of state.search.matches.entries()) {
        if (match.pageIndex !== placement.index) continue;
        const active = index === state.search.activeIndex;
        for (const segment of match.segments) {
          parts.push(
            <polygon
              key={`search-${index}-${parts.length}`}
              points={quadToPixels(transform, segment.quad as PdfQuad)}
              className={
                active ? "overlay-hit overlay-hit--active" : "overlay-hit overlay-hit--result"
              }
            />,
          );
        }
      }

      // Live text selection
      if (selection !== null && selection.pageIndex === placement.index) {
        for (const [index, segment] of selection.segments.entries()) {
          parts.push(
            <polygon
              key={`selection-${index}`}
              points={quadToPixels(transform, segment.quad as PdfQuad)}
              className="overlay-selection"
            />,
          );
        }
      }

      // Pending redaction marks
      for (const [index, mark] of state.redaction.marks.entries()) {
        if (mark.pageIndex !== placement.index) continue;
        const box = transform.pageToPixels(mark.rect);
        parts.push(
          <g key={`redact-${index}`} className="overlay-redaction">
            <rect x={box.x} y={box.y} width={box.width} height={box.height} />
            {mark.fromText ? null : (
              <text x={box.x + 6} y={box.y + 14} className="overlay-redaction__label">
                pending
              </text>
            )}
          </g>,
        );
      }

      // The annotation the user is dragging, before it exists
      if (drag.kind === "drag" && drag.pageIndex === placement.index) {
        const box = transform.pageToPixels({
          x: Math.min(drag.start.x, drag.current.x),
          y: Math.min(drag.start.y, drag.current.y),
          width: Math.abs(drag.current.x - drag.start.x),
          height: Math.abs(drag.current.y - drag.start.y),
        });
        const isRedact = drag.tool === "redact";
        parts.push(
          <rect
            key="drag"
            x={box.x}
            y={box.y}
            width={box.width}
            height={box.height}
            className={isRedact ? "overlay-drag overlay-drag--redact" : "overlay-drag"}
          />,
        );
        if (drag.tool === "ink" && drag.points.length > 1) {
          const path = drag.points
            .map((point, index) => {
              const pixel = transform.pageToPixels(point);
              return `${index === 0 ? "M" : "L"}${pixel.x} ${pixel.y}`;
            })
            .join(" ");
          parts.push(
            <path
              key="ink"
              d={path}
              className="overlay-drag overlay-drag--ink"
              strokeWidth={state.toolStyle.strokeWidth}
              stroke={state.toolStyle.color}
            />,
          );
        }
      }

      return parts;
    },
    [drag, selection, state.redaction.marks, state.search, state.toolStyle],
  );

  // ---- form widgets + the in-place line editor ---------------------------
  const renderHtmlOverlay = (placement: PagePlacement): React.ReactNode => {
    const fields = state.forms;
    const nodes: React.ReactNode[] = [];
    if (fields !== null) {
      for (const field of fields) {
        for (const widget of field.widgets ?? []) {
          const page = widget.page;
          if (page === undefined) continue;
          if (JSON.stringify(page) !== JSON.stringify(placement.page.ref)) continue;
          nodes.push(
            <FormWidget
              key={`${field.name}-${nodes.length}`}
              field={field}
              scale={state.scale}
              rect={widgetRectOf(widget)}
              onValue={(value) => void session.setFormValue(field.ref, value)}
            />,
          );
        }
      }
    }
    if (ghostEdit !== null && ghostEdit.pageIndex === placement.index) {
      nodes.push(
        <CommittedLineGhost
          key="text-edit-ghost"
          placement={placement}
          target={ghostEdit.target}
          style={ghostEdit.style}
          value={ghostEdit.value}
        />,
      );
    }
    // The selected object: a gold outline, corner handles for resizing and a
    // delete button. Only one layer of chrome, and only when an object is
    // selected — the page itself stays untouched.
    if (textEdit === null && editingBox === null && state.selectedAnnotation !== null) {
      const selectedKey = JSON.stringify(state.selectedAnnotation);
      const pageKey = JSON.stringify(placement.page.ref);
      const selected = (state.annotations ?? []).find(
        (annotation) =>
          JSON.stringify(annotation.ref) === selectedKey &&
          JSON.stringify(annotation.page) === pageKey,
      );
      if (selected !== undefined && selected.subtype !== "redact") {
        const dragging =
          objectDrag !== null &&
          objectDrag.pageIndex === placement.index &&
          JSON.stringify(objectDrag.ref) === selectedKey;
        const live = dragging ? objectDrag.preview : selected.rect;
        const cssBox = pageBoxToCss(placement, live);
        const resizable = RESIZABLE_KINDS.has(selected.subtype);
        nodes.push(
          <div
            key="selection"
            className={`selection-box${dragging ? " is-dragging" : ""}`}
            style={{
              left: `${cssBox.left}px`,
              top: `${cssBox.top}px`,
              width: `${Math.max(12, cssBox.width)}px`,
              height: `${Math.max(12, cssBox.height)}px`,
              transform: `rotate(${cssBox.angle}deg)`,
            }}
            onPointerDown={(event) => beginObjectDrag(event, placement, selected, "move", "se")}
            onPointerMove={(event) => moveObjectDrag(event, placement)}
            onPointerUp={(event) => void endObjectDrag(event)}
            onPointerCancel={(event) => void endObjectDrag(event)}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            {resizable
              ? (["nw", "ne", "sw", "se"] as const).map((handle) => (
                  <span
                    key={handle}
                    className={`selection-handle selection-handle--${handle}`}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      beginObjectDrag(event, placement, selected, "resize", handle);
                    }}
                  />
                ))
              : null}
            <button
              type="button"
              className="selection-box__delete"
              aria-label="Delete selected object"
              title="Delete"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                void session.deleteAnnotation(selected.page, selected.ref);
              }}
            >
              <ICONS.trash size={14} />
            </button>
          </div>,
        );
      }
    }
    if (textEdit !== null && textEdit.pageIndex === placement.index) {
      nodes.push(
        <TextLineEditor
          key="text-edit"
          placement={placement}
          target={textEdit}
          style={textEditStyle}
          value={textEditValue}
          busy={textEditBusy}
          error={textEditError}
          initialCaret={textEditCaret}
          onChange={(value) => session.setTextEditValue(value)}
          onCommit={() => void commitTextEdit()}
        />,
      );
    }
    return nodes.length === 0 ? null : <>{nodes}</>;
  };

  const pages = Array.from(
    { length: Math.max(0, range.last - range.first + 1) },
    (_, offset) => range.first + offset,
  ).map((index) => {
    const placement = layout.placements[index];
    if (placement === undefined) return null;
    return (
      <PageSurface
        key={index}
        document={document}
        placement={placement}
        viewRotation={placement.page.rotation as PdfRotation}
        // Only this page's image redraws when this page's content changed: the
        // session bumps one revision per page, not one for the document.
        revision={state.pageRevisions[index] ?? 0}
        onImageReady={(revision) => handlePageImageReady(index, revision)}
        htmlOverlay={renderHtmlOverlay(placement)}
        onPointerDown={(event, point) => handlePointerDown(event, index, point)}
        onPointerMove={(event, point) => handlePointerMove(event, index, point)}
        onPointerUp={(event, point) => void finishDrag(event, index, point)}
        onPointerCancel={() => cancelPointerGesture()}
        onDoubleClick={(event, point) => handleDoubleClick(event, index, point)}
      >
        {renderOverlay(placement)}
      </PageSurface>
    );
  });

  useEffect(() => {
    if (state.status === "ready") void session.loadForms();
  }, [session, state.status]);

  return (
    <div
      className="stage"
      ref={scrollRef}
      onScroll={onScroll}
      data-tool={state.activeTool}
      onPointerDownCapture={handleTouchPointerDown}
      onPointerUpCapture={handleTouchPointerEnd}
      onPointerCancelCapture={handleTouchPointerEnd}
    >
      <div
        className="stage__pages"
        style={{ height: layout.totalHeight, width: layout.contentWidth }}
      >
        {pages}
        {editingBox !== null ? (
          <FreeTextEditor
            box={editingBox}
            scale={state.scale}
            text={editingText}
            ink={editingInk}
            onChange={setEditingText}
            onCancel={() => {
              setEditingBox(null);
              setEditingText("");
            }}
            onCommit={async () => {
              const page = state.pages[editingBox.pageIndex];
              if (page === undefined) return;
              if (editingBox.ref === null) {
                await session.createAnnotation(page.ref, {
                  subtype: "free-text",
                  box: editingBox.rect,
                  contents: editingText,
                } as never);
              } else {
                await session.updateAnnotation(page.ref, editingBox.ref, { contents: editingText });
              }
              setEditingBox(null);
              setEditingText("");
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* In-place text editor — the line's own text, not a box over it         */
/* ------------------------------------------------------------------ */

interface TextLineEditorProps {
  placement: PagePlacement;
  target: TextEditTarget;
  /** The line's measured font and ink; `null` keeps the neutral default. */
  style: ResolvedLineStyle | null;
  value: string;
  busy: boolean;
  error: string | null;
  /** Caret position within the line text when the editor opens. */
  initialCaret: number;
  onChange: (value: string) => void;
  onCommit: () => void;
}

/**
 * The line's own text, being typed over.
 *
 * The original glyphs were removed from the page when the editor opened, so
 * this textarea is the only thing that draws the line: it is positioned over
 * the line's exact geometry, in the line's own typeface, type size and ink
 * colour, at the line's measured glyph origin. It draws no background, no
 * border, no shadow and no padding — nothing but text, exactly where the
 * page's text was, with the caret where the user clicked. Typing re-draws the
 * line; committing writes what is typed back into the page content as real,
 * searchable PDF text.
 *
 * There is no dialog, no toolbar, no confirm button: Enter, Escape or clicking
 * anywhere else writes the line. Editing never changes the line's formatting.
 */
function TextLineEditor({
  placement,
  target,
  style,
  value,
  busy,
  error,
  initialCaret,
  onChange,
  onCommit,
}: TextLineEditorProps) {
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  // The draft is local so typing rerenders only this line, not the stage; the
  // session's silent copy is the one commit/save/close read.
  const [draft, setDraft] = useState(value);
  const box = useMemo(() => pageBoxToCss(placement, target.rect), [placement, target.rect]);

  // CSS pixels per page point for this placement; the line's own type size is
  // reproduced exactly, so the text never changes size while it is edited.
  const scale = placement.cssWidth / placement.page.size.width;
  const format = style?.runs[0]?.style;
  const fontPx = Math.max(9, (format?.fontSize ?? target.fontSize ?? 11) * scale);
  const faceName = format?.fontName ?? style?.fontFamily ?? "helvetica";
  const face = useMemo(
    () => fontFaceCss(faceName, format?.weight, format?.italic),
    [faceName, format?.weight, format?.italic],
  );
  const ink = format?.color ?? style?.color ?? "#1a1712";
  const letterSpacingPx = (format?.letterSpacing ?? 0) * scale;
  const horizontalScale = format?.horizontalScale ?? 1;
  const rotation = style?.rotation ?? 0;

  // The line height comes from the resolved font's own ascent and descent, so
  // the textarea's first line box starts exactly where the engine put the
  // original glyphs' line box — the glyph origin, not an approximation.
  const metrics = useMemo(
    () => fontBoxMetrics(face.fontFamily, face.fontWeight, face.fontStyle, fontPx),
    [face, fontPx],
  );
  const lineHeightPx = metrics.lineHeight;

  // The line is drawn from its measured glyph anchor: the first glyph's own
  // upper-left corner. The content rotation and horizontal scale follow the
  // measured run, so an unusual line looks the same while it is edited.
  const anchor = style?.anchor ?? { x: target.rect.x, y: target.rect.y };
  const position = pagePointToCss(placement, anchor);

  // Focus on open with the caret where the user clicked, and again once any
  // in-flight write finishes — the editor can mount while the previous line's
  // commit is still being written, with typing disabled meanwhile.
  useEffect(() => {
    const area = areaRef.current;
    if (area === null || busy) return;
    area.focus();
    if (initialCaret >= 0) area.setSelectionRange(initialCaret, initialCaret);
  }, [busy, initialCaret]);

  // Clicking anywhere outside the editor writes the change. A document capture
  // listener rather than blur alone: some browsers keep focus when a click
  // lands on a non-focusable element, and the same click may legitimately open
  // the editor on another line.
  const commitRef = useRef(onCommit);
  const busyRef = useRef(busy);
  useEffect(() => {
    commitRef.current = onCommit;
    busyRef.current = busy;
  });
  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      if (busyRef.current) return;
      if (event.target instanceof Element && event.target.closest(".text-edit") !== null) return;
      commitRef.current();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  return (
    <div
      className="text-edit"
      style={{
        left: `${position.left}px`,
        top: `${position.top}px`,
        // As wide as the page allows, so a longer line extends instead of
        // being clipped; the element itself paints nothing.
        width: `${Math.max(24, placement.cssWidth - position.left)}px`,
        height: `${lineHeightPx}px`,
        transform: `rotate(${box.angle + rotation}deg) scaleX(${horizontalScale})`,
        transformOrigin: "top left",
      }}
      // Keep clicks inside the editor out of the canvas handlers: the select
      // tool would otherwise start a selection drag or reset the line.
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {/*
        The line's own text, painted by a plain element at the line's own
        geometry and ink. The textarea on top is an input layer whose glyphs
        are transparent, so the text the user sees never depends on how a
        phone browser paints a focused form control: some browsers recolour or
        drop textarea text on a white page (dark mode, forced colours, old
        WebKit), which made the line vanish. The caret is still the textarea's,
        in the line's own ink, and the text stays fully editable and selectable.
      */}
      <span
        className="text-edit__ink"
        aria-hidden="true"
        style={
          {
            fontSize: `${fontPx}px`,
            lineHeight: `${lineHeightPx}px`,
            "--text-edit-ink": ink,
            fontFamily: face.fontFamily,
            fontWeight: face.fontWeight,
            fontStyle: face.fontStyle,
            letterSpacing: `${letterSpacingPx}px`,
          } as React.CSSProperties
        }
      >
        {draft}
      </span>
      <textarea
        ref={areaRef}
        aria-label={`Edit text on page ${target.pageIndex + 1}`}
        rows={1}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        // Enter writes the line, so a touch keyboard should offer "done"
        // rather than a return key that implies a second line.
        enterKeyHint="done"
        value={draft}
        // Not `disabled`: disabled form controls can be recoloured by the
        // browser, and the line must stay the same ink while a write lands.
        readOnly={busy}
        aria-busy={busy || undefined}
        wrap="off"
        style={{
          fontSize: `${fontPx}px`,
          lineHeight: `${lineHeightPx}px`,
          // Transparent glyphs: `.text-edit__ink` paints the visible text. The
          // caret keeps the line's own ink colour.
          color: "transparent",
          WebkitTextFillColor: "transparent",
          caretColor: ink,
          colorScheme: "only light",
          forcedColorAdjust: "none",
          fontFamily: face.fontFamily,
          fontWeight: face.fontWeight,
          fontStyle: face.fontStyle,
          letterSpacing: `${letterSpacingPx}px`,
        }}
        onChange={(event) => {
          setDraft(event.target.value);
          onChange(event.target.value);
        }}
        onBlur={(event) => {
          // Keyboard focus moving away (e.g. Tab) also commits; pointer-driven
          // commits are handled by the document listener above.
          const next = event.relatedTarget;
          if (next instanceof Element && next.closest(".text-edit") !== null) return;
          if (!busy) onCommit();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            // Escape saves, like clicking away — it must not reach the global
            // handler that dismisses search results.
            event.preventDefault();
            event.stopPropagation();
            onCommit();
            return;
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            event.stopPropagation();
            // An IME composition confirms itself with Enter; that keystroke
            // belongs to the composing text, not to a commit of the line.
            // `keyCode === 229` catches the keystroke in browsers that deliver
            // Safari's out-of-order composition end.
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            onCommit();
          }
        }}
      />
      {error !== null ? (
        <p className="text-edit__error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The line just committed, painted at its own geometry while the page's new
 * raster is drawn. It draws exactly the same text, face, size and ink as the
 * editor did, so committing does not make the line vanish for a frame.
 */
function CommittedLineGhost({
  placement,
  target,
  style,
  value,
}: {
  placement: PagePlacement;
  target: TextEditTarget;
  style: ResolvedLineStyle | null;
  value: string;
}) {
  const box = useMemo(() => pageBoxToCss(placement, target.rect), [placement, target.rect]);
  const scale = placement.cssWidth / placement.page.size.width;
  const mapped = useMemo<StyledTextRun[]>(
    () => mapTextToRuns(value, target.text, style?.runs ?? []),
    [value, target.text, style],
  );
  const first = mapped[0]?.style ?? style?.runs[0]?.style;
  const faceName = first?.fontName ?? style?.fontFamily ?? "helvetica";
  const face = useMemo(
    () => fontFaceCss(faceName, first?.weight, first?.italic),
    [faceName, first?.weight, first?.italic],
  );
  const fontPx = Math.max(9, (first?.fontSize ?? target.fontSize ?? 11) * scale);
  const ink = first?.color ?? style?.color ?? "#1a1712";
  const metrics = useMemo(
    () => fontBoxMetrics(face.fontFamily, face.fontWeight, face.fontStyle, fontPx),
    [face, fontPx],
  );
  const anchor = style?.anchor ?? { x: target.rect.x, y: target.rect.y };
  const position = pagePointToCss(placement, anchor);
  const rotation = style?.rotation ?? 0;
  const horizontalScale = first?.horizontalScale ?? 1;
  return (
    <div
      className="text-edit-ghost"
      aria-hidden="true"
      style={{
        left: `${position.left}px`,
        top: `${position.top}px`,
        width: `${Math.max(24, placement.cssWidth - position.left)}px`,
        height: `${metrics.lineHeight}px`,
        transform: `rotate(${box.angle + rotation}deg) scaleX(${horizontalScale})`,
        transformOrigin: "top left",
        pointerEvents: "none",
        whiteSpace: "pre",
        fontSize: `${fontPx}px`,
        lineHeight: `${metrics.lineHeight}px`,
        color: ink,
        fontFamily: face.fontFamily,
        fontWeight: face.fontWeight,
        fontStyle: face.fontStyle,
      }}
    >
      {mapped.map((part, index) => {
        const partFace = fontFaceCss(part.style.fontName, part.style.weight, part.style.italic);
        const partFontPx = Math.max(9, part.style.fontSize * scale);
        return (
          <span
            key={index}
            style={{
              fontFamily: partFace.fontFamily,
              fontWeight: partFace.fontWeight,
              fontStyle: partFace.fontStyle,
              fontSize: `${partFontPx}px`,
              letterSpacing: `${part.style.letterSpacing * scale}px`,
              color: part.style.color,
              WebkitTextFillColor: part.style.color,
            }}
          >
            {part.text}
          </span>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* In-place free-text editor                                           */
/* ------------------------------------------------------------------ */

interface FreeTextEditorProps {
  box: { pageIndex: number; ref: AnnotationRef | null; rect: PageBox };
  /** CSS pixels per page point. */
  scale: number;
  text: string;
  /** The ink the annotation will be written with, shown while typing. */
  ink: string;
  onChange: (text: string) => void;
  onCancel: () => void;
  onCommit: () => void;
}

function FreeTextEditor({
  box,
  scale,
  text,
  ink,
  onChange,
  onCancel,
  onCommit,
}: FreeTextEditorProps) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div
      className="freetext-editor"
      style={{
        left: `${box.rect.x * scale}px`,
        top: `${box.rect.y * scale}px`,
        width: `${Math.max(60, box.rect.width * scale)}px`,
        height: `${Math.max(24, box.rect.height * scale)}px`,
      }}
    >
      <textarea
        ref={ref}
        aria-label="Free text"
        value={text}
        style={{ color: ink, WebkitTextFillColor: ink }}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) onCommit();
        }}
      />
      <div className="freetext-editor__actions">
        <button type="button" className="btn btn--small" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn btn--small btn--primary" onClick={onCommit}>
          Add text
        </button>
      </div>
    </div>
  );
}
