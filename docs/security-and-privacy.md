# Security and privacy

## Local processing model

The application is local-first by construction:

- A PDF is read from a local `File` / `<input type="file">` or drag-and-drop
  into an `ArrayBuffer` and handed to the EmbedPDF engine running in a Web
  Worker with PDFium compiled to WebAssembly.
- There is no backend, API client, authentication, cloud storage, analytics,
  telemetry, remote logging or error-reporting service in the repository.
- Application code does not issue `fetch`/XHR/beacon requests with document
  data. The only network activity after the static page loads is fetching the
  self-hosted worker/WASM/font assets from the same origin; those assets are
  not document data.
- No `localStorage`, `sessionStorage` or IndexedDB persistence is used. Document
  bytes, extracted text, annotations and passwords exist only in memory in the
  current tab.
- The deployed site is static files in `dist/`. It can be hosted on any HTTPS
  static host; no server runtime (Node or Bun) is needed at runtime.
- Third-party runtime assets (`embedpdf.wasm`, worker/font chunks) are emitted
  into `dist/assets/` by the bundler. Nothing is loaded from a CDN.

## Data lifecycle

1. **Open:** the File API reads metadata and bytes locally. Files larger than
   512 MB are rejected before allocation; files whose first five bytes are not
   `%PDF` are refused with a typed error. When the browser supports the File
   System Access API and the user picks a file through it, the app keeps the
   read-write handle so a later save can write back to that same file; the file
   is never written without an explicit save.
2. **Reading/editing:** page content, text layout, annotations, form values and
   page order live in the engine document. The UI keeps only derived view state
   (current page, zoom, transient selections) and the current session.
3. **Password-protected PDFs:** the password is used only in the local engine
   call to unlock the document; it is not persisted or transmitted. A wrong or
   empty password is rejected locally with an error message.
4. **Save:** the engine serializes bytes in the worker and the session names
   the destination it used:
   - **Save in this browser** (primary Save button, Ctrl+S): the serialized
     bytes are written to an IndexedDB store in this origin and appear in the
     open screen's recent list. The file on disk is not touched. Nothing leaves
     the device; the bytes are as local as the file system copy.
   - **Save over `<file>`:** only when the document was opened through a
     writable File System Access handle. The same handle is truncated and
     written, so the original file is replaced by the edited bytes. If the
     handle is missing or stale the app reports that and writes nothing.
   - **Download a copy:** the bytes go into a `Blob`, an object URL and a
     temporary `<a download>`; the URL is revoked after the browser consumed it
     (`requestIdleCallback(..., { timeout: 4000 })` or a 4 s timer). The file
     name carries the operation (`*-edited.pdf`, `*-redacted.pdf`,
     `*-sanitized.pdf`, `*-extract.pdf`) and no overwrite is claimed.
5. **Library removal:** deleting an entry from the recent list removes the
   stored bytes from IndexedDB; it never touches a file on disk or a download.
6. **Close:** closing a session dismisses its engine document and unsubscribes
   listeners. Closing a dirty document requires confirmation; a browser
   `beforeunload` prompt is registered while any session has unsaved changes.
   The source bytes remain in memory until the document is closed (no
   memory-pressure eviction mechanism exposes an automatic discard).

## Redaction guarantees and verification

Redaction is a security-critical feature, not an annotation overlay.

- **Workflow:** users mark rectangular regions or selected text using the
  engine's text-selection geometry (`quadPoints`), review pending marks (the UI
  states the content is still present and readable), confirm in a destructive
  dialog, then the app calls the engine's `redaction.apply` on those marks.
  Applying is irreversible and clears the adapter's undo/redo stacks; the UI
  warns and does not offer undo.
- **Serialization:** the engine's documented incremental save appends to the
  opened file and would retain earlier content. Redaction saves with
  `download({ mode: "rewrite" })`, and the session forces every later save in
  the same session to stay a full rewrite.
- **Reopen verification before success:** before reporting a successful
  redaction export, `verifyRedactedOutput` opens the exported bytes in a fresh
  document and checks that the file reopens with pages, the redacted text is no
  longer extracted/searched, no glyph centre remains inside each marked region
  (unless the mark intentionally paints a label such as `REDACTED`), pages still
  render, and surviving text/other content remains. If verification fails, no
  download is reported and the UI shows the failure; an unredacted file is
  never presented under a “redacted” filename as success.
- **Independent check:** `scripts/verify-redaction.mjs` uses poppler's
  `pdftotext` (different implementation from the engine that applied the
  redaction) against the adversarial synthetic fixture. Latest run: 6/6 checks,
  including a control that poppler still finds `CLASSIFIED` in the source and
  finds none in the rewrite, and a check that the rewrite has no incremental
  revision table carrying old content.
- **Content types covered by tests:** text glyphs/operators, image pixels inside
  the marked area, overlapping vector drawings, annotations/popups and form
  widgets, plus preservation of unrelated content/pages. Where the engine
  reports removed overlapping annotations, the summary is shown to the user.
- **Limits:** redaction effectiveness for arbitrary third-party PDFs depends on
  PDFium's redaction implementation; the tests prove the synthetic adversarial
  fixture, not every PDF construct. The reopen check is not a pixel-level proof
  that every image XObject was rewritten — it checks extracted text, glyph
  geometry, rendering and no retained incremental revision. Encrypted/signed
  documents may be refused by the engine (protected signatures can block
  rewrites); there is no signature-preservation workflow.

## Metadata sanitization scope

The separate **Document information → Remove metadata and export** action is
deliberately narrow:

- **Cleared and verified:** standard Info-dictionary fields (`Title`, `Author`,
  `Subject`, `Keywords`, `Creator`, `Producer`, `CreationDate`, `ModDate`) and
  all custom Info-dictionary keys. The export is a full rewrite; the app reopens
  the exported bytes and verifies the fields are gone before reporting success
  and downloading the file. Later saves in the session remain full rewrites.
- **Not inspected or removed:** XMP metadata, embedded files/attachments,
  document thumbnails, optional content groups/hidden layers, JavaScript
  actions, form values, comments/annotations/popups, bookmarks/outlines and
  OCR/hidden text layers. The confirmation dialog explicitly states this scope
  before the user confirms. Do not rely on this action as a general sanitizer.

## Browser security considerations

- The app is static; integrity of the served JavaScript/WASM determines what
  code runs on the device. Serve it over HTTPS from a trusted host and protect
  the hosting account/pipeline accordingly. A malicious script injected into
  the page could read documents in memory; local-first architecture prevents
  uploads by the application but is not a sandbox against a compromised host.
- No `eval`, `new Function` or `dangerouslySetInnerHTML` is used in application
  code.
- Downloads use only standard Blob/object URL and anchor downloads; the File
  System Access API is not required or used by the current code.
- WebAssembly compilation and the engine worker require the host to serve
  `.wasm` with a WebAssembly-compatible MIME type (`application/wasm`).
- No `SharedArrayBuffer` or cross-origin isolation (`COOP`/`COEP`) is required.

### Recommended Content Security Policy starting point

This policy is a **recommendation and has not been deployed/tested against a
real host** in this repository. Adjust to your hosting and verify in each target
browser. WebAssembly compilation requires a wasm permission in CSP (for
example `'wasm-unsafe-eval'`; older browsers may differ). Inline `style`
attributes are used in a few React components, so `style-src` includes
`'unsafe-inline'` unless those are refactored.

```http
Content-Security-Policy:
  default-src 'self';
  script-src 'self' 'wasm-unsafe-eval';
  worker-src 'self' blob:;
  connect-src 'self';
  img-src 'self' blob: data:;
  style-src 'self' 'unsafe-inline';
  font-src 'self';
  object-src 'none';
  base-uri 'self';
  frame-ancestors 'none'
```

Also consider `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`
and HTTPS-only hosting (HSTS at the host). These headers were not tested here.
