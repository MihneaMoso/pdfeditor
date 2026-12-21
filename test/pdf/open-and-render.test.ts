/**
 * PDF integration tests: opening, rendering, text and search.
 *
 * These run the real EmbedPDF engine on the WebAssembly runtime (the same build
 * the browser uses), against the synthetic fixtures in `test/fixtures`.
 */

import { beforeAll, describe, expect, it } from "vite-plus/test";

import { openDocument, openBytes } from "../../src/pdf/engine/pdf-engine-adapter.ts";
import { readFixture } from "../helpers/fixture-files.ts";
import type { EmbedPdfDocument } from "../../src/pdf/engine/pdf-engine-adapter.ts";

let simple: EmbedPdfDocument;

beforeAll(async () => {
  simple = await openDocument({
    fileName: "simple.pdf",
    bytes: await readFixture("simple"),
  });
}, 120_000);

describe("opening documents", () => {
  it("lists page references, dimensions and labels", async () => {
    const pages = await simple.listPages();
    expect(pages).toHaveLength(1);
    expect(pages[0].size.width).toBe(612);
    expect(pages[0].size.height).toBe(792);
    expect(pages[0].rotation).toBe(0);
    expect(pages[0].ref).toBeDefined();
  }, 60_000);

  it("reports the page count of a multi-page document", async () => {
    const doc = await openDocument({
      fileName: "multipage.pdf",
      bytes: await readFixture("multipage"),
    });
    const pages = await doc.listPages();
    expect(pages).toHaveLength(6);
    for (const [index, page] of pages.entries()) {
      expect(page.index).toBe(index);
    }
    await doc.close();
  }, 60_000);

  it("opens a 150-page document quickly", async () => {
    const started = Date.now();
    const doc = await openDocument({
      fileName: "large.pdf",
      bytes: await readFixture("large"),
    });
    const pages = await doc.listPages();
    expect(pages).toHaveLength(150);
    // pages.list() reads no page content, so it must not scale with page count.
    expect(Date.now() - started).toBeLessThan(30_000);
    await doc.close();
  }, 60_000);
});

describe("rendering", () => {
  it("renders a page as a PNG at the requested width", async () => {
    const pages = await simple.listPages();
    const image = await simple
      .page(pages[0].ref)
      .render.image({ viewport: { kind: "width", width: 600 } });
    const blob = await image.blob();
    expect(image.width).toBe(600);
    expect(image.height).toBeGreaterThan(600);
    expect(blob.size).toBeGreaterThan(1000);
    expect(blob.type).toContain("image");
  }, 60_000);

  it("turns a page render, swapping its width and height", async () => {
    const pages = await simple.listPages();
    const upright = await simple
      .page(pages[0].ref)
      .render.image({ viewport: { kind: "width", width: 600 } });
    const turned = await simple
      .page(pages[0].ref)
      .render.image({ viewport: { kind: "width", width: 600 }, rotation: 90 });
    // The requested width is the width of the turned image.
    expect(turned.width).toBe(600);
    expect(turned.height).toBeGreaterThan(0);
    expect(turned.height).not.toBe(upright.height);
  }, 60_000);

  it("renders a thumbnail that is 512 px on its long side", async () => {
    const pages = await simple.listPages();
    const thumb = await simple
      .page(pages[0].ref)
      .render.image({ viewport: { kind: "thumbnail" }, format: "png" });
    expect(Math.max(thumb.width, thumb.height)).toBe(512);
  }, 60_000);

  it("maps image pixels back to page points", async () => {
    const pages = await simple.listPages();
    const image = await simple
      .page(pages[0].ref)
      .render.image({ viewport: { kind: "width", width: 600 } });
    const scale = image.width / (await image.objectUrl()).url.length; // no-op read
    scale;
    const box = image.transform.pageToPixels({ x: 72, y: 66, width: 100, height: 30 });
    expect(box.width).toBeGreaterThan(0);
    const back = image.transform.pixelsToPage({ x: box.x, y: box.y });
    expect(back.x).toBeCloseTo(72, 0);
    expect(back.y).toBeCloseTo(66, 0);
  }, 60_000);
});

describe("text", () => {
  it("reads the page text", async () => {
    const pages = await simple.listPages();
    const { text } = await simple.page(pages[0].ref).text.get();
    expect(text).toContain("Sample Document");
    expect(text).toContain("Jane Doe");
  }, 60_000);

  it("searches the document and reports geometry and a snippet per match", async () => {
    const { matches } = (await simple.search({ text: "Jane Doe" })) as {
      matches: Array<{ segments: Array<{ quad: unknown; rect: unknown }>; text: string }>;
    };
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0].segments.length).toBeGreaterThan(0);
    expect(matches[0].segments[0].rect).toBeDefined();
    expect(matches[0].text).toContain("Jane Doe");
  }, 60_000);

  it("finds the word under a point and gives its segments", async () => {
    const pages = await simple.listPages();
    const layout = await simple.page(pages[0].ref).text.layout();
    expect(layout.charCount).toBeGreaterThan(20);
    const word = layout.wordAt({ x: 80, y: 95 });
    expect(word).not.toBeNull();
    expect(layout.segments(word!).length).toBeGreaterThan(0);
  }, 60_000);

  it("collects matches across every page of a large document", async () => {
    const doc = await openDocument({
      fileName: "large.pdf",
      bytes: await readFixture("large"),
    });
    const { matches } = await doc.search({ text: "Page" });
    expect(matches.length).toBeGreaterThanOrEqual(150);
    expect(matches.some((match) => match.pageIndex === 149)).toBe(true);
    await doc.close();
  }, 120_000);

  it("returns no match for a word that is not in the document", async () => {
    const { matches } = (await simple.search({ text: "zzzznotpresent" })) as {
      matches: unknown[];
    };
    expect(matches).toHaveLength(0);
  }, 60_000);
});

describe("password handling", () => {
  it("opens a protected document when the password is supplied", async () => {
    const doc = await openDocument({
      fileName: "password.pdf",
      bytes: await readFixture("password"),
      password: "secret-fixture",
    });
    expect(doc.passwordState()).toMatchObject({ state: "none" });
    const pages = await doc.listPages();
    expect(pages).toHaveLength(1);
    await doc.close();
  }, 60_000);

  it("opens a protected document locked and reports the wrong password", async () => {
    const doc = await openDocument({
      fileName: "password.pdf",
      bytes: await readFixture("password"),
      password: "wrong-password",
    });
    const state = doc.passwordState() as { state?: string; incorrect?: boolean };
    expect(state.state).toBe("required");
    expect(state.incorrect).toBe(true);
    await expect(doc.listPages()).rejects.toMatchObject({ code: "password-required" });

    const unlocked = await doc.unlock("secret-fixture");
    expect(unlocked).toBeUndefined();
    expect(await doc.listPages()).toHaveLength(1);
    await doc.close();
  }, 60_000);
});

describe("failure modes", () => {
  it("refuses bytes that are not a PDF", async () => {
    const notPdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    await expect(openDocument({ fileName: "broken.pdf", bytes: notPdf })).rejects.toMatchObject({
      code: /open-failed|corrupt/,
    });
  }, 60_000);

  it("refuses a truncated document without hanging", async () => {
    const bytes = await readFixture("simple");
    const truncated = bytes.slice(0, Math.floor(bytes.length * 0.4));
    await expect(
      openDocument({ fileName: "truncated.pdf", bytes: truncated }),
    ).rejects.toBeDefined();
  }, 60_000);
});

describe("reopening an export", () => {
  it("round-trips a document through download and open", async () => {
    const doc = await openDocument({
      fileName: "roundtrip.pdf",
      bytes: await readFixture("multipage"),
    });
    const before = await doc.listPages();
    await doc.rotatePages([before[0].ref], 90);
    const bytes = await doc.download({ mode: "incremental" });

    const reopened = await openBytes(bytes, "reopened.pdf");
    const after = await reopened.listPages();
    expect(after).toHaveLength(before.length);
    expect(after[0].rotation).toBe(90);
    await reopened.close();
    await doc.close();
  }, 120_000);
});
