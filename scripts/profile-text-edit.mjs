/**
 * Where the time goes when a line is opened for editing and when it is written
 * back. Not a test: a measurement, so the in-place editor can be made
 * responsive without guessing at what is slow.
 *
 * Usage: `vpx scripts/profile-text-edit.mjs` (Node; the same engine the browser
 * uses, so the numbers are the engine's, minus the browser's paint).
 */

import { readFixture } from "../test/helpers/fixture-files.ts";
import { openDocument } from "../src/pdf/engine/pdf-engine-adapter.ts";
import { createSession } from "../src/features/documents/session.ts";
import { measureLine } from "../src/features/text-edit/line-metrics.ts";
import { readInkColor } from "../src/features/text-edit/text-color.ts";
import { FONT_FAMILIES } from "../src/features/annotations/tools.ts";

const now = () => performance.now();
const round = (ms) => Math.round(ms * 10) / 10;

const bytes = await readFixture("simple");
const doc = await openDocument({ fileName: "simple.pdf", bytes });
const session = createSession({
  document: doc,
  fileName: "simple.pdf",
  fileSize: bytes.byteLength,
  id: "profile",
});
await session.open();

async function targetAt(x, y) {
  const page = session.store.get().pages[0];
  const layout = await doc.page(page.ref).text.layout();
  const line = layout.lineAt({ x, y });
  const segments = layout.segments(line);
  const rects = segments.map((segment) => segment.rect);
  return {
    pageIndex: 0,
    rect: {
      x: Math.min(...rects.map((r) => r.x)),
      y: Math.min(...rects.map((r) => r.y)),
      width: Math.max(...rects.map((r) => r.x + r.width)) - Math.min(...rects.map((r) => r.x)),
      height: Math.max(...rects.map((r) => r.y + r.height)) - Math.min(...rects.map((r) => r.y)),
    },
    quadPoints: segments.map((segment) => segment.quad),
    text: await doc.page(page.ref).text.slice(line),
    fontSize: layout.runs.find((r) => r.start === line.start)?.fontSize ?? 12,
  };
}

async function profile(label, line) {
  const target = await targetAt(line.x, line.y);

  let t = now();
  const opened = await session.beginLineEdit(target, 0);
  const opening = now() - t;

  session.setTextEditValue("Measured replacement text for profiling");
  t = now();
  const wrote = await session.commitLineEdit();
  const writing = now() - t;

  // Second pass: everything is cached now, which is what a user feels when they
  // click out of a line and straight back in.
  const again = await targetAt(line.x, line.y);
  t = now();
  const reopened = await session.beginLineEdit(again, 0);
  const reopening = now() - t;
  await session.commitLineEdit();

  console.log(
    `${label}: open ${round(opening)}ms, write ${round(writing)}ms, ` +
      `reopen ${round(reopening)}ms [${opened ? "opened" : "FAILED"}, ${wrote ? "wrote" : "FAILED"}, ` +
      `${reopened ? "reopened" : "FAILED"}]`,
  );
}

// The pieces, measured on their own.
{
  const target = await targetAt(100, 175);
  let t = now();
  const list = await doc.listFonts();
  console.log(`listFonts: ${round(now() - t)}ms (${list.length} fonts)`);

  t = now();
  const downloaded = await doc.download();
  console.log(
    `download bytes for the probe: ${round(now() - t)}ms (${downloaded.byteLength} bytes)`,
  );

  t = now();
  await measureLine({
    bytes: downloaded,
    text: target.text,
    fontSize: target.fontSize,
    width: target.rect.width,
    fontNames: [...FONT_FAMILIES],
  });
  console.log(`measureLine (standard fonts, cold): ${round(now() - t)}ms`);

  t = now();
  await readInkColor(
    doc,
    session.store.get().pages[0].ref,
    target.rect,
    session.store.get().pages[0].size,
  );
  console.log(`readInkColor (2.5x raster): ${round(now() - t)}ms`);
}

await profile("line", { x: 100, y: 175 });
await profile("title line", { x: 72, y: 74 });

await session.close();
process.exit(0);
