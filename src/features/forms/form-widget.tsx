/**
 * A single form field rendered over its widget on the page.
 *
 * The field-value helpers are shared with the forms panel, so both places read
 * and write a field's value in the same shape.
 */

import type { FormField, PageBox } from "../../pdf/engine/types.ts";
import { choiceFieldValue, fieldChecked, fieldOptions, fieldValueText } from "./form-values.ts";

export interface FormWidgetProps {
  field: FormField;
  /** CSS pixels per page point. */
  scale: number;
  /** The widget's box, in page points. */
  rect: PageBox;
  onValue: (value: unknown) => void;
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
        value={fieldValueText(field)}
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
        checked={fieldChecked(field)}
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
    const options = fieldOptions(field);
    const current = fieldValueText(field);
    return (
      <select
        className="widget widget--choice"
        style={style}
        aria-label={label}
        value={current}
        onChange={(event) => onValue(choiceFieldValue(field, event.target.value))}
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
