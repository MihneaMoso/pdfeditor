# Local-first PDF Editor

A browser-based PDF editor that opens, views, annotates, fills forms in, reorganizes pages of, redacts and exports real PDF documents. All parsing, rendering, editing and serialization run on the device using EmbedPDF's PDFium WebAssembly engine in a worker. There is no backend, no upload, no account and no analytics.

The repository contains the complete application, synthetic test fixtures, unit and integration tests, browser end-to-end journeys, an independent poppler redaction check, benchmarks, and engineering documentation.

## Quick start

Requirements: [Bun](https://bun.sh/) 1.4.0 (pinned in `package.json` via `devEngines.packageManager`) for packages and the project-local Vite+ CLI. Node.js is not required at runtime; the deployed app is static files.

```bash
bun install                 # or: ./node_modules/.bin/vp install after bootstrap
./node_modules/.bin/vp dev  # development server
./node_modules/.bin/vp build
./node_modules/.bin/vp preview
```

The global `vp` CLI can be used instead of `./node_modules/.bin/vp` once Vite+ is installed. Built-in Vite+ commands (`vp dev`, `vp build`, `vp test`, `vp check`, `vp preview`) are distinct from `package.json` scripts; run project scripts with `vp run <script>`.

### Validation commands

```bash
./node_modules/.bin/vp run verify               # everything below, in one command
./node_modules/.bin/vp run verify:fast          # everything except the browser journeys
./node_modules/.bin/vp check                    # format, lint and strict type check
./node_modules/.bin/vp test run                 # 86 unit + PDF integration tests
./node_modules/.bin/vp run e2e                  # build, preview, 22 Playwright journeys
./node_modules/.bin/vp run verify-redaction     # independent poppler checks (needs pdftotext)
./node_modules/.bin/vp run poc                  # engine proof-of-concept smoke test
./node_modules/.bin/vp run benchmark            # repeatable engine benchmarks
./node_modules/.bin/vp run fixtures             # regenerate synthetic fixtures
```

`vp run verify` runs the fast checks in parallel and then the browser journeys
(`verify:fast` skips them): about **2.3 s** without the journeys, **15 s** with
them. Each journey runs in its own browser context and three run at a time, so
the suite is as reliable as a serial run and much quicker.

The end-to-end runner (`vp run e2e`) builds the production bundle, starts `vp preview`, and drives the built application in headless Firefox through Playwright. It requires the Playwright Firefox browser (`npx playwright install firefox`) and writes exported sample artifacts to `test-output/` (ignored by git). `verify-redaction` requires poppler's `pdftotext` on `PATH`.

## Using the editor

- **Open**: use the Open button, drag and drop one or more PDFs anywhere on the window, or load the in-browser sample document. Multiple documents stay open as tabs.
- **View**: continuous virtualized pages, page-number navigation, thumbnails, zoom in/out, fit width, fit page and actual size.
- **Search**: full-document literal search with result highlighting and previous/next navigation. Highlights dismiss on Clear, Escape, clicking outside the panel or closing it.
- **Edit text**: click a line of existing text (with the Select tool — no mode switch) and the line itself becomes editable, exactly like a word in a word processor. The original glyphs are removed from the page and what you type is drawn in the line's own font, type size and colour at the line's own position — there is no box, backdrop, toolbar, highlight or dialog over the text, and the caret is the only extra thing you see. Typing, Enter, Escape or clicking away writes the line back into the PDF as real, searchable page content (verified before success is reported). How the line's look is read and kept: per run, the face and weight are identified by measuring against every font the document can name, the ink colour is sampled from a render, and the letter spacing, horizontal scale, rotation and glyph origin are measured from the layout; mixed-run lines keep each run's face, size, colour and spacing in the written rich text, and a longer replacement that wraps is verified across its wrapped lines. An unchanged line renders pixel-for-pixel the same after it is rewritten (browser journey: mean channel difference 0.01–0.02/255 across seven differently formatted lines). A line edit is a real redact + flatten write, which is why it cannot be undone; automatic kerning between glyph pairs from the original content stream is not reproduced, and a font the document cannot name for new text falls back to the closest standard face.
- **Annotate**: free-text boxes (with in-place editing of content, font, size, colour and alignment), highlight/underline/strikethrough over selected text geometry, rectangles, ellipses, lines, freehand ink, and images/signatures placed as stamp annotations.
- **Forms**: fill existing AcroForm text fields, checkboxes, radio buttons, dropdowns/list boxes; reset form; read-only and required fields are surfaced; unsupported field kinds are labelled.
- **Pages**: reorder by dragging thumbnails, rotate, delete, duplicate, append a blank page, insert pages from another local PDF, extract selected pages to a downloaded PDF.
- **Redact**: mark text selections or rectangles, review pending marks, explicitly confirm, then the engine removes the covered content and writes a full rewrite. The export is reopened and verified before success is reported. Pending marks are clearly labelled as not yet removed.
- **Undo/redo**: derived from the engine's own operation IDs. Applying redaction clears earlier history and cannot be undone.
- **Save**: the primary Save button (and Ctrl+S) saves the document into the app's own library in this browser — the recent-documents list on the open screen reopens it later. The save menu names each destination: **Save in this browser** (the default), **Save over `<file>`** (only when the file was opened through the browser's writable file handle; never available otherwise, and the menu says why) and **Download a copy** (a `*-edited.pdf` / `*-redacted.pdf` blob download). The last save destination is shown in the menu, and every write is reopened and verified before the app reports success.
- **Shortcuts**: the keyboard icon in the top bar opens the shortcut reference.
- **Phone layout**: on a phone- or tablet-sized screen the app switches to a layout built for a thumb — the document fills the screen, the tools sit in one strip above six bottom tabs, and every section opens as a sheet over the page. It is a different arrangement of the same editor, not a different editor: the same writes, the same in-place text editing and the same three named save destinations.

## Privacy and security model

- PDF bytes, extracted text, filenames and rendered pages stay in the browser process. No network request carries document data; there is no analytics or error-reporting service.
- The parser is the PDFium build shipped with `@embedpdf/engine`, running in a Web Worker; the app does not implement its own PDF parser.
- Redaction is only reported successful after the rewritten export is reopened and checked: redacted text is no longer extracted, no glyphs remain in the marked region (unless an overlay label is requested), affected pages still render, and no earlier incremental revision is retained. An independent poppler check is part of the test suite.
- Ordinary saves use incremental serialization; redaction forces full rewrite, including on later saves in the same session.

See [docs/security-and-privacy.md](docs/security-and-privacy.md) for the full model and recommended deployment headers.

## Architecture at a glance

```text
src/
  pdf/engine/          application-owned adapter around @embedpdf/engine (the only package import site)
  pdf/serialization/   explicit save-mode decisions (incremental vs rewrite)
  pdf/fixtures/        dependency-free synthetic PDF writer and fixtures
  features/
    documents/         document sessions, tabs, workspace lifecycle, open/save flows
    viewer/            virtualized stage, page surfaces, overlays, thumbnails, zoom
    annotations/       tool definitions, properties, annotation panel
    forms/             AcroForm panel and page widgets
    page-organizer/    page management backed by engine page operations
    search/            search panel and result navigation
    redaction/         redaction workflow UI and post-export verification
    settings/          shortcut reference
  app/                 application shell (top bar, panels, dialogs, drop target)
  components/ui/       small accessible UI primitives and icons
scripts/               proof of concept, fixture generator, redaction verifier, benchmarks
test/                  unit tests, PDF integration tests, browser journeys, synthetic fixtures
docs/                  architecture decisions, feature support, compatibility, performance, testing, security, report
```

Design decisions and PoC evidence are recorded in [docs/architecture-decisions.md](docs/architecture-decisions.md).

## Engine and third-party inventory

| Package                                                                                              | Version | License    | Role                                     |
| ---------------------------------------------------------------------------------------------------- | ------- | ---------- | ---------------------------------------- |
| `@embedpdf/engine`                                                                                   | 3.6.0   | Apache-2.0 | PDF engine API, worker/WASM entry, types |
| `@embedpdf/engine-core`, `engine-services`, `engine-runtime`, `engine-runtime-wasm32`, font packages | 3.6.0   | Apache-2.0 | Transitive runtime shipped by the engine |
| `react`, `react-dom`                                                                                 | 19.x    | MIT        | UI runtime                               |
| `vite-plus` (+ bundled Vite, Vitest, Oxlint, Oxfmt, Rolldown)                                        | 1.10.0  | MIT        | Toolchain (build-time)                   |
| `playwright`                                                                                         | 1.65.2  | Apache-2.0 | Browser end-to-end tests (dev only)      |

No MuPDF, pdf-lib or other PDF engine is installed. The emitted worker and `embedpdf.wasm` are self-hosted in `dist/assets/`; nothing is loaded from a CDN.

## Deploying

The build output is a static single-page app, so a static host is all it needs —
no server runtime. On Vercel (`vercel.json` in the repository root):

- Bun installs from the committed `bun.lock` (`bun install --frozen-lockfile`; the pinned toolchain lives in `devEngines`) and Vercel runs `bun run build`, which is `tsc -b && vp build`.
- `dist/` is the output directory; every path that is not a static file in `dist/assets/` falls back to `index.html`, so deep links resolve to the app shell.
- Hashed files under `/assets/` are cached immutably (a year); `index.html` is never cached, so a new deploy is picked up immediately. The rest of the responses carry `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and `X-Frame-Options: SAMEORIGIN`.
- No cross-origin isolation headers are set: the engine does not need shared memory, and COOP/COEP would only risk breaking popups and iframe embedding for nothing.

`vp run deploy-smoke` checks that assumption before you push: it serves `dist/` from a plain static server exactly as described and opens, edits and saves a document in it.

## Known limitations (summary)

- Existing page text cannot be rewritten inside its text objects (no engine operation does that). The Edit-text path removes the line's glyphs and writes the replacement as flattened page content: per-run font face/weight/italic, size, sampled colour, letter spacing, horizontal scale, rotation and glyph origin are measured and written as rich text; mixed runs keep their styles, and wrapped longer replacements are verified across the lines they occupy. Automatic kerning between glyph pairs from the original content stream is not reproduced, and a font that cannot be named for new text falls back to the closest standard face. Editing is whole-line and not undoable; a save, close or document switch always writes back the line being edited.
- Signatures are visual stamp images, not cryptographic PDF signatures. The engine does not sign byte ranges or validate certificates.
- Metadata sanitization is limited to the PDF Info dictionary (standard fields and custom Info keys), verified after a full rewrite. XMP metadata, embedded files, bookmarks/outlines, optional-content layers, annotations, form values and JavaScript are **not inspected or removed**; the UI dialog says so before the action runs.
- Annotation move/resize handles, shape arrows, stamp rotation, rich free-text borders/backgrounds and individual pending-redaction removal/resize are not implemented; see the feature matrix for the exact boundary.
- Automated browser journeys were executed in headless Firefox only. Chromium, WebKit/Safari, iOS and Android were not run in this environment.
- Forms are filled and saved, but PDF JavaScript calculations/format scripts are not executed.
- Adversarial redaction tests cover text, image pixels, drawings, overlapping annotations and form fields on the synthetic fixtures; redaction effectiveness for arbitrary third-party PDFs still depends on PDFium's implementation.

The complete, test-backed matrix is in [docs/pdf-feature-support.md](docs/pdf-feature-support.md).

## Documentation

- [docs/architecture-decisions.md](docs/architecture-decisions.md) — ADRs, engine/licence decision, PoC results, carried-forward limitations
- [docs/pdf-feature-support.md](docs/pdf-feature-support.md) — implemented, partial and unsupported features with verification evidence
- [docs/compatibility.md](docs/compatibility.md) — browser baseline, tested environments, manual device checklist
- [docs/performance.md](docs/performance.md) — measured engine timings, bundle sizes, virtualization strategy
- [docs/testing.md](docs/testing.md) — test layers, commands, fixtures, recorded results
- [docs/security-and-privacy.md](docs/security-and-privacy.md) — local-first guarantees, redaction verification, deployment headers
- [docs/engineering-report.md](docs/engineering-report.md) — final engineering report: what shipped, measured results, gaps
