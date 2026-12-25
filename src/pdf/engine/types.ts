/**
 * The application-owned PDF layer.
 *
 * Everything in `src/pdf/engine` is the *only* place that imports
 * `@embedpdf/engine`. The rest of the application depends on the types declared
 * here, never on engine internals.
 */

import type {
  Annotation,
  AnnotationDraft,
  AnnotationRef,
  AnnotationSubtype,
  DownloadOptions,
  EngineError,
  FormField,
  FormFieldRef,
  Identity,
  OpenInput,
  PageHandle,
  PageRef,
  PdfSaveMode,
  SearchQuery,
  TextRange,
} from "@embedpdf/engine";

export type {
  Annotation,
  AnnotationDraft,
  AnnotationRef,
  AnnotationSubtype,
  DownloadOptions,
  EngineError,
  FormField,
  FormFieldRef,
  Identity,
  OpenInput,
  PageHandle,
  PageRef,
  PdfSaveMode,
  SearchQuery,
  TextRange,
};

/** A box in page space: points from the page's top-left corner, y going down. */
export interface PageBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PagePoint {
  x: number;
  y: number;
}

export interface PageSize {
  width: number;
  height: number;
}

/** A page as reported by `doc.pages.list()`. */
export interface PdfPageInfo {
  ref: PageRef;
  index: number;
  label: string | null;
  size: PageSize;
  rotation: number;
}

export interface PdfSearchMatch {
  page: PageRef;
  pageIndex: number;
  segments: Array<{ rect: PageBox; quad: unknown }>;
  text: string;
}

/** Where a font the document can name comes from. */
export type PdfFontSource = "standard" | "engine" | "document";

/** Why a font cannot be chosen for new text, or downloaded. */
export type PdfFontRestriction =
  | "subset"
  | "not-embedded"
  | "preview-and-print"
  | "unsupported-format"
  | "no-unicode-map"
  | "not-served";

/** A page rendered to raw pixels: RGBA, one row of `stride` bytes. */
export interface PdfRaster {
  width: number;
  height: number;
  stride: number;
  data: ArrayBuffer;
}

/** A font that can name new text in this document. */
export interface PdfFontInfo {
  /** What `fontFamily` takes to write with this font. */
  name: string;
  source: PdfFontSource;
  familyName: string;
  /** The PostScript name, when the font has one. */
  postScriptName: string | null;
  /** 100..900. */
  weight: number;
  italic: boolean;
  /** True for the standard faces and the faces the engine ships with. */
  builtIn: boolean;
  /** New text may name it. */
  canChoose: boolean;
  restrictions: readonly PdfFontRestriction[];
}

export type PdfAnnotation = Annotation;

/**
 * The document's Info-dictionary metadata: the standard fields plus the
 * remaining custom keys. Read back from the engine; not cached separately.
 */
export interface PdfDocumentMetadata {
  title: string | null;
  author: string | null;
  subject: string | null;
  keywords: string | null;
  producer: string | null;
  creator: string | null;
  createdAt: string | null;
  modifiedAt: string | null;
  trapped: string;
  custom: Record<string, string>;
}

/** The document-level operations the application is allowed to perform. */
export interface PdfDocumentCapabilities {
  /** Annotation create/update/delete. Verified in the proof of concept. */
  annotations: boolean;
  /** Text markup built from real text-selection geometry. */
  textMarkupFromSelection: boolean;
  /** Free-text boxes with font, colour and alignment. */
  freeText: boolean;
  /** Inking, rectangles, ellipses and lines as annotations. */
  shapes: true;
  /** Placing imported PNG/JPEG images as stamp annotations. */
  imageStamps: boolean;
  /** Reading and filling AcroForm fields. */
  forms: boolean;
  /** Page rotate/reorder/delete/duplicate/insert/extract. */
  pageOperations: boolean;
  /** Cross-document insert/merge through `pages.insert`. */
  mergeDocuments: boolean;
  /** Redaction marks plus `redaction.apply`. */
  redaction: boolean;
  /** Full-rewrite serialization, which redaction requires. */
  rewriteSave: boolean;
  /** Reading and clearing the Info-dictionary metadata fields. */
  metadata: boolean;
  /** Engine change transactions and undo/redo. */
  undoRedo: boolean;
  /** Opening password-protected documents and unlocking them. */
  encryption: boolean;
  /**
   * Replacement of *existing* page text objects.
   *
   * The EmbedPDF 3.6 engine exposes no operation that rewrites a page's
   * original content text, so this stays `false` and the product must not
   * advertise native text editing. See `docs/pdf-feature-support.md`.
   */
  nativeTextEditing: false;
  /**
   * Line-level replacement of existing text, honestly labelled.
   *
   * The engine cannot rewrite a text object in place, so the editor replaces a
   * whole line in two real steps: redaction removes the original glyphs, then a
   * free-text appearance carrying the new text is flattened into page content.
   * The result is extractable and searchable, but typography is approximate
   * (standard font) and the edit cannot be undone. See
   * `src/features/text-edit/` and `docs/pdf-feature-support.md`.
   */
  lineTextReplacement: true;
  /**
   * Cryptographic signing of a document with a certificate.
   *
   * `forms.setSignatureAppearance` places a *visual* signature only. It does
   * not sign the byte range, validate a certificate chain or apply signature
   * permissions, so it is not advertised as a digital signature.
   */
  cryptographicSigning: false;
}

export const PDF_CAPABILITIES: PdfDocumentCapabilities = {
  annotations: true,
  textMarkupFromSelection: true,
  freeText: true,
  shapes: true,
  imageStamps: true,
  forms: true,
  pageOperations: true,
  mergeDocuments: true,
  redaction: true,
  rewriteSave: true,
  metadata: true,
  undoRedo: true,
  encryption: true,
  nativeTextEditing: false,
  lineTextReplacement: true,
  cryptographicSigning: false,
};

/** Why a capability is unavailable, for tests and for the feature-support doc. */
export const PDF_CAPABILITY_NOTES: Record<keyof PdfDocumentCapabilities, string> = {
  annotations:
    "Verified in the proof of concept: create, update, delete and copy all modify the PDF.",
  textMarkupFromSelection:
    "text.layout() exposes real segment quads; markup annotations take them directly.",
  freeText: "free-text annotations support family, size, colour, alignment, background and border.",
  shapes: "square, circle, line, polyline, polygon and ink annotation subtypes.",
  imageStamps: "stamp annotations take PNG/JPEG bytes and place them on a page.",
  forms: "text, checkbox, radio, combobox and listbox fields read and fill correctly.",
  pageOperations:
    "rotate, reorder, delete, copy, insertBlank, insert and extract are documented ops.",
  mergeDocuments: "pages.insert() copies pages, annotations and form fields across documents.",
  redaction: "redact annotations plus doc.redaction.apply, documented as removing content.",
  rewriteSave: "download({ mode: 'rewrite' }) is documented as writing only the current state.",
  metadata:
    "metadata.get/update and metadata.custom clear the Info dictionary; scope does not include XMP or attachments.",
  undoRedo: "apply({ ops }) returns meta.opId and apply({ undoOf }) reverses it.",
  encryption: "open() then security.unlock() handles user and owner passwords.",
  nativeTextEditing:
    "No engine operation rewrites a page's original text objects. Deliberately unsupported.",
  lineTextReplacement:
    "Verified: a line is replaced by removing its glyphs with redaction, then flattening a free-text appearance into the page content. The replacement is real, searchable page content; the font is a standard face and the edit is not undoable.",
  cryptographicSigning:
    "Visual signature placement only. No certificate validation or byte-range signing.",
};

/** A form widget's box, read through the field's own widget shape. */
export function widgetRectOf(widget: unknown): PageBox {
  const rect = (widget as { rect?: PageBox } | undefined)?.rect;
  return rect ?? { x: 0, y: 0, width: 0, height: 0 };
}

/** The page a form widget belongs to, when it names one. */
export function widgetPageOf(widget: unknown): PageRef | undefined {
  return (widget as { page?: PageRef } | undefined)?.page;
}
