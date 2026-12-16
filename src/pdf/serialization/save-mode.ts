/**
 * Which serialization mode a save uses.
 *
 * The engine documents `'incremental'` as appending changes to the file as it
 * was opened, and `'rewrite'` as writing only the document as it is now. A file
 * that had something sensitive removed must never be saved incrementally, be
 * cause the earlier revision — with the removed content in it — survives inside
 * the output.
 */

import type { PdfSaveMode } from "../engine/types.ts";

export type SaveIntent = "ordinary" | "redaction" | "sanitize";

export interface SaveModeDecision {
  mode: PdfSaveMode;
  reason: string;
}

export function decideSaveMode(intent: SaveIntent): SaveModeDecision {
  switch (intent) {
    case "redaction":
      return {
        mode: "rewrite",
        reason:
          "Redaction removed content from the document. A rewrite is required so " +
          "the revision that still holds it is not carried inside the output.",
      };
    case "sanitize":
      return {
        mode: "rewrite",
        reason: "Sanitization removes metadata; a rewrite drops the copy that still holds it.",
      };
    case "ordinary":
      return {
        mode: "incremental",
        reason:
          "Ordinary edits append to the file as opened, which is fast and leaves " +
          "untouched parts of the file byte-identical.",
      };
  }
}

/** Whether a document that carries signatures may be saved in this mode. */
export function modeBreaksSignatures(mode: PdfSaveMode): boolean {
  return mode === "rewrite";
}

export const SAVE_MODE_OPTIONS: ReadonlyArray<{
  mode: PdfSaveMode;
  label: string;
  help: string;
}> = [
  {
    mode: "incremental",
    label: "Incremental",
    help: "Appends your changes to the file as it was opened. Fast, and it keeps existing signatures valid.",
  },
  {
    mode: "rewrite",
    label: "Full rewrite",
    help: "Writes a new file containing only the current document. Required after redaction.",
  },
];
