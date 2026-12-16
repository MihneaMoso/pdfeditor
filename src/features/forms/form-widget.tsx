/**
 * A single form field rendered over its widget on the page.
 *
 * Used both on the page overlay and in the forms panel, so a field behaves the
 * same wherever the user meets it.
 */

import type { FormField, PageBox } from "../../pdf/engine/types.ts";

export interface FormWidgetProps {
  field: FormField;
  /** CSS pixels per page point. */
  scale: number;
  /** The widget's box, in page points. */
  rect: PageBox;
  onValue(value: unknown): void;
}

/** Values are read through the field's own kind, never through a union guess. */
export function fieldValueText(field: FormField): string {
  if (field.kind === "text" || field.kind === "combobox") return String(field.value ?? "");
  if (field.kind === "listbox") return String(field.selectedValues?.[0] ?? "");
  return "";
}

export function fieldOptions(field: FormField): Array<{ value: string; label: string }> {
  if (field.kind === "combobox" || field.kind === "listbox") return field.options ?? [];
  if (field.kind === "radio") {
    const seen = new Map<string, string>();
    for (const widget of field.widgets ?? []) {
      const value = widget.exportValue;
      if (typeof value === "string" && value !== "" && !seen.has(value)) seen.set(value, value);
    }
    return [...seen].map(([value, label]) => ({ value, label }));
  }
  return [];
}

export function fieldChecked(field: FormField): boolean {
  if (field.kind === "checkbox") return field.checked === true;
  if (field.kind === "radio") return String(field.value ?? "Off") !== "Off";
  return false;
}

export function FormWidget({ field, scale, rect, onValue }: FormWidgetProps) {
  const style = {
    left: `${rect.x * scale}px`,
    top: `${rect.y * scale}px`,
    width: `${Math.max(8, rect.width * scale)}px`,
    height: `${Math.max(8, rect.height * scale)}px`,
  };
  const label = field.alternateName ?? field.name;

  if (field.readOnly === true) {
    return <div className="widget widget--readonly" style={style} title={label} />;
  }

  if (field.kind === "text") {
    return (
      <input
        className="widget widget--text"
        style={style}
        aria-label={label}
        value={String(field.value ?? "")}
        onChange={(event) => onValue({ value: event.target.value })}
      />
    );
  }
  if (field.kind === "checkbox") {
    return (
      <input
        type="checkbox"
        className="widget widget--checkbox"
        style={style}
        aria-label={label}
        checked={field.checked === true}
        onChange={(event) => onValue({ checked: event.target.checked })}
      />
    );
  }
  if (field.kind === "radio") {
    const current = String(field.value ?? "");
    return (
      <input
        type="radio"
        className="widget widget--radio"
        style={style}
        aria-label={label}
        checked={current !== "Off" && current !== ""}
        onChange={() => onValue({ value: fieldOptions(field)[0]?.value ?? "Yes" })}
      />
    );
  }
  if (field.kind === "combobox" || field.kind === "listbox") {
    const options = field.options ?? [];
    const current =
      field.kind === "combobox"
        ? String(field.value ?? "")
        : String(field.selectedValues?.[0] ?? "");
    return (
      <select
        className="widget widget--choice"
        style={style}
        aria-label={label}
        value={current}
        onChange={(event) =>
          onValue(
            field.kind === "combobox"
              ? { value: event.target.value }
              : { selectedValues: event.target.value === "" ? [] : [event.target.value] },
          )
        }
      >
        <option value="" />
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }

  return (
    <div className="widget widget--unsupported" style={style} title={`${label}: not editable`}>
      <span>{field.kind}</span>
    </div>
  );
}
