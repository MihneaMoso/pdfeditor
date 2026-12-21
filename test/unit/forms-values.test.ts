/**
 * Unit tests: form field value shapes shared by the overlay and the panel.
 */

import { describe, expect, it } from "vite-plus/test";

import type { FormField } from "../../src/pdf/engine/types.ts";
import {
  choiceFieldValue,
  fieldChecked,
  fieldOptions,
  fieldValueText,
} from "../../src/features/forms/form-widget.tsx";

describe("form field helpers", () => {
  it("writes combobox values as value and listbox choices as selectedValues", () => {
    const combobox = { kind: "combobox", value: "NL" } as FormField;
    const listbox = { kind: "listbox", selectedValues: ["NL"] } as FormField;

    expect(choiceFieldValue(combobox, "JP")).toEqual({ value: "JP" });
    expect(choiceFieldValue(listbox, "JP")).toEqual({ selectedValues: ["JP"] });
    expect(choiceFieldValue(listbox, "")).toEqual({ selectedValues: [] });
  });

  it("reads a listbox's selected value and checkbox/radio checked state", () => {
    const listbox = {
      kind: "listbox",
      selectedValues: ["Japan", "Netherlands"],
    } as FormField;
    const checkbox = { kind: "checkbox", checked: true } as FormField;
    const radio = { kind: "radio", value: "No" } as FormField;

    expect(fieldValueText(listbox)).toBe("Japan");
    expect(fieldChecked(checkbox)).toBe(true);
    expect(fieldChecked(radio)).toBe(true);
    expect(fieldChecked({ kind: "radio", value: "Off" } as FormField)).toBe(false);
  });

  it("gives a radio group with no export values a Yes choice", () => {
    const radio = {
      kind: "radio",
      widgets: [{ exportValue: null }, { exportValue: "" }],
    } as FormField;

    expect(fieldOptions(radio)).toEqual([{ value: "Yes", label: "Yes" }]);
  });
});
