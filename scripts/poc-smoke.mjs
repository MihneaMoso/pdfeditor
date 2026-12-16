/**
 * Phase 2 proof of concept: open, render, search, annotate, fill a form,
 * reorder/rotate/duplicate/delete/insert pages, mark and apply redaction,
 * rewrite-save, reopen, undo — driven through the application's engine
 * adapter, in Node, on the WebAssembly runtime the browser uses.
 *
 * Run with `vpx scripts/poc-smoke.mjs`.
 */

import { performance } from "node:perf_hooks";

const { openDocument } = await import("../src/pdf/engine/pdf-engine-adapter.ts");
const { readFixture, FIXTURE_PASSWORD } = await import("../test/helpers/fixture-files.ts");

const results = [];
let failures = 0;

async function step(name, fn) {
  const started = performance.now();
  try {
    const value = await fn();
    const ms = Math.round(performance.now() - started);
    results.push({ name, ok: true, ms });
    console.log(`  ok   ${name} (${ms}ms) ${typeof value === "string" ? value : ""}`);
    return value;
  } catch (error) {
    failures++;
    results.push({ name, ok: false });
    console.log(`  FAIL ${name}: ${error?.message ?? error}`);
    return undefined;
  }
}

/** Open a fixture as a document through the adapter. */
async function open(name) {
  return openDocument(
    { fileName: `${name}.pdf`, bytes: await readFixture(name) },
    { forceWasm: true },
  );
}

console.log("--- EmbedPDF proof of concept (WASM runtime) ---\n");

const simple = await step("engine init + open", () => open("simple"));
if (simple === undefined) process.exit(1);
console.log(`  opened ${simple.fileName} as ${simple.id}`);

const simplePages = await simple.listPages();
const firstPage = simplePages[0];

await step("list pages + dimensions", () => {
  if (simplePages.length !== 1) throw new Error(`expected 1 page, got ${simplePages.length}`);
  return `${firstPage.size.width}x${firstPage.size.height} @${firstPage.rotation}`;
});

await step("render page 1", async () => {
  const image = await simple
    .page(firstPage.ref)
    .render.image({ viewport: { kind: "width", width: 600 } });
  const blob = await image.blob();
  return `${image.width}x${image.height} ${blob.size} bytes, ${blob.type}`;
});

await step("read page text", async () => {
  const { text } = await simple.page(firstPage.ref).text.get();
  if (!/Jane Doe/.test(text)) throw new Error("expected text not found");
  return `${text.length} chars`;
});

await step("search text", async () => {
  const { matches } = await simple.search({ text: "Jane Doe" });
  if (matches.length < 1) throw new Error("no matches");
  return `${matches.length} match, ${matches[0].segments.length} segment(s)`;
});

await step("text-selection geometry", async () => {
  const layout = await simple.page(firstPage.ref).text.layout();
  const word = layout.wordAt({ x: 80, y: 95 });
  if (word === null) throw new Error("no word at point");
  const segments = layout.segments(word);
  if (segments.length === 0) throw new Error("no segments");
  return `charCount=${layout.charCount} wordSegments=${segments.length}`;
});

await step("create + update annotation", async () => {
  const { annotation } = await simple.page(firstPage.ref).annotations.create({
    subtype: "highlight",
    quadPoints: [
      {
        upperLeft: { x: 72, y: 66 },
        upperRight: { x: 240, y: 66 },
        lowerLeft: { x: 72, y: 99 },
        lowerRight: { x: 240, y: 99 },
      },
    ],
    color: "#ffd700",
  });
  await simple.page(firstPage.ref).annotations.update(annotation.ref, { contents: "poc" });
  const after = await simple.page(firstPage.ref).annotations.list();
  return `annotations=${after.annotations.length}`;
});

const formDoc = await step("open form fixture + fill field", async () => {
  const opened = await open("form");
  const { fields } = await opened.engineDocument.forms.list();
  if (fields.length === 0) throw new Error("no fields found");
  const text = fields.find((field) => field.kind === "text");
  await opened.setFormValue(text.ref, { value: "Ada Lovelace" });
  const checkbox = fields.find((field) => field.kind === "checkbox");
  if (checkbox !== undefined) await opened.setFormValue(checkbox.ref, { checked: true });
  const choice = fields.find((field) => field.kind === "combobox");
  if (choice !== undefined) await opened.setFormValue(choice.ref, { value: "NL" });
  return opened;
});

if (formDoc === undefined) process.exit(1);
console.log(`  opened ${formDoc.fileName} as ${formDoc.id}`);

const pagesDoc = await step("open multipage fixture", () => open("multipage"));

await step("page reorder / rotate / duplicate / insert / delete", async () => {
  const before = await pagesDoc.listPages();
  const moved = await pagesDoc.reorderPages([before[5].ref], "start");
  if (moved.layout.pages[0].index !== 0)
    throw new Error("reorder did not move the page to the front");
  if (JSON.stringify(moved.layout.pages[0].ref) !== JSON.stringify(before[5].ref))
    throw new Error("reorder moved the wrong page");
  await pagesDoc.rotatePages([before[5].ref], 90);
  const rotated = await pagesDoc.engineDocument.pages.list();
  if (rotated.pages[0].rotation !== 90) throw new Error("rotate did not apply");
  const duplicated = await pagesDoc.copyPages([before[5].ref], "end");
  if (duplicated.insertedPages.length !== 1) throw new Error("duplicate failed");
  const blank = await pagesDoc.insertBlankPage(
    { size: { width: 612, height: 792 }, count: 1 },
    "end",
  );
  if (blank.insertedPages.length !== 1) throw new Error("insertBlank failed");
  const target = (await pagesDoc.listPages())[rotated.pages.length + 1];
  await pagesDoc.deletePages([target.ref]);
  const final = await pagesDoc.listPages();
  if (final.length !== 7) throw new Error(`expected 7 pages, got ${final.length}`);
  return `pages=${final.length}`;
});

const redactionDoc = await step("open redaction fixture", () => open("redaction-adversarial"));

await step("mark + apply redaction (text, image, vector)", async () => {
  const page = (await redactionDoc.listPages())[0];
  const { matches } = await redactionDoc.search({ text: "CLASSIFIED" });
  if (matches.length < 2) throw new Error(`expected 2 CLASSIFIED matches, got ${matches.length}`);
  for (const match of matches) {
    await redactionDoc.page(match.page).annotations.create({
      subtype: "redact",
      quadPoints: match.segments.map((segment) => segment.quad),
      interiorColor: "#000000",
      overlayText: "REDACTED",
    });
  }
  const before = await redactionDoc.page(page.ref).text.get();
  if (!/CLASSIFIED/.test(before.text)) throw new Error("fixture text missing before apply");
  const applied = await redactionDoc.applyRedaction({ pages: [page.ref] });
  const after = await redactionDoc.page(page.ref).text.get();
  if (/CLASSIFIED/.test(after.text)) throw new Error("redacted text still present after apply");
  if (!/sunday market prices/.test(after.text)) throw new Error("unrelated text was lost");
  return `applied=${applied.results.filter((r) => r.status === "applied").length} removedAnnots=${applied.removedAnnotationCount}`;
});

await step("rewrite-save + reopen verification", async () => {
  const bytes = await redactionDoc.download({ mode: "rewrite" });
  if (bytes.byteLength === 0) throw new Error("empty rewrite output");
  const reopened = await openDocument({ fileName: "rewrite.pdf", bytes }, { forceWasm: true });
  const pages = await reopened.listPages();
  const text = await reopened.page(pages[0].ref).text.get();
  if (/CLASSIFIED/.test(text.text)) throw new Error("redacted text present in rewritten file");
  if (!/sunday market prices/.test(text.text))
    throw new Error("unrelated text lost in rewritten file");
  const forms = await reopened.engineDocument.forms.list();
  const account = forms.fields.find((f) => f.name === "account_number");
  if (account !== undefined && String(account.value ?? "").includes("OVERLAP")) {
    throw new Error("overlapping form field value survived");
  }
  await reopened.close();
  return `${bytes.byteLength} bytes, pages=${pages.length}`;
});

await step("incremental save of edited document", async () => {
  const bytes = await simple.download({ mode: "incremental" });
  return `${bytes.byteLength} bytes`;
});

await step("reopen export and verify changes", async () => {
  const bytes = await simple.download({ mode: "incremental" });
  const reopened = await openDocument(
    { fileName: "simple-export.pdf", bytes },
    { forceWasm: true },
  );
  const pages = await reopened.listPages();
  const annots = await reopened.page(pages[0].ref).annotations.list();
  if (annots.annotations.length < 1) throw new Error("annotation missing after reopen");
  await reopened.close();
  return `pages=${pages.length} annots=${annots.annotations.length}`;
});

await step("undo + redo a fresh annotation", async () => {
  const scratch = await open("simple");
  const scratchPage = (await scratch.listPages())[0];
  const { annotation } = await scratch.page(scratchPage.ref).annotations.create({
    subtype: "square",
    box: { x: 400, y: 300, width: 80, height: 40 },
    color: "#123456",
  });
  const before = await scratch.page(scratchPage.ref).annotations.list();
  if (before.annotations.length !== 1) {
    throw new Error(`expected 1 annotation, got ${before.annotations.length}`);
  }
  const undone = await scratch.undo();
  const afterUndo = await scratch.page(scratchPage.ref).annotations.list();
  if (afterUndo.annotations.length !== 0) throw new Error("undo did not remove the annotation");
  if (undone?.undoable !== true) throw new Error("undo reported a non-undoable change");
  const redone = await scratch.redo();
  const afterRedo = await scratch.page(scratchPage.ref).annotations.list();
  if (afterRedo.annotations.length !== 1) throw new Error("redo did not restore the annotation");
  await scratch.close();
  return "round trip";
});

await step("password-protected document", async () => {
  const opened = await openDocument(
    { fileName: "password.pdf", bytes: await readFixture("password"), password: FIXTURE_PASSWORD },
    { forceWasm: true },
  );
  const state = opened.passwordState();
  if (state?.state !== "none") throw new Error(`unexpected state ${JSON.stringify(state)}`);
  const pages = await opened.listPages();
  return `unlocked, pages=${pages.length}`;
});

await step("wrong password is reported, not silently ignored", async () => {
  const opened = await openDocument(
    { fileName: "password.pdf", bytes: await readFixture("password"), password: "wrong" },
    { forceWasm: true },
  );
  const state = opened.passwordState();
  if (state?.state !== "required" || state?.incorrect !== true) {
    throw new Error(`expected incorrect-password state, got ${JSON.stringify(state)}`);
  }
  try {
    await opened.listPages();
    throw new Error("a locked document must refuse page reads");
  } catch (error) {
    if (error.code !== "password-required") throw error;
  }
  return "rejected as expected";
});

await step("close documents", async () => {
  await simple.close();
  await formDoc.close();
  await pagesDoc.close();
  await redactionDoc.close();
  return "closed";
});

console.log(
  `\n${results.length - failures}/${results.length} proof-of-concept steps passed` +
    (failures > 0 ? ` — ${failures} FAILED` : ""),
);
process.exit(failures > 0 ? 1 : 0);
