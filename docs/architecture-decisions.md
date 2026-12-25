# Architecture decision records

Status: **accepted** (Phase 0–2 complete). Every claim below was verified by
executing code in this repository; the commands and their results are recorded
in `docs/testing.md`.

## ADR-001 — Toolchain: Vite+ with Bun as the package manager

**Decision.** Build with Vite+ 1.10.0 (`vite-plus` 1.10.0 as a project-local
dev dependency) and manage dependencies with Bun 1.4.0, pinned through
`devEngines.packageManager`.

**Why.** The brief mandates Vite+ and Bun. Vite+ 1.10.0 is the current stable
release and ships Vite 8.4.2, Rolldown 1.4.0, Vitest 5.1.2, Oxlint 1.97.0,
Oxfmt 0.82.0 and tsdown 0.23.9 in one package, so no second formatter, linter,
test runner or bundler is needed. Bun is a supported package manager in Vite+'
detection order (`bun.lock`), so `vp install | check | test | build | preview`
drive the whole workflow.

**Consequences.**

- `vp` runs built-in commands; `vp run <task>` runs the project's `package.json`
  scripts. `vp run fixtures` regenerates the test PDFs, `vp run poc` runs the
  engine proof of concept.
- `package.json` records `devEngines.packageManager = bun@1.4.0` and
  `overrides.vite` aliases Vite to Vite+' core, as the local-CLI guide requires.
- Bun and Node are build-time only. `dist/` is static files: no runtime needs
  either tool.

## ADR-002 — PDF engine: EmbedPDF 3.6.0 (`@embedpdf/engine`)

**Decision.** Use `@embedpdf/engine` 3.6.0 as the single authoritative PDF
engine, driven through `localEngine()`.

**Why.** The proof of concept (see below) opened, rendered, searched, selected
text by geometry, created/updated/deleted annotations, filled AcroForm fields,
reordered/rotated/duplicated/inserted/deleted pages, marked and applied
redactions, saved in both incremental and rewrite modes, reopened its own
exports and confirmed the edits survived, handled user-password documents, and
supported engine-native undo/redo. Nothing in the required feature set failed.

**Licence.** `@embedpdf/engine` and every runtime package it pulls in
(`engine-core`, `engine-services`, `engine-runtime`,
`engine-runtime-wasm32`, `core-fonts`, `default-fallback-fonts`) are
**Apache-2.0**. The PDFium-derived WebAssembly build is shipped inside
`@embedpdf/engine-runtime-wasm32`, also Apache-2.0, with a `NOTICE.md`. Apache-2.0
permits static deployment and commercial redistribution, so no licence blocker
exists. The `engine-runtime-<platform>` native packages are optional-dependency
shims for Node; only the browser asset is deployed.

**Alternatives considered.**

- **MuPDF.js** — rejected. Its FAQ describes AGPL/commercial dual licensing. The
  application has no commercial licence, and AGPL obligations would conflict with
  an intended static, permissive redistribution. It was never installed.
- **pdf-lib** — rejected as the authoritative editor. It cannot render, search,
  select text or run a worker-based PDFium pipeline; it could only ever serve as
  a second document model, which the brief forbids.
- **EmbedPDF configurable React viewer (`@embedpdf/viewer-react`)** — evaluated
  and rejected for this product. It delivers a complete annotation/comment/thum
  bnail/search viewer in one tag, but this product requires a page organizer
  with drag-and-drop reordering, a multi-document tab workspace, a
  redaction review mode that lists pending marks across pages, a forms layer,
  and custom overlays. Those are workspace decisions the viewer's layout owns,
  so building them means fighting the viewer's shell for no benefit: the
  headless engine exposes the same plugins underneath without the shell.
  EmbedPDF is used **headless**, through the engine, with an application-owned
  adapter.

**Consequences.**

- `@embedpdf/engine` is imported **only** from `src/pdf/engine/*`. The rest of
  the application depends on the types declared in `src/pdf/engine/types.ts`.
- The engine's worker and `embedpdf.wasm` are emitted by the bundler from static
  `new URL('../workers/embedpdf-worker.js', import.meta.url)`-style expressions
  inside the package, so no assets are copied by hand and nothing is fetched
  from a CDN.
- There is exactly one document model: the engine. No parallel
  page/annotation/field store exists to drift from it.

## ADR-003 — Rust/WebAssembly: not introduced

**Decision.** No custom Rust/WASM module.

**Why.** The engine already runs PDFium in a Web Worker. The remaining
CPU-bound work in the application (render scheduling, search result
highlighting, layout math) is either already inside PDFium or is trivially small;
there is no operation for which a TypeScript baseline was measured as slow and a
Rust replacement was measured as meaningfully better. Introducing Rust would add
a toolchain, a build step, a WASM artifact and memory copies without a
benchmark-backed win, which the brief forbids.

**Consequences.** No `wasm-bindgen`, no `wasm32-unknown-unknown`, no
`SharedArrayBuffer`, no cross-origin isolation is required anywhere in the
product.

## ADR-004 — Headless engine, custom React workspace

**Decision.** Build the workspace directly on the engine API: page images from
`page.render.image()`, overlays positioned with the transform the engine
returns, text interaction through `page.text.layout()`, annotations and form
values written through the engine, page order and page edits through
`doc.pages.*`.

**Why.** The engine's page-image + transform model is both the fastest rendering
path (PDFium rasterises into a worker, the main thread only receives an image
blob) and the simplest to keep correct: every overlay position comes from the
same page-space geometry the engine uses for annotations, so a highlight drawn
from a search match and a highlight written to the file land in exactly the same
place.

**Consequences.**

- The application owns its layout, but it does not own a second document model.
- Virtualisation is explicit: only pages intersecting the viewport (± an overscan
  of two pages) are mounted, so a 150-page fixture mounts ~8 canvases rather
  than 150.
- Rendering uses `devicePixelRatio` capped at 2, and each render is an
  `AbortablePromise` that is aborted when its page leaves the viewport.

## ADR-005 — Undo/redo derived from the engine event stream

**Decision.** The undo and redo stacks are lists of the engine's own `opId`s,
maintained by subscribing to `doc.events`.

**Why.** The engine records every confirmed mutation exactly once, tagged with
`origin.transaction.id` for a change and `origin.undoOf` for an undo. Deriving
the stacks from that stream keeps them correct no matter which code path made
the write, and it means the stacks cannot drift from the document the way a
UI-only history can. Applying redaction emits `redaction.applied` and drops the
engine's earlier undo history, so the adapter clears its stacks on that event.

**Consequences.**

- `PdfDocument.undo()` and `redo()` take no arguments: they operate on the top
  of their stack.
- Commands are disabled when their stack is empty, rather than failing.
- Redaction offers no undo; the UI says so before the user applies.

## ADR-006 — Existing page text is not editable _natively_; lines are replaced via redaction + flattened free text

**Decision.** The product does not offer native editing of text objects in the
page content — no supported EmbedPDF 3.6 operation rewrites them. It does offer
an explicitly labelled **line replacement**: the user clicks a line of existing
text, edits it, and on commit the app (1) removes the original glyphs with a
redaction over the line's exact quad geometry and (2) writes the replacement as
a free-text appearance that is flattened into the page content, so the new line
is real, extractable and searchable PDF content rather than an overlay.

**Why.** Simulating native editing with a white rectangle plus a screen overlay
would be dishonest about font metrics, layout, accessibility and reading order,
and the brief forbids presenting that as native text editing. The redact +
flatten path was verified empirically: the flattened text survives export,
appears in `page.text.get()`, and is found by document search after reopening.

**Consequences.**

- `PDF_CAPABILITIES.nativeTextEditing` stays `false`;
  `PDF_CAPABILITIES.lineTextReplacement` is `true` and describes the mechanism
  and its limits in `docs/pdf-feature-support.md`.
- Replacement typography is measured, not guessed, per run. The engine reports
  a line's glyph geometry and layout runs but not their faces or colours, so
  each run is read from the document: `measureLineRuns` draws the runs in every
  font the document can name (its own embedded fonts first, then the standard
  faces) on a throwaway copy, compares the drawn width to each run's real
  width, and picks the best match; `readInkColors` renders the runs' band once
  and samples each run's ink; glyph anchors, letter spacing, horizontal scale
  and rotation come from the layout. The line is written back as rich text with
  each run's family, weight, italic, size, colour, letter spacing and
  horizontal scale, separate paragraphs only for real newlines. A text edit
  maps unchanged runs onto their original styles, gives inserted or replaced
  middle text the style at that position, and coalesces identical neighbours.
  The box is placed from the measured glyph origin and rotation, so replacing a
  line with the same text renders pixel-identically (measured: mean channel
  difference 0.01–0.02/255 across seven formatted browser-journey lines
  including mixed runs and a 315°-rotated line; Node session tests verify each
  original glyph corner and per-run size, ink and rotation after reopen). What
  is still not reproduced: automatic kerning between glyph pairs from the
  original content stream, and a font that cannot be named for new text
  (subset, not embedded, licence-restricted) falls back to the closest standard
  face, which the width match makes explicit.
- Editing is in place, and the page is what proves it: opening an edit removes
  the line's glyphs from the page, and the editor draws the line's own text in
  the identified font, at the identified type size, in the sampled ink colour,
  at the line's measured glyph origin — the browser's own font ascent and
  descent supply the line box, so the text does not shift while typing. The
  editor paints no background, border, shadow, padding or outline and opens no
  dialog or toolbar: the caret is the only thing drawn over the page, in the
  text's own colour. A browser journey asserts every computed chrome value is
  empty, the caret colour equals the sampled ink, and the editor's box matches
  the line's highlighted geometry within 1.5 px — a box over the text is a
  product bug, not a styling choice.
- Every path that could leave a line half written (Enter, Escape, click away,
  save, session close, unmounting the workspace) routes through the same
  `commitLineEdit`, and a save serializes only after it runs, so no save can
  capture a line whose glyphs are gone but whose replacement is not written.
- Redaction clears engine undo history, so a replacement cannot be undone; the
  editor states this before committing.
- Every save in a session that made replacements is a full rewrite, so no
  earlier revision carrying the original text survives in the output; the
  exported bytes are reopened and verified (`verifyTextReplacementsOutput`)
  before success is reported. A replacement's read-back area covers the page
  width and grows downward for wrapped lines (or along a rotated line's own
  direction), while the old text's disappearance is checked in the original
  line's tight box. A later edit whose line overlaps an earlier replacement's
  written area supersedes that earlier entry in the verification list, because
  only writes still present in the exported bytes can be verified. That keeps
  consecutive and consecutive-wrapped line edits verifiable in one session.
- Search highlights are transient UI state: dismissed by the Clear button,
  Escape, a click outside the search panel, or closing the panel.

## ADR-007 — Visual signatures only

**Decision.** The product places an imported signature image as a stamp
annotation, labelled as a visual signature. It does not claim cryptographic
signing. (A drawn-on-canvas signature capture is not implemented.)

**Why.** `forms.setSignatureAppearance` writes an appearance. It does not sign a
byte range, validate a certificate chain, or apply signature permissions, and
the product has no certificate infrastructure. Claiming otherwise would be a
false promise.

**Consequences.** `PDF_CAPABILITIES.cryptographicSigning` is `false`, and the UI
labels the feature "visual signature".

## ADR-008 — Serialization mode is an explicit decision per save

**Decision.** Every save names its mode. Ordinary editing defaults to
`'incremental'`; redaction and any operation that removes sensitive material
uses `'rewrite'`.

**Why.** The engine documents incremental saving as appending to the file as it
was opened, which retains the earlier revision and therefore the removed
content. A rewrite writes only the current state.

**Consequences.** `PdfDocument.download({ mode })` has no default path that
hides the choice, `src/pdf/serialization/save-mode.ts` encodes the rule, and
unit tests cover it.

## ADR-009 — Saving is local-first with three explicitly named destinations

**Decision.** There is no backend and no export-to-server path. The primary
Save button (and Ctrl+S) writes the document into the app's own library in this
browser (IndexedDB in this origin), which is non-destructive to any file. The
save menu additionally offers **Save over `<file>`** — enabled only when the
document was opened through a writable File System Access handle — and
**Download a copy**. Every destination is named in the menu, and the last save
destination is shown after the write.

**Why.** The app's promise is that document bytes never leave the device, so a
"save" that silently downloads is surprising, and a "save" that silently claims
the disk file was updated would be dishonest. Naming each destination, and
keeping the in-browser library as the default, gives a save that always works
without filesystem permissions, while still allowing a true write-back where
the browser supports it.

**Consequences.**

- `saveToLibrary` stores the serialized bytes plus filename and timestamp in
  IndexedDB; the open screen lists them under "Saved in this browser" and can
  reopen or delete them (deleting removes only the stored copy).
- `saveToDisk` writes through the handle kept from Open (`createWritable`,
  truncate, write, close). Missing, denied or stale handles are reported and
  nothing is written; the menu item explains the missing capability instead of
  offering a dead button.
- Firefox has no `showOpenFilePicker`, so it never offers write-back; the File
  API fallback still opens, saves to the library and downloads copies.
- Serialization mode is unchanged (ADR-008): redaction still forces full
  rewrites. A library save is the same verified bytes a download would produce.

## ADR-010 — One page's edit redraws one page

**Decision.** The session keeps a revision counter **per page** (`pageRevisions`).
A write bumps the pages it touched — a line edit, an annotation, a redaction
bumps those pages; adding, removing, moving or turning pages bumps all of them
— and `PageSurface` keys its engine render on its own page's revision.
Refreshing the page list (`syncPages`) keeps the page objects the UI already
holds when the document's structure has not changed, and publishes new ones only
when it has.

**Why.** The engine hands back new page objects, with new page references, on
every page-list read. Publishing them unconditionally made the stage rebuild
every page, and a new page reference made every visible page re-rasterise from
the engine. A line edit — remove the glyphs, then write the replacement back —
did that twice, so opening a line stuttered as hard as committing one, on any
document. Re-reading the page list on every write also looked like a change to
React even when nothing had changed.

**Consequences.**

- The edit's own work is what it costs: a cached line opens in about 16 ms, a
  first-time edit of a line measures it (a raster of the page for its ink, a
  probe document for its font) and lands around 80 ms.
- The measured line's look (font, offsets, sampled ink) is memoised per line,
  keyed by the page's revision, so clicking out of a line and straight back in
  does not measure it twice.
- The ink sample renders the page at the scale that line needs — two pixels per
  glyph stem, never more than a capped width — with the sample taken from the
  ink core (a tight luminance cluster), so a 28 pt line no longer costs a raster
  at 2.5× the page to read a few pixels.
- A browser journey asserts the invariant: with two pages on screen, opening a
  line and committing it each redraw **one** page. It fails if the session ever
  re-rasterises its neighbours again (reverting to a page-list refresh makes it
  fail, and the suite takes four times as long).

## ADR-011 — The left panel lists every section at once

**Decision.** The workspace panel is a vertical list of all six sections
(Pages, Organize, Annotate, Forms, Search, Document) that is always fully
visible; the active section's content fills the area below it. One section is
open at a time.

**Why.** A horizontally scrolling tab strip hid sections behind a scroll on
narrow windows, which made the app look like it had fewer features than it has
and made the hidden ones undiscoverable.

**Consequences.** The six entries carry a label and an icon at every width; the
content area scrolls independently, so no section can push another out of
reach. Section state lives in `workspace` (one `openPanel` at a time).

## ADR-012 — A phone gets its own shell, not a squeezed desktop one

**Decision.** There are two shells over one workspace: the desktop workspace
(side panel, stage, tool column) and a phone shell (`src/app/mobile-shell.tsx`,
`src/styles/mobile.css`) chosen by viewport width — `(max-width: 900px)`, or a
coarse pointer on a screen up to 1200 px. They share everything that matters:
the same session and engine writes, the same in-place text editor, the same
panels (`PanelBody`), the same three named save destinations (`SaveDestinations`),
the same document-opening hook (picker, drag-and-drop, the in-app library) and
the same overlays (`DocumentOverlays`). Only the arrangement differs: the document
fills the screen, the tools are one thumb strip, the sections are six bottom
tabs, and a section opens as a modal sheet (`<dialog>` with `showModal()`, so the
page behind is inert, Escape closes it and focus is restored) — except search,
which floats over the controls without dimming the page, because the point of
searching is to see the result.

**Why.** The desktop layout is a fixed arrangement of a side panel, a stage and a
tool column: at 390 px a thumb cannot reach across it, the panel covers the page,
and the targets are far too small. Reflowing the same arrangement would keep
those problems; a separate layout can be built for a thumb instead (44 px
targets, safe-area insets, `100dvh`, `touch-action` chosen per active tool, no
hover-only affordances).

**Consequences.**

- The phone shell opens a document on the page, not on a panel: the workspace's
  "open the Pages panel by default" suits the desktop sidebar and would cover a
  phone's document with a sheet the moment it opened.
- On the phone the page is fitted to the width on open (`fit-width`), and the
  zoom buttons still switch to a custom scale.
- Nothing about the document changes because of the layout: the same writes, the
  same verifications, the same destinations. The phone journey in the browser
  suite edits a line in place, saves in the browser, reopens the saved copy and
  finds the edit.
- Touch alone never selects the phone layout: a touchscreen laptop used with a
  mouse keeps the desktop one.

## ADR-013 — Metadata sanitization is narrowly scoped and verified

**Decision.** The separate "Remove metadata and export" action clears the PDF
Info-dictionary standard fields (`Title`, `Author`, `Subject`, `Keywords`,
`Creator`, `Producer`, `CreationDate`, `ModDate`) and every custom Info key
through the engine's metadata service, forces a full rewrite, and reopens the
exported bytes to verify those fields are empty before reporting success. The
UI names the scope before confirmation.

**Why.** `@embedpdf/engine` 3.6.0 exposes verified read/update APIs for the
Info dictionary only. It does not expose a one-step sanitizer for XMP metadata,
embedded attachments, outlines, optional-content layers or JavaScript. Claiming
those were removed would be false. A scoped, verified action removes what the
engine can actually clear and leaves the rest uncompromised but explicitly
outside the claim. Like redaction, clearing metadata in the session forces a
full rewrite for every later save and clears the adapter's undo stacks so the
old metadata cannot silently return.

**Consequences.** The dialog says exactly what is cleared and what is not
inspected; integration tests reopen a sanitized rewrite and assert the fields
are null, custom keys are gone, the old values are absent as plain text in the
rewritten file, and the page content still extracts; the browser journey checks
the UI and exported bytes.

## Proof-of-concept results

Executed with `vp run poc` (WASM runtime, Node 26.14.0, Bun 1.4.0) against the
synthetic fixtures in `test/fixtures`:

| #   | Requirement                                      | Result                    |
| --- | ------------------------------------------------ | ------------------------- |
| 1   | Initialise engine + worker/WASM                  | ok, 159 ms                |
| 2   | Open bytes from a local file                     | ok                        |
| 3   | List page refs and dimensions                    | ok, 612×792               |
| 4   | Render a page                                    | ok, 600×776 PNG, 35 ms    |
| 5   | Read and search text                             | ok, 149 chars, 1 match    |
| 6   | Text-selection geometry                          | ok, `wordAt` → 1 segment  |
| 7   | Create, update, delete annotations               | ok                        |
| 8   | Fill a supported AcroForm field                  | ok, 4 fields              |
| 9   | Reorder, rotate, duplicate, insert, delete pages | ok, 6 → 7 pages           |
| 10  | Redact mark → apply → rewrite save               | ok, 2 annotations removed |
| 11  | Download an edited PDF                           | ok                        |
| 12  | Reopen the export and verify changes             | ok, annotation survives   |
| 13  | Undo / redo                                      | ok, round trip            |
| 14  | Password-protected document                      | ok, unlocked              |
| 15  | Wrong password rejected, not ignored             | ok                        |

Independent verification with poppler (`vp run verify-redaction`): 6/6 checks
passed, including "poppler finds no CLASSIFIED text in the rewrite" and "poppler
still finds CLASSIFIED in the source (control)".

## Known limitations carried forward

1. No native editing of existing page text (ADR-006).
2. No cryptographic signing (ADR-007).
3. Forms: the engine does not run the form's JavaScript, so calculated totals,
   format scripts and validation scripts are not evaluated. Autonumeric formats
   are surfaced as `field.format` and can be applied by the UI, but a document
   whose total depends on a `calculate` script will show the raw field values.
4. Insert of a password-protected document is refused by the engine
   (`DocPasswordRequired`); the UI asks the user to open and unlock the source
   first, then uses extract/insert.
5. Password fixture uses the standard security handler revision 2 (40-bit
   RC4). Other encryption revisions are handled by PDFium, not by the fixture
   generator.
6. Redaction removes text, image pixels, drawings, and overlapping annotations
   and form fields. Hidden/OCR text layers are only removed where they are
   content in the marked area; optional-content-group behaviour follows PDFium.
7. Annotated "unsupported" annotation kinds are preserved untouched and cannot
   be edited; the UI lists their count.
