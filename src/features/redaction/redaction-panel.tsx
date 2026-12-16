/**
 * The redaction workflow.
 *
 * Three states, and the UI never blurs them:
 *
 * 1. **Pending marks** — `redact` annotations. The text under them can still be
 *    read and copied; the panel says so.
 * 2. **Applying** — the engine removes what the marks cover, plus any
 *    annotation or form field that overlaps. There is no undo afterwards.
 * 3. **Verified** — the file was saved with a full rewrite and the exported
 *    bytes were reopened and checked before success was reported.
 *
 * A pending mark is never described as redacted.
 */

import { useState } from "react";

import { useStore } from "../../lib/store.ts";
import type { DocumentSession } from "../documents/session.ts";
import { decideSaveMode } from "../../pdf/serialization/save-mode.ts";
import { ConfirmDialog } from "../../components/ui/dialog.tsx";
import { Badge, Button } from "../../components/ui/controls.tsx";

export interface RedactionPanelProps {
  session: DocumentSession;
}

export function RedactionPanel({ session }: RedactionPanelProps) {
  const state = useStore(session.store, (value) => value);
  const [confirming, setConfirming] = useState(false);
  const marks = state.redaction.marks;

  const rewriteReason = decideSaveMode("redaction").reason;

  if (state.redaction.lastSummary !== null && marks.length === 0 && !state.redaction.applying) {
    return (
      <div className="redaction">
        <p className="redaction__done">{state.redaction.lastSummary}</p>
        {state.redaction.verification !== null ? (
          <p className="redaction__done" role="status">
            {state.redaction.verification}
          </p>
        ) : null}
        <p className="redaction__rewrite">{rewriteReason}</p>
        <Button
          variant="primary"
          icon="save"
          loading={state.save.saving}
          onClick={() => void session.save("redaction")}
        >
          Save rewritten file
        </Button>
        {state.save.error !== null ? <p className="redaction__error">{state.save.error}</p> : null}
        <p className="redaction__note">
          Applying redaction permanently removed the marked content and ended undo for earlier
          changes. Keep the original file if you need to review it again.
        </p>
      </div>
    );
  }

  if (marks.length === 0) {
    return (
      <div className="redaction">
        <p className="panel__empty">
          No pending redaction marks. Choose the Redact tool, then drag over an area or over
          selected text.
        </p>
        <p className="redaction__warning">
          Nothing is removed until you apply the marks, and applying cannot be undone.
        </p>
      </div>
    );
  }

  const byPage = new Map<number, number>();
  for (const mark of marks) byPage.set(mark.pageIndex, (byPage.get(mark.pageIndex) ?? 0) + 1);

  return (
    <div className="redaction">
      <p className="redaction__pending">
        <Badge tone="warning">{marks.length} pending</Badge> The content under these marks is still
        in the document and can still be read and copied.
      </p>

      <ul className="redaction__list">
        {[...byPage.entries()].map(([pageIndex, count]) => (
          <li key={pageIndex}>
            Page {pageIndex + 1}: {count} mark{count === 1 ? "" : "s"}
          </li>
        ))}
      </ul>

      <div className="redaction__actions">
        <Button size="small" onClick={() => void session.clearRedactionMarks()}>
          Remove all marks
        </Button>
      </div>

      {state.redaction.error !== null ? (
        <p className="redaction__error">{state.redaction.error}</p>
      ) : null}

      <Button
        variant="danger"
        icon="redact"
        loading={state.redaction.applying}
        onClick={() => setConfirming(true)}
      >
        Apply {marks.length} mark{marks.length === 1 ? "" : "s"}
      </Button>

      <p className="redaction__warning">
        Applying removes the text, image pixels, drawings and every annotation or form field that
        overlaps the marked area — irreversibly. The output is saved as a full rewrite so the
        version that still holds the content is not carried along. Consider saving a separate copy
        first.
      </p>

      {confirming ? (
        <ConfirmDialog
          title="Apply redaction permanently?"
          confirmLabel="Apply and remove"
          danger
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void (async () => {
              const summary = await session.applyRedaction();
              if (summary !== null) await session.save("redaction");
            })();
          }}
        >
          <p>
            {marks.length} mark{marks.length === 1 ? "" : "s"} will be applied. The content they
            cover is removed from the document, and the saved file is rewritten so no earlier
            revision of it survives.
          </p>
          <p>This cannot be undone. Redaction also ends undo for changes made before it.</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
