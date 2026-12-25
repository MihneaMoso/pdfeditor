/**
 * Document information: the Info-dictionary metadata, and a clearly scoped
 * action that clears it and exports a verified full rewrite.
 *
 * The action only clears the fields shown here. It does not inspect or remove
 * XMP metadata, attachments, outlines, optional-content layers, form values,
 * annotations or JavaScript, and the dialog says so before confirmation.
 */

import { useEffect, useState } from "react";

import { useStore } from "../../lib/store.ts";
import type { DocumentSession } from "../documents/session.ts";
import { Button } from "../../components/ui/controls.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { METADATA_FIELD_LABELS } from "./metadata-verification.ts";
import type { PdfDocumentMetadata } from "../../pdf/engine/types.ts";

export interface DocumentInfoDialogProps {
  session: DocumentSession;
  onClose: () => void;
}

export function DocumentInfoDialog({ session, onClose }: DocumentInfoDialogProps) {
  const state = useStore(session.store, (value) => value);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    void session.loadMetadata();
  }, [session]);

  const metadata = state.metadata;
  const busy = state.metadataStatus === "sanitizing";
  const loading = state.metadataStatus === "loading" && metadata === null;

  return (
    <Dialog
      title="Document information"
      description="Metadata is read from this PDF's Info dictionary. It stays on your device."
      onClose={onClose}
      width={560}
      footer={
        <Button variant="primary" data-autofocus onClick={onClose} disabled={busy}>
          Close
        </Button>
      }
    >
      {state.metadataError !== null ? (
        <p className="dialog__error" role="alert">
          {state.metadataError}
        </p>
      ) : null}

      {loading ? (
        <p role="status">Reading document information…</p>
      ) : metadata === null ? (
        <p>Document information is not available.</p>
      ) : (
        <MetadataFields metadata={metadata} />
      )}

      {state.metadataVerification !== null ? (
        <p className="info__verification" role="status">
          {state.metadataVerification}
        </p>
      ) : null}

      <section className="info__sanitize" aria-label="Remove document metadata">
        <h3>Remove metadata and export a sanitized copy</h3>
        <p>
          This clears the PDF Info dictionary fields shown above and any custom Info keys, then
          writes a full rewrite and reopens the exported bytes to confirm those fields are empty.
          The original file on disk is not changed.
        </p>
        <p className="info__scope">
          Scope limit: this action does not detect or remove XMP metadata, embedded files,
          bookmarks/outlines, optional content layers, annotations, form values or JavaScript.
          Inspect the file with another tool if you need any of those removed.
        </p>

        {confirming ? (
          <div className="info__confirm" role="group" aria-label="Confirm metadata removal">
            <p>
              Clear all Info-dictionary metadata and export a sanitized copy? On success the app
              will not offer undo for the metadata removal in this session.
            </p>
            <div className="info__confirm-actions">
              <Button size="small" disabled={busy} onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button
                size="small"
                variant="danger"
                loading={busy}
                onClick={() => {
                  setConfirming(false);
                  void session.sanitizeMetadata();
                }}
              >
                Remove metadata and export
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="danger"
            size="small"
            disabled={busy || state.metadata === null}
            loading={busy}
            onClick={() => setConfirming(true)}
          >
            Remove metadata and export…
          </Button>
        )}
      </section>
    </Dialog>
  );
}

function MetadataFields({ metadata }: { metadata: PdfDocumentMetadata }) {
  const customKeys = Object.keys(metadata.custom);
  return (
    <dl className="info-list">
      {(Object.keys(METADATA_FIELD_LABELS) as Array<keyof typeof METADATA_FIELD_LABELS>).map(
        (field) => (
          <div key={field} className="info-list__row">
            <dt>{METADATA_FIELD_LABELS[field]}</dt>
            <dd>
              {metadata[field] === null || metadata[field] === "" ? "Not set" : metadata[field]}
            </dd>
          </div>
        ),
      )}
      <div className="info-list__row">
        <dt>Custom keys</dt>
        <dd>
          {customKeys.length === 0 ? (
            "None"
          ) : (
            <ul className="info-list__custom">
              {customKeys.map((key) => (
                <li key={key}>
                  <code>{key}</code>: {metadata.custom[key]}
                </li>
              ))}
            </ul>
          )}
        </dd>
      </div>
    </dl>
  );
}
