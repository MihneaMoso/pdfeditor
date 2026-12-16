/**
 * PDF integration tests: the document must actually change, and the change must
 * survive export, close and reopen.
 */

import { describe, expect, it } from "vite-plus/test";

import { openDocument, openBytes } from "../../src/pdf/engine/pdf-engine-adapter.ts";
import { readFixture } from "../helpers/fixture-files.ts";
import type { EmbedPdfDocument } from "../../src/pdf/engine/pdf-engine-adapter.ts";

async function openFixture(name: string, password?: string): Promise<EmbedPdfDocument> {
  return openDocument({
    fileName: `${name}.pdf`,
    bytes: await readFixture(name),
    ...(password === undefined ? {} : { password }),
  });
}

/** Open a document through the adapter, apply `fn`, export, reopen and return the reopened handle. */
async function withExport(
  name: string,
  mode: "incremental" | "rewrite",
  fn: (doc: EmbedPdfDocument) => Promise<void>,
): Promise<{ reopened: EmbedPdfDocument; bytes: Uint8Array }> {
  const doc = await openFixture(name);
  await fn(doc);
  const bytes = await doc.download({ mode });
  await doc.close();
  return { reopened: await openBytes(bytes, `${name}-export.pdf`), bytes };
}

describe("annotations", () => {
  it("creates, updates and deletes an annotation, and the delete survives export", async () => {
    const doc = await openFixture("simple");
    const page = (await doc.listPages())[0];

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
      color: "#ffd700",
    });
    expect(annotation.subtype).toBe("highlight");

    await doc.page(page.ref).annotations.update(annotation.ref, { contents: "reviewed" });
    let list = await doc.page(page.ref).annotations.list();
    expect(list.annotations).toHaveLength(1);
    expect(list.annotations[0].contents).toBe("reviewed");

    await doc.page(page.ref).annotations.delete(annotation.ref);
    list = await doc.page(page.ref).annotations.list();
    expect(list.annotations).toHaveLength(0);

    const bytes = await doc.download({ mode: "incremental" });
    const reopened = await openBytes(bytes, "reopened.pdf");
    const after = (await reopened.listPages())[0];
    const final = await reopened.page(after.ref).annotations.list();
    expect(final.annotations).toHaveLength(0);
    await reopened.close();
    await doc.close();
  }, 120_000);

  it("keeps a created free-text annotation after export and reopen", async () => {
    const { reopened } = await withExport("simple", "incremental", async (doc) => {
      const page = (await doc.listPages())[0];
      await doc.page(page.ref).annotations.create({
        subtype: "free-text",
        box: { x: 72, y: 300, width: 200, height: 60 },
        contents: "Approved by Ada",
        fontSize: 14,
        fontFamily: "helvetica-bold",
        textAlign: "center",
        fontColor: "#101828",
      });
    });
    const page = (await reopened.listPages())[0];
    const list = await reopened.page(page.ref).annotations.list();
    const freeText = list.annotations.find((item) => item.subtype === "free-text");
    expect(freeText).toBeDefined();
    expect(freeText?.contents).toBe("Approved by Ada");
    expect(freeText?.fontSize).toBe(14);
    await reopened.close();
  }, 120_000);

  it("creates square, line and ink annotations", async () => {
    const doc = await openFixture("simple");
    const page = (await doc.listPages())[0];
    await doc.page(page.ref).annotations.create({
      subtype: "square",
      box: { x: 72, y: 400, width: 100, height: 50 },
      color: "#2f6df6",
      strokeWidth: 2,
    });
    await doc.page(page.ref).annotations.create({
      subtype: "line",
      linePoints: { start: { x: 200, y: 400 }, end: { x: 300, y: 450 } },
      color: "#c8352b",
    });
    await doc.page(page.ref).annotations.create({
      subtype: "ink",
      inkList: [
        [
          { x: 72, y: 500 },
          { x: 120, y: 520 },
          { x: 170, y: 500 },
        ],
      ],
      color: "#1f7a4d",
      strokeWidth: 3,
    });
    const list = await doc.page(page.ref).annotations.list();
    const kinds = list.annotations.map((item) => item.subtype);
    expect(kinds).toContain("square");
    expect(kinds).toContain("line");
    expect(kinds).toContain("ink");
    await doc.close();
  }, 120_000);

  it("copies an annotation to another page of the same document", async () => {
    const doc = await openFixture("multipage");
    const pages = await doc.listPages();
    const { annotation } = await doc.page(pages[0].ref).annotations.create({
      subtype: "square",
      box: { x: 72, y: 400, width: 100, height: 50 },
      color: "#2f6df6",
    });
    const result = (await doc.engineDocument.annotations.copy([annotation.ref], {
      page: pages[1].ref,
      offset: { x: 10, y: 10 },
    })) as { refMap: Array<{ from: { objectNumber: number }; to: { objectNumber: number } }> };
    expect(result.refMap).toHaveLength(1);
    expect(result.refMap[0].to.objectNumber).toBeGreaterThan(0);
    const copyPage = await doc.page(pages[1].ref).annotations.list();
    expect(copyPage.annotations).toHaveLength(1);
    await doc.close();
  }, 120_000);
});

describe("text markup from real selection geometry", () => {
  it("writes a highlight over the exact segments of the selected text", async () => {
    const doc = await openFixture("simple");
    const page = (await doc.listPages())[0];
    const layout = await doc.page(page.ref).text.layout();
    const word = layout.wordAt({ x: 80, y: 95 })!;
    const segments = layout.segments(word);

    const { annotation } = await doc.page(page.ref).annotations.create({
      subtype: "highlight",
      quadPoints: segments.map((segment) => segment.quad),
      color: "#ffd400",
    });

    // The engine's own record of what it wrote: quads, not a bounding box.
    expect(annotation.subtype).toBe("highlight");
    expect("quadPoints" in annotation).toBe(true);
    expect((annotation as unknown as { quadPoints?: unknown[] }).quadPoints?.length).toBe(
      segments.length,
    );
    // And it is on the page, where it renders.
    const list = await doc.page(page.ref).annotations.list();
    expect(list.annotations).toHaveLength(1);
    await doc.close();
  }, 120_000);

  it("marks multi-line text with one segment per line", async () => {
    const doc = await openFixture("multipage");
    const page = (await doc.listPages())[0];
    const layout = await doc.page(page.ref).text.layout();
    const segments = layout.segments({ start: 0, count: layout.charCount });
    expect(segments.length).toBeGreaterThan(1);
    await doc.close();
  }, 120_000);
});

describe("forms", () => {
  it("reads the document's fields with their kinds", async () => {
    const doc = await openFixture("form");
    const { fields, formKind } = (await doc.engineDocument.forms.list()) as {
      fields: Array<{ name: string; kind: string }>;
      formKind: string;
    };
    expect(formKind).toBe("acroform");
    expect(fields.map((field) => field.name)).toContain("full_name");
    expect(fields.find((field) => field.name === "subscribe")?.kind).toBe("checkbox");
    await doc.close();
  }, 120_000);

  it("fills a text field and a checkbox, and the values survive a rewrite", async () => {
    const doc = await openFixture("form");
    const { fields } = (await doc.engineDocument.forms.list()) as {
      fields: Array<{ name: string; kind: string; ref: unknown }>;
    };
    const name = fields.find((field) => field.name === "full_name")!;
    const subscribe = fields.find((field) => field.name === "subscribe")!;
    await doc.setFormValue(name.ref as never, { value: "Ada Lovelace" });
    await doc.setFormValue(subscribe.ref as never, { checked: true });

    const bytes = await doc.download({ mode: "rewrite" });
    const reopened = await openBytes(bytes, "form-filled.pdf");
    const { fields: after } = (await reopened.engineDocument.forms.list()) as {
      fields: Array<{ name: string; value?: unknown; checked?: boolean }>;
    };
    expect(String(after.find((field) => field.name === "full_name")?.value)).toBe("Ada Lovelace");
    expect(after.find((field) => field.name === "subscribe")?.checked).toBe(true);

    // The value is in the widget appearance, so it renders into the page too.
    const page = (await reopened.listPages())[0];
    const image = await reopened.page(page.ref).render.image({
      viewport: { kind: "width", width: 600 },
    });
    expect(image.width).toBe(600);
    await reopened.close();
    await doc.close();
  }, 120_000);

  it("resets a filled field back to its default", async () => {
    const doc = await openFixture("form");
    const { fields } = (await doc.engineDocument.forms.list()) as {
      fields: Array<{ name: string; ref: unknown }>;
    };
    const name = fields.find((field) => field.name === "full_name")!;
    await doc.setFormValue(name.ref as never, { value: "Grace Hopper" });
    await doc.resetForm([name.ref as never]);
    const { fields: after } = (await doc.engineDocument.forms.list()) as {
      fields: Array<{ name: string; value?: unknown }>;
    };
    expect(String(after.find((field) => field.name === "full_name")?.value ?? "")).toBe("");
    await doc.close();
  }, 120_000);
});

describe("page operations", () => {
  it("reorders pages and keeps the order after export", async () => {
    const doc = await openFixture("multipage");
    const before = await doc.listPages();
    const moved = before[5].ref;

    await doc.reorderPages([moved], "start");
    const after = await doc.listPages();
    expect(after[0].ref).toEqual(before[5].ref);
    expect(after[after.length - 1].ref).toEqual(before[4].ref);

    const bytes = await doc.download({ mode: "rewrite" });
    const reopened = await openBytes(bytes, "reordered.pdf");
    const final = await reopened.listPages();
    expect(final[0].ref).toEqual(before[5].ref);
    await reopened.close();
    await doc.close();
  }, 120_000);

  it("rotates a page as a document change", async () => {
    const { reopened } = await withExport("multipage", "rewrite", async (doc) => {
      const pages = await doc.listPages();
      await doc.rotatePages([pages[2].ref], 90);
    });
    const pages = await reopened.listPages();
    expect(pages[2].rotation).toBe(90);
    await reopened.close();
  }, 120_000);

  it("deletes a page and keeps the rest", async () => {
    const { reopened, bytes } = await withExport("multipage", "rewrite", async (doc) => {
      const pages = await doc.listPages();
      await doc.deletePages([pages[3].ref]);
    });
    expect(bytes.byteLength).toBeGreaterThan(0);
    const pages = await reopened.listPages();
    expect(pages).toHaveLength(5);
    await reopened.close();
  }, 120_000);

  it("duplicates a page", async () => {
    const doc = await openFixture("multipage");
    const pages = await doc.listPages();
    const result = (await doc.copyPages([pages[1].ref], "end")) as { insertedPages: unknown[] };
    expect(result.insertedPages).toHaveLength(1);
    const after = await doc.listPages();
    expect(after).toHaveLength(7);
    await doc.close();
  }, 120_000);

  it("inserts a blank page", async () => {
    const doc = await openFixture("multipage");
    const result = (await doc.insertBlankPage(
      { size: { width: 612, height: 792 }, count: 2 },
      "end",
    )) as {
      insertedPages: unknown[];
    };
    expect(result.insertedPages).toHaveLength(2);
    expect(await doc.listPages()).toHaveLength(8);
    await doc.close();
  }, 120_000);

  it("extracts a range of pages into a new PDF", async () => {
    const doc = await openFixture("multipage");
    const pages = await doc.listPages();
    const bytes = await doc.extractPages([pages[1].ref, pages[3].ref]);
    expect(bytes.byteLength).toBeGreaterThan(0);
    const extracted = await openBytes(bytes, "extract.pdf");
    const extractedPages = await extracted.listPages();
    expect(extractedPages).toHaveLength(2);
    await extracted.close();
    await doc.close();
  }, 120_000);

  it("inserts pages from another PDF", async () => {
    const doc = await openFixture("multipage");
    const other = await readFixture("annotated");
    const result = (await doc.insertPagesFrom(other, "end")) as { insertedPages: unknown[] };
    expect(result.insertedPages.length).toBeGreaterThan(0);
    const pages = await doc.listPages();
    expect(pages).toHaveLength(7);
    // The merged pages bring their annotations with them.
    const annotations = await doc.listAnnotations();
    expect(annotations.length).toBeGreaterThan(0);
    await doc.close();
  }, 120_000);

  it("refuses to insert a password-protected document", async () => {
    const doc = await openFixture("multipage");
    const locked = await readFixture("password");
    await expect(doc.insertPagesFrom(locked)).rejects.toBeDefined();
    await doc.close();
  }, 120_000);
});

describe("undo and redo", () => {
  it("undoes and redoes an annotation through the engine", async () => {
    const doc = await openFixture("simple");
    const page = (await doc.listPages())[0];
    expect(doc.canUndo).toBe(false);

    await doc.createAnnotation(page.ref, {
      subtype: "square",
      box: { x: 72, y: 400, width: 80, height: 40 },
      color: "#2f6df6",
    } as never);
    expect(doc.canUndo).toBe(true);

    const undone = await doc.undo();
    expect(undone).not.toBeNull();
    const afterUndo = await doc.page(page.ref).annotations.list();
    expect(afterUndo.annotations).toHaveLength(0);

    const redone = await doc.redo();
    expect(redone).not.toBeNull();
    const afterRedo = await doc.page(page.ref).annotations.list();
    expect(afterRedo.annotations).toHaveLength(1);

    await doc.undo();
    await doc.undo();
    expect(await doc.undo()).toBeNull();
    await doc.close();
  }, 120_000);

  it("clears undo history when redaction is applied", async () => {
    const doc = await openFixture("redaction-adversarial");
    const { matches } = await doc.search({ text: "CLASSIFIED" });
    const created = [];
    for (const match of matches) {
      const result = await doc.page(match.page).annotations.create({
        subtype: "redact",
        quadPoints: match.segments.map((segment) => segment.quad) as never,
        interiorColor: "#000000",
      });
      created.push(result.annotation);
    }
    expect(doc.canUndo).toBe(true);

    await doc.applyRedaction({ annotations: created.map((annotation) => annotation.ref) });
    expect(doc.canUndo).toBe(false);
    await doc.close();
  }, 120_000);
});
