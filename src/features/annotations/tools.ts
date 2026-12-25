/**
 * The editing tools.
 *
 * A tool is a real, engine-backed operation. Anything the engine cannot do is
 * not a tool in this list; it is absence of a tool, not a disabled button.
 */

import type { PdfSaveMode } from "../../pdf/engine/types.ts";

export type ToolId =
  | "select"
  | "pan"
  | "textedit"
  | "freetext"
  | "highlight"
  | "underline"
  | "strikeout"
  | "square"
  | "circle"
  | "line"
  | "ink"
  | "stamp"
  | "signature"
  | "redact";

export interface ToolDefinition {
  id: ToolId;
  label: string;
  hint: string;
  /** Whether the tool needs a text selection to produce anything. */
  needsSelection: boolean;
  /** Whether the tool draws a shape by dragging a rectangle. */
  rectangleDrag: boolean;
  group: "navigate" | "text" | "markup" | "draw" | "insert" | "secure";
  shortcut?: string;
}

export const TOOLS: readonly ToolDefinition[] = [
  {
    id: "select",
    label: "Select",
    hint: "Drag to select text to copy, highlight or redact. Click a line to edit it in place, like a word processor — the change is written into the PDF when you click away, press Enter or press Escape.",
    needsSelection: false,
    rectangleDrag: false,
    group: "navigate",
    shortcut: "v",
  },
  {
    id: "pan",
    label: "Pan",
    hint: "Drag to scroll the page without selecting text.",
    needsSelection: false,
    rectangleDrag: false,
    group: "navigate",
    shortcut: "h",
  },
  {
    id: "textedit",
    label: "Edit text",
    hint: "Click a line and type over it. The line's own text is edited in place, in its own font, colour and size, and it is written back into the page as real content. It cannot be undone.",
    needsSelection: false,
    rectangleDrag: false,
    group: "text",
    shortcut: "e",
  },
  {
    id: "freetext",
    label: "Text box",
    hint: "Drag a box on the page, then type into it. Writes a real free-text annotation.",
    needsSelection: false,
    rectangleDrag: true,
    group: "text",
    shortcut: "t",
  },
  {
    id: "highlight",
    label: "Highlight",
    hint: "Drag over text: the highlight is written over the exact text you covered.",
    needsSelection: true,
    rectangleDrag: false,
    group: "markup",
    shortcut: "1",
  },
  {
    id: "underline",
    label: "Underline",
    hint: "Drag over text to underline it.",
    needsSelection: true,
    rectangleDrag: false,
    group: "markup",
    shortcut: "2",
  },
  {
    id: "strikeout",
    label: "Strikethrough",
    hint: "Drag over text to strike it through.",
    needsSelection: true,
    rectangleDrag: false,
    group: "markup",
    shortcut: "3",
  },
  {
    id: "square",
    label: "Rectangle",
    hint: "Drag to add a rectangle annotation.",
    needsSelection: false,
    rectangleDrag: true,
    group: "draw",
    shortcut: "r",
  },
  {
    id: "circle",
    label: "Ellipse",
    hint: "Drag to add an ellipse annotation.",
    needsSelection: false,
    rectangleDrag: true,
    group: "draw",
    shortcut: "o",
  },
  {
    id: "line",
    label: "Line",
    hint: "Drag to add a line annotation.",
    needsSelection: false,
    rectangleDrag: false,
    group: "draw",
    shortcut: "l",
  },
  {
    id: "ink",
    label: "Draw",
    hint: "Drag to draw freehand. The stroke is stored as an ink annotation.",
    needsSelection: false,
    rectangleDrag: false,
    group: "draw",
    shortcut: "p",
  },
  {
    id: "stamp",
    label: "Image",
    hint: "Place a PNG, JPEG or WebP image on the page as a stamp annotation.",
    needsSelection: false,
    rectangleDrag: true,
    group: "insert",
    shortcut: "i",
  },
  {
    id: "signature",
    label: "Signature",
    hint: "Draw or import a signature and place it as a visual signature. Not a cryptographic signature.",
    needsSelection: false,
    rectangleDrag: true,
    group: "insert",
    shortcut: "g",
  },
  {
    id: "redact",
    label: "Redact",
    hint: "Mark an area or selected text for permanent removal. Nothing is removed until you apply the marks.",
    needsSelection: false,
    rectangleDrag: true,
    group: "secure",
    shortcut: "x",
  },
];

export const TOOL_BY_ID = new Map(TOOLS.map((tool) => [tool.id, tool]));

export const DEFAULT_TOOL: ToolId = "select";

/** The font family options a free-text annotation accepts. */
export const FONT_FAMILIES = [
  "helvetica",
  "helvetica-bold",
  "helvetica-oblique",
  "helvetica-bold-oblique",
  "times-roman",
  "times-bold",
  "times-italic",
  "courier",
  "courier-bold",
] as const;

export const FONT_FAMILY_LABELS: Record<(typeof FONT_FAMILIES)[number], string> = {
  helvetica: "Helvetica",
  "helvetica-bold": "Helvetica Bold",
  "helvetica-oblique": "Helvetica Italic",
  "helvetica-bold-oblique": "Helvetica Bold Italic",
  "times-roman": "Times Roman",
  "times-bold": "Times Bold",
  "times-italic": "Times Italic",
  courier: "Courier",
  "courier-bold": "Courier Bold",
};

export interface FontFaceCss {
  fontFamily: string;
  fontWeight: number;
  fontStyle: "normal" | "italic";
}

/**
 * The nearest browser font for a PDF font name, used while a line is being
 * edited so the text on screen keeps its shape. Document fonts the browser
 * does not have fall back to the matching standard face.
 */
export function fontFaceCss(name: string, weight?: number, italic?: boolean): FontFaceCss {
  const lower = name.toLowerCase();
  const bold = lower.includes("bold");
  const slanted = lower.includes("italic") || lower.includes("oblique");
  const resolvedWeight = weight ?? (bold ? 700 : 400);
  const resolvedStyle: FontFaceCss["fontStyle"] = (italic ?? slanted) ? "italic" : "normal";
  if (lower.startsWith("times") || /serif|roman|garamond|georgia/.test(lower)) {
    return {
      fontFamily: '"Times New Roman", Times, serif',
      fontWeight: resolvedWeight,
      fontStyle: resolvedStyle,
    };
  }
  if (lower.startsWith("courier") || /mono|courier/.test(lower)) {
    return {
      fontFamily: '"Courier New", Courier, monospace',
      fontWeight: resolvedWeight,
      fontStyle: resolvedStyle,
    };
  }
  return {
    fontFamily: 'Helvetica, "Helvetica Neue", Arial, sans-serif',
    fontWeight: resolvedWeight,
    fontStyle: resolvedStyle,
  };
}

export interface ToolStyle {
  color: string;
  fillColor: string | null;
  strokeWidth: number;
  opacity: number;
  fontSize: number;
  fontFamily: string;
  textAlign: "left" | "center" | "right";
  /** What a redaction paints once the content is gone. */
  redactOverlay: "none" | "fill" | "label";
  redactLabel: string;
}

export const DEFAULT_TOOL_STYLE: ToolStyle = {
  color: "#1b1712",
  fillColor: null,
  strokeWidth: 2,
  opacity: 1,
  fontSize: 12,
  fontFamily: "helvetica",
  textAlign: "left",
  redactOverlay: "label",
  redactLabel: "REDACTED",
};

/** Colours offered in the contextual toolbar, as `#rrggbb`. Brand gold and red lead. */
export const STYLE_SWATCHES = [
  "#1b1712",
  "#6e6659",
  "#ffc629",
  "#d23000",
  "#ff6b3d",
  "#2c6a4b",
  "#12a594",
  "#2f6df6",
  "#8e4ec6",
  "#ffffff",
] as const;

export const SAVE_MODE_HINT: Record<PdfSaveMode, string> = {
  incremental: "Appends changes to the file as opened. Keeps existing signatures valid.",
  rewrite: "Writes a new file with only the current document state.",
};
