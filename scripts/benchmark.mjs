/**
 * Repeatable engine benchmarks on the synthetic fixtures.
 *
 * Run with `vpx scripts/benchmark.mjs` (or `vp run benchmark`). Every number
 * printed here is measured in this process on the WebAssembly engine runtime;
 * medians are taken over the stated number of runs after one warm-up run.
 */

import { cpus, platform, release, totalmem } from "node:os";
import { performance } from "node:perf_hooks";

const { openDocument } = await import("../src/pdf/engine/pdf-engine-adapter.ts");
const { readFixture } = await import("../test/helpers/fixture-files.ts");

const bytesCache = new Map();
async function fixture(name) {
  if (!bytesCache.has(name)) bytesCache.set(name, await readFixture(name));
  return bytesCache.get(name);
}

async function openFixture(name) {
  return openDocument({ fileName: `${name}.pdf`, bytes: await fixture(name) }, { forceWasm: true });
}

async function median(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return Number(sorted[Math.floor(sorted.length / 2)].toFixed(1));
}

async function measure(label, runs, fn) {
  // One warm-up run, then `runs` measured runs.
  await fn();
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const started = performance.now();
    await fn();
    samples.push(performance.now() - started);
  }
  const result = { label, runs, medianMs: await median(samples) };
  console.log(
    `  ${label.padEnd(48)} median ${String(result.medianMs).padStart(6)} ms  (${runs} runs)`,
  );
  return result;
}

const cpu = cpus()[0];
console.log("--- EmbedPDF engine benchmarks (WASM runtime, Node) ---");
console.log(
  `conditions: ${process.version}, ${platform()} ${release()}, ${cpu?.model ?? "unknown CPU"}, ${Math.round(totalmem() / 1024 ** 3)} GiB RAM`,
);
console.log("");

const results = [];

results.push(
  await measure("open + render first page (simple, 1 page)", 5, async () => {
    const doc = await openFixture("simple");
    const page = (await doc.listPages())[0];
    const image = await doc
      .page(page.ref)
      .render.image({ viewport: { kind: "width", width: 900 }, format: "png" });
    await image.blob();
    await doc.close();
  }),
);

results.push(
  await measure("open + render first page (multipage, 6 pages)", 5, async () => {
    const doc = await openFixture("multipage");
    const page = (await doc.listPages())[0];
    const image = await doc
      .page(page.ref)
      .render.image({ viewport: { kind: "width", width: 900 }, format: "png" });
    await image.blob();
    await doc.close();
  }),
);

results.push(
  await measure("open + render first page (large, 150 pages)", 3, async () => {
    const doc = await openFixture("large");
    const page = (await doc.listPages())[0];
    const image = await doc
      .page(page.ref)
      .render.image({ viewport: { kind: "width", width: 900 }, format: "png" });
    await image.blob();
    await doc.close();
  }),
);

{
  const doc = await openFixture("multipage");
  const pages = await doc.listPages();
  results.push(
    await measure("render subsequent page at 900px (multipage)", 7, async () => {
      const image = await doc
        .page(pages[2].ref)
        .render.image({ viewport: { kind: "width", width: 900 }, format: "png" });
      await image.blob();
    }),
  );
  results.push(
    await measure("search across 6 pages (multipage)", 7, async () => {
      await doc.search({ text: "invoice reference" });
    }),
  );
  results.push(
    await measure("incremental export (multipage)", 5, async () => {
      await doc.download({ mode: "incremental" });
    }),
  );
  results.push(
    await measure("full rewrite export (multipage)", 5, async () => {
      await doc.download({ mode: "rewrite" });
    }),
  );
  await doc.close();
}

{
  const doc = await openFixture("large");
  const pages = await doc.listPages();
  results.push(
    await measure("search across 150 pages (large)", 3, async () => {
      const { matches } = await doc.search({ text: "Page 120" });
      if (matches.length === 0) throw new Error("page 120 match not found");
    }),
  );
  results.push(
    await measure("render a page far into the document (page 120)", 3, async () => {
      const image = await doc
        .page(pages[119].ref)
        .render.image({ viewport: { kind: "width", width: 900 }, format: "png" });
      await image.blob();
    }),
  );
  results.push(
    await measure("incremental export (large, 150 pages)", 3, async () => {
      await doc.download({ mode: "incremental" });
    }),
  );
  await doc.close();
}

{
  const doc = await openFixture("simple");
  const page = (await doc.listPages())[0];
  results.push(
    await measure("create + delete highlight annotation (simple)", 7, async () => {
      const { annotation } = await doc.page(page.ref).annotations.create({
        subtype: "highlight",
        quadPoints: [
          {
            upperLeft: { x: 72, y: 66 },
            upperRight: { x: 240, y: 66 },
            lowerLeft: { x: 72, y: 99 },
            lowerRight: { x: 240, y: 99 },
          },
        ],
        color: "#ffd400",
      });
      await doc.page(page.ref).annotations.delete(annotation.ref);
    }),
  );
  await doc.close();
}

{
  const doc = await openFixture("redaction-adversarial");
  const pages = await doc.listPages();
  const started = performance.now();
  const { matches } = await doc.search({ text: "CLASSIFIED" });
  for (const match of matches) {
    await doc.page(match.page).annotations.create({
      subtype: "redact",
      quadPoints: match.segments.map((segment) => segment.quad),
      interiorColor: "#000000",
    });
  }
  await doc.applyRedaction({ pages: pages.map((page) => page.ref) });
  const output = await doc.download({ mode: "rewrite" });
  const reopened = await openBytesLocal(output, "bench-redacted.pdf");
  await reopened.close();
  console.log(
    `  ${"redaction apply + rewrite + reopen (adversarial)".padEnd(48)} total  ${String(Math.round(performance.now() - started)).padStart(6)} ms  (1 run)`,
  );
  await doc.close();
}

const rssMb = Math.round(process.memoryUsage().rss / 1024 ** 2);
console.log(`\npeak process RSS at end: ${rssMb} MiB`);
console.log(`measured ${results.length} median benchmarks`);

async function openBytesLocal(bytes, fileName) {
  return openDocument({ fileName, bytes }, { forceWasm: true });
}
