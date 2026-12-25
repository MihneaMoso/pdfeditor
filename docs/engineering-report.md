# Final engineering report

Date: 2026-12-15. Repository: `/home/moso/pdfeditor` (working tree; no commits
have been created unless noted by the operator).

## 1. What was implemented

A local-first PDF editor that reads local PDFs, renders them, makes real
engine-backed changes, and exports valid modified PDFs that are reopened and
verified before success is reported.

Implemented and test-covered:

- **Two layouts, one editor:** the desktop workspace (panel, stage, tool
  column) and a phone shell (fitted document, a single tool strip, six bottom
  tabs, panels as sheets) chosen by viewport width. They share the session, the
  engine writes, the in-place text editor, the panels and the three named save
  destinations, so a phone can do everything the desktop can — and cannot do
  anything else to the document.
- **Opening and workspace:** native file picker, drag-and-drop target, multiple
  documents with tabs, unsaved-change confirmation on tab close, `beforeunload`
  warning while dirty, typed errors for corrupt/truncated/password documents,
  password prompt with wrong-password rejection and unlock, recovery after a
  failed load, 512 MB size guard.
- **Viewing and navigation:** continuous virtualized pages using the engine's
  renderer, page-number jump/previous/next, thumbnails (collapsible/panel),
  zoom in/out, fit width, fit page, actual size, page rotation for view and as
  a document edit, text selection geometry, full-document search across engine
  cursor batches with result highlighting and next/previous navigation, loading
  and render error states, responsive desktop and phone layouts, keyboard
  shortcuts plus a shortcut dialog.
- **Annotations and content additions:** free-text annotations (in-place
  creation editor, multiline text, font family/size/colour/alignment, exported
  as real `/FreeText` with appearance data), highlight/underline/strikethrough
  over real selected-text quad geometry, rectangles, ellipses, lines, freehand
  ink, image placement as stamp annotations (PNG/JPEG/WebP decode via the
  engine), visual signature placement as a stamp explicitly labelled as visual
  only, duplicate/delete annotations, annotation panel.
- **Existing-text editing, in place:** a click into a line removes that line's
  glyphs from the page and opens an editor that draws the line's own text in its
  measured font, type size and sampled ink colour at its measured glyph origin,
  keeping each run's face/weight/italic, size, colour, letter spacing,
  horizontal scale and rotation, with no box, backdrop, toolbar or dialog over
  the text; Enter, Escape, click away, save, session close and any workspace
  unmount all write the line back as rich page content through one shared code
  path, and the exported bytes are verified before success is reported. A
  longer replacement that wraps onto several lines is verified across its
  wrapped area, and overlapping later edits supersede earlier verification
  entries so consecutive edits save together.
- **Forms:** AcroForm listing with field kinds, text/checkbox/radio/choice
  filling, reset, read-only/required/unsupported handling; values survive
  rewrite/reopen. PDF JavaScript is deliberately not executed.
- **Page management:** drag-and-drop thumbnail reorder, rotate, delete,
  duplicate, append blank page, insert pages from another local PDF, extract
  selected pages to a downloaded PDF; page count/order/rotation checked after
  export; password-protected source insert refusal reported.
- **Secure redaction:** text-geometry and rectangle marks, multi-page marks,
  pending-mark review and warning that content is still readable, explicit
  irreversible confirmation, engine `redaction.apply`, overlapping
  annotation/form removal summary, forced full-rewrite save, reopen-and-verify
  before success, undo history cleared and no fake undo. Adversarial synthetic
  fixture covers text, image pixels, vectors, overlapping annotations/popups
  and form widgets; independent poppler check passes 6/6.
- **Metadata sanitization:** separate Document Information dialog showing
  standard and custom Info-dictionary fields with a narrowly scoped, confirmed
  “Remove metadata and export” action. It clears standard Info fields and custom
  Info keys, forces a full rewrite (including later session saves), reopens and
  verifies the exported bytes before success, and explicitly states that XMP,
  attachments, outlines, layers, annotations, form values and JavaScript are
  not inspected or removed.
- **Undo/redo:** derived from the engine event stream (`origin.transaction.id`,
  `origin.undoOf`), not a UI-only stack; disabled when unavailable; redaction
  and metadata clearing end earlier history.
- **Saving:** three explicitly named destinations — save in this browser
  (IndexedDB library as the default, with a recent-documents list), save over
  the original file (only through a writable File System Access handle) and
  download a copy (`<name>-edited.pdf` / `-redacted.pdf` / `-sanitized.pdf` /
  `-extract.pdf` via Blob/object-URL with delayed revocation). Explicit
  serialization mode per save (incremental for ordinary edits, rewrite for
  redaction/sanitize and permanently after either in a session),
  sanitized filenames, last-destination status, dirty/saving/error states.
- **Engineering infrastructure:** strict TypeScript, Vite+ check/build/test,
  Bun lockfile, dependency-free synthetic fixture generator (9 fixtures
  including an RC4 password fixture), 80 unit/integration tests, 15 Playwright
  browser journeys against the production preview, poppler verifier, benchmark
  script, proof-of-concept smoke script, documentation set.

Explicitly **not** implemented or advertised: native editing of existing page
text, cryptographic PDF signing/certificate validation, form JavaScript
execution, OCR, output encryption/new passwords, drawn-on-canvas signature
capture, arrows, canvas move/resize handles, stamp rotation, rich free-text
background/border UI, per-mark redaction removal/resize, batch split/merge
wizard, cancellation control for open/import, and general document
sanitization beyond the Info dictionary. Exact status is in
[pdf-feature-support.md](pdf-feature-support.md).

## 2. Final architecture and why

```text
React 19 + strict TypeScript UI
  app shell / workspace / document sessions
  viewer (virtualized page images + overlays) / annotations / forms / page organizer / search / redaction / document info
        │  application-owned types and PdfDocument adapter
        ▼
src/pdf/engine/pdf-engine-adapter.ts  ← only import site for @embedpdf/engine
  localEngine() → PDFium WebAssembly in a Web Worker
  normalized PdfError, capability model, explicit download mode,
  undo/redo derived from engine events
        │
src/pdf/serialization/save-mode.ts (incremental vs rewrite policy)
src/pdf/fixtures/ (synthetic PDF writer and fixtures)
```

**Why this architecture:**

- **One authoritative engine:** `@embedpdf/engine` 3.6.0 (PDFium WASM in a
  worker, Apache-2.0) handles parsing, rendering, text geometry, annotations,
  forms, page operations, redaction, serialization and change events. No second
  PDF library modifies the same document.
- **Headless engine rather than configurable viewer:** the product needs a
  custom multi-document tab workspace, page organizer with drag/drop, forms
  panel, cross-page redaction review, document-info metadata flow and custom
  overlays; building directly on the engine's page-image + page-space geometry
  model avoids fighting a viewer layout while keeping one document model.
- **Adapter boundary:** UI imports application types, not engine internals;
  errors are typed and user-readable; capabilities are explicit; unsupported
  features are absent rather than simulated.
- **Engine-native change tracking:** undo/redo uses the engine's own transaction
  IDs and event stream, so history cannot drift from the PDF document.
- **Explicit serialization policy:** every export names incremental or rewrite;
  destructive operations (redaction, metadata clearing) force rewrite now and
  for later saves in that session.
- **No backend / no Rust-WASM:** local-first static deployment is a product
  requirement; PDFium already runs as WASM in a worker and no measured
  TypeScript bottleneck justified a custom Rust/WASM module.
- **No File System Access requirement:** File API + Blob downloads work in the
  baseline; the optional File System Access path was removed as unused.

## 3. Exact important versions

| Tool / package            | Version                                               | Licence / role                                                                               |
| ------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Bun                       | 1.4.0                                                 | package manager, pinned via `devEngines.packageManager`; `bun.lock` updated                  |
| Node.js (test/build host) | v26.15.0                                              | build/test runtime only, not needed by deployed app                                          |
| Vite+ (`vite-plus`)       | 1.10.0                                                | project-local CLI/toolchain                                                                  |
| Vite (Vite+ core)         | 8.4.2 (`@voidzero-dev/vite-plus-core@8.4.2000` alias) | bundler/dev server                                                                           |
| Rolldown                  | 1.4.0                                                 | bundler core                                                                                 |
| Vitest                    | 5.1.2                                                 | unit/PDF integration tests                                                                   |
| Oxlint / Oxfmt            | 1.97.0 / 0.82.0                                       | lint / format via `vp check`                                                                 |
| tsdown                    | 0.23.9                                                | Vite+ tooling                                                                                |
| TypeScript                | 7.0.2                                                 | strict type checking                                                                         |
| React / React DOM         | 19.3.1                                                | MIT UI runtime                                                                               |
| `@embedpdf/engine`        | 3.6.0                                                 | Apache-2.0 PDF engine (plus `engine-core`, `engine-services`, `engine-runtime-wasm32` 3.6.0) |
| `@vitejs/plugin-react`    | 6.3.1                                                 | React Vite plugin                                                                            |
| Playwright                | 1.65.2                                                | Apache-2.0; headless Firefox e2e (dev only)                                                  |
| Poppler `pdftotext`       | 26.12.0                                               | independent redaction verification (test host only)                                          |

Lockfile: `bun.lock`. Package versions in `package.json` use caret ranges for
React/plugin/playwright/types except the exact-pinned toolchain/engine, with
installed versions fixed by the lockfile. Removed unused
`@vitest/browser-playwright` before final validation.

## 4. Install, run, test, build commands

```bash
bun install                              # or: ./node_modules/.bin/vp install
./node_modules/.bin/vp dev               # dev server
./node_modules/.bin/vp build             # tsc -b + production build
./node_modules/.bin/vp preview           # preview production build
./node_modules/.bin/vp check             # format/lint/strict type check
./node_modules/.bin/vp test run          # 80 unit/PDF tests
./node_modules/.bin/vp run e2e           # build + preview + 15 Playwright journeys
./node_modules/.bin/vp run verify-redaction  # poppler checks (needs pdftotext)
./node_modules/.bin/vp run poc           # 19-step engine proof of concept
./node_modules/.bin/vp run benchmark     # engine benchmarks
./node_modules/.bin/vp run fixtures      # regenerate synthetic fixtures
```

A global `vp` installed with Vite+ can replace `./node_modules/.bin/vp`. The
deployed `dist/` needs only a static HTTPS host; no Bun/Node runtime.

## 5. Tests executed and results (final validation)

| Check                           | Command                   | Recorded result                                                       |
| ------------------------------- | ------------------------- | --------------------------------------------------------------------- |
| Format/lint/type check          | `vp check`                | 0 errors, 90 warnings in 75 files (~430 ms)                           |
| Unit tests (4 files)            | `vp test run`             | 42 passed                                                             |
| PDF integration tests (6 files) | `vp test run`             | 60 passed                                                             |
| All Vitest tests                | `vp test run`             | **102 passed (10 files), ~1.5 s**                                     |
| Browser journeys                | `vp run e2e`              | **26/26 passed in 23 s** (headless Firefox, production build preview) |
| Independent redaction check     | `vp run verify-redaction` | **6/6 poppler checks passed**                                         |
| Proof-of-concept smoke          | `vp run poc`              | **19/19 steps passed**                                                |
| Production build                | `vp build`                | succeeded; `dist/` 12 MiB; chunk-size warning for engine chunks       |
| Benchmarks                      | `vp run benchmark`        | 11 medians + redaction total recorded                                 |

Browser journeys verify exported bytes, not only UI: free-text export contains
`/Subtype /FreeText`; highlight has `/QuadPoints`; form export keeps
`/AcroForm`; page export has 7 pages; the text-replacement journey reopens the
exported file in the app and confirms the new line is searchable while the
original is not; the formatted-lines journey rewrites seven differently
formatted lines unchanged with pixel fidelity and reopens edited ones; the
consecutive-edit journey reopens both edited lines; redacted export contains no
`CLASSIFIED`
and reports reopen verification; sanitized export contains no old metadata
values and reports verification; password wrong/empty rejection and unlock;
undo/redo; two tabs; recovery after empty search; 390×780 layout.

Security/verification scripts are separate from implementation where required:
`verify-redaction.mjs` uses poppler, not the engine that performed redaction,
and re-verifies the source as a control. Test details and fixture descriptions
are in [testing.md](testing.md).

## 6. Browser/device validation actually performed

- **Playwright Firefox 1.65.2, headless, Linux 7.3.8-1-cachyos** against the
  built production preview: all 15 journeys passed; one journey checked a
  390×780 CSS-pixel phone viewport.
- **Node.js v26.15.0 on Linux** (no DOM): unit and PDF integration tests, PoC,
  benchmarks, poppler verification.
- **Not performed:** Chromium, WebKit/Safari, iOS/iPadOS or Android real
  devices, screen-reader/axe audits, CSP deployment tests, real-network
  cold-load measurements. No claim of support is made for those untested
  combinations; a manual checklist is in [compatibility.md](compatibility.md).

## 7. Performance measurements actually collected

Measured with `scripts/benchmark.mjs` on Node v26.15.0, Linux 7.3.8-1-cachyos,
AMD Ryzen 5 5600 6-Core, 31 GiB RAM, using the same PDFium WASM engine build
(medians after one warm-up; 3–7 runs):

- open + render first 900 px page: **11.3 ms** (1-page simple), **11.0 ms**
  (6-page multipage), **15.3 ms** (150-page large); subsequent page render
  **6.8 ms**; page 120 render **6.1 ms**;
- search: **1.9 ms** across 6 pages, **2.9 ms** across 150 pages (after cursor
  pagination);
- incremental / rewrite export: **0.1 / 0.2 ms** (6 pages), **0.2 ms**
  incremental (150 pages); create+delete highlight **2.4 ms**;
- redaction apply + rewrite + reopen (adversarial): **11 ms total** (single
  run); Node process RSS at end **315 MiB**.

Shipped production assets (`vp build`): main JS **480,405 B raw / 135,229 B
gzip**; CSS **23,810 B / 5,379 B gzip**; `embedpdf.wasm` **7,924,542 B /
3,209,439 B gzip**; engine worker JS **921,780 B / 255,837 B gzip**; `dist/`
**12 MiB** including lazy font chunks. These are Node/WASM and Linux desktop
measurements, not mobile-device certs. Details and optimization notes are in
[performance.md](performance.md).

## 8. Remaining limitations and known defects

- Existing page text cannot be edited natively; only annotations/markup/forms/
  page operations/redaction are available.
- Visual signatures are images, not cryptographic signatures; signed-document
  protection is only the engine's refusal policy for protected rewrites — no
  signature inspection UI or signature-preservation workflow.
- Form JavaScript calculations/validation/format scripts are not executed.
- Metadata sanitization covers the Info dictionary only; XMP, attachments,
  outlines, optional-content layers, annotations, form values and JavaScript
  are not inspected/removed. Full rewrite drops earlier revisions but is not a
  general sanitizer.
- Redaction verification covers the synthetic adversarial fixture and poppler
  checks; arbitrary third-party PDF constructs depend on PDFium. Pixel-level
  proof that image XObjects were rewritten is not claimed (verification checks
  extraction, glyph geometry, rendering and revision table).
- Annotation UX gaps: no canvas move/resize handles, no shape arrows, no stamp
  rotation/interactive placement, no rich free-text background/border controls,
  no reopen-existing-free-text-editor gesture, no per-mark redaction
  removal/resize; merge/split are sequential insert/extract workflows rather
  than a multi-file wizard; no cancel for long open/import; no output encryption.
- `vp check` has 56 warnings (no errors), mostly style/type-lint diagnostics;
  the production build warns about >500 kB engine chunks.
- Automated browser validation covers headless Firefox only; no
  Chromium/WebKit/Safari/iOS/Android/screen-reader validation. Drag-and-drop and
  `beforeunload` behavior are implemented but not automated.
- Browser memory/frame profiling and real-network load timing were not measured;
  benchmark numbers are Node/WASM desktop.
- Recommended CSP in [security-and-privacy.md](security-and-privacy.md) has not
  been tested against a real host.

## 9. Features intentionally disabled/unsupported because they could not be implemented reliably

- **Native existing-text editing** — no supported EmbedPDF 3.6 operation
  rewrites original page content text; deliberately not faked with overlays.
  A labelled in-place line editing path exists instead: the line's glyphs are
  removed and the replacement is written as real page content, so the text is
  edited, not covered. The font is identified by measuring the line against the
  fonts the document can name, the colour is sampled from a larger render and
  the glyphs are placed on the measured baseline, so an unchanged line renders
  pixel-identically; per-run faces, sizes, colours, letter spacing, horizontal
  scale and rotation are preserved, while automatic kerning between glyph pairs
  from the original content stream is not reproduced. The browser journeys
  assert the editor paints no chrome, sits within 1.5 px of the line's own
  geometry, and keeps formatted lines (including mixed runs and rotation)
  pixel-identical after an unchanged rewrite.
- **Cryptographic PDF signing / certificate validation** — engine exposes
  visual signature appearance only, not byte-range CMS signing/validation;
  disabled and labelled visual-only.
- **Form JavaScript execution** — not provided by the engine; scripts are not
  executed and the UI does not claim calculated values.
- **General document sanitizer** (XMP/attachments/outlines/OCG/JavaScript/etc.)
  — no verified engine API for those removals; only the verified Info-dict
  clear+rewrite scope is offered, with explicit boundary text.
- **Output encryption / applying a new password** — not implemented; opening
  password-protected PDFs is supported via local unlock.
- **Drawn-on-canvas signature capture** — only image import as a visual stamp
  is implemented; no claim of drawn signature capture.
- **Custom Rust/WASM** — not introduced because no benchmark-backed need was
  demonstrated; PDFium WASM in a worker is the authoritative engine.
