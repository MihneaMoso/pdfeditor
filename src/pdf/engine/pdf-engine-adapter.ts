/**
 * The application's document adapter.
 *
 * `PdfDocument` is the only document shape the UI knows about. It forwards to
 * the engine handle, but it also owns the things the engine leaves to the
 * application:
 *
 * - typed, user-readable errors (`PdfError`),
 * - the undo/redo stacks, built from the engine's own `opId`s,
 * - an explicit serialization mode for every download,
 * - a capability report.
 *
 * No second copy of the document model exists: page content, annotations, form
 * values and page order are always read back from the engine.
 */

import { pageRefsEqual } from "@embedpdf/engine";

import type {
  Annotation,
  AnnotationDraft,
  AnnotationRef,
  Change,
  ChangeOp,
  DownloadOptions,
  FormFieldRef,
  Identity,
  LocalDocumentHandle,
  OpenInput,
  OpenOptions,
  PageHandle,
  PageRef,
  PdfSaveMode,
  SearchQuery,
} from "@embedpdf/engine";

import { resolveEngine } from "./create-engine.ts";
import { normalizeError } from "./errors.ts";
import {
  PDF_CAPABILITIES,
  type PageBox,
  type PdfDocumentCapabilities,
  type PdfDocumentMetadata,
  type PdfFontInfo,
  type PdfPageInfo,
  type PdfRaster,
  type PdfSearchMatch,
} from "./types.ts";

export interface OpenDocumentRequest {
  fileName: string;
  bytes: Uint8Array;
  identity?: Identity;
  password?: string;
  /** An engine-side session id; generated when omitted. */
  id?: string;
}

export interface ChangeResultInfo {
  opId: string | null;
  undoable: boolean;
  affectedPages: readonly PageRef[];
}

export interface RedactionApplyInput {
  /** Redact annotation refs to apply; omitted means every mark on `pages`. */
  annotations?: readonly AnnotationRef[];
  pages?: readonly PageRef[];
}

export interface RedactionPageResult {
  page: PageRef;
  status: "applied" | "unchanged";
  removedAnnotationCount: number;
}

export interface DownloadRequest {
  /** Defaults to `'incremental'`; redaction must pass `'rewrite'`. */
  mode?: PdfSaveMode;
}

export interface PdfDocument {
  readonly id: string;
  readonly fileName: string;
  readonly capabilities: PdfDocumentCapabilities;
  /** The page list in display order, read from the engine. */
  listPages(): Promise<PdfPageInfo[]>;
  page(ref: PageRef): PageHandle;
  /** Document-level text search. */
  search(query: SearchQuery): Promise<unknown>;
  /** Every annotation in the document, or the ones on the given pages. */
  listAnnotations(): Promise<Annotation[]>;
  createAnnotation(
    page: PageRef,
    draft: AnnotationDraft,
    options?: { resources?: Partial<Record<string, Uint8Array | Blob>> },
  ): Promise<Annotation>;
  updateAnnotation(page: PageRef, ref: AnnotationRef, patch: unknown): Promise<void>;
  deleteAnnotation(page: PageRef, ref: AnnotationRef): Promise<void>;
  /**
   * A page's pixels at the given width, drawn upright (rotation 0). Used to
   * read ink colour off the page; the local engine's raw render. When `area`
   * is given only that page-space rectangle is rendered, which is all the ink
   * sampler needs and avoids rasterising a whole page for one line.
   */
  renderRaster(page: PageRef, width: number, area?: PageBox): Promise<PdfRaster>;
  /** The document's AcroForm fields. */
  listFormFields(): Promise<unknown>;
  /**
   * Every font that can name new text: the standard fonts, the engine's own,
   * and the document's. Text replacement uses this to keep a line in the font
   * the document already carries when that font can be written with.
   */
  listFonts(): Promise<readonly PdfFontInfo[]>;
  setFormValue(field: FormFieldRef, value: unknown): Promise<unknown>;
  resetForm(fields?: readonly FormFieldRef[]): Promise<void>;
  /** Page-level document writes. */
  rotatePages(refs: readonly PageRef[], rotation: number): Promise<unknown>;
  deletePages(refs: readonly PageRef[]): Promise<unknown>;
  copyPages(refs: readonly PageRef[], position?: unknown): Promise<unknown>;
  reorderPages(refs: readonly PageRef[], position: unknown): Promise<unknown>;
  insertBlankPage(spec: unknown, position?: unknown): Promise<unknown>;
  insertPagesFrom(bytes: Uint8Array, position?: unknown): Promise<unknown>;
  extractPages(refs: readonly PageRef[]): Promise<Uint8Array>;
  flattenPages(refs: readonly PageRef[]): Promise<unknown>;
  /**
   * Paint chosen annotations into the page content and remove them.
   *
   * Used by text replacement: the replacement free-text box becomes real page
   * content, so it is extractable/searchable rather than an overlay.
   */
  flattenAnnotations(page: PageRef, refs: readonly AnnotationRef[]): Promise<unknown>;
  /** Redaction marks are annotations; applying them is a final write. */
  applyRedaction(input: RedactionApplyInput): Promise<{
    results: RedactionPageResult[];
    removedAnnotationCount: number;
  }>;
  /** The document's Info-dictionary metadata and custom Info keys. */
  getMetadata(): Promise<PdfDocumentMetadata>;
  /**
   * Clear the standard Info-dictionary fields and every custom Info key.
   *
   * Scope is the Info dictionary only. XMP metadata, attachments, outlines,
   * optional-content layers, form values and JavaScript are not examined.
   */
  clearMetadata(): Promise<void>;
  /** Save with an explicit serialization mode. */
  download(request?: DownloadRequest): Promise<Uint8Array>;
  /** Apply one change transaction (several ops as one undo step). */
  apply(change: Omit<Change, "undoOf">): Promise<ChangeResultInfo>;
  /** Undo the most recent change; resolves `null` when there is nothing to undo. */
  undo(): Promise<ChangeResultInfo | null>;
  redo(): Promise<ChangeResultInfo | null>;
  /** The engine's view of what this document permits. */
  allows(permission: string): boolean;
  passwordState(): unknown;
  unlock(password: string): Promise<void>;
  /** Subscribe to the engine's confirmed-mutation event stream. */
  onMutation(listener: (event: never) => void): () => void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Pop the next opId to undo, or null. */
  takeUndo(): string | null;
  close(): Promise<void>;
  /** The raw engine handle, for code that has outgrown the adapter. */
  readonly engineDocument: LocalDocumentHandle;
}

export class EmbedPdfDocument implements PdfDocument {
  readonly capabilities = PDF_CAPABILITIES;
  private readonly handle: LocalDocumentHandle;
  readonly fileName: string;
  private readonly doneStack: string[] = [];
  private readonly redoStack: string[] = [];
  private unsubscribeEvents: (() => void) | null = null;
  private closed = false;

  constructor(handle: LocalDocumentHandle, fileName: string) {
    this.handle = handle;
    this.fileName = fileName;
    this.subscribeToEngineEvents();
  }

  /**
   * The undo/redo stacks are built from the engine's own event stream, not
   * from a second copy of the change log. Every confirmed mutation arrives
   * exactly once, tagged with the `opId` of the change (`origin.transaction`)
   * or, for an undo, the `opId` it reversed (`origin.undoOf`).
   */
  private subscribeToEngineEvents(): void {
    try {
      this.unsubscribeEvents = this.handle.events.subscribe((event) => {
        const eventWithOrigin = event as {
          origin?: { transaction?: { id: string }; undoOf?: string; kind?: string };
        };
        const origin = eventWithOrigin.origin;
        if (origin === undefined || origin.kind !== "local") return;
        if (event.type === "redaction.applied") {
          // Applying redaction is final: the engine drops earlier undo history.
          this.doneStack.length = 0;
          this.redoStack.length = 0;
          return;
        }
        const opId = origin.transaction?.id;
        if (origin.undoOf !== undefined) {
          const reversed = origin.undoOf;
          const isRedo = this.redoStack.includes(reversed);
          this.remove(isRedo ? this.redoStack : this.doneStack, reversed);
          // The undo is itself a change: undoing it again is the redo.
          this.pushUnique(isRedo ? this.doneStack : this.redoStack, opId ?? null);
          return;
        }
        this.pushUnique(this.doneStack, opId ?? null);
      });
    } catch {
      // An engine without an event stream (or a closed one) leaves the stacks
      // empty: undo is then simply unavailable, never wrong.
    }
  }

  /** Append unless the same opId is already on top: one change emits many events. */
  private pushUnique(stack: string[], opId: string | null): void {
    if (opId === null || opId === "") return;
    if (stack[stack.length - 1] === opId) return;
    stack.push(opId);
  }

  private remove(stack: string[], opId: string): void {
    const at = stack.lastIndexOf(opId);
    if (at >= 0) stack.splice(at, 1);
  }

  get id(): string {
    return this.handle.id;
  }

  get engineDocument(): LocalDocumentHandle {
    return this.handle;
  }

  get canUndo(): boolean {
    return this.doneStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  async listPages(): Promise<PdfPageInfo[]> {
    try {
      const { pages } = await this.handle.pages.list();
      return pages.map((page) => ({
        ref: page.ref,
        index: page.index,
        label: page.label,
        size: { width: page.size.width, height: page.size.height },
        rotation: page.rotation,
      }));
    } catch (error) {
      throw normalizeError(error);
    }
  }

  page(ref: PageRef): PageHandle {
    return this.handle.page(ref);
  }

  /**
   * Search the whole document. Matches carry the page index as well as the
   * page ref, so a caller can jump to a result without a second lookup.
   */
  async search(query: SearchQuery): Promise<{ matches: PdfSearchMatch[] }> {
    try {
      // The engine returns search results in bounded cursor batches; keep
      // asking for the next batch until the document has been exhausted.
      const pagesPromise = this.handle.pages.list();
      const found = [];
      // Snippets improve the result list, but need permission to copy page
      // text. If the engine refuses that, fall back to a search without them
      // so matches remain usable.
      let withSnippets = true;
      let slice;
      try {
        slice = await this.handle.search.query({ ...query, snippets: true });
      } catch {
        withSnippets = false;
        slice = await this.handle.search.query(query);
      }
      found.push(...(slice.matches ?? []));
      let guard = 0;
      while (slice.nextCursor !== null && guard < 10_000) {
        slice = await this.handle.search.query({
          ...query,
          ...(withSnippets ? { snippets: true } : {}),
          cursor: slice.nextCursor,
        });
        found.push(...(slice.matches ?? []));
        guard++;
      }
      const pages = await pagesPromise;
      const matches: PdfSearchMatch[] = found.map((match) => {
        const snippet =
          match.snippet === undefined
            ? ""
            : `${match.snippet.before}${match.snippet.match}${match.snippet.after}`;
        return {
          page: match.page,
          pageIndex: pages.pages.findIndex((page) => pageRefsEqual(page.ref, match.page)),
          segments: match.segments ?? [],
          text: snippet.trim(),
        };
      });
      return { matches };
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async listAnnotations(): Promise<Annotation[]> {
    try {
      const { annotations } = await this.handle.annotations.list();
      return annotations;
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async createAnnotation(
    page: PageRef,
    draft: AnnotationDraft,
    options?: { resources?: Partial<Record<string, Uint8Array | Blob>> },
  ): Promise<Annotation> {
    try {
      const result = await this.handle
        .page(page)
        .annotations.create(draft, options as Parameters<PageHandle["annotations"]["create"]>[1]);
      return result.annotation;
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async updateAnnotation(page: PageRef, ref: AnnotationRef, patch: unknown): Promise<void> {
    try {
      await this.handle
        .page(page)
        .annotations.update(ref, patch as Parameters<PageHandle["annotations"]["update"]>[1]);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async deleteAnnotation(page: PageRef, ref: AnnotationRef): Promise<void> {
    try {
      await this.handle.page(page).annotations.delete(ref);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async renderRaster(page: PageRef, width: number, area?: PageBox): Promise<PdfRaster> {
    try {
      const handle = this.handle.page(page);
      // `raw` is the local engine's pixel render; the shared type exposes only
      // the encoded one.
      const renderer = handle.render as unknown as {
        raw(options: {
          viewport: { kind: "width"; width: number };
          rotation: number;
          target?: { kind: "rect"; rect: PageBox };
        }): Promise<PdfRaster>;
      };
      return await renderer.raw({
        viewport: { kind: "width", width },
        rotation: 0,
        ...(area === undefined ? {} : { target: { kind: "rect" as const, rect: area } }),
      });
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async listFormFields(): Promise<unknown> {
    try {
      return await this.handle.forms.list();
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async listFonts(): Promise<readonly PdfFontInfo[]> {
    try {
      const list = await this.handle.fonts.list();
      return list.fonts.map((font) => ({
        name: font.name,
        source: font.source,
        familyName: font.familyName,
        postScriptName: font.postScriptName,
        weight: font.weight,
        italic: font.italic,
        builtIn: font.builtIn,
        canChoose: font.canChoose,
        restrictions: [...font.restrictions],
      }));
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async setFormValue(field: FormFieldRef, value: unknown): Promise<unknown> {
    try {
      return await this.handle.forms.setValue(field, value as never);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async resetForm(fields?: readonly FormFieldRef[]): Promise<void> {
    try {
      await this.handle.forms.reset(fields === undefined ? undefined : [...fields]);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async rotatePages(refs: readonly PageRef[], rotation: number): Promise<unknown> {
    try {
      return await this.handle.pages.rotate([...refs], rotation as never);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async deletePages(refs: readonly PageRef[]): Promise<unknown> {
    try {
      return await this.handle.pages.delete([...refs]);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async copyPages(refs: readonly PageRef[], position?: unknown): Promise<unknown> {
    try {
      return await this.handle.pages.copy([...refs], position as never);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async reorderPages(refs: readonly PageRef[], position: unknown): Promise<unknown> {
    try {
      return await this.handle.pages.reorder([...refs], position as never);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async insertBlankPage(spec: unknown, position?: unknown): Promise<unknown> {
    try {
      return await this.handle.pages.insertBlank(spec as never, position as never);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async insertPagesFrom(bytes: Uint8Array, position?: unknown): Promise<unknown> {
    try {
      // insert() transfers the buffer; keep the caller's copy intact.
      return await this.handle.pages.insert(bytes.slice(0), position as never);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async extractPages(refs: readonly PageRef[]): Promise<Uint8Array> {
    try {
      return await this.handle.pages.extract([...refs]);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async flattenPages(refs: readonly PageRef[]): Promise<unknown> {
    try {
      return await this.handle.pages.flatten([...refs]);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async flattenAnnotations(page: PageRef, refs: readonly AnnotationRef[]): Promise<unknown> {
    try {
      return await this.handle.page(page).annotations.flatten([...refs]);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async applyRedaction(input: RedactionApplyInput): Promise<{
    results: RedactionPageResult[];
    removedAnnotationCount: number;
  }> {
    try {
      const scope =
        input.annotations !== undefined
          ? { annotations: [...input.annotations] }
          : { pages: [...(input.pages ?? [])] };
      const result = (await this.handle.redaction.apply(scope)) as {
        results?: Array<{ page: PageRef; status: string; removedAnnotationCount?: number }>;
        removedAnnotationCount?: number;
      };
      // Applying redaction is final: the engine drops earlier undo history.
      this.doneStack.length = 0;
      this.redoStack.length = 0;
      return {
        results: (result.results ?? []).map((entry) => ({
          page: entry.page,
          status: entry.status === "applied" ? "applied" : "unchanged",
          removedAnnotationCount: entry.removedAnnotationCount ?? 0,
        })),
        removedAnnotationCount: result.removedAnnotationCount ?? 0,
      };
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async getMetadata(): Promise<PdfDocumentMetadata> {
    try {
      const [info, custom] = await Promise.all([
        this.handle.metadata.get(),
        this.handle.metadata.custom.get(),
      ]);
      return {
        title: info.title ?? null,
        author: info.author ?? null,
        subject: info.subject ?? null,
        keywords: info.keywords ?? null,
        producer: info.producer ?? null,
        creator: info.creator ?? null,
        createdAt: info.createdAt === null ? null : String(info.createdAt),
        modifiedAt: info.modifiedAt === null ? null : String(info.modifiedAt),
        trapped: info.trapped,
        custom: { ...custom },
      };
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async clearMetadata(): Promise<void> {
    try {
      await this.handle.metadata.update({
        title: null,
        author: null,
        subject: null,
        keywords: null,
        producer: null,
        creator: null,
        createdAt: null,
        modifiedAt: null,
        trapped: "unknown",
      });
      const custom = await this.handle.metadata.custom.get();
      const keys = Object.keys(custom);
      if (keys.length > 0) {
        const patch: Record<string, null> = {};
        for (const key of keys) patch[key] = null;
        await this.handle.metadata.custom.update(patch);
      }
      // Clearing metadata is a destructive step in this session: do not
      // offer undo that would silently put the old metadata back.
      this.doneStack.length = 0;
      this.redoStack.length = 0;
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async download(request: DownloadRequest = {}): Promise<Uint8Array> {
    const mode: PdfSaveMode = request.mode ?? "incremental";
    try {
      const options: DownloadOptions = { mode };
      return await this.handle.download(options);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async apply(change: Omit<Change, "undoOf">): Promise<ChangeResultInfo> {
    try {
      const result = await this.handle.apply(change as Change);
      return {
        opId: result.meta.opId,
        undoable: result.meta.undoable,
        affectedPages: result.meta.affectedPages ?? [],
      };
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async undo(): Promise<ChangeResultInfo | null> {
    const opId = this.doneStack[this.doneStack.length - 1];
    if (opId === undefined) return null;
    try {
      const result = await this.handle.apply({ undoOf: opId });
      return this.changeInfo(result);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async redo(): Promise<ChangeResultInfo | null> {
    const opId = this.redoStack[this.redoStack.length - 1];
    if (opId === undefined) return null;
    try {
      const result = await this.handle.apply({ undoOf: opId });
      return this.changeInfo(result);
    } catch (error) {
      throw normalizeError(error);
    }
  }

  /** The next opId to undo, or `null` when the stack is empty. */
  takeUndo(): string | null {
    return this.doneStack[this.doneStack.length - 1] ?? null;
  }

  /** The next opId to redo, or `null` when the stack is empty. */
  takeRedo(): string | null {
    return this.redoStack[this.redoStack.length - 1] ?? null;
  }

  onMutation(listener: (event: never) => void): () => void {
    return this.handle.events.subscribe(listener as never);
  }

  private changeInfo(result: {
    meta: {
      opId: string;
      undoable: boolean;
      affectedPages?: readonly PageRef[];
    };
  }): ChangeResultInfo {
    return {
      opId: result.meta.opId,
      undoable: result.meta.undoable,
      affectedPages: result.meta.affectedPages ?? [],
    };
  }

  allows(permission: string): boolean {
    try {
      return this.handle.security.allows(permission as never);
    } catch {
      return false;
    }
  }

  passwordState(): unknown {
    return this.handle.security.passwordPrompt;
  }

  async unlock(password: string): Promise<void> {
    try {
      await this.handle.security.unlock({ password });
    } catch (error) {
      throw normalizeError(error);
    }
  }

  /**
   * Remove `opId` from one stack. The engine gives every operation its own
   * `opId`, so an undo has no new opId to push onto the other stack: undoing it
   * again simply re-applies it, which is what redo is here.
   */

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.unsubscribeEvents?.();
    this.unsubscribeEvents = null;
    this.doneStack.length = 0;
    this.redoStack.length = 0;
    try {
      await this.handle.close();
    } catch (error) {
      throw normalizeError(error);
    }
  }
}

/** Open bytes as a document on the shared local engine. */
export async function openDocument(request: OpenDocumentRequest): Promise<EmbedPdfDocument> {
  const openInput: OpenInput = {
    kind: "bytes",
    // The engine takes ownership of the buffer; keep the caller's copy.
    bytes: request.bytes.slice(0),
  };
  const openOptions: OpenOptions = {};
  if (request.password !== undefined) openOptions.password = request.password;
  if (request.identity !== undefined) openOptions.identity = request.identity;

  try {
    const engine = resolveEngine({});
    const handle = await engine.open(openInput, openOptions);
    return new EmbedPdfDocument(handle, request.fileName);
  } catch (error) {
    throw normalizeError(error);
  }
}

/** Open a document directly from raw PDF bytes (used by fixtures and tests). */
export async function openBytes(
  bytes: Uint8Array,
  fileName = "fixture.pdf",
): Promise<EmbedPdfDocument> {
  return openDocument({ fileName, bytes });
}

export type { ChangeOp };
