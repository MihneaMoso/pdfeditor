/**
 * The tool toolbar.
 *
 * Every entry maps to an engine-backed operation. Tools the engine cannot back
 * are not listed at all. Each tool shows its icon and a short label, so the
 * main actions (edit text, add text, add image, select) are readable at a
 * glance on both desktop and phone.
 */

import { useStore } from "../../lib/store.ts";
import type { DocumentSession } from "../documents/session.ts";
import { TOOLS, type ToolId } from "./tools.ts";
import { Properties } from "./properties.tsx";
import { ICONS } from "../../components/ui/icon-set.ts";

const TOOL_ICON: Record<ToolId, keyof typeof ICONS> = {
  select: "select",
  pan: "pan",
  textedit: "textedit",
  freetext: "freetext",
  highlight: "highlight",
  underline: "underline",
  strikeout: "strikeout",
  square: "square",
  circle: "circle",
  line: "line",
  ink: "ink",
  stamp: "stamp",
  signature: "signature",
  redact: "redact",
};

const TOOL_SHORT: Record<ToolId, string> = {
  select: "Select",
  pan: "Pan",
  textedit: "Edit text",
  freetext: "Text box",
  highlight: "Highlight",
  underline: "Underline",
  strikeout: "Strike",
  square: "Rectangle",
  circle: "Ellipse",
  line: "Line",
  ink: "Draw",
  stamp: "Image",
  signature: "Signature",
  redact: "Redact",
};

export interface ToolbarProps {
  session: DocumentSession;
  compact?: boolean;
}

export function Toolbar({ session, compact = false }: ToolbarProps) {
  const state = useStore(session.store, (value) => value);

  const groups: Array<{ id: string; tools: typeof TOOLS }> = [
    { id: "navigate", tools: TOOLS.filter((tool) => tool.group === "navigate") },
    { id: "text", tools: TOOLS.filter((tool) => tool.group === "text") },
    { id: "markup", tools: TOOLS.filter((tool) => tool.group === "markup") },
    { id: "draw", tools: TOOLS.filter((tool) => tool.group === "draw") },
    { id: "insert", tools: TOOLS.filter((tool) => tool.group === "insert") },
    { id: "secure", tools: TOOLS.filter((tool) => tool.group === "secure") },
  ];

  return (
    <div className={`toolbar${compact ? " toolbar--compact" : ""}`}>
      <div className="toolbar__tools" role="toolbar" aria-label="Editing tools">
        {groups.map((group) => (
          <div key={group.id} className="toolbar__group">
            {group.tools.map((tool) => {
              const Icon = ICONS[TOOL_ICON[tool.id]];
              const active = state.activeTool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  className={`icon-btn tool-btn${active ? " is-active" : ""}`}
                  aria-label={tool.label}
                  aria-pressed={active}
                  title={`${tool.label}${tool.shortcut !== undefined ? ` (${tool.shortcut})` : ""}`}
                  onClick={() => session.setTool(tool.id)}
                >
                  <Icon size={18} />
                  <span className="tool-btn__label">{TOOL_SHORT[tool.id]}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="toolbar__properties">
        <Properties session={session} />
      </div>
    </div>
  );
}
