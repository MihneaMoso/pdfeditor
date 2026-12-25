/**
 * One open document, and everything the editor knows about it.
 *
 * The engine stays authoritative: `pages`, `annotations`, `forms` and page order
 * are always re-read from it, and `dirty` is driven by the engine's own mutation
 * events rather than by a guess in the UI. Transient interaction state (a drag
 * in progress, the caret position) lives in components, not here.
 */

import type {
  Annotation,
  AnnotationDraft,
  AnnotationRef,
  EngineError,
  FormField,
  PageRef,
} from "@embedpdf/engine";

import { normalizeError, PdfError, type PdfErrorCode } from "../../pdf/engine/errors.ts";
import type { AppliedRegion } from "../redaction/redaction-verification.ts";
import type {
  PageBox,
  PagePoint,
  PdfDocumentMetadata,
  PdfFontInfo,
  PdfPageInfo,
  PdfSearchMatch,
} from "../../pdf/engine/types.ts";
import type { PdfDocument } from "../../pdf/engine/pdf-engine-adapter.ts";
import { decideSaveMode, type SaveIntent } from "../../pdf/serialization/save-mode.ts";
import { readTextInRect, verifyRedactedOutput } from "../redaction/redaction-verification.ts";
import {
  replacementReadArea,
  replacementsAfter,
  verifyTextReplacementsOutput,
  type TextReplacement,
} from "../text-edit/text-edit-verification.ts";
import {
  FALLBACK_METRICS,
  measureLineRuns,
  type ObservedLineRun,
} from "../text-edit/line-metrics.ts";
import { mapTextToRuns, type RunFormat, type StyledSourceRun } from "../text-edit/line-style.ts";
import { readLineColors } from "../text-edit/text-color.ts";
import { verifySanitizedOutput } from "./metadata-verification.ts";
import { downloadBytes, withSuffix } from "../../lib/download.ts";
import { canWriteHandle, writeToHandle, type DiskHandle } from "./disk-file.ts";
import { saveToLibrary, type LibraryEntry } from "./library.ts";
import { createStore, type Store } from "../../lib/store.ts";
import {
  DEFAULT_TOOL,
  DEFAULT_TOOL_STYLE,
  FONT_FAMILIES,
  type ToolId,
  type ToolStyle,
} from "../annotations/tools.ts";
import {
  BASE_PX_PER_POINT,
  clampScale,
  fitScale,
  percentToScale,
  scaleToPercent,
  type ZoomMode,
} from "../viewer/zoom.ts";

export type SessionStatus = "loading" | "ready" | "error" | "closed";

const REDACTED_REWRITE_REASON =
  "Redaction removed content from this document. Every save is a full rewrite so the revision that still holds it is never carried along.";

const SANITIZED_REWRITE_REASON =
  "Document metadata was cleared in this session. Every save is a full rewrite so an earlier revision that still holds the metadata is never carried along.";

const TEXT_EDIT_REWRITE_REASON =
  "Existing text was replaced in this session. Every save is a full rewrite so the revision that still holds the original text is never carried along.";

const TEXT_EDITING_REWRITE_REASON =
  "A line of existing text is being edited. Every save is a full rewrite so the revision that still holds the original glyphs is never carried along.";

/** How many measured line styles a session keeps before evicting the oldest. */
const STYLE_CACHE_LIMIT = 128;

/**
 * The fonts a replacement may be written in: every face the document can name
 * for new text, without restrictions. The per-run measurement picks between
 * them by matching each run's real glyph shape and spacing.
 */
async function textFontCandidates(document: PdfDocument): Promise<PdfFontInfo[]> {
  const candidates: PdfFontInfo[] = [];
  try {
    for (const font of await document.listFonts()) {
      if (!font.canChoose || font.restrictions.length > 0) continue;
      candidates.push(font);
    }
  } catch {
    // A document whose fonts cannot be listed: the standard faces still work.
  }
  if (candidates.length > 0) return candidates;
  return FONT_FAMILIES.map((name) => ({
    name,
    source: "standard" as const,
    familyName: name.startsWith("times")
      ? "Times"
      : name.startsWith("courier")
        ? "Courier"
        : "Helvetica",
    postScriptName: null,
    weight: name.includes("bold") ? 700 : 400,
    italic: name.includes("italic") || name.includes("oblique"),
    builtIn: true,
    canChoose: true,
    restrictions: [],
  }));
}

/** How a line looks, as measured from the document itself. */
export interface LineStyle {
  /** The font whose measured shape matches the first run; `helvetica` if unknown. */
  fontFamily: string;
  /** The first run's ink colour, sampled from the rendered page when readable. */
  color: string | null;
  /**
   * The colour behind the line's glyphs, sampled from the same render. The
   * redaction that removes the line fills with it, so the background under
   * the line is kept instead of turning white.
   */
  background?: string | null;
  /** Whether a probe measured the line, rather than the fallback standing in. */
  measured: boolean;
}

const defaultRunFormat = (fontSize: number): RunFormat => ({
  fontName: "helvetica",
  family: "Helvetica",
  weight: 400,
  italic: false,
  fontSize: fontSize > 0 ? fontSize : 11,
  letterSpacing: 0,
  horizontalScale: 1,
  color: "#1a1712",
});

/** The honest fallback when nothing could be measured from the document. */
function fallbackLineStyle(target: TextEditTarget): ResolvedLineStyle {
  const base = defaultRunFormat(target.fontSize);
  const observed: readonly ObservedLineRun[] =
    target.runs.length > 0
      ? target.runs
      : [
          {
            offset: 0,
            length: target.text.length,
            text: target.text,
            fontSize: base.fontSize,
            rotation: 0,
            glyphs: [],
            rect: target.rect,
            anchor: { x: target.rect.x, y: target.rect.y },
          },
        ];
  const runs: StyledSourceRun[] = observed.map((run) => ({
    offset: run.offset,
    length: run.length,
    text: run.text,
    style: {
      ...base,
      fontSize: run.fontSize > 0 ? run.fontSize : base.fontSize,
    },
  }));
  return {
    runs,
    fontFamily: "helvetica",
    color: null,
    background: null,
    measured: false,
    dxRatio: FALLBACK_METRICS.dxRatio,
    dyTopRatio: FALLBACK_METRICS.dyTopRatio,
    anchor: observed[0]?.anchor ?? { x: target.rect.x, y: target.rect.y },
    rotation: observed[0]?.rotation ?? 0,
  };
}

/**
 * Read a line's per-run font, spacing and ink colour from the document: every
 * candidate face is probed against each run's real glyph geometry, and one
 * render samples each run's ink.
 *
 * All of it is read before any write. Once the original glyphs are redacted
 * there is no ink left to sample, so callers must resolve the style first.
 *
 * `faces` is the session's memo of the document's usable fonts: the engine
 * list is the same until the document changes, so it is read once per
 * document rather than once per line.
 */
async function resolveLineStyle(
  document: PdfDocument,
  page: PdfPageInfo,
  target: TextEditTarget,
  faces: readonly PdfFontInfo[],
): Promise<ResolvedLineStyle> {
  const observed = target.runs;
  if (observed.length === 0) return fallbackLineStyle(target);
  const [colors, measurement] = await Promise.all([
    readLineColors(
      document,
      page.ref,
      observed.map((run) => ({ rect: run.rect, fontSize: run.fontSize })),
      page.size,
    ).catch(() => []),
    (async () => {
      try {
        return await measureLineRuns({
          bytes: await document.download(),
          runs: observed,
          faces,
        });
      } catch {
        return null;
      }
    })(),
  ]);
  const measuredRuns = measurement?.runs ?? [];
  const sampled = colors.map((color) => color ?? { ink: null, background: null });
  const firstColor = sampled[0] ?? { ink: null, background: null };
  const runs: StyledSourceRun[] = observed.map((run, index) => {
    const measuredRun = measuredRuns[index];
    return {
      offset: run.offset,
      length: run.length,
      text: run.text,
      style: {
        fontName: measuredRun?.fontName ?? "helvetica",
        family: measuredRun?.family ?? "Helvetica",
        weight: measuredRun?.weight ?? 400,
        italic: measuredRun?.italic ?? false,
        fontSize: measuredRun?.fontSize ?? (run.fontSize > 0 ? run.fontSize : 11),
        letterSpacing: measuredRun?.letterSpacing ?? 0,
        horizontalScale: measuredRun?.horizontalScale ?? 1,
        color: sampled[index]?.ink ?? "#1a1712",
      },
    };
  });
  return {
    runs,
    fontFamily: runs[0]?.style.fontName ?? "helvetica",
    color: firstColor.ink,
    background: firstColor.background,
    measured: measurement?.measured ?? false,
    dxRatio: measurement?.dxRatio ?? FALLBACK_METRICS.dxRatio,
    dyTopRatio: measurement?.dyTopRatio ?? FALLBACK_METRICS.dyTopRatio,
    anchor: measurement?.anchor ?? observed[0]?.anchor ?? { x: target.rect.x, y: target.rect.y },
    rotation: measurement?.rotation ?? observed[0]?.rotation ?? 0,
  };
}

/**
 * Remove the glyphs of one line from the page, and nothing else.
 *
 * The quads are the line's exact text geometry, so the redaction covers that
 * text and no neighbouring text. It fills nothing, so the page under the line
 * shows through unchanged.
 */
async function redactLine(
  document: PdfDocument,
  page: PdfPageInfo,
  target: TextEditTarget,
  fill: string | null,
): Promise<void> {
  const mark = await document.createAnnotation(page.ref, {
    subtype: "redact",
    quadPoints: target.quadPoints as never,
    // The engine fills the redacted area: `null` paints white, which wipes a
    // dark or coloured page background out from under the line and makes a
    // light replacement invisible. Fill with the sampled background instead.
    interiorColor: fill ?? "#ffffff",
    overlayText: null,
    repeat: false,
  } as never);
  await document.applyRedaction({ annotations: [mark.ref] });
}

/**
 * Write one line of text as real page content: a free-text appearance with
 * rich-text runs, flattened at the line's measured glyph origin.
 *
 * Each run keeps its measured face, size, colour, tracking and horizontal
 * scale, and the line keeps its content rotation. The box is positioned from
 * the first glyph's anchor and the rotation so the new glyphs land exactly
 * where the old ones did. Its width reaches the edge of the page (or is wide
 * enough along a rotated line) so the engine wraps a longer replacement
 * naturally rather than rewriting it into a narrow box. The box paints nothing
 * once flattened.
 */
async function flattenLineText(
  document: PdfDocument,
  page: PdfPageInfo,
  target: TextEditTarget,
  newText: string,
  style: ResolvedLineStyle,
): Promise<void> {
  const sourceRuns = style.runs.length > 0 ? style.runs : fallbackLineStyle(target).runs;
  const mapped = mapTextToRuns(newText, target.text, sourceRuns);
  const first = mapped[0]?.style ?? sourceRuns[0]!.style;
  const toRichStyle = (format: RunFormat) => ({
    family: format.family,
    weight: format.weight,
    italic: format.italic,
    size: format.fontSize,
    color: format.color,
    decoration: [],
    script: "normal",
    letterSpacing: format.letterSpacing,
    horizontalScale: format.horizontalScale,
  });
  const richRuns = mapped.map((run) => ({ text: run.text, style: toRichStyle(run.style) }));
  const contents = richRuns.map((run) => run.text).join("");

  const fontSize = first.fontSize > 0 ? first.fontSize : target.fontSize > 0 ? target.fontSize : 11;
  const maxSize = Math.max(fontSize, ...mapped.map((run) => run.style.fontSize));
  const anchor = style.anchor;
  const rotation = style.rotation;
  const theta = (rotation * Math.PI) / 180;
  const dx = style.dxRatio * fontSize;
  const dy = style.dyTopRatio * fontSize;
  const longestLine = Math.max(1, ...newText.split("\n").map((line) => line.length));
  const boxWidth =
    rotation === 0
      ? Math.max(24, page.size.width - (anchor.x - dx)) + fontSize * 2
      : Math.max(page.size.width, page.size.height, longestLine * maxSize * 1.2 + fontSize * 4);
  const boxHeight = Math.max(target.rect.height, maxSize * 2.2);
  const qx = dx - boxWidth / 2;
  const qy = dy - boxHeight / 2;
  const rx = Math.cos(theta) * qx - Math.sin(theta) * qy;
  const ry = Math.sin(theta) * qx + Math.cos(theta) * qy;
  const box: PageBox = {
    x: anchor.x - boxWidth / 2 - rx,
    y: anchor.y - boxHeight / 2 - ry,
    width: boxWidth,
    height: boxHeight,
  };
  const created = await document.createAnnotation(page.ref, {
    subtype: "free-text",
    box,
    contents,
    richText: {
      body: toRichStyle(first),
      paragraphs: [{ runs: richRuns }],
    },
    rotation,
    color: "#ffffff",
    interiorColor: null,
    strokeWidth: 0,
    opacity: 1,
  } as never);
  await document.flattenAnnotations(page.ref, [created.ref]);
}

/** Whether the page really carries the text, read back after the write. */
async function pageHoldsText(
  document: PdfDocument,
  page: PdfPageInfo,
  text: string,
): Promise<boolean> {
  const wanted = text.replace(/\s+/g, " ").trim();
  if (wanted === "") return true;
  const { text: pageText } = await document.page(page.ref).text.get();
  return pageText.replace(/\s+/g, " ").includes(wanted);
}

export interface RedactionMark {
  ref: AnnotationRef;
  pageIndex: number;
  /** In page points, from the page's top-left corner. */
  rect: PageBox;
  /** Whether the mark came from exact text geometry. */
  fromText: boolean;
}

export interface RedactionState {
  marks: RedactionMark[];
  applying: boolean;
  error: string | null;
  lastSummary: string | null;
  /** The regions that were applied, kept so the export can be verified. */
  appliedRegions: AppliedRegion[];
  verification: string | null;
}

export interface SearchState {
  query: string;
  matches: PdfSearchMatch[];
  activeIndex: number;
  running: boolean;
  error: string | null;
}

/** One line the user asked the editor to rewrite in place. */
export interface TextEditTarget {
  pageIndex: number;
  /** Page points, from the page's top-left corner. */
  rect: PageBox;
  /** The exact glyph quads redaction removes. */
  quadPoints: readonly unknown[];
  /** Text the line held before the edit. */
  text: string;
  /** The line's largest font size, used as a fallback. */
  fontSize: number;
  /** The line's own runs, with their glyph geometry, before anything is removed. */
  runs: readonly ObservedLineRun[];
}

/** A line's look as measured from the document, plus how it is written back. */
export interface ResolvedLineStyle extends LineStyle {
  /** The measured formatting of each run, in line-text offsets. */
  runs: StyledSourceRun[];
  /** Glyph-run left minus box left, as a fraction of the type size. */
  dxRatio: number;
  /** Glyph-run top minus box top, as a fraction of the type size. */
  dyTopRatio: number;
  /** The first glyph's loose upper-left corner in page points. */
  anchor: PagePoint;
  /** The line's content rotation, degrees clockwise. */
  rotation: number;
}

export interface TextEditState {
  /** A write is in flight (opening a line, or writing one back). */
  replacing: boolean;
  error: string | null;
  /** The line open in the editor. Its original glyphs are already redacted, so
   * the page shows exactly what this edit will write. */
  editing: TextEditTarget | null;
  /** How the open line looks, measured before anything was removed. */
  style: ResolvedLineStyle | null;
  /** Where to put the caret inside the line when the editor opens. */
  caret: number;
  /** What is being typed for the open line. */
  value: string;
  last: TextReplacement | null;
  /** Every replacement made in this session, verified again on export. */
  replacements: TextReplacement[];
  verification: string | null;
}

export interface SaveState {
  intent: SaveIntent;
  saving: boolean;
  error: string | null;
  lastSavedAt: number | null;
  /** Where the last successful save went, and the label shown after it. */
  lastTarget: "library" | "disk" | "download" | null;
  lastTargetLabel: string | null;
}

export interface SessionState {
  id: string;
  fileName: string;
  fileSize: number;
  status: SessionStatus;
  error: string | null;
  errorCode: PdfErrorCode | null;
  /** The user password this session needs before it can be read. */
  password: { required: boolean; incorrect: boolean } | null;
  pages: PdfPageInfo[];
  /**
   * A counter per page, bumped when that page's content changed.
   *
   * The engine reports a page list that is new objects every time it is read,
   * so "re-read the pages" would otherwise look like a change to the UI and
   * re-render every visible page — the whole point of keying a page's image on
   * its own revision is that an edit to one page re-rasterises that page alone.
   * Caches that hold page geometry (text layout) key on the same number, so
   * they can never serve geometry from a revision the page no longer has.
   */
  pageRevisions: readonly number[];
  /**
   * The fonts this document can write with, read once per document: the engine
   * list changes only when the document changes, and a line edit asks for it.
   * `null` until it has been read.
   */
  fontCandidates: readonly PdfFontInfo[] | null;
  scale: number;
  zoomMode: ZoomMode;
  currentPage: number;
  dirty: boolean;
  /** The file on disk this document came from, when the browser kept the
   * handle: the only way a save can write back over the original. */
  diskHandle: DiskHandle | null;
  /** The library entry this document is stored in, after a library save. */
  libraryId: string | null;
  activeTool: ToolId;
  toolStyle: ToolStyle;
  selectedAnnotation: AnnotationRef | null;
  annotations: Annotation[] | null;
  annotationsLoading: boolean;
  forms: FormField[] | null;
  formsLoading: boolean;
  canUndo: boolean;
  canRedo: boolean;
  metadata: PdfDocumentMetadata | null;
  metadataStatus: "idle" | "loading" | "sanitizing";
  metadataError: string | null;
  metadataVerification: string | null;
  redaction: RedactionState;
  search: SearchState;
  textEdit: TextEditState;
  save: SaveState;
  /** Set while a long page operation is running. */
  busy: string | null;
}

export interface DocumentSession {
  readonly store: Store<SessionState>;
  readonly document: PdfDocument;
  open: () => Promise<void>;
  /** Ask for a password and try it. Resolves `true` when the document unlocks. */
  submitPassword: (password: string) => Promise<boolean>;
  dismissPassword: () => void;
  setTool: (tool: ToolId) => void;
  setToolStyle: (patch: Partial<ToolStyle>) => void;
  setZoomMode: (mode: ZoomMode) => void;
  setScale: (scale: number) => void;
  setPercent: (percent: number) => void;
  zoomBy: (direction: 1 | -1) => void;
  setCurrentPage: (index: number) => void;
  loadMetadata: () => Promise<void>;
  /**
   * Clear Info-dictionary metadata, export with a full rewrite and verify the
   * exported bytes. The original file on disk is untouched.
   */
  sanitizeMetadata: () => Promise<void>;
  refreshPages: () => Promise<void>;
  refreshAnnotations: () => Promise<void>;
  createAnnotation(
    page: PageRef,
    draft: AnnotationDraft,
    options?: { resources?: Partial<Record<string, Uint8Array | Blob>> },
  ): Promise<Annotation | null>;
  updateAnnotation: (page: PageRef, ref: AnnotationRef, patch: unknown) => Promise<void>;
  deleteAnnotation: (page: PageRef, ref: AnnotationRef) => Promise<void>;
  duplicateAnnotation: (page: PageRef, ref: AnnotationRef) => Promise<void>;
  selectAnnotation: (ref: AnnotationRef | null) => void;
  loadForms: () => Promise<void>;
  setFormValue: (field: FormField["ref"], value: unknown) => Promise<void>;
  resetForm: () => Promise<void>;
  addRedactionMark(
    mark: Omit<RedactionMark, "ref"> & { quadPoints?: readonly unknown[] },
  ): Promise<void>;
  removeRedactionMark: (ref: AnnotationRef) => Promise<void>;
  clearRedactionMarks: () => Promise<void>;
  applyRedaction: () => Promise<string | null>;
  runSearch: (query: string) => Promise<void>;
  clearSearch: () => void;
  stepSearch: (direction: 1 | -1) => void;
  setSearchIndex: (index: number) => void;
  /**
   * Open a line of existing page text for in-place editing.
   *
   * The line's look is measured first (font family, ink colour, glyph offsets),
   * then the original glyphs are removed from the page with a redaction. From
   * that moment the line's text is only what the editor shows: nothing is drawn
   * over it, and what the user types is drawn exactly where the old glyphs
   * were. Returns whether the editor is open, so a caller that fails to measure
   * the line leaves it untouched.
   */
  beginLineEdit: (target: TextEditTarget, caret: number) => Promise<boolean>;
  /** The text being typed for the open line. Session state, never a local copy. */
  setTextEditValue: (value: string) => void;
  /**
   * Write the open line's text back into the page content: a free-text
   * appearance carrying it is flattened at the line's measured origin, in the
   * line's measured font and ink. That makes the new line real PDF content
   * (extractable and searchable) rather than an overlay. Closes the editor.
   *
   * Also the safety net for every path that could otherwise abandon a half
   * written line: saving, closing the session, unmounting the workspace.
   */
  commitLineEdit: () => Promise<boolean>;
  /**
   * Save this document in the app's own library (this browser, this device).
   * The file on disk is never touched; the destination is always named in the
   * status the user sees afterwards.
   */
  saveToLibrary: () => Promise<void>;
  /**
   * Save over the original file on disk when this document was opened from one
   * and the browser can write to it; otherwise explain what is missing.
   */
  saveToDisk: () => Promise<void>;
  /** Export a copy as a download, leaving the original file untouched. */
  save: (intent?: SaveIntent) => Promise<void>;
  rotatePages: (refs: readonly PageRef[], rotation: number) => Promise<void>;
  deletePages: (refs: readonly PageRef[]) => Promise<void>;
  duplicatePages: (refs: readonly PageRef[]) => Promise<void>;
  reorderPages: (refs: readonly PageRef[], position: unknown) => Promise<void>;
  insertBlankPage: (size: { width: number; height: number }) => Promise<void>;
  insertFromBytes: (bytes: Uint8Array, fileName: string) => Promise<void>;
  extractPages: (refs: readonly PageRef[]) => Promise<void>;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  close: () => Promise<void>;
  /** Update the zoom mode after the container size changes. */
  applyFit: (container: { width: number; height: number }) => void;
}

interface SessionOptions {
  document: PdfDocument;
  fileName: string;
  fileSize: number;
  id: string;
  /** The file on disk the document was opened from, when the browser kept it. */
  diskHandle?: DiskHandle | null;
  /** The library entry the bytes came from, when reopened from a library save. */
  libraryId?: string | null;
}

export function createSession(options: SessionOptions): DocumentSession {
  const { document } = options;

  const store = createStore<SessionState>({
    id: options.id,
    fileName: options.fileName,
    fileSize: options.fileSize,
    status: "loading",
    error: null,
    errorCode: null,
    diskHandle: options.diskHandle ?? null,
    libraryId: options.libraryId ?? null,
    password: null,
    pages: [],
    pageRevisions: [],
    fontCandidates: null,
    scale: BASE_PX_PER_POINT,
    zoomMode: "custom",
    currentPage: 0,
    dirty: false,
    activeTool: DEFAULT_TOOL,
    toolStyle: { ...DEFAULT_TOOL_STYLE },
    selectedAnnotation: null,
    annotations: null,
    annotationsLoading: false,
    forms: null,
    formsLoading: false,
    canUndo: false,
    canRedo: false,
    metadata: null,
    metadataStatus: "idle",
    metadataError: null,
    metadataVerification: null,
    redaction: {
      marks: [],
      applying: false,
      error: null,
      lastSummary: null,
      appliedRegions: [],
      verification: null,
    },
    search: { query: "", matches: [], activeIndex: 0, running: false, error: null },
    textEdit: {
      replacing: false,
      error: null,
      editing: null,
      style: null,
      caret: 0,
      value: "",
      last: null,
      replacements: [],
      verification: null,
    },
    save: {
      intent: "ordinary",
      saving: false,
      error: null,
      lastSavedAt: null,
      lastTarget: null,
      lastTargetLabel: null,
    },
    busy: null,
  });

  const state = (): SessionState => store.get();
  const pageIndexOf = (ref: PageRef): number => {
    const key = JSON.stringify(ref);
    return state().pages.findIndex((page) => JSON.stringify(page.ref) === key);
  };
  let unsubscribeMutation: (() => void) | null = null;
  let closed = false;
  /** True once metadata has been cleared: later saves stay full rewrites. */
  let sanitized = false;

  const fail = (error: unknown, silent = false): PdfError => {
    const normalized = normalizeError(error);
    if (!silent) {
      store.set({ error: normalized.message, errorCode: normalized.code, status: "error" });
    }
    return normalized;
  };

  const syncHistory = (): void => {
    store.set({ canUndo: document.canUndo, canRedo: document.canRedo });
  };

  /**
   * Re-read the page list, but only when the document's structure actually
   * changed. The engine hands back new page objects (and new page references)
   * on every read, so publishing them unconditionally would make the stage
   * rebuild every page: an edit to one line would re-rasterise the whole
   * visible document. When the list is the same as the one the UI already
   * holds, the existing objects are kept and nothing is published.
   */
  const syncPages = async (): Promise<void> => {
    const pages = await document.listPages();
    const current = state().pages;
    const unchanged =
      current.length === pages.length && JSON.stringify(current) === JSON.stringify(pages);
    if (unchanged) return;
    store.set({
      pages,
      currentPage: Math.min(state().currentPage, Math.max(0, pages.length - 1)),
      pageRevisions: pages.map((_, index) => (state().pageRevisions[index] ?? 0) + 1),
    });
  };

  /**
   * Mark pages as changed, so exactly those pages redraw. A write that touched
   * one page (a line edit, an annotation, a redaction) re-rasterises that page
   * and no other.
   */
  const bumpPages = (indices: readonly number[]): void => {
    const current = state().pageRevisions;
    let changed = false;
    const next = current.map((value, index) => {
      if (!indices.includes(index)) return value;
      changed = true;
      return value + 1;
    });
    for (const index of indices) {
      if (next[index] === undefined) {
        next[index] = 1;
        changed = true;
      }
    }
    if (changed) store.set({ pageRevisions: next });
  };

  /** Every page changed: pages were added, removed, moved or turned. */
  const bumpAllPages = (): void => {
    store.set({
      pageRevisions: state().pages.map((_, index) => (state().pageRevisions[index] ?? 0) + 1),
    });
  };

  /** Rebuild the pending-redaction list from the annotations the engine reports. */
  const syncRedactionMarks = async (): Promise<void> => {
    const annotations = await document.listAnnotations();
    const pages = state().pages;
    const indexByRef = new Map(pages.map((page, index) => [JSON.stringify(page.ref), index]));
    const marks: RedactionMark[] = annotations
      .filter((annotation: { subtype: string }) => annotation.subtype === "redact")
      .map((annotation: Annotation) => ({
        ref: annotation.ref,
        pageIndex:
          indexByRef.get(JSON.stringify(annotation.page)) ??
          pages.findIndex((page) => JSON.stringify(page.ref) === JSON.stringify(annotation.page)),
        rect: annotation.rect,
        fromText: "quadPoints" in annotation && Array.isArray(annotation.quadPoints),
      }));
    // Every mutation (including a line edit's redact and flatten) calls this,
    // and almost none of them change the pending redaction list: publishing an
    // identical list would rerender the stage for nothing.
    const previous = state().redaction.marks;
    const unchanged =
      previous.length === marks.length &&
      previous.every((mark, index) => {
        const next = marks[index];
        if (next === undefined) return false;
        return (
          JSON.stringify(mark.ref) === JSON.stringify(next.ref) &&
          mark.pageIndex === next.pageIndex &&
          mark.fromText === next.fromText &&
          mark.rect.x === next.rect.x &&
          mark.rect.y === next.rect.y &&
          mark.rect.width === next.rect.width &&
          mark.rect.height === next.rect.height
        );
      });
    if (unchanged) return;
    store.set({ redaction: { ...state().redaction, marks } });
  };

  const open = async (): Promise<void> => {
    try {
      const passwordPrompt = document.passwordState() as
        | { state?: string; incorrect?: boolean }
        | undefined;
      if (passwordPrompt?.state === "required") {
        store.set({
          password: { required: true, incorrect: passwordPrompt.incorrect === true },
        });
        return;
      }
      store.set({ password: null });
      await syncPages();
      store.set({ status: "ready" });
      unsubscribeMutation = document.onMutation(() => {
        if (closed) return;
        syncHistory();
        void syncRedactionMarks();
      });
      syncHistory();
    } catch (error) {
      const normalized = fail(error);
      if (normalized.code === "password-required") {
        store.set({ password: { required: true, incorrect: false } });
      }
    }
  };

  /**
   * Serialize the current document for saving: choose the serialization mode,
   * run the verification the content requires, and hand back the exact bytes.
   * Every destination — the in-app library, the original file, a download —
   * saves these same verified bytes, so the verification is not tied to one
   * of them.
   */
  const serializeForSave = async (
    intent: SaveIntent,
  ): Promise<{
    bytes: Uint8Array;
    verification: string | null;
    reason: string;
    metadataSensitive: boolean;
    textEdited: boolean;
  }> => {
    // A line open in the editor is written back before anything is serialized:
    // its original glyphs were already removed when it was opened, so saving
    // without writing it would drop the line from the file.
    await commitLineEdit();
    const decision = decideSaveMode(intent);
    // Once content has been redacted or metadata cleared, no later save may
    // fall back to an incremental append: the earlier revision would travel
    // with it.
    const redacted = state().redaction.appliedRegions.length > 0;
    const textEdited = state().textEdit.replacements.length > 0;
    const editing = state().textEdit.editing !== null;
    const metadataSensitive = intent === "sanitize" || sanitized;
    const mustRewrite = redacted || textEdited || editing || metadataSensitive;
    const mode = mustRewrite && decision.mode !== "rewrite" ? "rewrite" : decision.mode;
    const reason =
      redacted && decision.mode !== "rewrite"
        ? REDACTED_REWRITE_REASON
        : textEdited && decision.mode !== "rewrite"
          ? TEXT_EDIT_REWRITE_REASON
          : metadataSensitive && decision.mode !== "rewrite"
            ? SANITIZED_REWRITE_REASON
            : editing && decision.mode !== "rewrite"
              ? TEXT_EDITING_REWRITE_REASON
              : decision.reason;

    const bytes = await document.download({ mode });
    if (bytes.byteLength === 0) throw new PdfError("save-failed");

    let verification: string | null = null;
    if (intent === "redaction") {
      const report = await verifyRedactedOutput(bytes, state().redaction.appliedRegions);
      if (!report.ok) {
        const failed = report.checks.filter((check) => !check.ok);
        throw new PdfError(
          "save-failed",
          `verification failed: ${failed.map((check) => check.label).join("; ")}`,
        );
      }
      verification = `Verified after export: ${report.checks.length} checks passed against the rewritten bytes.`;
    } else if (metadataSensitive) {
      const report = await verifySanitizedOutput(bytes);
      if (!report.ok) {
        const failed = report.checks.filter((check) => !check.ok);
        throw new PdfError(
          "save-failed",
          `verification failed: ${failed.map((check) => check.label).join("; ")}`,
        );
      }
      verification =
        `Verified after export: ${report.checks.length} checks passed. ` +
        "Info-dictionary metadata is cleared; this action does not inspect XMP, attachments, outlines or scripts.";
    } else if (textEdited) {
      const report = await verifyTextReplacementsOutput(bytes, state().textEdit.replacements);
      if (!report.ok) {
        const failed = report.checks.filter((check) => !check.ok);
        throw new PdfError(
          "save-failed",
          `text replacement verification failed: ${failed.map((check) => check.label).join("; ")}`,
        );
      }
      verification =
        `Verified after export: ${report.checks.length} checks passed. ` +
        "The replaced lines are real page content and the original lines are gone.";
    }
    return { bytes, verification, reason, metadataSensitive, textEdited };
  };

  /**
   * Write the line open in the in-place editor back into the page content, and
   * close the editor. Shared by every path that could otherwise abandon a
   * half-written line: the editor's own commit (Enter, Escape, click away), a
   * save, closing the session and unmounting the workspace.
   *
   * This is the only place a typed change becomes page content, so a single
   * implementation — and a single read-back check — covers all of them.
   */
  /**
   * How a line looks, memoised per line.
   *
   * Measuring a line costs a raster of the page (for the ink) and a probe
   * document (for the font), and a user who clicks out of a line and straight
   * back in asks for the same answer twice. The key carries the line's own
   * geometry and text, so a line that was rewritten with new text or in a new
   * place is measured again, while re-editing the same unchanged line reuses
   * the measured look.
   */
  const styleCache = new Map<string, ResolvedLineStyle>();
  const rememberStyle = (key: string, style: ResolvedLineStyle): void => {
    styleCache.delete(key);
    styleCache.set(key, style);
    while (styleCache.size > STYLE_CACHE_LIMIT) {
      const oldest = styleCache.keys().next().value;
      if (oldest === undefined) break;
      styleCache.delete(oldest);
    }
  };
  const styleCacheKey = (target: TextEditTarget): string => {
    const page = state().pages[target.pageIndex];
    return [
      target.pageIndex,
      page === undefined ? "?" : JSON.stringify(page.ref),
      page === undefined ? "?" : page.size.width,
      target.fontSize,
      target.rect.x.toFixed(2),
      target.rect.y.toFixed(2),
      target.rect.width.toFixed(2),
      target.text,
    ].join("|");
  };

  const resolveStyleFor = async (target: TextEditTarget): Promise<ResolvedLineStyle> => {
    const page = state().pages[target.pageIndex];
    if (page === undefined) return fallbackLineStyle(target);
    const key = styleCacheKey(target);
    const cached = styleCache.get(key);
    if (cached !== undefined) {
      rememberStyle(key, cached);
      return cached;
    }
    let candidates = state().fontCandidates;
    if (candidates === null) {
      candidates = await textFontCandidates(document);
      store.set({ fontCandidates: candidates });
    }
    const style = await resolveLineStyle(document, page, target, candidates);
    // Measuring is the expensive part of opening a line, so the answer is kept
    // for the next time the same line is edited, up to a bounded number of
    // entries so a long editing session cannot retain every line forever.
    rememberStyle(key, style);
    return style;
  };

  // The commit currently in flight. A concurrent caller awaits this same
  // promise so it receives the real result instead of polling a timeout.
  let commitInFlight: Promise<boolean> | null = null;

  const commitLineEdit = (): Promise<boolean> => {
    if (commitInFlight !== null) return commitInFlight;
    const editing = state().textEdit.editing;
    if (editing === null) return Promise.resolve(false);
    const commit = (async (): Promise<boolean> => {
      const page = state().pages[editing.pageIndex];
      if (page === undefined) {
        store.set({
          textEdit: { ...state().textEdit, editing: null, style: null, error: "The page is gone." },
        });
        return false;
      }
      const newText = state().textEdit.value;
      // The style falls back rather than skipping the write: the original glyphs
      // are already gone, so an unwritten line would be lost entirely.
      const style = state().textEdit.style ?? fallbackLineStyle(editing);
      store.set({ textEdit: { ...state().textEdit, replacing: true, error: null } });
      try {
        // An emptied line writes nothing back — its glyphs are already gone, so
        // the line is deleted rather than left half drawn.
        if (newText.trim() !== "") {
          await flattenLineText(document, page, editing, newText, style);
          // Read the page back before claiming success: if the engine did not
          // write the text, the edit did not happen.
          if (!(await pageHoldsText(document, page, newText))) {
            throw new PdfError("save-failed", "the edited line did not survive the write");
          }
        }
        const replacement: TextReplacement = {
          pageIndex: editing.pageIndex,
          rect: editing.rect,
          oldText: editing.text,
          newText,
          writtenArea: replacementReadArea(
            editing.rect,
            page.size.width,
            editing.text,
            newText,
            style.rotation,
          ),
        };
        // Editing the same line again, or erasing text a wrapped replacement
        // wrote below its own line, supersedes the earlier replacement: only
        // writes still present in the document can be verified against the
        // exported bytes.
        const earlier = replacementsAfter(state().textEdit.replacements, replacement);
        store.set({
          dirty: true,
          selectedAnnotation: null,
          textEdit: {
            ...state().textEdit,
            replacing: false,
            error: null,
            editing: null,
            style: null,
            value: "",
            last: replacement,
            replacements: [...earlier, replacement],
            verification: null,
          },
        });
        syncHistory();
        bumpPages([editing.pageIndex]);
        await syncRedactionMarks();
        return true;
      } catch (error) {
        const normalized = fail(error, true);
        // The line stays open on failure: the glyphs are already gone from the
        // page, so closing the editor would lose the typed text with nothing
        // written in its place.
        store.set({
          textEdit: {
            ...state().textEdit,
            replacing: false,
            error: `The line could not be written: ${normalized.message}`,
          },
        });
        return false;
      }
    })();
    commitInFlight = commit.finally(() => {
      commitInFlight = null;
    });
    return commitInFlight;
  };

  /**
   * Open a line of existing text for editing in place.
   *
   * The line's look is measured first — the engine reports a line's geometry
   * but not its font or colour, and once the glyphs are removed there is no ink
   * left to sample — then the original glyphs are redacted away. From that
   * point the page draws exactly what the editor will write back, so what the
   * user sees change while typing is the document's own text changing.
   */
  const beginLineEdit = async (target: TextEditTarget, caret: number): Promise<boolean> => {
    const page = state().pages[target.pageIndex];
    if (page === undefined) return false;
    // A line edit left open by an unmount or a failed write must land first.
    await commitLineEdit();
    const current = state().textEdit;
    if (current.editing !== null && current.replacing) return false;
    store.set({ textEdit: { ...current, replacing: true, error: null } });
    try {
      // Read how the line looks first: once its glyphs are removed there is no ink
      // left to sample, and the line's own text is the only thing to measure.
      const style = await resolveStyleFor(target);
      await redactLine(document, page, target, style.background ?? null);
      store.set({
        dirty: true,
        textEdit: {
          ...state().textEdit,
          replacing: false,
          editing: target,
          style,
          value: target.text,
          caret,
        },
      });
      syncHistory();
      bumpPages([target.pageIndex]);
      await syncRedactionMarks();
      return true;
    } catch (error) {
      const normalized = fail(error, true);
      store.set({
        textEdit: {
          ...state().textEdit,
          replacing: false,
          editing: null,
          style: null,
          error: `The line could not be opened for editing: ${normalized.message}`,
        },
      });
      return false;
    }
  };

  const setTextEditValue = (value: string): void => {
    if (state().textEdit.editing === null) return;
    // The editor draws its own draft; updating the store silently keeps the
    // latest text available to commit/save/close without rerendering the whole
    // workspace for every keystroke.
    store.setSilent({ textEdit: { ...state().textEdit, value } });
  };

  /** Record a completed save: where it went, in words the user can act on. */
  const settleSave = (
    target: SaveState["lastTarget"],
    label: string,
    intent: SaveIntent,
    saved: Awaited<ReturnType<typeof serializeForSave>>,
  ): void => {
    store.set({
      save: {
        ...state().save,
        intent,
        saving: false,
        error: null,
        lastSavedAt: Date.now(),
        lastTarget: target,
        lastTargetLabel: label,
      },
      dirty: false,
      metadataVerification:
        saved.metadataSensitive && saved.verification !== null
          ? saved.verification
          : state().metadataVerification,
      redaction: {
        ...state().redaction,
        lastSummary:
          intent === "redaction"
            ? `Saved with a full rewrite: ${saved.reason.replace(/\.$/, "")}`
            : state().redaction.lastSummary,
        verification:
          intent === "redaction" && saved.verification !== null
            ? saved.verification
            : state().redaction.verification,
      },
      textEdit: {
        ...state().textEdit,
        verification:
          saved.textEdited && saved.verification !== null
            ? saved.verification
            : state().textEdit.verification,
      },
    });
  };

  const failSave = (error: unknown): void => {
    const normalized = fail(error, true);
    store.set({
      save: {
        ...state().save,
        saving: false,
        error: normalized.code === "aborted" ? null : normalized.message,
      },
      dirty: true,
    });
  };

  /** Export a copy as a download. The original file on disk is untouched. */
  const saveDocument = async (intent: SaveIntent = "ordinary"): Promise<void> => {
    store.set({ save: { ...state().save, intent, saving: true, error: null } });
    try {
      const saved = await serializeForSave(intent);
      const suffix =
        intent === "redaction" ? "-redacted" : intent === "sanitize" ? "-sanitized" : "-edited";
      const name = withSuffix(state().fileName, suffix);
      await downloadBytes(saved.bytes, name);
      settleSave("download", `Downloaded a copy as ${name}`, intent, saved);
    } catch (error) {
      failSave(error);
    }
  };

  /** Save inside the app: the document stays in this browser, on this device. */
  const saveToLibraryDocument = async (): Promise<void> => {
    store.set({ save: { ...state().save, intent: "ordinary", saving: true, error: null } });
    try {
      const saved = await serializeForSave("ordinary");
      const id = state().libraryId ?? `doc-${crypto.randomUUID()}`;
      const entry: LibraryEntry = {
        id,
        fileName: state().fileName,
        bytes: saved.bytes,
        savedAt: Date.now(),
      };
      await saveToLibrary(entry);
      store.set({ libraryId: id });
      settleSave("library", "Saved in this browser", "ordinary", saved);
    } catch (error) {
      failSave(error);
    }
  };

  /** Save over the file on disk this document was opened from. */
  const saveToDiskDocument = async (): Promise<void> => {
    const handle = state().diskHandle;
    if (!canWriteHandle(handle)) {
      store.set({
        save: {
          ...state().save,
          error:
            "This document was not opened from a file this browser can write to. " +
            "Use Save in this browser, or download a copy.",
        },
      });
      return;
    }
    store.set({ save: { ...state().save, intent: "ordinary", saving: true, error: null } });
    try {
      const saved = await serializeForSave("ordinary");
      const outcome = await writeToHandle(handle, saved.bytes);
      if (outcome.kind === "written") {
        settleSave("disk", `Saved over ${outcome.name} on disk`, "ordinary", saved);
        return;
      }
      const message =
        outcome.kind === "denied"
          ? "Write permission was not granted, so the file was left untouched. Use Save in this browser or download a copy."
          : outcome.kind === "stale"
            ? `The original file could not be written (${outcome.message}). It was left untouched.`
            : "This browser cannot write to a file in place.";
      store.set({ save: { ...state().save, saving: false, error: message } });
    } catch (error) {
      failSave(error);
    }
  };

  return {
    store,
    document,

    open,

    async submitPassword(password) {
      try {
        await document.unlock(password);
        store.set({ password: null });
        await syncPages();
        store.set({ status: "ready" });
        unsubscribeMutation = document.onMutation(() => {
          if (closed) return;
          syncHistory();
          void syncRedactionMarks();
        });
        return true;
      } catch (error) {
        const normalized = fail(error, true);
        // A rejected empty or wrong password both surface as password errors;
        // anything else is left without the "incorrect" message.
        const rejected =
          normalized.code === "password-incorrect" || normalized.code === "password-required";
        store.set({ password: { required: true, incorrect: rejected } });
        return false;
      }
    },

    dismissPassword() {
      store.set({ password: null });
    },

    setTool(tool) {
      store.set({ activeTool: tool });
    },

    setToolStyle(patch) {
      store.set({ toolStyle: { ...state().toolStyle, ...patch } });
    },

    setZoomMode(mode) {
      if (mode === "custom") {
        store.set({ zoomMode: "custom" });
        return;
      }
      store.set({ zoomMode: mode });
    },

    setScale(scale) {
      const next = clampScale(scale);
      store.set({ scale: next, zoomMode: "custom" });
    },

    setPercent(percent) {
      store.set({ scale: percentToScale(percent), zoomMode: "custom" });
    },

    zoomBy(direction) {
      const percent = scaleToPercent(state().scale);
      const next = percent + (direction > 0 ? 25 : -25);
      store.set({ scale: percentToScale(next), zoomMode: "custom" });
    },

    setCurrentPage(index) {
      store.set({ currentPage: Math.max(0, Math.min(index, state().pages.length - 1)) });
    },

    applyFit(container) {
      const mode = state().zoomMode;
      if (mode !== "fit-width" && mode !== "fit-page") return;
      const scale = fitScale(state().pages, container, mode);
      if (Number.isFinite(scale) && scale > 0) store.set({ scale });
    },

    async loadMetadata() {
      store.set({ metadataStatus: "loading", metadataError: null });
      try {
        const metadata = await document.getMetadata();
        store.set({ metadata, metadataStatus: "idle", metadataError: null });
      } catch (error) {
        store.set({
          metadataStatus: "idle",
          metadataError: normalizeError(error).message,
        });
      }
    },

    async sanitizeMetadata() {
      if (state().metadataStatus !== "idle") return;
      store.set({
        metadataStatus: "sanitizing",
        metadataError: null,
        metadataVerification: null,
        save: { ...state().save, error: null },
      });
      try {
        await document.clearMetadata();
        sanitized = true;
        const metadata = await document.getMetadata();
        store.set({
          metadata,
          dirty: true,
          canUndo: false,
          canRedo: false,
        });
      } catch (error) {
        store.set({
          metadataStatus: "idle",
          metadataError: normalizeError(error).message,
        });
        return;
      }
      // save("sanitize") always rewrites and reopens the exported bytes to
      // verify the Info dictionary before the download is reported as done.
      await saveDocument("sanitize");
      store.set({
        metadataStatus: "idle",
        metadataError: state().save.error,
      });
    },

    async refreshPages() {
      try {
        await syncPages();
      } catch (error) {
        fail(error, true);
      }
    },

    async refreshAnnotations() {
      store.set({ annotationsLoading: true });
      try {
        const annotations = await document.listAnnotations();
        store.set({ annotations, annotationsLoading: false });
      } catch (error) {
        fail(error, true);
        store.set({ annotationsLoading: false });
      }
    },

    async createAnnotation(page, draft, options) {
      try {
        const created = await document.createAnnotation(page, draft, options);
        const index = pageIndexOf(page);
        if (index >= 0) bumpPages([index]);
        store.set({ selectedAnnotation: created.ref, dirty: true });
        syncHistory();
        try {
          store.set({ annotations: await document.listAnnotations() });
        } catch {
          // The overlay list is a convenience; the write itself succeeded.
        }
        return created;
      } catch (error) {
        fail(error);
        return null;
      }
    },

    async updateAnnotation(page, ref, patch) {
      try {
        await document.updateAnnotation(page, ref, patch);
        const index = pageIndexOf(page);
        if (index >= 0) bumpPages([index]);
        store.set({ dirty: true });
        syncHistory();
        try {
          store.set({ annotations: await document.listAnnotations() });
        } catch {
          // See above.
        }
      } catch (error) {
        fail(error);
      }
    },

    async deleteAnnotation(page, ref) {
      try {
        await document.deleteAnnotation(page, ref);
        const index = pageIndexOf(page);
        if (index >= 0) bumpPages([index]);
        store.set({ dirty: true, selectedAnnotation: null });
        syncHistory();
        try {
          store.set({ annotations: await document.listAnnotations() });
        } catch {
          // See above.
        }
      } catch (error) {
        fail(error);
      }
    },

    async duplicateAnnotation(page, ref) {
      try {
        const annotations = state().annotations ?? (await document.listAnnotations());
        const original = annotations.find(
          (item: Annotation) => JSON.stringify(item.ref) === JSON.stringify(ref),
        );
        if (original === undefined) {
          fail(new PdfError("not-found"));
          return;
        }
        const rect = original.rect;
        const copy: AnnotationDraft = {
          ...(original as unknown as AnnotationDraft),
          rect: { ...rect, x: rect.x + 12, y: rect.y + 12 },
        };
        await document.createAnnotation(page, copy);
        const index = pageIndexOf(page);
        if (index >= 0) bumpPages([index]);
        store.set({ dirty: true });
        syncHistory();
        try {
          store.set({ annotations: await document.listAnnotations() });
        } catch {
          // See above.
        }
      } catch (error) {
        fail(error);
      }
    },

    selectAnnotation(ref) {
      store.set({ selectedAnnotation: ref });
    },

    async loadForms() {
      if (state().forms !== null) return;
      store.set({ formsLoading: true });
      try {
        const result = (await document.listFormFields()) as { fields: FormField[] };
        store.set({ forms: result.fields ?? [], formsLoading: false });
      } catch (error) {
        fail(error, true);
        store.set({ forms: [], formsLoading: false });
      }
    },

    async setFormValue(field, value) {
      try {
        await document.setFormValue(field, value);
        store.set({ dirty: true });
        syncHistory();
      } catch (error) {
        fail(error);
      }
    },

    async resetForm() {
      try {
        await document.resetForm();
        store.set({ dirty: true });
        syncHistory();
      } catch (error) {
        fail(error);
      }
    },

    async addRedactionMark(mark) {
      try {
        const page = state().pages[mark.pageIndex];
        if (page === undefined) return;
        const overlay = state().toolStyle.redactOverlay === "none" ? null : "#000000";
        const overlayText =
          state().toolStyle.redactOverlay === "label" ? state().toolStyle.redactLabel : null;
        const draft: AnnotationDraft = mark.fromText
          ? {
              subtype: "redact",
              quadPoints: (mark.quadPoints ?? []) as never,
              interiorColor: overlay,
              overlayText,
              repeat: overlayText !== null,
            }
          : {
              subtype: "redact",
              rect: mark.rect,
              interiorColor: overlay,
              overlayText,
              repeat: overlayText !== null,
            };
        const created = await document.createAnnotation(page.ref, draft);
        const redaction = state().redaction;
        store.set({
          redaction: { ...redaction, marks: [...redaction.marks, { ...mark, ref: created.ref }] },
          dirty: true,
        });
        syncHistory();
      } catch (error) {
        fail(error);
      }
    },

    async removeRedactionMark(ref) {
      const mark = state().redaction.marks.find((item) => item.ref === ref);
      if (mark === undefined) return;
      const pages = state().pages;
      const page = pages[mark.pageIndex];
      if (page === undefined) return;
      try {
        await document.deleteAnnotation(page.ref, ref);
        const redaction = state().redaction;
        store.set({
          redaction: {
            ...redaction,
            marks: redaction.marks.filter((item) => item.ref !== ref),
          },
        });
        syncHistory();
      } catch (error) {
        fail(error);
      }
    },

    async clearRedactionMarks() {
      const marks = [...state().redaction.marks];
      try {
        for (const mark of marks) {
          const page = state().pages[mark.pageIndex];
          if (page === undefined) continue;
          await document.deleteAnnotation(page.ref, mark.ref);
        }
        store.set({
          redaction: { ...state().redaction, marks: [] },
          dirty: state().dirty || marks.length > 0,
        });
        syncHistory();
      } catch (error) {
        fail(error);
      }
    },

    async applyRedaction() {
      const marks = state().redaction.marks;
      if (marks.length === 0) return null;
      const label =
        state().toolStyle.redactOverlay === "label"
          ? state().toolStyle.redactLabel !== ""
            ? state().toolStyle.redactLabel
            : null
          : null;
      store.set({ redaction: { ...state().redaction, applying: true, error: null } });
      try {
        const refs = marks.map((mark) => mark.ref);
        // Capture what each mark covers, so the export can be verified later.
        const appliedRegions: AppliedRegion[] = [];
        for (const mark of marks) {
          const page = state().pages[mark.pageIndex];
          if (page === undefined) continue;
          try {
            const enginePage = document.page(page.ref);
            const text = await readTextInRect(enginePage, mark.rect);
            appliedRegions.push({
              pageIndex: mark.pageIndex,
              rect: mark.rect,
              fromText: mark.fromText,
              text,
              overlay: label,
            });
          } catch {
            appliedRegions.push({
              pageIndex: mark.pageIndex,
              rect: mark.rect,
              fromText: mark.fromText,
              text: "",
              overlay: label,
            });
          }
        }

        const result = await document.applyRedaction({ annotations: refs });
        const removed = result.removedAnnotationCount;
        store.set({
          redaction: {
            marks: [],
            applying: false,
            error: null,
            lastSummary:
              `${refs.length} mark${refs.length === 1 ? "" : "s"} applied` +
              (removed > 0
                ? `, ${removed} overlapping annotation${removed === 1 ? "" : "s"} removed`
                : "") +
              ".",
            appliedRegions,
            verification: null,
          },
          dirty: true,
          selectedAnnotation: null,
        });
        syncHistory();
        // Redaction can touch any page and removes overlapping annotations
        // wherever they are, so every page redraws.
        await syncPages();
        bumpAllPages();
        return (
          `Redaction applied: ${refs.length} mark${refs.length === 1 ? "" : "s"}` +
          (removed > 0
            ? `, ${removed} overlapping annotation${removed === 1 ? "" : "s"} also removed`
            : "") +
          "."
        );
      } catch (error) {
        const normalized = fail(error, true);
        store.set({
          redaction: {
            ...state().redaction,
            applying: false,
            error:
              normalized.code === "redaction-failed"
                ? "Redaction failed. Nothing was removed and nothing was saved."
                : normalized.message,
          },
        });
        return null;
      }
    },

    async runSearch(query) {
      store.set({ search: { ...state().search, query, running: true, error: null } });
      const trimmed = query.trim();
      if (trimmed === "") {
        store.set({
          search: { query: "", matches: [], activeIndex: 0, running: false, error: null },
        });
        return;
      }
      try {
        const result = (await document.search({ text: trimmed })) as {
          matches: Array<{
            page: PageRef;
            pageIndex: number;
            segments: Array<{ rect: PageBox; quad: unknown }>;
            text: string;
          }>;
        };
        const matches: PdfSearchMatch[] = (result.matches ?? []).map((match) => ({
          page: match.page,
          pageIndex: match.pageIndex ?? 0,
          segments: match.segments ?? [],
          text: match.text ?? "",
        }));
        store.set({
          search: { query, matches, activeIndex: 0, running: false, error: null },
        });
      } catch (error) {
        fail(error, true);
        store.set({
          search: {
            query,
            matches: [],
            activeIndex: 0,
            running: false,
            error: normalizeError(error).message,
          },
        });
      }
    },

    clearSearch() {
      store.set({
        search: { query: "", matches: [], activeIndex: 0, running: false, error: null },
      });
    },

    stepSearch(direction) {
      const { matches, activeIndex } = state().search;
      if (matches.length === 0) return;
      const next = (activeIndex + direction + matches.length) % matches.length;
      store.set({ search: { ...state().search, activeIndex: next } });
    },

    setSearchIndex(index) {
      const { matches } = state().search;
      if (index < 0 || index >= matches.length) return;
      store.set({ search: { ...state().search, activeIndex: index } });
    },

    // The in-place line editor: the functions above are its whole API.
    beginLineEdit,
    setTextEditValue,
    commitLineEdit,

    save: saveDocument,
    saveToLibrary: saveToLibraryDocument,
    saveToDisk: saveToDiskDocument,

    async rotatePages(refs, rotation) {
      try {
        await document.rotatePages(refs, rotation);
        store.set({ dirty: true });
        await syncPages();
        bumpAllPages();
        syncHistory();
      } catch (error) {
        fail(error);
      }
    },

    async deletePages(refs) {
      try {
        await document.deletePages(refs);
        store.set({ dirty: true });
        await syncPages();
        bumpAllPages();
        syncHistory();
      } catch (error) {
        fail(error);
      }
    },

    async duplicatePages(refs) {
      try {
        await document.copyPages(refs, "end");
        store.set({ dirty: true });
        await syncPages();
        bumpAllPages();
        syncHistory();
      } catch (error) {
        fail(error);
      }
    },

    async reorderPages(refs, position) {
      try {
        await document.reorderPages(refs, position);
        store.set({ dirty: true });
        await syncPages();
        bumpAllPages();
        syncHistory();
      } catch (error) {
        fail(error);
      }
    },

    async insertBlankPage(size) {
      try {
        await document.insertBlankPage({ size, count: 1 }, "end");
        store.set({ dirty: true });
        await syncPages();
        bumpAllPages();
        syncHistory();
      } catch (error) {
        fail(error);
      }
    },

    async insertFromBytes(bytes, fileName) {
      store.set({ busy: `Inserting ${fileName}` });
      try {
        await document.insertPagesFrom(bytes, "end");
        store.set({ dirty: true });
        await syncPages();
        bumpAllPages();
        syncHistory();
      } catch (error) {
        fail(error);
      } finally {
        store.set({ busy: null });
      }
    },

    async extractPages(refs) {
      store.set({ busy: "Extracting pages" });
      try {
        const bytes = await document.extractPages(refs);
        const base = state().fileName.replace(/\.pdf$/i, "");
        await downloadBytes(bytes, `${base}-extract.pdf`);
        store.set({ busy: null });
      } catch (error) {
        fail(error);
        store.set({ busy: null });
      }
    },

    async undo() {
      try {
        await document.undo();
        store.set({ dirty: true });
        syncHistory();
      } catch (error) {
        fail(error);
      }
    },

    async redo() {
      try {
        await document.redo();
        store.set({ dirty: true });
        syncHistory();
      } catch (error) {
        fail(error);
      }
    },

    async close() {
      if (closed) return;
      // A line open in the editor is written back before the document goes:
      // its original glyphs are already gone, so leaving the edit open would
      // silently delete the line.
      await commitLineEdit();
      styleCache.clear();
      closed = true;
      unsubscribeMutation?.();
      unsubscribeMutation = null;
      try {
        await document.close();
      } catch (error) {
        fail(error, true);
      }
      store.set({ status: "closed", annotations: null, forms: null });
    },
  };
}

/** A typed helper for callers that only care that a session exists. */
export function sessionError(error: EngineError): PdfError {
  return normalizeError(error);
}
