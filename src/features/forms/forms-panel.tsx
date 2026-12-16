/**
 * The forms panel.
 *
 * Reads the document's AcroForm through the engine and fills fields with
 * `forms.setValue`, which redraws the widget appearance so the value shows in
 * every PDF app — not just in this one.
 */

import { useEffect } from "react";

import { useStore } from "../../lib/store.ts";
import type { DocumentSession } from "../documents/session.ts";
import { Badge, Button } from "../../components/ui/controls.tsx";

const KIND_LABELS: Record<string, string> = {
  text: "Text",
  checkbox: "Checkbox",
  radio: "Radio group",
  combobox: "Dropdown",
  listbox: "List",
  pushbutton: "Button",
  signature: "Signature",
  unknown: "Not supported",
};

export interface FormsPanelProps {
  session: DocumentSession;
}

/** A radio group's choices come from its widgets' export values. */
function radioOptions(field: {
  widgets?: Array<{ exportValue?: string | null; checked?: boolean }>;
}): Array<{ value: string; label: string }> {
  const seen = new Map<string, string>();
  for (const widget of field.widgets ?? []) {
    const value = widget.exportValue;
    if (typeof value === "string" && value !== "" && !seen.has(value)) seen.set(value, value);
  }
  if (seen.size === 0) seen.set("Yes", "Yes");
  return [...seen].map(([value, label]) => ({ value, label }));
}

export function FormsPanel({ session }: FormsPanelProps) {
  const state = useStore(session.store, (value) => value);

  useEffect(() => {
    if (state.status === "ready") void session.loadForms();
  }, [session, state.status]);

  if (state.formsLoading) return <p className="panel__empty">Reading the form…</p>;
  const fields = state.forms ?? [];
  if (fields.length === 0) {
    return <p className="panel__empty">This document has no AcroForm fields.</p>;
  }

  const unsupported = fields.filter(
    (field) => field.kind === "unknown" || field.kind === "signature",
  );

  return (
    <div className="forms">
      <div className="forms__head">
        <p className="forms__count">
          {fields.length} field{fields.length === 1 ? "" : "s"}
        </p>
        <Button size="small" onClick={() => void session.resetForm()}>
          Reset form
        </Button>
      </div>

      <p className="forms__note">
        Values are written into the document and its field appearance streams, so they survive
        export and reopen in any PDF app.
      </p>

      <ul className="forms__list">
        {fields.map((field) => (
          <li key={field.name} className="forms__item">
            <div className="forms__label">
              <span>{field.name}</span>
              <span className="forms__kind">{KIND_LABELS[field.kind] ?? field.kind}</span>
              {field.required === true ? <Badge tone="warning">Required</Badge> : null}
              {field.readOnly === true ? <Badge>Read-only</Badge> : null}
            </div>
            {field.alternateName !== null && field.alternateName !== undefined ? (
              <p className="forms__tooltip">{field.alternateName}</p>
            ) : null}
            {field.kind === "text" ? (
              <input
                className="input"
                aria-label={field.alternateName ?? field.name}
                value={String(field.value ?? "")}
                readOnly={field.readOnly === true}
                onChange={(event) =>
                  void session.setFormValue(field.ref, { value: event.target.value })
                }
              />
            ) : null}
            {field.kind === "checkbox" ? (
              <label className="forms__checkbox">
                <input
                  type="checkbox"
                  checked={field.checked === true}
                  disabled={field.readOnly === true}
                  aria-label={field.alternateName ?? field.name}
                  onChange={(event) =>
                    void session.setFormValue(field.ref, { checked: event.target.checked })
                  }
                />
                <span>{field.checked === true ? "Checked" : "Unchecked"}</span>
              </label>
            ) : null}
            {field.kind === "combobox" || field.kind === "listbox" ? (
              <select
                className="select"
                aria-label={field.alternateName ?? field.name}
                value={
                  field.kind === "combobox"
                    ? String(field.value ?? "")
                    : String(field.selectedValues?.[0] ?? "")
                }
                disabled={field.readOnly === true}
                onChange={(event) =>
                  void session.setFormValue(field.ref, { value: event.target.value })
                }
              >
                <option value="" />
                {(field.options ?? []).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : null}
            {field.kind === "radio" ? (
              <div
                className="forms__radios"
                role="group"
                aria-label={field.alternateName ?? field.name}
              >
                {radioOptions(field).map((option) => (
                  <label key={option.value} className="forms__radio">
                    <input
                      type="radio"
                      name={field.name}
                      checked={String(field.value ?? "") === option.value}
                      disabled={field.readOnly === true}
                      onChange={() => void session.setFormValue(field.ref, { value: option.value })}
                    />
                    <span>{option.label}</span>
                  </label>
                ))}
                {String(field.value ?? "Off") === "Off" ? (
                  <span className="forms__none">Not selected</span>
                ) : null}
              </div>
            ) : null}
            {field.kind === "pushbutton" ||
            field.kind === "signature" ||
            field.kind === "unknown" ? (
              <p className="forms__unsupported">
                {field.kind === "pushbutton"
                  ? "A push button runs the document's own action; it holds no value."
                  : field.kind === "signature"
                    ? "Signature fields are not filled here. A visual signature can be placed as an image."
                    : "This field type cannot be edited."}
              </p>
            ) : null}
          </li>
        ))}
      </ul>

      {unsupported.length > 0 ? (
        <p className="forms__unsupported-note">
          {unsupported.length} field{unsupported.length === 1 ? "" : "s"} in this document cannot be
          edited here. The rest are unchanged and saved with the document.
        </p>
      ) : null}
    </div>
  );
}
