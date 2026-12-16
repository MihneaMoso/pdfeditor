# MASTER CODING AGENT PROMPT

## High-performance, local-first PDF editor for the web

**Project brief:** Build a real, reliable PDF editor that runs locally in the browser, works across mainstream desktop and mobile browsers, and uses modern web tooling without sacrificing compatibility.

**Primary stack:** React + TypeScript + Vite+ + Bun, with EmbedPDF/PDFium WebAssembly as the preferred PDF engine and Rust/WASM only where benchmarks justify it.

**Operating instruction:** Do not stop at architecture notes or a visual prototype. Research the current APIs, implement the application in verifiable stages, run the tests, and leave the repository in a working state.

---

# 1. Your role and mission

Act as a senior software architect and implementation engineer specializing in browser performance, PDF internals, WebAssembly, TypeScript, Rust, accessibility, and cross-browser web applications.

Build a production-minded PDF editor that lets a user open a PDF stored on their device, view it, make real document changes, and export a valid modified PDF without uploading the document to a server.

This is not a landing page, static mockup, or UI-only prototype. The PDF operations must modify the actual PDF document and survive export, close, and reopen.

Make sensible engineering decisions independently. Do not ask for approval for ordinary implementation details. When a technical requirement cannot be satisfied reliably by the selected library, explain the limitation, implement the safest useful alternative, and document what remains unsupported. Never simulate a feature in the UI and claim it works when the underlying PDF is unchanged.

## Priority order

1. PDF correctness, data integrity, and reliable export.
2. Broad compatibility with mainstream browsers and devices.
3. Responsiveness and performance, including on modest mobile devices.
4. A polished, intuitive editing experience.
5. Maintainable architecture, testability, and clear documentation.
6. Progressive enhancement using newer browser capabilities where they provide measurable value.

## Product principles

- **Local-first:** PDF bytes and document processing stay on the user's device. No required backend, account, upload, cloud storage, analytics upload, or external PDF API.
- **Static deployability:** The application must be deployable as static files on an ordinary HTTPS host.
- **Compatibility first, enhancement second:** Baseline editing must work without experimental browser features.
- **One authoritative PDF engine:** Avoid multiple libraries concurrently modifying or serializing the same document.
- **No false promises:** Existing-text replacement, cryptographic signatures, encrypted documents, and secure redaction have important edge cases. Verify each claim against the actual engine.
- **Incremental delivery:** Keep the application runnable at every major milestone.

---

# 2. Mandatory technology direction

## 2.1 Frontend

Use:

- React, using a stable version compatible with the selected PDF integration.
- TypeScript with strict type checking enabled.
- Vite+ as the primary frontend toolchain.
- Bun as the package manager.
- Modern CSS with a deliberate design-token system. CSS Modules or another lightweight, well-organized approach is preferred.
- Native browser APIs when they are broadly supported and have a clear fallback.

React is preferred because it has a mature ecosystem and an official EmbedPDF integration. Do not introduce a large state-management library unless the actual application complexity demonstrates a need. Prefer a small, explicit state architecture.

## 2.2 Vite+ and Bun

Official Vite+ documentation: https://viteplus.dev/guide/

Use the current stable Vite+ release unless a specific required feature is only available in a preview. Check the current CLI help and documentation instead of assuming older commands or configuration examples are still valid.

Use Vite+ for the development/build/check/test workflow. Relevant current commands include:

```bash
vp create
vp install
vp dev
vp check
vp test
vp build
vp preview
```

Use the exact commands supported by the installed Vite+ release. `vp run <task>` is for project-defined tasks; do not confuse it with built-in commands.

Use Bun for dependency installation and package management. Pin the Bun version using the mechanism recommended by the current Vite+ documentation and project conventions. Commit the correct Bun lockfile. Vite+ can manage the JavaScript runtime and package manager separately; configure Bun as the package manager deliberately rather than assuming it is the runtime for the browser application.

The deployed application must not require Bun or Node.js at runtime. Those tools are build-time dependencies only.

Do not install an additional formatter, linter, test runner, or bundler when Vite+ already provides an equivalent integrated tool unless there is a specific justified gap.

## 2.3 PDF engine: preferred option is EmbedPDF

Evaluate EmbedPDF first and use it as the primary PDF engine if the proof of concept validates the required operations.

Official documentation:

- https://www.embedpdf.com/docs
- https://www.embedpdf.com/docs/engine
- https://www.embedpdf.com/docs/viewer/react
- https://www.embedpdf.com/docs/engine/documents/saving
- https://www.embedpdf.com/docs/engine/documents/redaction
- https://www.embedpdf.com/docs/engine/documents/changes

EmbedPDF's local engine uses its PDFium-based WebAssembly runtime in a Web Worker. Its documented engine capabilities include opening and rendering PDFs, reading/searching/selecting text, annotations, form filling, page operations, redaction, undo/redo, and saving. The current engine documentation identifies `@embedpdf/engine` and documents the `localEngine()` API. The React viewer integration is documented under `@embedpdf/viewer-react`.

Before installing packages, inspect the current official setup guide, package exports, peer dependencies, examples, release notes, and license. Use one coherent current EmbedPDF version/API family. Do not combine examples from EmbedPDF 2.x and later versions.

Choose between the configurable React viewer and the headless/plugin integration based on the proof of concept:

- Prefer the configurable viewer if it can meet the UX requirements without fighting its layout. It provides a fast, accessible baseline and can be extended with custom React components and commands.
- Prefer headless components or the engine directly when a genuinely custom workspace is required and the additional implementation cost is justified.
- Keep the core document operations behind an application-owned adapter so the UI does not depend on engine internals everywhere.

Confirm the library's current license and the license of every shipped runtime/WASM asset. Record the license in the dependency inventory. Do not select an alternative with a license incompatible with the intended distribution model.

### Engine alternatives

If EmbedPDF fails a critical proof-of-concept requirement, investigate alternatives before committing to the architecture. MuPDF.js may be evaluated, but its licensing terms must be reviewed carefully; its official documentation describes AGPL/commercial licensing. Do not introduce it without deciding whether those obligations are acceptable.

Do not assume `pdf-lib` is a replacement for a full interactive PDF engine. It may be useful for a narrowly scoped supporting operation, but do not use it as the authoritative editor if it cannot reliably perform the required operation. Do not maintain two competing document models.

## 2.4 Rust and WebAssembly policy

The selected PDF engine already uses WebAssembly. Do not introduce Rust merely to satisfy a technology preference.

A custom Rust/WASM module is allowed only after all of the following:

1. Identify a concrete CPU-bound operation that is important to the product.
2. Implement or benchmark a good TypeScript/JavaScript baseline.
3. Measure the operation on representative desktop and mobile-class devices.
4. Determine whether moving the work to a Web Worker is already sufficient.
5. Demonstrate a meaningful speed, memory, or responsiveness improvement from Rust/WASM.
6. Account for compilation, loading, memory copies, bundle size, and maintenance costs.

Potential candidates include computationally intensive custom geometry, image transforms, or processing not already handled efficiently by PDFium. These are candidates, not a requirement.

If Rust/WASM is justified:

- Use a reproducible Rust toolchain and a browser-compatible WebAssembly target.
- Use `wasm-bindgen` or a similarly maintained interop approach where appropriate.
- Keep the JS/WASM boundary small and typed.
- Load the module asynchronously and report load failures clearly.
- Run expensive work off the UI thread.
- Optimize release builds.
- Avoid requiring `SharedArrayBuffer`, cross-origin isolation, or WASM threads for core functionality.
- Provide a JavaScript or engine-native fallback where practical.
- Document how to rebuild the WASM artifact from source.

### Authoritative documentation starting points

Use these as starting points and verify they remain current before implementation:

**Vite+:** getting started and setup: https://viteplus.dev/guide/ ; project creation: https://viteplus.dev/guide/create ; package management: https://viteplus.dev/guide/package-management/install

**EmbedPDF:** overview and engine API: https://www.embedpdf.com/docs ; https://www.embedpdf.com/docs/engine ; React viewer: https://www.embedpdf.com/docs/viewer/react

**EmbedPDF operation details:** saving: https://www.embedpdf.com/docs/engine/documents/saving ; changes and undo: https://www.embedpdf.com/docs/engine/documents/changes ; redaction: https://www.embedpdf.com/docs/engine/documents/redaction

**Alternative engine licensing:** MuPDF.js FAQ (only if evaluating it): https://mupdfjs.readthedocs.io/en/latest/faq/index.html

The official documentation and current installed package types take precedence over this prompt whenever an API detail has changed. Record any resulting architecture adjustment rather than blindly following stale examples.

---

# 3. Mandatory research and proof of concept before full implementation

Do not start by building the entire UI. First inspect the repository and current official documentation, then create a small end-to-end technical proof of concept.

## 3.1 Repository inspection

- Inspect the existing worktree, files, package manager, scripts, and uncommitted changes.
- Preserve unrelated work. Do not overwrite an existing project blindly.
- If the repository is empty, scaffold a minimal React + TypeScript Vite+ app using Bun.
- Record the chosen versions and the reason for any non-default choice.

## 3.2 Verify the PDF engine

Build a small route or test harness that can:

1. Initialize the local PDF engine and its worker/WASM assets.
2. Open bytes from a locally selected PDF file.
3. List page references and dimensions.
4. Render at least one page.
5. Read and search text.
6. Retrieve text-selection geometry.
7. Create, update, and delete an annotation.
8. Fill a supported AcroForm field.
9. Reorder, rotate, insert, and delete pages where supported.
10. Create a redaction mark, apply it, and save using rewrite mode.
11. Download an edited PDF.
12. Reopen the exported bytes and verify that the intended changes remain.

Use small test PDFs and a larger, more complicated sample. Include a password-protected test if supported by the engine. Do not use documents containing personal or confidential data as fixtures.

## 3.3 Research and document limitations

Inspect official docs and source examples for:

- Document opening and password handling.
- Rendering and page coordinate systems.
- Text selection/search geometry.
- Annotation APIs and free-text support.
- Form reading and writing.
- Page manipulation and multi-document operations.
- Change transactions and undo/redo.
- Incremental versus rewrite serialization.
- Redaction behavior and security limitations.
- Digital-signature behavior and signed-document restrictions.
- Worker setup, asset paths, CSP, and deployment requirements.
- Mobile and accessibility support.

Create `docs/architecture-decisions.md` and record the engine choice, version, license, selected integration style, known limitations, and the proof-of-concept results.

Do not proceed to large-scale UI implementation until the proof of concept can open, render, edit, export, and reopen a real document.

---

# 4. Functional product requirements

Implement the application as a cohesive editor. Features must modify the actual PDF and must be validated after export.

## 4.1 Opening and document management

Users must be able to:

- Open a PDF through a native file picker.
- Drag and drop a PDF into the application.
- Open more than one document and switch between them, preferably with tabs or a recent-document workspace.
- Close documents and receive a warning when there are unsaved changes.
- Handle password-protected PDFs if supported by the engine.
- Receive specific, comprehensible errors for malformed, corrupted, unsupported, or password-protected documents.
- Cancel a long-running open/import operation where the engine supports cancellation.
- Recover gracefully from a document that fails to load.

Use the standard File API as the baseline. Do not require the File System Access API to open or save PDFs.

Do not silently discard unsaved modifications when switching documents, closing a tab, reloading, or navigating away.

## 4.2 PDF viewing and navigation

Implement:

- Multi-page rendering.
- Continuous vertical scrolling on desktop.
- A mobile-friendly layout, such as a single-page or simplified continuous view.
- Page navigation by number.
- Page thumbnails and a collapsible thumbnail panel.
- Zoom in/out.
- Fit to width, fit to page, and actual-size zoom.
- Page rotation for viewing and actual page rotation when explicitly requested as a document edit.
- Text selection.
- Text search with result highlighting and next/previous navigation.
- Keyboard navigation and shortcuts.
- Loading, rendering, and error states.
- Responsive viewport handling, including resizing and orientation changes.

Use the PDF engine's renderer. Do not rasterize the entire document as the normal editing model. Virtualize or progressively render pages so a very large document does not create thousands of full-resolution canvases at once.

## 4.3 Annotations and page content additions

### Text boxes / free text

Support:

- Add a free-text annotation.
- Edit its content.
- Configure supported font family, size, color, alignment, and background/border appearance.
- Move and resize it.
- Support multiline text.
- Select, duplicate, and delete it where the engine supports those actions.

### Text markup

Support highlight, underline, and strikethrough. Prefer actual selected-text geometry over hand-drawn rectangles when available.

### Drawing and shapes

Support freehand drawing, rectangles, ellipses, lines, and arrows if available in the engine. Include configurable color and stroke width, selection, movement, resizing, and deletion.

### Images and stamps

Allow users to import PNG/JPEG images and place them on pages. Support position, size, rotation, opacity if supported, selection, and deletion. Validate image size and format and handle decode failures.

### Signatures

Provide visual signatures by allowing the user to draw a signature or import an image and place it on a page. Be explicit that an image-based visual signature is not a cryptographic PDF digital signature. Do not claim certificate-backed signing unless the feature actually performs cryptographic signing, validates certificates, and handles signature permissions correctly.

## 4.4 Editing existing text: explicit capability boundary

Adding a free-text annotation is not equivalent to editing an existing PDF text object.

Do not claim general-purpose editing of existing text unless the engine exposes a supported operation that correctly updates the original page content and the resulting PDF is verified.

Investigate whether the current EmbedPDF engine supports replacement/editing of existing page text. If not, do not fake it with a white rectangle and a replacement text overlay while labelling it as native text editing.

For the initial product, prioritize reliable text annotations, markup, forms, and document operations. If an approximate text-redaction-and-replacement workflow is considered, label it honestly as a visual reconstruction, make its limitations explicit, and never imply it preserves the original font metrics, layout, accessibility, searchability, or reading order.

Do not rasterize an entire page just to make a text edit appear to work. Any optional advanced text-editing feature must be an isolated, later milestone with its own tests and documented limits.

## 4.5 Forms

Support existing PDF AcroForms to the extent supported by the engine:

- Text fields.
- Checkboxes.
- Radio buttons.
- Dropdowns and supported choice fields.
- Form navigation and field focus.
- Saving filled field values.
- Resetting fields where supported.
- Handling read-only, required, and unsupported fields correctly.

Detect unsupported form field types and communicate the limitation. Verify that values survive export and reopening. Do not silently drop values or appearance streams.

## 4.6 Page management and multi-document operations

Create a page organizer that supports:

- Reorder pages through drag and drop.
- Rotate pages as a real document change.
- Delete pages.
- Duplicate pages.
- Extract selected pages to a new PDF.
- Insert pages from another locally selected PDF.
- Merge multiple PDFs.
- Split a PDF into separate documents or ranges.

Use the engine's native operations wherever possible. All operations must modify the PDF structure, not merely reorder the visible thumbnails. Verify page count, ordering, rotation, and rendering after export.

When importing from another document, handle document references and resource ownership correctly. Do not leave cross-document references dangling.

## 4.7 Secure redaction — security-critical feature

Implement genuine, irreversible PDF redaction. This is not a visual annotation feature.

**Never implement redaction by merely painting a black rectangle, adding an image overlay, or placing a covering shape above the original content.** The underlying information must be removed from the exported document.

The current EmbedPDF engine documentation describes a redaction workflow using redact annotations, `doc.redaction.apply(...)`, and `doc.download({ mode: 'rewrite' })`. Verify the exact API against the installed version before coding. Do not assume the API is unchanged across versions.

### Redaction workflow

1. Let users select text or draw rectangular redaction regions.
2. For text selections, use exact text geometry/quad points when the engine exposes them. Do not approximate multi-line or rotated text using a single broad rectangle when exact geometry is available.
3. Display clearly identifiable pending redaction marks.
4. Allow the user to move, resize, and remove pending marks before applying them.
5. Support multiple marks across multiple pages.
6. Provide an inspection/review mode listing every pending mark and its page.
7. Explain that applying redaction is irreversible in the resulting document.
8. Require explicit confirmation before applying.
9. Apply the marks through the engine's actual redaction API.
10. Save the redacted output using a full rewrite mode, not the default incremental mode.
11. Reopen the exported PDF and run verification checks before reporting success.

A pending mark is not yet a redaction. The UI must clearly communicate that the underlying information can still be read until the user applies the marks.

### Underlying content removal

Verify the engine's redaction implementation for the following content types:

- Text glyphs and text operators.
- Image pixels inside the marked area.
- Vector lines, shapes, and fills intersecting the marked area.
- Annotations and popups that overlap the marked region.
- Form fields and their values when they overlap the redacted region.
- Content drawn from shared resources or shared page objects.

Use the engine's documented actual redaction implementation. Do not build an incomplete second implementation unless a security review proves it correct.

Where the engine reports removed annotations or fields, expose a useful summary to the user. Preserve unrelated content and clearly report when overlapping items were also removed.

### Full rewrite after redaction

This requirement is mandatory.

The engine's documented incremental save mode appends changes while retaining the original bytes/revision. That is not acceptable for a shared redacted file because previous content may remain recoverable.

After applying redaction:

- Export with the engine's full rewrite mode, currently documented as `doc.download({ mode: 'rewrite' })`.
- Do not use incremental saving for the redacted output.
- Confirm that the rewrite creates a file containing the current document state without earlier revisions.
- Reopen the rewritten output.
- Test text extraction and rendering for the affected regions.
- Check that previously redacted content is not present in the new file's earlier incremental revisions, because the rewrite should not retain them.

Do not call a generic `save()` method and assume it is secure. Inspect the actual serialization mode selected.

### Metadata and document sanitization

Offer a separate, clearly described sanitization option where supported. Consider:

- Document information metadata such as author, title, subject, and keywords.
- XMP metadata.
- Embedded files and attachments.
- Document thumbnails.
- Hidden layers / optional content groups.
- JavaScript actions.
- Form values and appearance streams.
- Comments, annotations, and popups.
- Bookmarks and document outlines.
- Hidden/OCR text layers.
- Previous document revisions.

Do not claim all these are removed unless each one is actually inspected and removed. Explain the scope before sanitization. Avoid silently deleting unrelated information or functionality.

### Redaction verification and adversarial tests

Create test fixtures with synthetic data only. Include searchable text, multiple text lines, rotated text, images with embedded text, overlapping vector objects, annotations, form fields, hidden text, and content referenced through shared resources.

At minimum verify:

1. The exported PDF reopens successfully.
2. The redacted text is no longer returned by text extraction or search.
3. The redacted image pixels are no longer visually present in the rendered output.
4. The redacted vector content is no longer rendered.
5. Overlapping annotations/form widgets are handled according to the engine's documented behavior.
6. Unaffected content and pages remain intact.
7. The output was saved using full rewrite mode.
8. No earlier revision containing the redacted data remains in the output.
9. When practical, inspect the output with an independent PDF utility in the test environment. Do not rely solely on the same engine that applied redaction.

Applying redaction must not offer a fake undo. The engine documents that applying redaction permanently removes content and ends undo for earlier changes. Reflect this in the interface: warn the user and recommend saving a separate redacted copy. Keep the original source bytes untouched in memory until the user closes the source document, unless memory pressure requires release after explicit confirmation.

If a page fails or the engine rejects the operation, do not report success and do not export an unredacted document under a filename that implies redaction succeeded. Treat apply as an all-or-nothing operation if that is the engine's documented behavior.

If the PDF is digitally signed or protected, explain that a rewrite may invalidate signatures or be prohibited. Do not silently rewrite and imply the original signature remains valid.

**Acceptance rule:** The app may advertise secure redaction only after automated tests demonstrate that text and image content are genuinely removed and the output uses full rewrite serialization. If those guarantees cannot be established for a supported input, disable secure redaction for that case and explain why.

## 4.8 Undo and redo

Use the PDF engine's native change tracking and operation IDs where available.

Support undo/redo for reversible user actions such as annotation creation, modification, and deletion, and supported page/form operations.

Requirements:

- Keep undo/redo state synchronized with the actual PDF document.
- Disable commands when unavailable.
- Group logically related actions into transactions if supported.
- Do not implement an unrelated UI-only undo stack that can desynchronize from the document.
- Treat redaction as irreversible after application. Do not offer a misleading undo.
- Document any operation that clears or limits undo history.

## 4.9 Saving and export

Saving is a core feature, not an afterthought.

Implement:

- Export/download of the modified PDF.
- Sensible default output filenames.
- A visible unsaved-changes indicator.
- A saving/progress state where possible.
- Error handling for failures and cancelled operations.
- A robust browser download path using `Blob`, object URLs, and an anchor fallback.
- Correct release of object URLs after the download has been initiated and the browser has had time to consume them.
- Reopen-after-export tests.

Use incremental saving for ordinary edits only if appropriate for the engine and document state. Use full rewrite when required for redaction or removal of sensitive material. Understand the effects of saving signed PDFs: incremental mode may preserve existing signed bytes, while rewrite can invalidate existing signatures. Never choose a serialization mode blindly.

Do not require the File System Access API. It may be used as progressive enhancement for browsers that support it, but a normal download must always be available.

Do not claim the source file on disk has been overwritten when the application only downloaded a new copy.

---

# 5. User interface and interaction design

Build a focused desktop document workspace that adapts cleanly to phones and tablets.

## 5.1 General visual direction

- Minimal, modern, professional UI.
- Strong visual hierarchy and restrained use of color.
- Toolbars that are compact but discoverable.
- Clear active-tool states.
- High-quality spacing, typography, and alignment.
- Light and dark themes if they can be implemented without delaying core editing correctness.
- Avoid unnecessary animations, gradients, glass effects, and decorative elements that reduce clarity or performance.

## 5.2 Desktop layout

A reasonable starting layout:

- Top application bar: document tabs/name, save/export state, undo/redo, settings.
- Left panel: page thumbnails, document outline, or page organizer.
- Center: PDF canvas/stage with page rendering and editing overlays.
- Contextual toolbar: tools and style controls for the active operation.
- Optional right panel: annotation properties, forms, search results, or document information.

Allow panels to collapse and ensure the document stage receives most of the available space.

## 5.3 Mobile layout

Do not simply shrink the desktop layout.

- Use compact top controls.
- Use a bottom toolbar or bottom sheet for editing tools where appropriate.
- Ensure touch targets are comfortably sized.
- Support pinch-to-zoom only if it can be implemented without conflicting with document scrolling and selection.
- Keep page navigation and save/export accessible.
- Avoid hover-only interactions.
- Ensure keyboard and focus behavior remains usable on tablets with external keyboards.

## 5.4 Interaction quality

- Every visible button must perform a real action or be clearly disabled with an explanation.
- Provide confirmation for destructive actions.
- Use contextual tool settings instead of showing every option at once.
- Display useful empty, loading, error, and success states.
- Support keyboard shortcuts and publish a shortcut reference.
- Preserve focus sensibly when dialogs and panels open or close.
- Do not use browser alerts for routine app notifications.

---

# 6. Architecture and code organization

Keep the codebase modular and avoid coupling UI components directly to low-level PDF API calls.

Suggested structure (adapt where the repository or current library APIs justify it):

```text
src/
  app/
    App.tsx
    routes.tsx
    providers/
    layout/
  components/
    ui/
    dialogs/
    toolbar/
  features/
    documents/
      document-store.ts
      document-tabs.tsx
      file-open.ts
      save-export.ts
    viewer/
      pdf-stage.tsx
      page-layer.tsx
      thumbnails.tsx
      navigation.tsx
      zoom.ts
    annotations/
      tools/
      properties/
      annotation-state.ts
    forms/
    page-organizer/
    redaction/
      redaction-workflow.ts
      redaction-verification.ts
    search/
    settings/
  pdf/
    engine/
      create-engine.ts
      pdf-engine-adapter.ts
      embedpdf-adapter.ts
      types.ts
      errors.ts
    workers/
    serialization/
  hooks/
  styles/
  utils/
  test/

public/
  (static assets only; do not copy licensed WASM files here without checking their distribution instructions)

docs/
  architecture-decisions.md
  compatibility.md
  performance.md
  pdf-feature-support.md
  testing.md
```

This is a guide, not a requirement to create empty folders. Only add modules that have real responsibilities.

## 6.1 PDF adapter boundary

Create a small application-owned `PdfEngineAdapter` (or equivalent) with typed operations for:

- Engine initialization and lifecycle.
- Opening/closing documents.
- Page listing and rendering.
- Text search and selection geometry.
- Annotation CRUD.
- Form operations.
- Page operations.
- Multi-document import/merge/split.
- Change tracking and undo/redo.
- Save/export with explicit serialization mode.
- Redaction mark/apply/rewrite/verification hooks.
- Capability and permission checks.

The adapter must not pretend every engine supports every feature. Expose a capability model and typed unsupported-operation errors. Keep engine-specific references inside the PDF layer as much as possible.

## 6.2 Document lifecycle and memory ownership

Define explicit document lifecycle states: loading, ready, dirty, saving, error, and closed (or an equivalent clear model).

- Keep a clear reference to the original bytes and the engine document.
- Release page render resources when pages leave the active viewport.
- Close engine documents and workers when no longer needed.
- Revoke object URLs.
- Avoid retaining large `ArrayBuffer` copies unnecessarily.
- Handle cancellation and race conditions when switching documents quickly.
- Ensure a failed save does not clear the dirty state.

## 6.3 State management

Separate:

- Durable document state (actual PDF operations).
- Transient UI state (active tool, selected panel, zoom, dialogs).
- Derived state (current page, dirty status, available commands).

The PDF engine remains authoritative for PDF content. Do not maintain a second complete page/annotation model that can drift from it.

---

# 7. Performance requirements

Treat performance as a product requirement and measure it continuously.

## 7.1 Main-thread responsiveness

- Keep PDF parsing, rendering, search, and expensive operations in the PDF engine's worker where the engine supports it.
- Do not run large synchronous loops on the main thread.
- Avoid unnecessary React rerenders when a page renders or a pointer moves.
- Use stable callbacks and memoization only where profiling justifies them.
- Avoid giant global contexts that rerender the entire application for every document event.

## 7.2 Rendering strategy

- Render visible pages first.
- Render nearby pages opportunistically.
- Virtualize large documents.
- Use a sensible device-pixel-ratio cap to avoid pathological canvas allocations on high-DPI devices.
- Cache rendered pages using a bounded cache with explicit eviction.
- Cancel obsolete render tasks when zoom or viewport changes.
- Debounce expensive zoom/layout work without making the interface feel delayed.
- Prefer low-resolution preview followed by sharper rendering if supported and useful.

## 7.3 Memory and large documents

- Avoid rendering every page at full resolution.
- Release canvases, image bitmaps, byte buffers, and worker resources when no longer needed.
- Handle documents with hundreds of pages without building an unbounded DOM/canvas tree.
- Do not assume that a document that works on a desktop will fit in a mobile browser's memory budget.
- Provide clear errors for browser memory exhaustion where detection is possible.

## 7.4 Bundle and startup size

- Analyze the production bundle.
- Lazy-load editing panels and uncommon features where possible.
- Load the PDF engine only when needed, but avoid excessive delays after the user selects a file.
- Ensure worker and WASM assets are emitted and served correctly in production.
- Avoid bundling development-only tools into production.
- Document the compressed initial JavaScript and WASM sizes.

## 7.5 Benchmarking

Create repeatable benchmarks using synthetic PDFs of different sizes and complexity. Track:

- First usable UI render.
- Time from file selection to first visible page.
- Time to render subsequent visible pages.
- Search latency on representative documents.
- Annotation interaction responsiveness.
- Export duration and peak memory where observable.
- Scroll responsiveness while rendering.

Report device/browser conditions and use medians over repeated runs. Do not invent benchmark numbers or optimize against a single unusually powerful development machine.

---

# 8. Browser compatibility and progressive enhancement

The application should work on current stable releases of the major browser engines:

- Chromium-based browsers: Chrome, Edge, and other current Chromium browsers.
- Firefox.
- Safari on macOS.
- Safari on iOS/iPadOS.
- Chrome on Android.

Aim for the current stable and recent major versions where practical. Define the actual supported version floor in `docs/compatibility.md` after testing. Do not promise support for obsolete browsers that cannot run the required WebAssembly or JavaScript features.

## 8.1 Baseline requirements

The baseline application must use broadly supported capabilities:

- File input and drag/drop where available.
- `ArrayBuffer` / typed arrays.
- Web Workers.
- WebAssembly baseline features supported by the target browsers.
- Canvas rendering.
- Blob downloads and object URLs.
- Pointer events with appropriate touch/mouse handling.

Do not require any of the following for basic opening/editing/export:

- File System Access API.
- `SharedArrayBuffer` or cross-origin isolation.
- WebGPU.
- OffscreenCanvas, unless a tested fallback exists.
- Experimental CSS or JavaScript features.
- Browser-specific APIs with no fallback.

## 8.2 Progressive enhancements

Use modern browser capabilities only behind feature detection and a tested fallback. Candidates include:

- File System Access API for a more native open/save workflow.
- OffscreenCanvas where it improves rendering and is supported.
- WebGPU for an operation only if benchmarks prove it is valuable and a CPU fallback exists.
- Clipboard APIs for copying text or images.
- Installable PWA/service worker support for caching static app assets.

Never cache user PDF bytes in a service worker or persist document contents without an explicit user-facing decision. Do not let optional enhancements block the normal download flow.

## 8.3 Compatibility testing

Test actual workflows, not just whether the homepage loads. At minimum test:

- Open, render, annotate, save, and reopen.
- Search and select text.
- Forms.
- Page manipulation.
- Password prompt/error path if supported.
- Redaction and rewrite export.
- Large document scrolling and memory behavior.
- Touch interactions on mobile.
- File download behavior.

Use automated browser tests for supported desktop browsers and a documented manual checklist for real iOS/iPadOS and Android devices. Do not claim real-device coverage based only on desktop emulation.

---

# 9. Reliability, security, and privacy

## 9.1 Privacy

- Keep PDF content local.
- Do not send document bytes, extracted text, filenames, metadata, or thumbnails to analytics or error-reporting services.
- Do not add analytics by default.
- Do not log extracted text or sensitive document metadata.
- Clearly disclose if any optional operation ever leaves the device. The default application must not have such an operation.

## 9.2 Security

- Treat uploaded/selected PDFs as untrusted input.
- Use the engine's parser and avoid custom parsing of untrusted PDF structures unless strictly necessary.
- Keep dependencies current and inspect advisories.
- Prevent untrusted document strings from being interpreted as HTML.
- Sanitize filenames before using them in UI or downloads.
- Apply sensible limits and error handling to very large files.
- Avoid `eval` and unsafe dynamic code execution.
- Configure a restrictive Content Security Policy compatible with the chosen worker/WASM setup. Document any necessary `worker-src`, `script-src`, `connect-src`, or WASM allowances rather than disabling CSP broadly.
- Self-host WASM and worker assets where supported and appropriate.

## 9.3 Data integrity

- Preserve the original file bytes until the user chooses to close the document or a documented memory policy requires otherwise.
- Never mutate the source file in place unless a supported browser API explicitly does so after user permission.
- Do not clear the dirty state until export succeeds.
- Do not report a successful export until a valid blob/byte result has been produced.
- For high-risk operations such as redaction, verify the exported result before displaying success.

## 9.4 Error handling

Use typed errors and user-readable messages for:

- Invalid/corrupted document.
- Password required / incorrect password.
- Unsupported encryption or feature.
- Permission denied by the PDF.
- Worker/WASM initialization failure.
- Out-of-memory or file-size limitations.
- Save/download failure.
- Cancelled operations.
- Redaction application or verification failure.

Preserve diagnostic details for developers without exposing sensitive PDF content to logs.

---

# 10. Accessibility and interaction standards

- Use semantic HTML controls.
- Label icon-only buttons accessibly.
- Provide visible focus indicators.
- Ensure keyboard access to core operations.
- Do not communicate status only through color.
- Support reduced-motion preferences.
- Respect sensible contrast ratios.
- Ensure dialogs trap and restore focus appropriately.
- Use appropriately sized touch targets.
- Make loading and error messages available to assistive technology.
- Do not make hover a prerequisite for discovering or using functionality.

PDF canvas content itself may have accessibility limitations inherited from the PDF renderer. Document those limitations and keep application controls accessible independently.

---

# 11. Testing strategy and acceptance criteria

Testing is part of implementation, not a final optional step.

## 11.1 Test layers

### Unit tests

Test:

- Coordinate transforms between PDF page coordinates and viewport coordinates.
- Zoom and page layout calculations.
- File validation and filename handling.
- Document lifecycle transitions.
- Dirty/saved state.
- Capability checks and typed errors.
- Save-mode selection rules.
- Redaction workflow state transitions.

### PDF integration tests

Use synthetic fixture PDFs to test:

- Open and render.
- Text extraction and search.
- Annotation create/update/delete.
- Form fill and export.
- Page reorder/rotate/delete/duplicate.
- Merge/split/insert/extract.
- Undo/redo.
- Normal incremental save and rewrite save.
- Password behavior where supported.
- Redaction mark/apply/rewrite/verification.

### Browser end-to-end tests

Automate the principal user journeys:

1. Start with the empty app.
2. Open a local fixture PDF.
3. Navigate and search.
4. Add and edit an annotation.
5. Fill a form.
6. Reorder or rotate a page.
7. Export the document.
8. Reopen the exported bytes and assert the changes remain.
9. Apply a redaction, save a rewritten output, and verify removal.
10. Verify the app remains usable after a failed or cancelled operation.

Use the browser automation tool supported by the selected Vite+ testing setup. Do not create brittle tests tied only to incidental CSS class names.

## 11.2 Test fixtures

Create small, deterministic, synthetic PDF fixtures covering:

- A simple text document.
- Multi-page content.
- Images and vector graphics.
- Rotated and multi-line text.
- AcroForms.
- Annotations.
- A large document with many pages.
- A password-protected PDF if supported.
- Digitally signed PDF behavior if the engine can inspect it.
- Redaction adversarial cases.

Do not commit copyrighted, private, or confidential documents as fixtures. Include instructions or scripts to regenerate fixtures where possible.

## 11.3 Definition of done

The project is not complete until:

- A clean install succeeds using the documented Bun/Vite+ process.
- Development server starts.
- Type checks and lint/format checks pass.
- Unit and integration tests pass.
- Production build succeeds.
- Worker/WASM assets load from the production build and configured deployment path.
- The user can open a local PDF, view it, edit it, export it, and reopen the export successfully.
- The implemented features modify actual PDF data, not just UI state.
- Desktop and mobile layouts are usable.
- Mainstream browser workflows have been tested or clearly documented as untested.
- Known unsupported features are listed honestly.
- No critical console errors or unhandled promise rejections remain in tested workflows.
- Redaction is not advertised unless its full rewrite and content-removal acceptance tests pass.

---

# 12. Step-by-step implementation roadmap

Execute these phases in order. Keep the app runnable at every phase. Do not skip a phase's exit criteria to move on to UI polish.

## Phase 0 — Inspect, research, decide

1. Inspect the repository and preserve existing work.
2. Read current Vite+ setup, configuration, CI, and package-manager documentation.
3. Read the current EmbedPDF engine, React viewer/headless, saving, changes/undo, forms, page, and redaction documentation.
4. Check package versions, peer dependencies, release activity, known issues, worker/WASM distribution requirements, and licenses.
5. Decide whether to use the configurable viewer or headless integration.
6. Create an architecture decision record with evidence and limitations.

**Exit criteria:** documented choices, no unresolved license blocker, and a clear proof-of-concept checklist.

## Phase 1 — Scaffold and toolchain

1. Create or adapt the React + TypeScript app using Vite+ and Bun.
2. Configure strict TypeScript.
3. Configure formatting, linting, tests, and build through Vite+.
4. Add a minimal responsive application shell.
5. Add CI commands if the repository has CI or it is practical to introduce it.
6. Pin toolchain/package-manager versions and commit the lockfile.
7. Confirm a clean install, dev server, checks, tests, and production build.

**Exit criteria:** clean, repeatable toolchain and a working production build before PDF integration.

## Phase 2 — PDF engine proof of concept

1. Add the selected EmbedPDF packages from the current official docs.
2. Configure worker and WASM asset resolution for development and production.
3. Open a locally selected PDF.
4. Render a page and list pages/dimensions.
5. Add a small search/text-selection test.
6. Create one annotation and export it.
7. Reopen the exported document.
8. Verify that the worker remains responsive during a heavier operation.
9. Record any limitations and adjust the adapter boundary.

**Exit criteria:** successful open-render-edit-export-reopen round trip on a real fixture PDF in the development build and production preview.

## Phase 3 — Application shell and viewing experience

1. Implement document tabs/workspace and file open/drop flows.
2. Implement loading, error, empty, and dirty states.
3. Implement PDF stage, page navigation, thumbnails, zoom, and fit modes.
4. Implement text selection and search.
5. Add virtualization/progressive rendering.
6. Validate resizing and mobile layout.

**Exit criteria:** a multi-page document can be viewed and navigated smoothly without rendering every page at full resolution.

## Phase 4 — Editing tools

1. Add free-text annotations.
2. Add highlight, underline, and strikethrough.
3. Add drawing and shapes.
4. Add image/stamp placement.
5. Add visual signature workflow.
6. Add selection and contextual properties.
7. Add keyboard shortcuts and accessible controls.
8. Verify every operation modifies the PDF and survives export/reopen.

**Exit criteria:** primary annotation tools are functional, not merely visual UI controls.

## Phase 5 — Forms and page organization

1. Implement supported AcroForm interactions.
2. Implement page organizer and drag/drop reorder.
3. Implement page rotation, delete, duplicate, extract, insert, merge, and split as supported.
4. Handle importing pages across documents.
5. Test document structure and output rendering after each operation.

**Exit criteria:** forms and implemented page operations survive export/reopen with valid page structure.

## Phase 6 — Save/export and document lifecycle

1. Implement explicit dirty-state tracking.
2. Implement save/export commands and reliable browser downloads.
3. Select incremental or rewrite mode based on the operation and document state.
4. Add save progress and failure recovery.
5. Implement close/switch/reload warnings.
6. Release document resources correctly.
7. Test password-protected and signed-document behavior where supported.

**Exit criteria:** no silent loss of changes and no false success messages.

## Phase 7 — Secure redaction

1. Implement pending text-based and rectangle-based redaction marks.
2. Implement review mode and confirmation.
3. Call the engine's actual redaction-apply operation.
4. Surface the engine's result, including removed overlapping annotations where available.
5. Export with full rewrite mode.
6. Reopen the redacted output.
7. Run text extraction, rendering, revision, and adversarial fixture checks.
8. Add signed/protected-document warnings and failure handling.
9. Document precisely what the engine removes and what optional sanitization does not cover.

**Exit criteria:** independent tests confirm that affected content is removed and old revisions are not retained. If the criteria fail, keep secure redaction disabled and explain the blocker.

## Phase 8 — Performance and compatibility hardening

1. Profile large-document viewing and common editing operations.
2. Optimize page virtualization, render cache, memory lifecycle, and rerenders.
3. Measure initial bundle and WASM size; lazy-load appropriate modules.
4. Test desktop Chromium, Firefox, and Safari.
5. Test iOS/iPadOS Safari and Android Chrome on real devices where possible.
6. Add feature detection/fallbacks for optional browser APIs.
7. Verify static-host deployment paths and CSP.
8. Document the tested browser matrix.

**Exit criteria:** no critical compatibility or performance defects in the defined supported matrix.

## Phase 9 — Final UX, documentation, and release readiness

1. Refine responsive layout and editing interactions.
2. Complete accessibility checks.
3. Review all UI labels and error messages.
4. Remove dead code, unused dependencies, debug logging, and placeholder controls.
5. Run clean install, full tests, check, production build, and end-to-end workflows.
6. Write user-facing README and developer documentation.
7. Document feature support, browser matrix, performance results, and known limitations.
8. Confirm the application can be deployed as static files.

**Exit criteria:** the Definition of Done in Section 11.3 is satisfied.

---

# 13. Required project documentation and final report

Create and maintain:

- `README.md`: installation, development, build, testing, and deployment.
- `docs/architecture-decisions.md`: library/tool choices, version and license decisions, architecture, trade-offs.
- `docs/pdf-feature-support.md`: each feature and whether it is supported, partially supported, or unsupported.
- `docs/compatibility.md`: tested browsers/devices and known limitations.
- `docs/performance.md`: benchmark methodology, results, and optimization decisions.
- `docs/testing.md`: fixture generation and test procedures.
- `docs/security-and-privacy.md`: local processing model, data lifecycle, CSP, redaction guarantees, and limitations.

At completion, provide a concise engineering report containing:

1. What was implemented.
2. The final architecture and why it was chosen.
3. The exact important dependency/tool versions.
4. Commands to install, run, test, and build.
5. Tests executed and their results.
6. Browser/device validation actually performed.
7. Performance measurements actually collected.
8. Remaining limitations and known defects.
9. Any feature intentionally disabled because it could not be implemented reliably.

Do not claim a test, browser, device, performance benchmark, or feature was verified unless you actually ran the corresponding check.

---

# 14. Strict agent execution rules

- Begin by inspecting the repository; do not overwrite existing work.
- Research current official documentation before relying on APIs or package names.
- Use stable releases and pin versions where practical.
- Prefer official package integrations over abandoned wrappers or unmaintained forks.
- Verify dependency licenses and distribution requirements.
- Keep a single authoritative PDF document model.
- Build the smallest working end-to-end slice first.
- Implement functionality before polishing nonessential UI.
- Keep the app runnable after each milestone.
- Run the relevant checks after each meaningful implementation batch.
- Never weaken tests merely to make the suite pass.
- Never hide unsupported functionality behind a working-looking button.
- Never claim native text editing if the implementation only overlays text.
- Never claim secure redaction if content remains recoverable or the output is not rewritten.
- Never add Rust/WASM without a benchmark-backed reason.
- Never make modern browser APIs mandatory when a reliable fallback is possible.
- Do not add a backend, cloud upload, authentication, or analytics unless a requirement changes explicitly.
- Do not stop after creating the plan. Continue through implementation and verification.
- If a requested feature is blocked by the engine, finish all independent work and report the exact blocker with a safe fallback.

**Start now:** inspect the repository and current documentation, write the short architecture decision record, then proceed through the roadmap. The target is a working and verifiable PDF editor, not a demonstration of technologies.

---
