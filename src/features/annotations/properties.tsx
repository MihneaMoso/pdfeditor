/**
 * The contextual properties toolbar.
 *
 * Only the controls the active tool actually accepts are shown, so a highlight
 * offers a colour while a text box offers a font, a size and an alignment.
 * When an object is selected, its quick actions (duplicate, delete) sit here
 * instead of in a hidden menu.
 */

import { useStore } from "../../lib/store.ts";
import type { DocumentSession } from "../documents/session.ts";
import {
  DEFAULT_TOOL_STYLE,
  FONT_FAMILIES,
  FONT_FAMILY_LABELS,
  STYLE_SWATCHES,
  TOOL_BY_ID,
} from "./tools.ts";
import {
  Button,
  ColorSwatches,
  Field,
  Segmented,
  type SegmentedOption,
} from "../../components/ui/controls.tsx";
import type { Annotation } from "../../pdf/engine/types.ts";

const KIND_LABELS: Record<string, string> = {
  highlight: "highlight",
  underline: "underline",
  squiggly: "squiggle",
  strikeout: "strikethrough",
  freetext: "text box",
  "free-text": "text box",
  square: "rectangle",
  circle: "ellipse",
  line: "line",
  ink: "drawing",
  stamp: "image",
  redact: "redaction mark",
  text: "note",
};

const ALIGNMENT: readonly SegmentedOption<"left" | "center" | "right">[] = [
  { value: "left", label: "L" },
  { value: "center", label: "C" },
  { value: "right", label: "R" },
];

const REDACT_OVERLAY: readonly SegmentedOption<"none" | "fill" | "label">[] = [
  { value: "none", label: "Blank", title: "Leave the area blank after the content is removed" },
  { value: "fill", label: "Black", title: "Fill the area with black" },
  { value: "label", label: "Label", title: "Fill and repeat a label such as REDACTED" },
];

export interface PropertiesProps {
  session: DocumentSession;
}

export function Properties({ session }: PropertiesProps) {
  const state = useStore(session.store, (value) => value);
  const tool = TOOL_BY_ID.get(state.activeTool);
  const style = state.toolStyle;

  const annotations = state.annotations ?? [];
  const selectedKey =
    state.selectedAnnotation === null ? null : JSON.stringify(state.selectedAnnotation);
  const selected =
    selectedKey === null
      ? null
      : (annotations.find((item: Annotation) => JSON.stringify(item.ref) === selectedKey) ?? null);

  const selectionBar =
    selected !== null && selected.subtype !== "redact" ? (
      <div className="selection-bar">
        <span className="selection-bar__label">
          {KIND_LABELS[selected.subtype] ?? selected.subtype} selected
        </span>
        <Button
          size="small"
          icon="copy"
          onClick={() => void session.duplicateAnnotation(selected.page, selected.ref)}
        >
          Duplicate
        </Button>
        <Button
          size="small"
          variant="danger"
          icon="trash"
          onClick={() => void session.deleteAnnotation(selected.page, selected.ref)}
        >
          Delete
        </Button>
      </div>
    ) : null;

  if (tool === undefined || state.activeTool === "select" || state.activeTool === "pan") {
    return (
      <div className="properties properties--idle">
        {selectionBar}
        {selected === null ? (
          <p className="toolbar__hint">
            Click a line to edit it, or click an image or text box to move and resize it.
          </p>
        ) : null}
      </div>
    );
  }

  const set = (patch: Partial<typeof style>): void => session.setToolStyle(patch);

  return (
    <div className="properties">
      {selectionBar}
      <p className="properties__hint">{tool.hint}</p>

      {state.activeTool === "freetext" ? (
        <>
          <Field label="Font" htmlFor="font-family">
            <select
              id="font-family"
              className="select"
              value={style.fontFamily}
              onChange={(event) => set({ fontFamily: event.target.value })}
            >
              {FONT_FAMILIES.map((family) => (
                <option key={family} value={family}>
                  {FONT_FAMILY_LABELS[family]}
                </option>
              ))}
            </select>
          </Field>
          <Field label={`Size: ${style.fontSize} pt`} htmlFor="font-size">
            <input
              id="font-size"
              className="range"
              type="range"
              min={6}
              max={72}
              step={1}
              value={style.fontSize}
              onChange={(event) => set({ fontSize: Number(event.target.value) })}
            />
          </Field>
          <Segmented
            label="Alignment"
            options={ALIGNMENT}
            value={style.textAlign}
            onChange={(value) => set({ textAlign: value })}
          />
          <ColorSwatches
            label="Text colour"
            colors={STYLE_SWATCHES}
            value={style.color}
            onChange={(color) => set({ color: color ?? DEFAULT_TOOL_STYLE.color })}
          />
        </>
      ) : null}

      {state.activeTool === "highlight" ? (
        <ColorSwatches
          label="Highlight colour"
          colors={STYLE_SWATCHES}
          value={style.color === DEFAULT_TOOL_STYLE.color ? "#ffd400" : style.color}
          onChange={(color) => set({ color: color ?? DEFAULT_TOOL_STYLE.color })}
        />
      ) : null}

      {state.activeTool === "underline" || state.activeTool === "strikeout" ? (
        <ColorSwatches
          label="Mark colour"
          colors={STYLE_SWATCHES}
          value={style.color}
          onChange={(color) => set({ color: color ?? DEFAULT_TOOL_STYLE.color })}
        />
      ) : null}

      {state.activeTool === "square" ||
      state.activeTool === "circle" ||
      state.activeTool === "line" ||
      state.activeTool === "ink" ? (
        <>
          <ColorSwatches
            label="Stroke"
            colors={STYLE_SWATCHES}
            value={style.color}
            onChange={(color) => set({ color: color ?? DEFAULT_TOOL_STYLE.color })}
          />
          {state.activeTool === "square" || state.activeTool === "circle" ? (
            <ColorSwatches
              label="Fill"
              colors={STYLE_SWATCHES}
              allowNone
              value={style.fillColor}
              onChange={(color) => set({ fillColor: color })}
            />
          ) : null}
          <Field label={`Stroke width: ${style.strokeWidth} pt`} htmlFor="stroke-width">
            <input
              id="stroke-width"
              className="range"
              type="range"
              min={0.5}
              max={12}
              step={0.5}
              value={style.strokeWidth}
              onChange={(event) => set({ strokeWidth: Number(event.target.value) })}
            />
          </Field>
        </>
      ) : null}

      {state.activeTool === "stamp" || state.activeTool === "signature" ? (
        <Field
          label={state.activeTool === "signature" ? "Visual signature" : "Image"}
          hint={
            state.activeTool === "signature"
              ? "A placed signature is a picture, not a cryptographic PDF signature."
              : "PNG, JPEG and WebP are placed as real stamp annotations."
          }
          htmlFor="stamp-opacity"
        >
          <input
            id="stamp-opacity"
            className="range"
            type="range"
            min={10}
            max={100}
            step={5}
            value={Math.round(style.opacity * 100)}
            onChange={(event) => set({ opacity: Number(event.target.value) / 100 })}
          />
        </Field>
      ) : null}

      {state.activeTool === "redact" ? (
        <>
          <Segmented
            label="What the area shows after removal"
            options={REDACT_OVERLAY}
            value={style.redactOverlay}
            onChange={(value) => set({ redactOverlay: value })}
          />
          {style.redactOverlay === "label" ? (
            <Field label="Label" htmlFor="redact-label">
              <input
                id="redact-label"
                className="input"
                value={style.redactLabel}
                onChange={(event) => set({ redactLabel: event.target.value })}
                maxLength={40}
              />
            </Field>
          ) : null}
          <p className="properties__warning">
            A mark removes nothing yet. Applying marks is irreversible and saves a rewritten file
            with the content gone.
          </p>
        </>
      ) : null}
    </div>
  );
}
