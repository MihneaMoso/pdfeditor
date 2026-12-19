# Compatibility and known limitations

## Supported deployment model

The application builds to static files in `dist/` and can be served from any
HTTPS static host at the site root. It needs no server-side runtime, database,
API, account or special HTTP headers.

Requirements in the browser:

- WebAssembly and Web Workers (the PDF engine runs PDFium in a worker).
- Standard File API (`<input type="file">`), `Blob`/`URL.createObjectURL` for
  downloads, and `File.arrayBuffer()`.
- Modern evergreen browser features used by the React 19 build (CSS custom
  properties, `ResizeObserver`, `matchMedia`).

Not required:

- File System Access API.
- `SharedArrayBuffer`, cross-origin isolation (`COOP`/`COEP`) or WASM threads.
- Any network connection after the static assets have loaded. There is no CDN.

Serving the files from `file://` is not supported or tested; use an HTTP(S)
static server. `dist/` references assets under `/assets/` by default (Vite+ base
`/`), so deploy at the domain root or configure Vite's `base` if hosting under a
sub-path.

## What was actually tested

All browser testing was automation on Linux, not manual device testing.

| Environment                                                               | What ran                                                                                                      | Result                                                                       |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Playwright Firefox (Playwright 1.65.2, headless) on Linux 7.3.8-1-cachyos | 22 end-to-end journeys against the production build served by `vp preview` at `http://localhost:4173/`        | 22/22 passed in ~17 s (3 journeys at a time)                                 |
| Firefox viewport 390 × 780 CSS pixels (same headless browser)             | Phone-sized layout journey: stage fits the viewport, toolbar reachable                                        | Passed                                                                       |
| Node.js v26.15.0 on Linux (no browser DOM)                                | 86 unit and PDF-engine integration tests; proof-of-concept smoke test; poppler 26.12.0 redaction verification | 86/86 tests; 19/19 proof-of-concept steps; 6/6 poppler checks                |
| Production build (`vp build`)                                             | Static asset emission and bundle inspection                                                                   | Succeeded (one >500 kB chunk warning for the engine worker/inline transport) |

The browser journeys exercised: opening local files, page navigation, search
highlighting, free-text export, markup highlight export, form filling, metadata
sanitization, page rotate/duplicate/reorder, redaction with rewrite/verification,
password prompt/wrong-password/unlock, undo/redo, multiple tabs, recovery after
an empty search, and the phone-width layout.

## What was _not_ tested

These are honest gaps, not claims of support:

- **Chromium and WebKit/Safari** were not run in this environment. Only
  Playwright Firefox was installed. The build uses no Chromium- or Safari-only
  APIs, but cross-browser behaviour is unverified.
- **Real iOS/iPadOS and Android devices** were not tested. Touch layout is
  responsive CSS driven by viewport width and `(hover: none)`; no device
  gestures were validated.
- **Screen readers / accessibility tooling** were not run. Controls use semantic
  HTML, labels, focus trapping and keyboard shortcuts, but no automated axe or
  screen-reader audit was performed.
- **Pinch-to-zoom** on the mobile stage uses the browser's own page zoom (the
  page canvas no longer blocks touch pinch and a two-finger gesture no longer
  starts a selection drag); an in-app two-finger pinch that changes the
  document's zoom scale is not implemented — the zoom controls and fit modes
  are.
- **Large real-world PDFs** beyond the 150-page synthetic fixture were not
  benchmarked in a browser; memory measurements are Node process RSS, not device
  browser memory.
- **Content Security Policy** was not deployed and tested against a real host;
  see the recommended starting policy in [security-and-privacy.md](security-and-privacy.md).
- **Manual drag-and-drop** and **beforeunload prompt** are implemented in code
  but are not covered by automated browser assertions.

## Known limitations

### PDF capabilities

- Existing page text objects cannot be rewritten inside themselves. Editing a
  line removes its glyphs and writes the replacement as real page content, so
  the text is edited in place rather than covered. Free-text annotations are
  additions. See [pdf-feature-support.md](pdf-feature-support.md).
- Visual signatures are stamp images, not cryptographic PDF signatures.
- Forms do not execute PDF JavaScript calculations/formatting/validation
  scripts.
- Metadata sanitization covers the Info dictionary only; XMP, attachments,
  outlines, optional-content layers, annotations, form values and JavaScript are
  not removed or inspected.
- Redaction behaviour depends on PDFium's redaction implementation and was
  verified on the synthetic adversarial fixture, not on arbitrary third-party
  PDFs. It is irreversible and clears undo history.
- Merge/split are available as sequential insert/extract workflows, not a
  single multi-file merge or batch split wizard.
- Annotation move/resize handles, shape arrows, stamp rotation, rich
  free-text background/border controls, and per-mark redaction removal/resize
  are not implemented. The feature matrix marks each boundary.
- Cancel for a long-running open/import is not exposed.
- Output encryption (setting a new password) is not implemented; opening
  password-protected PDFs is supported.

### Browser/engine constraints

- The PDF engine and WASM worker are the largest assets (~7.9 MB WASM raw,
  ~3.2 MB gzip). First load on a slow network can take time; the engine runs in
  a worker so initial parsing does not block the main thread, but no service
  worker/offline cache is installed.
- Static hosts must serve `.wasm` as `application/wasm` (the Vite preview server
  does). Some static hosts need explicit MIME configuration for this.
- The browser must permit WebAssembly compilation under the host CSP
  (`'wasm-unsafe-eval'` in Chromium's CSP implementation).

## Manual compatibility checklist for another environment

Before claiming support for a browser/device not listed above, run this
checklist against the production build (`vp build && vp preview`):

1. Open a local PDF through the picker and by drag-and-drop; confirm the first
   page renders.
2. Open a second PDF and switch tabs; confirm unsaved changes prompt appears
   when closing a modified tab.
3. Navigate pages, use thumbnails, search, zoom/fit/actual size, and rotate the
   viewport/orientation.
4. Add a free-text box, a highlight over selected text, a rectangle and an
   image/stamp; export, reopen the downloaded file, and confirm all changes
   survive.
5. Fill a form field, reset it, fill again; export and reopen.
6. Organise pages: reorder by drag, rotate, duplicate, delete, insert a blank
   page and pages from another PDF; export and reopen.
7. Open the password fixture, try a wrong password (must show the incorrect
   message), then unlock with `secret-fixture`.
8. Mark and apply redaction on the adversarial fixture; confirm the pending-mark
   warning, confirmation dialog, rewrite save, and verification message.
9. Open Document information, inspect metadata, remove it and export; confirm
   the dialog's scope text and the exported copy.
10. Check keyboard shortcuts, focus order in dialogs/panels, and phone-width
    layout (no horizontal overflow; bottom toolbar reachable).
11. Use browser devtools to confirm no document bytes are sent over the
    network after opening.
