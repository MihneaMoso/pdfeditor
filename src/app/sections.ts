/**
 * The sections both layouts can open, one at a time.
 */

import type { PanelId } from "../features/documents/workspace.ts";
import type { ICONS } from "../components/ui/icon-set.ts";

export interface PanelSection {
  id: PanelId;
  label: string;
  icon: keyof typeof ICONS;
}

/** The sections both shells open one at a time. */
export const PANEL_SECTIONS: readonly PanelSection[] = [
  { id: "pages", label: "Pages", icon: "pages" },
  { id: "organize", label: "Organize", icon: "organize" },
  { id: "annotations", label: "Annotate", icon: "annotate" },
  { id: "forms", label: "Forms", icon: "form" },
  { id: "search", label: "Search", icon: "search" },
  { id: "redaction", label: "Redact", icon: "redact" },
];
