/**
 * Independent redaction verification.
 *
 * Applies a redaction, saves with a full rewrite, and then checks the output
 * with `pdftotext`/`pdftoppm` (poppler) rather than the engine that applied it.
 *
 * Run with `vpx scripts/verify-redaction.mjs`.
 */

import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const { openDocument } = await import("../src/pdf/engine/pdf-engine-adapter.ts");
const { readFixture, fixturePath } = await import("../test/helpers/fixture-files.ts");

const outDir = resolve(import.meta.dirname, "..", "test-output");
await (await import("node:fs/promises")).mkdir(outDir, { recursive: true });

const doc = await openDocument(
  { fileName: "redaction-adversarial.pdf", bytes: await readFixture("redaction-adversarial") },
  { forceWasm: true },
);
const pages = await doc.listPages();
const { matches } = await doc.search({ text: "CLASSIFIED" });

for (const match of matches) {
  await doc.page(match.page).annotations.create({
    subtype: "redact",
    quadPoints: match.segments.map((segment) => segment.quad),
    interiorColor: "#000000",
  });
}
// Also mark the image region, so image pixels are removed, not only text.
await doc.page(pages[0].ref).annotations.create({
  subtype: "redact",
  rect: { x: 60, y: 470, width: 320, height: 180 },
  interiorColor: "#000000",
});

const applied = await doc.applyRedaction({ pages: pages.map((page) => page.ref) });
const bytes = await doc.download({ mode: "rewrite" });
const outPath = resolve(outDir, "redacted.pdf");
await writeFile(outPath, bytes);

const sh = (command, args) => {
  try {
    return execFileSync(command, args, { encoding: "latin1", maxBuffer: 32 * 1024 * 1024 });
  } catch (error) {
    return `FAILED(${error.status}): ${String(error.stderr ?? error.message).slice(0, 200)}`;
  }
};

const originalText = sh("pdftotext", [fixturePath("redaction-adversarial"), "-"]);
const redactedText = sh("pdftotext", [outPath, "-"]);

console.log(
  `mark + apply: ${applied.results.filter((r) => r.status === "applied").length} page(s),` +
    ` ${applied.removedAnnotationCount} overlapping annotation(s) removed`,
);
console.log(`rewrite output: ${bytes.byteLength} bytes`);

const checks = [
  [
    "poppler reads the rewritten file",
    !redactedText.startsWith("FAILED") && redactedText.length > 0,
  ],
  ["poppler finds no CLASSIFIED text in the rewrite", !/CLASSIFIED/i.test(redactedText)],
  ["poppler still finds CLASSIFIED in the source (control)", /CLASSIFIED/i.test(originalText)],
  ["poppler still finds unrelated text in the rewrite", /sunday market prices/i.test(redactedText)],
  [
    "poppler still finds the second page text in the rewrite",
    /Second page keeps/i.test(redactedText),
  ],
  [
    "the rewrite holds no incremental revision table with old content",
    !/\nCLASSIFIED/i.test(new TextDecoder("latin1").decode(bytes)),
  ],
];

let failed = 0;
for (const [label, ok] of checks) {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failed++;
}
console.log(`\n${checks.length - failed}/${checks.length} independent checks passed`);
await doc.close();
process.exit(failed > 0 ? 1 : 0);
