<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->

---

# Project rules for agents

These are product rules of this repository, not tooling advice. They exist
because getting them wrong has already cost the user a lot of time. Read them
before touching the UI.

## Editing existing PDF text happens in place — never as a box over the text

**Rule:** when the user edits a line of existing text, the text they see and
type into must be the document's own line, in its own font, type size and ink
colour, at its own position. Nothing may be drawn over or around that text: no
textarea backdrop, no border, no outline, no shadow, no padding, no highlight,
no toolbar, no dialog, no confirm button. The only thing the user sees besides
the text is the caret, and the caret keeps the text's own colour.

**How the code achieves this** (`src/features/text-edit/`, the session's
`beginLineEdit` / `commitLineEdit`, `TextLineEditor` in
`src/features/viewer/pdf-stage.tsx`, `.text-edit` in `src/styles/app.css`):

1. Clicking a line measures it — the font family is identified by drawing the
   line in every font the document can name, the ink colour is sampled from a
   larger render — and then **removes the original glyphs from the page** with
   a redaction. From that moment the page draws exactly the line the edit will
   write back.
2. The editor is a borderless, background-free `textarea` positioned over the
   line's measured glyph origin (`dxRatio` / `dyTopRatio`), with the resolved
   font's own ascent/descent as its line-height (`fontBoxMetrics`), at the
   line's exact type size and sampled colour. Typing redraws the line.
3. Enter, Escape, clicking away, saving, closing the session or unmounting the
   workspace all write the line back as real page content (redact + flatten),
   so what was typed becomes extractable, searchable PDF text.

**Do not:** reintroduce a white masking rectangle, a styled input box, a popover
or an overlay "editor panel" for line editing. If a browser cannot place a
caret in the real glyphs, the answer is to draw the line's own text at the
line's own geometry — not to draw furniture around it.

The e2e journey "edit existing text in place" asserts all of this: computed
background/border/shadow/padding/outline of the editor are all empty, the
caret colour equals the sampled ink, and the editor's box matches the line's
highlighted geometry within 1.5px. Keep those assertions.

## Other standing rules

- Local-first: no backend, no upload. Saves go to the in-app library
  (default), over the original file when a writable handle exists, or to a
  download — always named, never silent.
- Never claim an edit worked before the exported bytes were reopened and
  verified.
- Keep the engine authoritative: `@embedpdf/engine` 3.6.0 cannot rewrite text
  objects in place, so a line edit is a real redact + flatten write, which is
  why it cannot be undone.
