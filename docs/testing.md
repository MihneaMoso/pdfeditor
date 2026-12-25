# Testing

Every result in this document was produced by commands run in this repository.
The test system has four layers: pure unit tests, real-engine PDF integration
tests, standalone browser journeys against the production build, and independent
poppler redaction verification. There is no CI workflow file in the repository;
the commands below are the complete repeatable checks.

## Commands

The whole suite, and the fast loop for while you are working:

```bash
./node_modules/.bin/vp run verify              # everything below, in one command
./node_modules/.bin/vp run verify:fast         # everything except the browser journeys
./node_modules/.bin/vp check                   # format, lint, strict TypeScript
./node_modules/.bin/vp test run                # unit + PDF integration tests
./node_modules/.bin/vp build                   # production build
./node_modules/.bin/vp run e2e                 # build + preview + Playwright journeys
./node_modules/.bin/vp run verify-redaction    # independent poppler checks
./node_modules/.bin/vp run poc                 # engine proof-of-concept smoke test
./node_modules/.bin/vp run benchmark           # repeatable engine timings
./node_modules/.bin/vp run fixtures            # regenerate synthetic fixtures
```

`vp run verify` runs the four fast checks (format/lint/types, unit + PDF tests,
the engine proof of concept, the independent poppler redaction check) **in
parallel** and then the browser journeys; `verify:fast` skips the journeys.
Recorded wall-clock: **verify:fast ≈ 2.3 s** (the four checks run at the same
time; each is under a second on its own), **verify ≈ 15 s**.

`vp run e2e` runs `test/e2e/run.mjs`: it builds with `vp build`, starts
`vp preview --port 4173`, runs `test/e2e/journeys.mjs` with Playwright Firefox,
kills the preview server, and exits with the journeys' status. The journeys are
declared with `journey(name, fn)` and run at the bottom of the file, each in its
own browser context and **three at a time** (`E2E_WORKERS`, default 3): they
share nothing, so running them together is as reliable as running them one at a
time and about three times faster. `E2E_WORKERS=1` restores the serial run. It
requires the Playwright Firefox browser (installed here:
`~/.cache/ms-playwright/firefox-1572`) and writes exported artifacts to
`test-output/` (gitignored). `verify-redaction` requires poppler's `pdftotext`
(version 26.12.0 here) on `PATH`.

The fast set also includes `tsc -b` as its own check: `vp check` does not run
the project-reference build that `bun run build` (and therefore a static host's
build) runs, so a type error it misses would otherwise surface only on deploy.
`vp check` runs Oxfmt/Oxlint/type-aware checks from Vite+ 1.10.0. On the latest
run it reported **0 errors and 90 warnings** (style/type-lint warnings in
existing code, including an unbound-method warning pattern in a test/component
callback and a `String(object)` warning in a test; no errors). `vp test run`
runs Vitest 5.1.2 projects `unit` and `pdf` with `environment: node`.

`vp run e2e` runs `test/e2e/run.mjs`: it builds with `vp build`, starts
`vp preview --port 4173`, runs `test/e2e/journeys.mjs` with Playwright Firefox,
kills the preview server, and exits with the journeys' status. It requires the
Playwright Firefox browser (installed here: `~/.cache/ms-playwright/firefox-1572`)
and writes exported artifacts to `test-output/` (gitignored). `verify-redaction`
requires poppler's `pdftotext` (version 26.12.0 here) on `PATH`.

## Latest recorded results

| Check                        | Command                      | Result                                                                                                 |
| ---------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| Format / lint / type check   | `vp check`                   | 0 errors, 90 warnings in 75 files                                                                      |
| Unit tests                   | `vp test run` (unit project) | 42 passed (4 files)                                                                                    |
| PDF integration tests        | `vp test run` (pdf project)  | 60 passed (6 files)                                                                                    |
| All Vitest tests             | `vp test run`                | **102 passed, 10 files** (latest run: ~1.5 s)                                                          |
| Browser journeys             | `vp run e2e`                 | **26/26 passed in ~23 s** (headless Firefox, production build, 3 workers)                              |
| Deployed-bundle smoke        | `vp run deploy-smoke`        | passed in ~3 s: static server over `dist/`, SPA fallback, sample document, in-place edit, library save |
| Independent redaction checks | `vp run verify-redaction`    | **6/6 passed** using poppler 26.12.0                                                                   |
| Engine proof of concept      | `vp run poc`                 | **19/19 steps passed**                                                                                 |
| Production build             | `vp build`                   | succeeded; `dist/` 12 MiB; one chunk-size warning from engine chunks                                   |
| Benchmarks                   | `vp run benchmark`           | 11 median benchmarks + redaction total (see [performance.md](performance.md))                          |

## Synthetic fixtures

Fixtures are generated by a dependency-free PDF writer in
`src/pdf/fixtures/` (`scripts/generate-fixtures.mjs`, `vp run fixtures`). They
contain no real personal or confidential data. `test/fixtures/` holds the
committed 10 generated PDFs; `test/helpers/fixture-files.ts` reads them and
defines the test password. A unit test validates every generated fixture
structurally (header, xref offsets, and the encrypted fixture reporting as
encrypted).

| Fixture                     | Contents / purpose                                                                                                                                                                                             |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `simple.pdf`                | 1 page, searchable text, Info title/author/producer metadata (used for baseline render/search/annotation)                                                                                                      |
| `multipage.pdf`             | 6 pages of text with page/invoice markers (navigation, search, page operations, merge/extract, drag reorder)                                                                                                   |
| `graphics.pdf`              | Vector shapes and an embedded image containing text pixels (rendering)                                                                                                                                         |
| `rotated-text.pdf`          | Rotated, diagonal and hidden render-mode text (text geometry/selection)                                                                                                                                        |
| `form.pdf`                  | AcroForm with text, checkbox, radio and dropdown fields                                                                                                                                                        |
| `annotated.pdf`             | Pre-existing highlight, square and free-text annotations                                                                                                                                                       |
| `large.pdf`                 | 150 pages for virtualization, search pagination and large-open checks                                                                                                                                          |
| `redaction-adversarial.pdf` | Text, image-embedded text, vector drawings, overlapping annotations, popup/note and form widget; two pages                                                                                                     |
| `password.pdf`              | Standard security handler RC4 40-bit fixture; user password `secret-fixture`                                                                                                                                   |
| `formatted.pdf`             | One page of unusually formatted lines: Times Bold heading, tracked blue Helvetica, scaled/tracked Courier, Times Italic, plain Helvetica, mixed 12/14/12 pt Helvetica + bold red runs, and a 315°-rotated line |

`generate-fixtures.mjs` writes the files and prints sizes; `scripts/benchmark.mjs`
reuses the same fixture reader. The fixture writer includes an `/Info` object
referenced from the trailer so metadata tests exercise real engine metadata.

## Test coverage by layer

### Unit tests (`test/unit/`, 42 tests)

- `forms-values.test.ts` (3): combobox/listbox choice shapes, reading
  listbox/checkbox/radio values and the fallback label for a radio group with
  no export values.
- `save-mode-and-errors.test.ts` (17): incremental vs rewrite decisions for
  ordinary/redaction/sanitize intents; redaction breaks signatures; typed error
  normalization and messages; error messages do not leak document content;
  capability claims (native text editing and cryptographic signing are false;
  metadata capability is true); filename sanitization; structural validation of
  generated fixtures and encrypted fixture detection.
- `text-edit-style.test.ts` (9): keeping original run styles on unchanged text,
  giving appended/inserted text the style at its position, keeping trailing
  runs, coalescing single-style lines; the replacement read area grows downward
  for a wrapped longer replacement and stays tight for a deleted line; earlier
  replacements are superseded only when their written area overlaps the next
  edit on the same page.
- `zoom-and-layout.test.ts` (13): 96 dpi scale/percent conversions, zoom clamp
  range and presets, page rotation height/width swap, fit width/page maths, DPR
  cap, stacked page layout and virtualization window (viewport + overscan),
  scaled placements, pixel density, scroll↔page mapping and empty-document
  safety.

### PDF integration tests (`test/pdf/`, 60 tests)

Run against the real EmbedPDF WASM runtime and the generated fixtures:

- `open-and-render.test.ts` (17): open/list pages/dimensions/labels; 150-page
  opening; PNG render at requested width; rotated render swapping dimensions;
  512 px thumbnails; image-pixel to page-point mapping; text extraction; search
  match geometry; `wordAt` selection segments; search collects matches across
  all 150 pages; no match; password unlock and wrong-password rejection; corrupt
  and truncated input refusal; export→reopen round trip.
- `editing.test.ts` (19): create/update/delete annotations with export/reopen
  persistence; free-text annotation survives export/reopen; square/line/ink
  creation; annotation copy across pages; highlight over exact selected-text
  quads; multi-line markup segments; form field kinds; text/checkbox fill
  survives rewrite; form reset; page reorder/rotation/delete/duplicate/blank
  insert/extract/insert-from-other-PDF and password-protected insert refusal;
  undo/redo through engine transactions; redaction clears undo history.
- `redaction.test.ts` (12): redaction marks use exact text quads; marked text
  stays readable until apply; pending mark deletion; applying removes marked
  text; image pixels in marked area are removed (render comparison); overlapping
  annotations/form fields removed and reported; all-or-nothing failure leaves
  document unchanged; rewrite reopens without redacted text; `verifyRedactedOutput`
  checks pass; rewritten bytes do not retain redacted bytes/earlier revision;
  control test shows incremental save would retain the old revision; workflow
  state machine moves pending→applied→verified.
- `metadata.test.ts` (3): reads standard and custom Info metadata; clears
  standard/custom fields, writes a rewrite, verifies reopened output and page
  text, and confirms old metadata values are absent from the rewritten bytes;
  verification fails when metadata is still present (a negative control).
- `text-replacement.test.ts` (7): replaces a line found by search and confirms
  the original line disappears from extraction while the replacement appears;
  empty replacement deletes the line; neighbouring lines are untouched; the
  replacement survives an export, a reopen and an independent search; the
  verifier rejects a claimed replacement that never happened (negative
  control); the replaced area reads back through text geometry; Romanian
  diacritics are written as real glyphs rather than missing-glyph boxes.
- `line-edit-session.test.ts` (2): edits all seven lines of `formatted.pdf`
  through the real session (Times Bold, tracked Helvetica, scaled/tracked
  Courier, Times Italic, plain Helvetica, mixed 12/14/12 pt Helvetica + bold red
  runs, and a 315°-rotated line), exports, reopens and verifies every original
  glyph corner, per-run size/rotation/ink colour and extracted text; verifies
  an exported long replacement that wraps onto several lines and remains
  searchable after reopen.

### Browser journeys (`test/e2e/journeys.mjs`, 26 journeys)

Playwright Firefox, headless, against `vp preview` serving the production build.
Each journey captures the exported bytes via an injected `URL.createObjectURL`
hook and inspects them where relevant; exports are also written to
`test-output/`.

1. open a local PDF and render it (816 px rendered width);
2. navigate pages by number (jump to page 4);
3. scroll a long document to its last page: 150-page fixture, desktop and
   phone viewports, virtualization window, last page visible, mid-document
   scroll painted;
4. search and highlight one match;
5. save menu names all three destinations: save in this browser, save over the
   original (disabled with an explanation when the file came through the file
   input), and download a copy;
6. save in this browser: replace a line, Save, reload, reopen the document from
   the recent list, and find the new text while the original is gone;
7. free-text annotation export contains `/Subtype /FreeText`;
8. highlight export contains `/Subtype /Highlight` and `/QuadPoints`;
9. form fill export keeps `/AcroForm`;
10. document information dialog shows metadata, removes it, exports a sanitized
    copy with old values absent and verification message shown;
11. rotate and duplicate pages (export has `/Count 7`);
12. reorder pages by dragging a thumbnail (export has a page tree);
13. redaction mark → confirm → rewrite → `Verified after export` message,
    exported bytes do not contain `CLASSIFIED`;
14. password prompt, wrong password alert, unlock with `secret-fixture`;
15. undo and redo through engine shortcut path;
16. two documents/tabs open and switch;
17. search highlights dismiss on a click outside the panel and on Escape;
18. existing-text line replacement: search locates the line, a plain click on
    it (Select tool, no mode switch) opens the in-place editor; opening the
    editor must change the page's own render, because the line's original
    glyphs are removed rather than covered; the editor's computed type size
    must equal the line's 12 pt at the page's scale and its font stack must be
    the line's; every computed chrome value (background, border, shadow,
    padding, outline — of the editor and of its wrapper) must be empty, the
    caret colour must equal the sampled ink, and the editor's box must match
    the line's highlighted geometry within 1.5 px, so no box or overlay is ever
    drawn over the text; rewriting the line with itself must leave the rendered
    page pixel-identical (mean channel difference ≤ 8, ≤ 2 % of pixels
    moved — recorded run: 0.01/255); a real replacement is typed and committed
    by clicking away, a second edit is committed with Escape (Escape saves, it
    does not discard); the export is reopened and the new text is found while
    the original is not;
19. edit existing text with Romanian diacritics: click the line, type ș, ț and
    accented vowels, commit, export and reopen; the new text is searched and
    extracted with real glyphs;
20. delete a line: empty the line, commit with Escape, export (the export runs
    the replacement verification first, which checks the emptied line holds no
    text), reopen it and find the line gone while the rest of the page is
    searchable;
21. an edit to one page redraws only that page: with two pages on screen, the
    click that opens a line and the commit that writes it each change exactly
    one page's image, and their timings are recorded in the step line;
22. empty search shows recovery message and app remains usable;
23. phone-sized 390×780 viewport layout check;
24. the phone layout: fitted page, 14 tools in one strip, 6 sections as 44 px
    tabs, no sideways overflow; search floats over the controls instead of
    covering the page; a finger taps a line, edits it in place, the primary Save
    writes it into the in-app library, the save sheet names all three
    destinations (with save-over-disk disabled and explained), and the saved copy
    reopens with the edit in it;
25. edit two different lines one after the other: edit a line, click straight on
    another line while the first commit is landing, edit it, export; reopen the
    exported bytes and find both new lines while both originals are gone;
26. unusually formatted lines: for each of the seven lines of `formatted.pdf`
    (Times Bold, tracked Helvetica, scaled/tracked Courier, Times Italic, plain,
    mixed 12/14/12 pt bold-red, 315°-rotated) the editor's computed face,
    weight, style, size and ink match the line, the caret equals its ink, and
    the tracking-scale/rotation transforms are present; committing an unchanged
    rewrite reproduces the original page pixels (recorded 0.01–0.02/255 for all
    seven), and edited formatted lines survive export, reopen and search.

### Deployed-bundle smoke test (`scripts/static-smoke.mjs`, `vp run deploy-smoke`)

Serves `dist/` from a plain static file server (correct MIME types, immutable
caching for `/assets/`, and the single-page fallback a static host uses) with no
dev server and no preview plugin, then drives it with Playwright Firefox:

1. a deep link (`/#/any/deep/link`) resolves to the app shell, not a 404;
2. the sample document opens and renders — which also proves the engine's Web
   Worker and WebAssembly asset load from the static output;
3. a line is edited in place: opening the edit changes the page's own render,
   the editor computes no background, border, shadow or padding, and the typed
   line is written back;
4. the document is saved into the in-app library, proving the browser store
   works on the deployed origin.

Latest result: **passed in ~3 s**, recorded as a screenshot in
`/tmp/opencode/deploy-smoke.png` by the run. It is part of `vp run verify`.

### Independent verification (`scripts/verify-redaction.mjs`)

Applies redaction to the adversarial fixture, marks both the `CLASSIFIED` text
and the image region, applies and saves with full rewrite, then runs poppler
`pdftotext` on both the original and rewritten files. Latest result: **6/6
checks**:

1. poppler reads the rewritten file;
2. poppler finds no `CLASSIFIED` text in the rewrite;
3. control: poppler still finds `CLASSIFIED` in the source;
4. unrelated text (`sunday market prices`) survives in the rewrite;
5. second-page text survives;
6. the rewritten bytes contain no incremental revision table carrying old
   `CLASSIFIED` content.

This is separate from the engine that applied redaction, satisfying the
independent-utility check on the synthetic fixture; it does not prove
redaction of arbitrary third-party PDFs.

### Proof-of-concept smoke test (`scripts/poc-smoke.mjs`)

19 steps covering engine init, open, render, text/search/geometry, annotation
CRUD, form open/fill, page reorder/rotate/duplicate/insert/delete, redaction
mark/apply/rewrite/reopen, incremental save, export reopen, undo/redo, password
success/failure, and close. Latest result: 19/19 passed.

## Failure diagnostics and artifacts

- PDF/unit tests run with Vitest's default error diff. `test-output/` contains
  exported PDFs from the latest e2e and redaction runs for manual inspection
  (e.g. `e2e-sanitized.pdf`, `e2e-redacted.pdf`, `e2e-freetext.pdf`,
  `e2e-form.pdf`, `e2e-pages.pdf`, `e2e-textedit.pdf`,
  `e2e-formatted-edited.pdf`, `e2e-two-edits.pdf`, `redacted.pdf`).
- `scripts/debug.mjs` is a small manual probe for opening fixtures and
  inspecting engine output during development; it is not part of the test
  gates.
- A redaction apply failure must leave the document unchanged and must not
  download a file; this is covered by an integration test and surfaced in the
  UI as `Redaction failed. Nothing was removed and nothing was saved.`
