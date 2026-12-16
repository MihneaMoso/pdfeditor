/**
 * The tool toolbar.
 *
 * Every entry maps to an engine-backed operation. Tools the engine cannot back
 * are not listed at all.
 */

import { useStore } from "../../lib/store.ts";
import type { DocumentSession } from "../documents/session.ts";
import { TOOLS, type ToolId } from "./tools.ts";
import { Properties } from "./properties.tsx";
import { IconButton } from "../../components/ui/controls.tsx";
import { ICONS } from "../../components/ui/icons.tsx";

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
            {group.tools.map((tool) => (
              <IconButton
                key={tool.id}
                icon={TOOL_ICON[tool.id]}
                label={tool.label}
                size={18}
                active={state.activeTool === tool.id}
                onClick={() => session.setTool(tool.id)}
                title={`${tool.label}${tool.shortcut !== undefined ? ` (${tool.shortcut})` : ""}`}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="toolbar__properties">
        <Properties session={session} />
      </div>
    </div>
  );
}
