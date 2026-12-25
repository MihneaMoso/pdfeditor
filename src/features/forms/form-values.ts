/**
 * Form field value helpers shared by the overlay and the forms panel, so both
 * read and write a field's value in the same shape.
 */

import type { FormField } from "../../pdf/engine/types.ts";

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
    if (seen.size === 0) seen.set("Yes", "Yes");
    return [...seen].map(([value, label]) => ({ value, label }));
  }
  return [];
}

/** The write shape the engine expects for a combobox or listbox choice. */
export function choiceFieldValue(
  field: FormField,
  value: string,
): { value: string } | { selectedValues: string[] } {
  return field.kind === "combobox" ? { value } : { selectedValues: value === "" ? [] : [value] };
}

export function fieldChecked(field: FormField): boolean {
  if (field.kind === "checkbox") return field.checked === true;
  if (field.kind === "radio") return String(field.value ?? "Off") !== "Off";
  return false;
}
