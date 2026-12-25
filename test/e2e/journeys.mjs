/**
 * End-to-end journeys.
 *
 * The real application, in a real browser, driven through Playwright: open a
 * local PDF, view and navigate it, search, annotate, edit text in place, fill a
 * form, reorganize pages, save to the three named destinations, and redact with
 * a verified rewrite. The exported bytes are captured and asserted, so each
 * journey proves the change reached the PDF rather than the screen.
 *
 * Journeys are declared with `journey(...)` and run at the bottom of the file,
 * each in its own browser context and several at a time (`E2E_WORKERS`, default
 * 3): they share nothing, so running them together is as reliable as running
 * them one by one, and several times faster. Set `E2E_WORKERS=1` to run them
 * one at a time.
 *
 * Run with `vp run e2e`.
 */

import { chromium, firefox, webkit } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const baseUrl = process.env.E2E_BASE_URL ?? "http://localhost:4173/";
const outDir = resolve(root, "test-output");
const browserName = process.env.E2E_BROWSER ?? "firefox";

let passed = 0;
let failed = 0;
const failures = [];

/**
 * The journeys, declared here and run at the bottom of the file. Declaring them
 * (rather than awaiting each in turn) lets the runner give every journey its
 * own browser context and run several at once: each journey opens its own
 * document, and nothing is shared but the process, so they cannot interfere.
 */
const journeys = [];

function journey(name, fn) {
  journeys.push({ name, fn });
}

function step(name, detail) {
  console.log(`  ok   ${name}${detail === undefined ? "" : ` — ${detail}`}`);
}

function fail(name, error) {
  failed++;
  failures.push({ name, error });
  console.log(`  FAIL ${name}: ${error?.message ?? error}`);
}

/** Install the download capture before any test runs. */
async function installDownloadCapture(page) {
  await page.addInitScript(() => {
    const original = URL.createObjectURL.bind(URL);
    window.__e2eDownload = undefined;
    URL.createObjectURL = (blob) => {
      // Page renders also use object URLs (WebP images); a test waiting for an
      // exported PDF must only be woken by a PDF blob, not by a raster.
      if (blob.type === "application/pdf") {
        void blob.arrayBuffer().then((buffer) => {
          window.__e2eDownload = new Uint8Array(buffer);
        });
      }
      return original(blob);
    };
  });
}

async function openFixture(page, name) {
  await page.goto(baseUrl);
  await page.getByRole("heading", { name: /open a pdf/i }).waitFor({ timeout: 30_000 });
  await page.setInputFiles("[data-e2e-open]", resolve(root, "test", "fixtures", `${name}.pdf`));
  await page.locator(".page__image").first().waitFor({ timeout: 45_000 });
  await page.waitForFunction(
    () => {
      const img = document.querySelector(".page__image");
      return img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0;
    },
    undefined,
    { timeout: 45_000 },
  );
}

async function readCapturedBytes(page) {
  return page
    .evaluate(() => {
      const bytes = window.__e2eDownload;
      if (bytes === undefined) throw new Error("no export captured");
      return Array.from(bytes);
    })
    .then((array) => new Uint8Array(array));
}

async function exportAndCapture(page) {
  await page.evaluate(() => {
    window.__e2eDownload = undefined;
  });
  // Downloading is one of the three named save destinations, behind the save
  // menu: the primary button saves in the browser instead.
  await page.getByRole("button", { name: "Save options" }).click();
  await page.getByRole("menuitem", { name: /Download a copy/ }).click();
  await page.waitForFunction(() => window.__e2eDownload !== undefined, undefined, {
    timeout: 30_000,
  });
  await page
    .getByRole("status")
    .filter({ hasText: /all changes/i })
    .waitFor({ timeout: 30_000 });
  return readCapturedBytes(page);
}

/** The rendered page's pixels, kept in the browser for a later comparison. */
async function rememberPagePixels(page) {
  await page.waitForFunction(
    () => {
      const img = document.querySelector(".page__image");
      return img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0;
    },
    undefined,
    { timeout: 45_000 },
  );
  await page.evaluate(() => {
    const img = document.querySelector(".page__image");
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(img, 0, 0);
    window.__e2ePixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  });
}

/**
 * Watch the first page image for the blank frame a redraw used to produce
 * (a missing `src` or opacity 0 while the new raster was being drawn).
 */
async function watchPageImageForBlanks(page) {
  await page.evaluate(() => {
    const img = document.querySelector(".page__image");
    if (!(img instanceof HTMLImageElement)) throw new Error("no page image to watch");
    window.__e2ePageBlanked = false;
    const check = () => {
      if (img.style.opacity === "0" || !img.getAttribute("src")) window.__e2ePageBlanked = true;
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(img, { attributes: true, attributeFilter: ["src", "style"] });
  });
}

async function pageImageBlanked(page) {
  return page.evaluate(() => window.__e2ePageBlanked === true);
}

/** Compare the page as rendered now against the remembered pixels. */
async function comparePagePixels(page) {
  return page.evaluate(() => {
    const before = window.__e2ePixels;
    const img = document.querySelector(".page__image");
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(img, 0, 0);
    const after = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let total = 0;
    let count = 0;
    let far = 0;
    for (let index = 0; index < after.length; index += 4) {
      const delta = Math.abs(after[index] - before[index]);
      total += delta;
      count++;
      if (delta > 32) far++;
    }
    return { mean: total / count, farRatio: far / count, width: canvas.width };
  });
}

/**
 * Drag over the page using page-space points (72 dpi), converted to CSS pixels
 * through the rendered canvas. Fixtures are 612×792 pt pages.
 */
async function dragOnPage(page, from, to) {
  const canvas = page.locator(".page__canvas").first();
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("the page canvas is not on screen");
  const natural = await page
    .locator(".page__image")
    .first()
    .evaluate((img) => ({ width: img.naturalWidth, height: img.naturalHeight }));
  // The engine renders at 96 dpi; one PDF point is 72/96 of a rendered pixel.
  const pageWidth = natural.width * 0.75;
  const pageHeight = natural.height * 0.75;
  const scaleX = box.width / pageWidth;
  const scaleY = box.height / pageHeight;
  await page.mouse.move(box.x + from.x * scaleX, box.y + from.y * scaleY);
  await page.mouse.down();
  await page.mouse.move(box.x + to.x * scaleX, box.y + to.y * scaleY, { steps: 6 });
  await page.mouse.up();
}

journey("open a local PDF and render it", async (page) => {
  await openFixture(page, "simple");
  const count = await page.locator(".page").count();
  if (count !== 1) throw new Error(`expected 1 page, got ${count}`);
  const width = await page
    .locator(".page__image")
    .first()
    .evaluate((img) => img.naturalWidth);
  if (width < 300) throw new Error(`the page rendered only ${width}px wide`);
  await page
    .getByRole("status")
    .filter({ hasText: /all changes/i })
    .waitFor();
  step("open a local PDF and render it", `${width}px render`);
});

journey("navigate a document and page by number", async (page) => {
  await openFixture(page, "multipage");
  await page.getByText("/ 6").waitFor({ timeout: 30_000 });
  await page.getByRole("textbox", { name: "Page number" }).fill("4");
  await page.getByRole("textbox", { name: "Page number" }).press("Enter");
  const landed = page.locator('.page[data-page-index="3"]');
  await landed.waitFor({ timeout: 30_000 });
  const visible = await landed.evaluate((element) => {
    const stage = element.closest(".stage");
    if (!(stage instanceof HTMLElement)) return false;
    const pageBox = element.getBoundingClientRect();
    const stageBox = stage.getBoundingClientRect();
    return pageBox.bottom > stageBox.top && pageBox.top < stageBox.bottom;
  });
  if (!visible) throw new Error("page 4 is mounted but not in the stage viewport");
  step("navigate pages by number", "landed on page 4");
});

journey("scroll a long document to its last page", async (page) => {
  await openFixture(page, "large");
  await page.getByText("/ 150").waitFor({ timeout: 30_000 });

  const scrollToEnd = async (label) => {
    await page.evaluate(() => {
      const stage = document.querySelector(".stage");
      if (!(stage instanceof HTMLElement)) throw new Error("the stage is missing");
      stage.scrollTop = stage.scrollHeight;
    });
    await page.waitForFunction(
      () => {
        const stage = document.querySelector(".stage");
        const last = document.querySelector('.page[data-page-index="149"] .page__image');
        if (!(stage instanceof HTMLElement) || !(last instanceof HTMLImageElement)) return false;
        return last.complete && last.naturalWidth > 0 && last.style.opacity !== "0";
      },
      undefined,
      { timeout: 45_000 },
    );
    const view = await page.evaluate(() => {
      const stage = document.querySelector(".stage");
      if (!(stage instanceof HTMLElement)) throw new Error("the stage is missing");
      const last = document.querySelector('.page[data-page-index="149"]');
      if (!(last instanceof HTMLElement)) throw new Error("the last page is not mounted");
      const stageBox = stage.getBoundingClientRect();
      const pageBox = last.getBoundingClientRect();
      return {
        visible: pageBox.bottom > stageBox.top && pageBox.top < stageBox.bottom,
        mounted: document.querySelectorAll(".page").length,
      };
    });
    if (!view.visible) throw new Error(`the last page is off screen on ${label}`);
    if (view.mounted > 8) {
      throw new Error(
        `virtualisation mounted ${view.mounted} pages on ${label}, expected a small window`,
      );
    }
    return view.mounted;
  };

  const desktopMounted = await scrollToEnd("desktop");

  // The same layout drives the phone shell: fitting the width must not change
  // page placement or let the last page go missing.
  await page.setViewportSize({ width: 390, height: 780 });
  await page.waitForFunction(() => document.querySelector(".mobile .stage") !== null, undefined, {
    timeout: 30_000,
  });
  await page.waitForTimeout(300);
  const phoneMounted = await scrollToEnd("the phone");

  // Scrolling back to the middle keeps pages at their own offsets: a mounted
  // page intersects the viewport there and is fully painted.
  await page.evaluate(() => {
    const stage = document.querySelector(".stage");
    if (stage instanceof HTMLElement)
      stage.scrollTop = (stage.scrollHeight - stage.clientHeight) / 2;
  });
  await page.waitForFunction(
    () => {
      const stage = document.querySelector(".stage");
      if (!(stage instanceof HTMLElement)) return false;
      const stageBox = stage.getBoundingClientRect();
      let best = null;
      let bestOverlap = 0;
      for (const candidate of document.querySelectorAll(".page")) {
        const rect = candidate.getBoundingClientRect();
        const overlap = Math.min(rect.bottom, stageBox.bottom) - Math.max(rect.top, stageBox.top);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          best = candidate;
        }
      }
      if (best === null || bestOverlap < 40) return false;
      const img = best.querySelector(".page__image");
      return (
        img instanceof HTMLImageElement &&
        img.complete &&
        img.naturalWidth > 0 &&
        img.style.opacity !== "0"
      );
    },
    undefined,
    { timeout: 45_000 },
  );
  step(
    "long document scroll",
    `last page visible on desktop (${desktopMounted} mounted) and phone (${phoneMounted} mounted)`,
  );
});

journey("search the document and jump to a match", async (page) => {
  await openFixture(page, "multipage");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Chapter 3");
  await page.getByRole("button", { name: "Find" }).click();
  await page.getByText(/1 match/).waitFor({ timeout: 30_000 });
  const result = page.getByRole("button", { name: /^Page 3/ });
  await result.waitFor({ timeout: 30_000 });
  if (!(await result.innerText()).includes("Chapter 3")) {
    throw new Error("the search result is missing its snippet");
  }
  await result.click();
  await page.locator(".overlay-hit").first().waitFor({ timeout: 30_000 });
  step("search and highlight", "one match, highlighted");
});

journey("name every save destination", async (page) => {
  await openFixture(page, "simple");
  await page.getByRole("button", { name: "Save options" }).click();
  const menu = page.getByRole("menu", { name: "Save options" });
  await menu.waitFor({ timeout: 30_000 });
  // Each entry says where the bytes go, so the user never has to guess.
  await menu.getByRole("menuitem", { name: /Save in this browser/ }).waitFor();
  await menu.getByRole("menuitem", { name: /Download a copy/ }).waitFor();
  const disk = menu.getByRole("menuitem", { name: /Save over/ });
  await disk.waitFor();
  // This document came through the file input, not a writable disk handle, so
  // writing over the original is honestly unavailable — and says why.
  if (await disk.isEnabled()) throw new Error("save-over-disk is enabled without a disk handle");
  if (!(await disk.innerText()).includes("not opened from a file this browser can write to")) {
    throw new Error("the disabled disk save does not explain itself");
  }
  await page.getByRole("button", { name: "Save options" }).click();
  step("save destinations", "browser, disk (unavailable, explained) and download");
});

journey("save in this browser and reopen the saved copy", async (page) => {
  await openFixture(page, "simple");
  // One real edit: replace a line in place, committed with Escape.
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Jane Doe");
  await page.getByRole("button", { name: "Find" }).click();
  const hit = page.locator(".overlay-hit").first();
  await hit.waitFor({ timeout: 30_000 });
  const hitBox = await hit.boundingBox();
  if (hitBox === null) throw new Error("the search highlight is not on screen");
  await page.mouse.click(hitBox.x + hitBox.width * 0.25, hitBox.y + hitBox.height / 2);
  const editor = page.getByRole("textbox", { name: /Edit text on page/ });
  await editor.waitFor({ timeout: 30_000 });
  await editor.fill("Saved in the browser");
  await editor.press("Escape");
  await page.locator(".text-edit").waitFor({ state: "detached", timeout: 45_000 });

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page
    .getByRole("status")
    .filter({ hasText: /all changes saved/i })
    .waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Save options" }).click();
  await page.getByText(/Last save: Saved in this browser/).waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Save options" }).click();

  // Reopen from the browser library: the edit is in the saved bytes, not only
  // in the session that made it.
  await page.goto(baseUrl);
  await page.getByRole("heading", { name: /open a pdf/i }).waitFor({ timeout: 30_000 });
  const entry = page.locator(".recent__open", { hasText: "simple.pdf" });
  await entry.waitFor({ timeout: 30_000 });
  await entry.click();
  await page.locator(".page__image").first().waitFor({ timeout: 45_000 });
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Saved in the browser");
  await page.getByRole("button", { name: "Find" }).click();
  await page.getByText(/1 match/).waitFor({ timeout: 30_000 });
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Jane Doe");
  await page.getByRole("button", { name: "Find" }).click();
  await page.getByText(/no match for/i).waitFor({ timeout: 30_000 });
  step("library save", "saved, reopened from the library, edit intact");
});

journey("add a free-text annotation that survives export", async (page) => {
  await openFixture(page, "simple");
  await page.getByRole("button", { name: "Text box" }).click();
  await dragOnPage(page, { x: 80, y: 300 }, { x: 310, y: 380 });
  const editor = page.getByRole("textbox", { name: "Free text" });
  await editor.waitFor({ timeout: 30_000 });
  await editor.fill("Approved by the reviewer");
  await page.getByRole("button", { name: "Add text" }).click();
  await page
    .getByRole("status")
    .filter({ hasText: /unsaved/i })
    .waitFor({ timeout: 30_000 });

  const bytes = await exportAndCapture(page);
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 8));
  if (head !== "%PDF-1.7") throw new Error(`bad header ${head}`);
  const text = new TextDecoder("latin1").decode(bytes);
  if (!/\/Subtype\s*\/FreeText/.test(text))
    throw new Error("no free-text annotation in the export");
  await mkdir(outDir, { recursive: true });
  await writeFile(resolve(outDir, "e2e-freetext.pdf"), bytes);
  step("free-text annotation", `${bytes.byteLength} bytes exported`);
});

journey("highlight text over its real geometry", async (page) => {
  await openFixture(page, "simple");
  await page.getByRole("button", { name: "Highlight" }).click();
  // Start inside the first line's glyphs and end inside the second line's.
  await dragOnPage(page, { x: 75, y: 86 }, { x: 400, y: 116 });
  await page.locator(".overlay-selection").first().waitFor({ timeout: 30_000 });
  const bytes = await exportAndCapture(page);
  const text = new TextDecoder("latin1").decode(bytes);
  if (!/\/Subtype\s*\/Highlight/.test(text)) throw new Error("no highlight in the export");
  if (!text.includes("/QuadPoints")) throw new Error("the highlight has no quad geometry");
  step("highlight", `${bytes.byteLength} bytes exported`);
});

journey("fill a form field and export it", async (page) => {
  await openFixture(page, "form");
  await page.getByRole("button", { name: "Forms" }).click();
  const field = page.getByRole("textbox", { name: /full_name/i }).first();
  await field.waitFor({ timeout: 30_000 });
  await field.fill("Ada Lovelace");
  const bytes = await exportAndCapture(page);
  const text = new TextDecoder("latin1").decode(bytes);
  if (!text.includes("/AcroForm")) throw new Error("the export lost the form");
  await writeFile(resolve(outDir, "e2e-form.pdf"), bytes);
  step("form fill", `${bytes.byteLength} bytes exported`);
});

journey("show document information and export sanitized metadata", async (page) => {
  await openFixture(page, "simple");
  await page.evaluate(() => {
    window.__e2eDownload = undefined;
  });
  await page.getByRole("button", { name: "Document information" }).click();
  const dialog = page.getByRole("dialog", { name: "Document information" });
  await dialog.getByText("Simple Text").waitFor({ timeout: 30_000 });
  await dialog.getByText("Fixture Generator").waitFor({ timeout: 30_000 });
  await dialog.getByRole("button", { name: /remove metadata and export/i }).click();
  await dialog
    .getByRole("group", { name: "Confirm metadata removal" })
    .getByRole("button", { name: "Remove metadata and export" })
    .click();
  await dialog.getByText(/verified after export/i).waitFor({ timeout: 30_000 });
  await page.waitForFunction(() => window.__e2eDownload !== undefined, undefined, {
    timeout: 30_000,
  });
  const bytes = await readCapturedBytes(page);
  const text = new TextDecoder("latin1").decode(bytes);
  if (!text.startsWith("%PDF-")) throw new Error("sanitized export is not a PDF");
  if (text.includes("Fixture Generator") || text.includes("Simple Text")) {
    throw new Error("metadata survived the sanitized export");
  }
  await writeFile(resolve(outDir, "e2e-sanitized.pdf"), bytes);
  step("metadata sanitization", `${bytes.byteLength} bytes rewritten and verified`);
});

journey("rotate and duplicate pages as document changes", async (page) => {
  await openFixture(page, "multipage");
  await page.getByRole("button", { name: "Organize" }).click();
  await page.getByText(/page 1 of 6/i).waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Rotate right" }).click();
  await page.getByText("90°").first().waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Duplicate pages" }).click();
  await page.getByText(/of 7/i).waitFor({ timeout: 30_000 });
  const bytes = await exportAndCapture(page);
  const text = new TextDecoder("latin1").decode(bytes);
  if (!/\/Count\s+7/.test(text)) throw new Error("the export does not have 7 pages");
  await writeFile(resolve(outDir, "e2e-pages.pdf"), bytes);
  step("page operations", `${bytes.byteLength} bytes exported`);
});

journey("reorder pages by dragging a thumbnail", async (page) => {
  await openFixture(page, "multipage");
  await page.getByRole("button", { name: "Organize" }).click();
  await page.locator(".thumb").first().waitFor({ timeout: 30_000 });
  const from = await page.locator(".thumb").last().boundingBox();
  const to = await page.locator(".thumb").first().boundingBox();
  if (from === null || to === null) throw new Error("thumbnails are not on screen");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(1500);
  const bytes = await exportAndCapture(page);
  const text = new TextDecoder("latin1").decode(bytes);
  if (!text.includes("/Type /Pages")) throw new Error("the export has no page tree");
  step("drag reorder", `${bytes.byteLength} bytes exported`);
});

journey("apply a redaction, rewrite and report success", async (page) => {
  await openFixture(page, "redaction-adversarial");
  await page
    .getByRole("navigation", { name: "Panels" })
    .getByRole("button", { name: "Redact" })
    .click();
  await page
    .getByRole("toolbar", { name: "Editing tools" })
    .getByRole("button", { name: "Redact" })
    .click();
  // Cover the two "Target line" rows (y≈75..128 pt) on page 1.
  await dragOnPage(page, { x: 95, y: 86 }, { x: 400, y: 116 });
  await page.getByText(/still in the document/i).waitFor({ timeout: 30_000 });

  await page.getByRole("button", { name: /apply 1 mark/i }).click();
  await page.getByRole("button", { name: "Apply and remove" }).click();
  // The app only reports success after reopening and verifying the export.
  await page.getByText(/verified after export/i).waitFor({ timeout: 45_000 });
  await page
    .getByRole("status")
    .filter({ hasText: /all changes/i })
    .waitFor({ timeout: 45_000 });

  const bytes = await readCapturedBytes(page);
  const text = new TextDecoder("latin1").decode(bytes);
  if (text.includes("CLASSIFIED")) throw new Error("the redacted text is in the output");
  await writeFile(resolve(outDir, "e2e-redacted.pdf"), bytes);
  step("redaction", `${bytes.byteLength} bytes rewritten and verified`);
});

journey("ask for a password, refuse a wrong one, then unlock", async (page) => {
  await page.goto(baseUrl);
  await page.setInputFiles("[data-e2e-open]", resolve(root, "test", "fixtures", "password.pdf"));
  await page.getByRole("dialog", { name: /password protected/i }).waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("alert").waitFor({ timeout: 30_000 });
  const password = page.locator('input[type="password"]');
  await password.click();
  await password.pressSequentially("secret-fixture");
  if (!(await password.evaluate((element) => element === document.activeElement))) {
    throw new Error("the password field lost focus while typing");
  }
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.locator(".page__image").first().waitFor({ timeout: 30_000 });
  await page.waitForFunction(
    () => {
      const img = document.querySelector(".page__image");
      return img instanceof HTMLImageElement && img.naturalWidth > 0;
    },
    undefined,
    { timeout: 30_000 },
  );
  step("password", "unlocked after a rejected attempt");
});

journey("undo and redo through the engine", async (page) => {
  await openFixture(page, "simple");
  await page.getByRole("button", { name: "Rectangle" }).click();
  await dragOnPage(page, { x: 100, y: 300 }, { x: 210, y: 360 });
  await page
    .getByRole("status")
    .filter({ hasText: /unsaved/i })
    .waitFor({ timeout: 30_000 });
  await page.locator("body").press("Control+z");
  await page.waitForTimeout(600);
  await page.locator("body").press("Control+y");
  await page.waitForTimeout(600);
  await page
    .getByRole("status")
    .filter({ hasText: /unsaved/i })
    .waitFor({ timeout: 30_000 });
  step("undo and redo", "rounded through the engine");
});

journey("open a second document and switch tabs", async (page) => {
  await openFixture(page, "simple");
  await page.setInputFiles("[data-e2e-open]", resolve(root, "test", "fixtures", "multipage.pdf"));
  await page.waitForFunction(
    () => {
      const tabs = [...document.querySelectorAll(".tabs__tab")];
      const multi = tabs.find((tab) => tab.textContent?.includes("multipage.pdf"));
      return tabs.length === 2 && multi?.getAttribute("aria-selected") === "true";
    },
    undefined,
    { timeout: 45_000 },
  );
  await page.locator('.page[data-page-index="0"]').first().waitFor({ timeout: 30_000 });
  const tabs = page.locator(".tabs__tab");
  if ((await tabs.count()) !== 2) throw new Error(`expected 2 tabs, got ${await tabs.count()}`);
  await tabs.filter({ hasText: "simple.pdf" }).locator("button.tabs__label").click();
  await page.waitForFunction(
    () => {
      const tab = [...document.querySelectorAll(".tabs__tab")].find((item) =>
        item.textContent?.includes("simple.pdf"),
      );
      return tab?.getAttribute("aria-selected") === "true";
    },
    undefined,
    { timeout: 30_000 },
  );
  await page.locator(".page").first().waitFor({ timeout: 30_000 });
  step("multiple documents", "two tabs, switched between them");
});

journey("dismiss search highlights by clicking outside the panel", async (page) => {
  await openFixture(page, "simple");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("the agreement");
  await page.getByRole("button", { name: "Find" }).click();
  await page.locator(".overlay-hit").first().waitFor({ timeout: 30_000 });

  // Click the page, well away from the search panel: the highlights go.
  // Stay inside the viewport: the canvas box extends past the fold.
  const canvas = page.locator(".page__canvas").first();
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("the page canvas is not on screen");
  const viewport = page.viewportSize();
  const clickY = Math.min(box.y + box.height * 0.7, (viewport?.height ?? 720) - 40);
  await page.mouse.click(box.x + box.width / 2, clickY);
  await page.waitForFunction(
    () => document.querySelectorAll(".overlay-hit").length === 0,
    undefined,
    { timeout: 30_000 },
  );

  // Escape dismisses them too.
  await page.getByRole("searchbox", { name: "Find in document" }).fill("agreement");
  await page.getByRole("button", { name: "Find" }).click();
  await page.locator(".overlay-hit").first().waitFor({ timeout: 30_000 });
  await page.getByRole("searchbox", { name: "Find in document" }).press("Escape");
  await page.waitForFunction(
    () => document.querySelectorAll(".overlay-hit").length === 0,
    undefined,
    { timeout: 30_000 },
  );
  step("search dismissal", "highlights clear on outside click and Escape");
});

journey("edit existing text in place and keep it after reopen", async (page) => {
  await openFixture(page, "simple");
  // Find the line through search so the click lands on real glyphs.
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Jane Doe");
  await page.getByRole("button", { name: "Find" }).click();
  const hit = page.locator(".overlay-hit").first();
  await hit.waitFor({ timeout: 30_000 });
  await hit.scrollIntoViewIfNeeded();
  const hitBox = await hit.boundingBox();
  if (hitBox === null) throw new Error("the search highlight is not on screen");
  const imageBefore = await page.locator(".page__image").first().getAttribute("src");
  await rememberPagePixels(page);
  await watchPageImageForBlanks(page);

  // No tool switch, no dialog: a plain click on the text (default Select
  // tool) enters in-place editing, quarter-width across the highlight so the
  // click lands inside the first word.
  await page.mouse.click(hitBox.x + hitBox.width * 0.25, hitBox.y + hitBox.height / 2);

  const editor = page.getByRole("textbox", { name: /Edit text on page/ });
  await editor.waitFor({ timeout: 30_000 });

  // The text is edited in place, not covered: opening the editor removes the
  // line's own glyphs from the page's render, and nothing is drawn over it.
  await page.waitForFunction(
    (previous) => {
      const img = document.querySelector(".page__image");
      return (
        img instanceof HTMLImageElement && img.complete && img.getAttribute("src") !== previous
      );
    },
    imageBefore,
    { timeout: 45_000 },
  );
  const imageOpen = await page.locator(".page__image").first().getAttribute("src");

  // The editor draws the line at its own type size, in its own font, so typing
  // does not change how the text looks. The fixture's line is 12 pt.
  const scale = await page
    .locator(".page__canvas")
    .first()
    .evaluate((canvas) => canvas.getBoundingClientRect().width / 612);
  const look = await editor.evaluate((element) => {
    const style = getComputedStyle(element);
    const ink = element.closest(".text-edit")?.querySelector(".text-edit__ink");
    const inkStyle = ink instanceof Element ? getComputedStyle(ink) : null;
    return {
      fontSize: parseFloat(style.fontSize),
      fontFamily: style.fontFamily,
      color: inkStyle?.color ?? style.color,
    };
  });
  if (Math.abs(look.fontSize - 12 * scale) > 0.8) {
    throw new Error(`the editor draws ${look.fontSize}px, the line is ${12 * scale}px`);
  }
  if (!/helvetica/i.test(look.fontFamily)) {
    throw new Error(`the editor falls back to ${look.fontFamily} instead of the line's font`);
  }

  // No chrome of any kind: the element is a window onto the line's own text, so
  // it must paint no background, border, shadow, padding or outline. A box
  // here would be drawn over the text the user is editing.
  const chrome = await editor.evaluate((element) => {
    const wrapper = element.closest(".text-edit");
    const style = getComputedStyle(element);
    const box = wrapper instanceof Element ? getComputedStyle(wrapper) : null;
    return {
      background: style.backgroundColor,
      border: style.borderTopWidth,
      shadow: style.boxShadow,
      padding: style.paddingTop,
      outline: style.outlineStyle,
      wrapperBackground: box?.backgroundColor,
      wrapperBorder: box?.borderTopWidth,
      wrapperShadow: box?.boxShadow,
      wrapperPadding: box?.paddingTop,
    };
  });
  const invisible = (value) =>
    /^rgba\(\d+, \d+, \d+, 0\)$/.test(value) ||
    value === "transparent" ||
    value === "none" ||
    value === "0px";
  for (const [name, value] of Object.entries(chrome)) {
    if (!invisible(value)) {
      throw new Error(`the editor draws chrome over the text: ${name} = ${value}`);
    }
  }
  // The caret keeps the line's own ink, so it does not introduce a colour. The
  // line's ink is near-black, sampled from the render: the exact level is the
  // renderer's, but it must be ink, not the editor's default colour.
  const caretColor = await editor.evaluate((element) => getComputedStyle(element).caretColor);
  const channels = /rgb\((\d+), (\d+), (\d+)\)/.exec(caretColor)?.slice(1).map(Number);
  if (channels === undefined || channels.some((value) => value > 16)) {
    throw new Error(`the caret is ${caretColor}, not the line's ink`);
  }
  if (await pageImageBlanked(page)) {
    throw new Error("the page image blanked while the line editor opened");
  }

  // The text sits exactly over the line's glyphs: the highlight drawn by search
  // marks the line's own box, and the editor's box must match it.
  const alignment = await editor.evaluate((element) => {
    const rect = element.closest(".text-edit").getBoundingClientRect();
    return { left: rect.left, top: rect.top, height: rect.height };
  });
  if (Math.abs(alignment.left - hitBox.x) > 1.5 || Math.abs(alignment.top - hitBox.y) > 1.5) {
    throw new Error(
      `the editor is at ${alignment.left},${alignment.top} but the line is at ` +
        `${hitBox.x},${hitBox.y}`,
    );
  }

  // Rewrite the line with itself (plus a space, which paints nothing): the
  // page must look the same afterwards — same font, size, colour, position,
  // with no box drawn around the text.
  // Shortcuts belong to the line while it is being typed in: "e" is an "e", not
  // a switch to the edit-text tool, and "+" is not a zoom keystroke.
  await editor.press("End");
  const toolBefore = await page.locator("[data-tool]").first().getAttribute("data-tool");
  await editor.type("e+");
  await editor.press("Backspace");
  await editor.press("Backspace");
  await editor.press("End");
  const toolAfter = await page.locator("[data-tool]").first().getAttribute("data-tool");
  if (toolBefore !== toolAfter) {
    throw new Error(`typing switched the tool from ${toolBefore} to ${toolAfter}`);
  }
  await editor.press("Escape");
  await page.locator(".text-edit").waitFor({ state: "detached", timeout: 45_000 });
  await page.waitForFunction(
    (previous) => {
      const img = document.querySelector(".page__image");
      return (
        img instanceof HTMLImageElement &&
        img.complete &&
        img.naturalWidth > 0 &&
        img.getAttribute("src") !== previous
      );
    },
    imageOpen,
    { timeout: 45_000 },
  );
  if (await pageImageBlanked(page)) {
    throw new Error("the page image blanked while the line was committed");
  }
  const fidelity = await comparePagePixels(page);
  if (fidelity.mean > 8 || fidelity.farRatio > 0.02) {
    throw new Error(
      `the replaced line does not look like the original: mean ${fidelity.mean.toFixed(2)}, ` +
        `${(fidelity.farRatio * 100).toFixed(1)}% of pixels differ`,
    );
  }

  // In-place editing: type over the word, then click elsewhere on the page —
  // the change is written without any dialog or confirm button.
  await page.mouse.click(hitBox.x + hitBox.width * 0.25, hitBox.y + hitBox.height / 2);
  const editorMid = page.getByRole("textbox", { name: /Edit text on page/ });
  await editorMid.waitFor({ timeout: 30_000 });
  await editorMid.fill("Jon Smythe was here");
  const canvas = page.locator(".page__canvas").first();
  const canvasBox = await canvas.boundingBox();
  if (canvasBox === null) throw new Error("the page canvas is not on screen");
  const viewport = page.viewportSize();
  await page.mouse.click(
    canvasBox.x + canvasBox.width / 2,
    Math.min(canvasBox.y + canvasBox.height * 0.7, (viewport?.height ?? 720) - 40),
  );
  await page
    .getByRole("status")
    .filter({ hasText: /unsaved/i })
    .waitFor({ timeout: 45_000 });
  await page.locator(".text-edit").waitFor({ state: "detached", timeout: 45_000 });

  // A second edit committed with Escape: Escape saves the line, it does not
  // discard the typing.
  await page.mouse.click(hitBox.x + hitBox.width * 0.25, hitBox.y + hitBox.height / 2);
  const editor2 = page.getByRole("textbox", { name: /Edit text on page/ });
  await editor2.waitFor({ timeout: 30_000 });
  await editor2.press("End");
  await editor2.type(" today");
  await editor2.press("Escape");
  await page.locator(".text-edit").waitFor({ state: "detached", timeout: 45_000 });

  // Export runs the replacement verification before reporting success.
  const bytes = await exportAndCapture(page);
  await mkdir(outDir, { recursive: true });
  await writeFile(resolve(outDir, "e2e-textedit.pdf"), bytes);

  // Reopen the exported file: the new line is searchable content, the old one is gone.
  await page.goto(baseUrl);
  await page.getByRole("heading", { name: /open a pdf/i }).waitFor({ timeout: 30_000 });
  await page.setInputFiles("[data-e2e-open]", resolve(outDir, "e2e-textedit.pdf"));
  await page.locator(".page__image").first().waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Jon Smythe was here today");
  await page.getByRole("button", { name: "Find" }).click();
  await page.getByText(/1 match/).waitFor({ timeout: 30_000 });
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Jane Doe");
  await page.getByRole("button", { name: "Find" }).click();
  await page.getByText(/no match for/i).waitFor({ timeout: 30_000 });
  step(
    "text replacement",
    `edited in place, page matched to ${fidelity.mean.toFixed(2)}/255 after the rewrite, ` +
      `verified after reopen (${bytes.byteLength} bytes)`,
  );
});

journey("edit existing text with Romanian diacritics and keep the glyphs", async (page) => {
  await openFixture(page, "simple");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Jane Doe");
  await page.getByRole("button", { name: "Find" }).click();
  const hit = page.locator(".overlay-hit").first();
  await hit.waitFor({ timeout: 30_000 });
  await hit.scrollIntoViewIfNeeded();
  const hitBox = await hit.boundingBox();
  if (hitBox === null) throw new Error("the line to edit is not on screen");
  await page.mouse.click(hitBox.x + hitBox.width * 0.25, hitBox.y + hitBox.height / 2);
  const editor = page.getByRole("textbox", { name: /Edit text on page/ });
  await editor.waitFor({ timeout: 30_000 });
  const romanian = "România: Școală cu ș și ț, ă â î";
  await editor.fill(romanian);
  await editor.press("Escape");
  await page.locator(".text-edit").waitFor({ state: "detached", timeout: 45_000 });

  const bytes = await exportAndCapture(page);
  await mkdir(outDir, { recursive: true });
  await writeFile(resolve(outDir, "e2e-romanian.pdf"), bytes);

  await page.goto(baseUrl);
  await page.getByRole("heading", { name: /open a pdf/i }).waitFor({ timeout: 30_000 });
  await page.setInputFiles("[data-e2e-open]", resolve(outDir, "e2e-romanian.pdf"));
  await page.waitForFunction(
    () => {
      const img = document.querySelector(".page__image");
      return img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0;
    },
    undefined,
    { timeout: 45_000 },
  );
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Școală cu ș și ț");
  await page.getByRole("button", { name: "Find" }).click();
  await page.getByText(/1 match/).waitFor({ timeout: 30_000 });
  step(
    "Romanian text edit",
    `ș, ț and accented vowels survived export and reopen (${bytes.byteLength} bytes)`,
  );
});

journey("delete a line of text and keep it gone", async (page) => {
  await openFixture(page, "simple");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Sample Document");
  await page.getByRole("button", { name: "Find" }).click();
  const hit = page.locator(".overlay-hit").first();
  await hit.waitFor({ timeout: 30_000 });
  await hit.scrollIntoViewIfNeeded();
  const hitBox = await hit.boundingBox();
  if (hitBox === null) throw new Error("the search highlight is not on screen");
  await page.mouse.click(hitBox.x + hitBox.width * 0.25, hitBox.y + hitBox.height / 2);
  const editor = page.getByRole("textbox", { name: /Edit text on page/ });
  await editor.waitFor({ timeout: 45_000 });
  // Empty the line: the glyphs are already gone from the page, and nothing is
  // written back, so the line is deleted rather than left half drawn.
  await editor.fill("");
  await editor.press("Escape");
  await page.locator(".text-edit").waitFor({ state: "detached", timeout: 45_000 });
  const bytes = await exportAndCapture(page);
  await writeFile(resolve(outDir, "e2e-textdelete.pdf"), bytes);

  // The export verifies the deletion and reopens: the line must be gone.
  await page.goto(baseUrl);
  await page.getByRole("heading", { name: /open a pdf/i }).waitFor({ timeout: 30_000 });
  await page.setInputFiles("[data-e2e-open]", resolve(outDir, "e2e-textdelete.pdf"));
  await page.locator(".page__image").first().waitFor({ timeout: 45_000 });
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Sample Document");
  await page.getByRole("button", { name: "Find" }).click();
  await page.getByText(/no match for/i).waitFor({ timeout: 45_000 });
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Jane Doe");
  await page.getByRole("button", { name: "Find" }).click();
  await page.getByText(/1 match/i).waitFor({ timeout: 45_000 });
  step("line deletion", "empty line deleted, the rest of the page intact");
});

journey("an edit to one page redraws only that page", async (page) => {
  await openFixture(page, "multipage");
  // A tall stage so two pages are on screen at once: a page that should not
  // redraw is then visible while the edited one is drawn again.
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Chapter 1");
  await page.getByRole("button", { name: "Find" }).click();
  const hit = page.locator(".overlay-hit").first();
  await hit.waitFor({ timeout: 30_000 });
  await hit.scrollIntoViewIfNeeded();
  const hitBox = await hit.boundingBox();
  if (hitBox === null) throw new Error("the search highlight is not on screen");

  await page.setViewportSize({ width: 1280, height: 1800 });
  // A resize redraws every page as the stage settles; wait for the drawing to
  // stop before snapshotting, so what is counted afterwards is the edit's work.
  await page.evaluate(
    () =>
      new Promise((done) => {
        const stable = () => {
          const images = Array.from(document.querySelectorAll(".page__image"));
          const open = images.filter(
            (image) => image instanceof HTMLImageElement && !image.complete,
          );
          return open.length === 0;
        };
        let last = "";
        let calm = 0;
        const tick = () => {
          const signature = Array.from(document.querySelectorAll(".page__image"))
            .map((image) => image.getAttribute("src"))
            .join("|");
          if (signature === last && stable()) calm += 1;
          else calm = 0;
          last = signature;
          if (calm >= 3) done(undefined);
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );
  const images = () =>
    page.evaluate(() =>
      Array.from(document.querySelectorAll(".page__image")).map(
        (image) => image.getAttribute("src") ?? "",
      ),
    );
  const before = await images();
  if (before.length < 2) throw new Error("expected two pages on screen");

  await page.mouse.click(hitBox.x + hitBox.width * 0.25, hitBox.y + hitBox.height / 2);
  const editor = page.getByRole("textbox", { name: /Edit text on page/ });
  await editor.waitFor({ timeout: 30_000 });
  // The edited page must be drawn again: its glyphs changed.
  await page.waitForFunction(
    (previous) => {
      const images = Array.from(document.querySelectorAll(".page__image"));
      return (
        images.length > 0 &&
        (images[0].getAttribute("src") ?? "") !== previous[0] &&
        images[0].complete
      );
    },
    before,
    { timeout: 45_000 },
  );

  const afterOpen = await images();
  const redrawn = afterOpen.filter((src, index) => src !== before[index]).length;
  if (redrawn > 1) {
    throw new Error(`opening a line edit redrew ${redrawn} pages, expected 1`);
  }

  await editor.press("Escape");
  await page.locator(".text-edit").waitFor({ state: "detached", timeout: 45_000 });
  await page.waitForFunction(
    (previous) => {
      const images = Array.from(document.querySelectorAll(".page__image"));
      return (
        images.length > 0 &&
        (images[0].getAttribute("src") ?? "") !== previous[0] &&
        images[0].complete
      );
    },
    afterOpen,
    { timeout: 45_000 },
  );
  const afterCommit = await images();
  const redrawnAgain = afterCommit.filter((src, index) => src !== afterOpen[index]).length;
  if (redrawnAgain > 1) {
    throw new Error(`committing a line edit redrew ${redrawnAgain} pages, expected 1`);
  }
  step("one page, one redraw", `open and commit each redrew 1 of ${before.length} pages`);
});

journey("stay usable after a failed search", async (page) => {
  await openFixture(page, "simple");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("nothingmatcheshere");
  await page.getByRole("button", { name: "Find" }).click();
  await page.getByText(/no match for/i).waitFor({ timeout: 30_000 });
  await page.locator(".page__image").first().waitFor();
  step("recovery", "still usable after an empty search");
});

journey("relayout on a phone-sized viewport", async (page) => {
  await openFixture(page, "multipage");
  await page.setViewportSize({ width: 390, height: 780 });
  await page.waitForTimeout(400);
  const stage = await page.locator(".stage").boundingBox();
  if (stage === null || stage.width > 390) throw new Error("the stage did not fit the viewport");
  const toolbar = await page.locator(".toolbar").first().boundingBox();
  if (toolbar === null) throw new Error("the toolbar is not reachable");
  step("responsive", "phone viewport, toolbar reachable");
});

journey("edit and save on the phone layout", async (page) => {
  await openFixture(page, "simple");
  await page.setViewportSize({ width: 390, height: 780 });
  // The phone layout: a mobile shell, not the desktop one.
  await page.waitForFunction(() => document.querySelector(".mobile") !== null, undefined, {
    timeout: 30_000,
  });
  const shape = await page.evaluate(() => ({
    tools: document.querySelectorAll(".mobile__tools .icon-btn").length,
    tabs: document.querySelectorAll(".mobile__tab").length,
    pageWidth: document.querySelector(".page")?.getBoundingClientRect().width ?? 0,
    fits: document.documentElement.scrollWidth <= 390,
    smallTargets: Array.from(
      document.querySelectorAll(".mobile__bar .icon-btn, .mobile__tab, .mobile__tools .icon-btn"),
    ).filter((element) => element.getBoundingClientRect().height < 44).length,
  }));
  if (shape.tools !== 14) throw new Error(`${shape.tools} tools on the phone strip, expected 14`);
  if (shape.tabs !== 6) throw new Error(`${shape.tabs} sections on the phone, expected 6`);
  if (!shape.fits || shape.pageWidth > 390) throw new Error("the phone layout overflows sideways");
  if (shape.smallTargets > 0) throw new Error(`${shape.smallTargets} touch targets below 44 px`);
  // Android Chrome's Auto Dark Theme would recolour the editor text white on
  // the still-white PDF page. `only light` (meta + root CSS) opts the app out;
  // its own dark theme is declared explicitly instead.
  const colourScheme = await page.evaluate(() => ({
    meta: document.querySelector('meta[name="color-scheme"]')?.getAttribute("content"),
    root: getComputedStyle(document.documentElement).colorScheme,
  }));
  if (colourScheme.meta !== "only light") {
    throw new Error(`the page does not opt out of Auto Dark Theme: meta is ${colourScheme.meta}`);
  }
  if (!/\bonly\b/.test(colourScheme.root) || !/\blight\b/.test(colourScheme.root)) {
    throw new Error(`the root color-scheme is ${colourScheme.root}, not light only`);
  }
  const touchAction = await page
    .locator(".page__canvas")
    .first()
    .evaluate((canvas) => getComputedStyle(canvas).touchAction);
  if (!touchAction.includes("pinch-zoom") && !touchAction.includes("manipulation")) {
    throw new Error(`the phone page blocks pinch zoom: touch-action is ${touchAction}`);
  }
  step("phone layout", "fitted page, 14 tools, 6 sections, 44 px targets, pinch enabled");

  // One finger dragging with Select does not paint the yellow selection
  // rectangle over the page; the browser owns scroll and pinch.
  const touchCanvas = page.locator(".page__canvas").first();
  const touchBox = await touchCanvas.boundingBox();
  if (touchBox === null) throw new Error("the phone page is not on screen");
  await page.evaluate(
    ({ x, y }) => {
      const canvas = document.querySelector(".page__canvas");
      canvas.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          pointerId: 51,
          pointerType: "touch",
          isPrimary: true,
          clientX: x,
          clientY: y,
          button: 0,
          buttons: 1,
        }),
      );
    },
    { x: touchBox.x + touchBox.width * 0.5, y: touchBox.y + 90 },
  );
  await page.evaluate(
    ({ x, y }) => {
      const canvas = document.querySelector(".page__canvas");
      canvas.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          pointerId: 51,
          pointerType: "touch",
          isPrimary: true,
          clientX: x,
          clientY: y,
          button: 0,
          buttons: 1,
        }),
      );
    },
    { x: touchBox.x + touchBox.width * 0.2, y: touchBox.y + 160 },
  );
  await page.waitForTimeout(80);
  const dragRects = await page.locator(".overlay-drag").count();
  await page.evaluate(
    ({ x, y }) => {
      const canvas = document.querySelector(".page__canvas");
      canvas.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          cancelable: true,
          pointerId: 51,
          pointerType: "touch",
          isPrimary: true,
          clientX: x,
          clientY: y,
          button: 0,
          buttons: 0,
        }),
      );
    },
    { x: touchBox.x + touchBox.width * 0.2, y: touchBox.y + 160 },
  );
  if (dragRects > 0) throw new Error("a touch drag painted a selection rectangle");

  // Search floats over the page instead of covering it: the point of searching
  // is to see what was found, and where.
  await page.locator(".mobile__tab", { hasText: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Jane Doe");
  await page.getByRole("button", { name: "Find" }).click();
  const float = page.locator(".mobile__sheet--float");
  await float.waitFor({ timeout: 30_000 });
  if ((await float.boundingBox()) === null) throw new Error("the search sheet is not on screen");
  const sheetTop = (await float.boundingBox()).y;
  const pageBox = await page.locator(".page__canvas").first().boundingBox();
  if (pageBox === null || sheetTop <= pageBox.y) {
    throw new Error("the search sheet covers the page instead of floating over the controls");
  }

  const hit = page.locator(".overlay-hit").first();
  await hit.waitFor({ timeout: 30_000 });
  await hit.scrollIntoViewIfNeeded();
  const hitBox = await hit.boundingBox();
  if (hitBox === null) throw new Error("the search highlight is not on screen");
  // A finger, not a mouse: the phone layout drives touch input.
  const phoneImageBefore = await page.locator(".page__image").first().getAttribute("src");
  await watchPageImageForBlanks(page);
  await page.touchscreen.tap(hitBox.x + hitBox.width * 0.25, hitBox.y + hitBox.height / 2);
  const editor = page.getByRole("textbox", { name: /Edit text on page/ });
  await editor.waitFor({ timeout: 30_000 });
  const look = await editor.evaluate((element) => {
    const style = getComputedStyle(element);
    const inkElement = element.closest(".text-edit")?.querySelector(".text-edit__ink");
    const ink = inkElement instanceof Element ? getComputedStyle(inkElement) : null;
    return {
      size: parseFloat(style.fontSize),
      family: style.fontFamily,
      color: ink?.color ?? "",
      fill: ink?.webkitTextFillColor ?? "",
      caret: style.caretColor,
      inputColor: style.color,
      inputFill: style.webkitTextFillColor,
      scheme: style.colorScheme,
      forced: style.forcedColorAdjust,
    };
  });
  if (!/helvetica/i.test(look.family)) throw new Error(`the phone editor uses ${look.family}`);
  if (look.size < 8) throw new Error(`the phone editor draws ${look.size}px text`);
  const inkChannels = /rgb\((\d+), (\d+), (\d+)\)/.exec(look.color)?.slice(1).map(Number);
  if (inkChannels === undefined || inkChannels.some((value) => value > 16)) {
    throw new Error(`the phone editor draws invisible ${look.color} text`);
  }
  if (look.fill !== look.color) {
    throw new Error(`the phone editor fill ${look.fill} disagrees with its ink ${look.color}`);
  }
  if (look.caret !== look.color) {
    throw new Error(`the phone editor caret ${look.caret} disagrees with its ink ${look.color}`);
  }
  // The textarea is only the input layer: its own glyphs must stay transparent
  // so a browser that recolours form controls cannot paint over the line.
  const transparent = (value) => value === "rgba(0, 0, 0, 0)" || value === "transparent";
  if (!transparent(look.inputColor) || !transparent(look.inputFill)) {
    throw new Error(
      `the phone editor's input layer paints ${look.inputColor}/${look.inputFill} over the line`,
    );
  }
  if (!/\bonly\b/.test(look.scheme) || !/\blight\b/.test(look.scheme)) {
    throw new Error(`the phone editor does not pin its colour scheme: ${look.scheme}`);
  }
  if (look.forced !== "none") {
    throw new Error(`the phone editor allows forced colour adjustment: ${look.forced}`);
  }
  if (await pageImageBlanked(page)) {
    throw new Error("the phone page blanked while the line editor opened");
  }
  await page.waitForFunction(
    (previous) => {
      const img = document.querySelector(".page__image");
      return (
        img instanceof HTMLImageElement &&
        img.complete &&
        img.naturalWidth > 0 &&
        img.getAttribute("src") !== previous
      );
    },
    phoneImageBefore,
    { timeout: 45_000 },
  );
  const phoneImageOpen = await page.locator(".page__image").first().getAttribute("src");
  await editor.fill("Edited with a finger");
  await editor.press("Escape");
  await page.locator(".text-edit").waitFor({ state: "detached", timeout: 45_000 });
  await page.waitForFunction(
    (previous) => {
      const img = document.querySelector(".page__image");
      return (
        img instanceof HTMLImageElement &&
        img.complete &&
        img.naturalWidth > 0 &&
        img.getAttribute("src") !== previous
      );
    },
    phoneImageOpen,
    { timeout: 45_000 },
  );
  if (await pageImageBlanked(page)) {
    throw new Error("the phone page blanked while the line was committed");
  }

  // Saving from the phone: the primary button saves in the browser, and the
  // destinations are the same three, named the same way.
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page
    .getByRole("status")
    .filter({ hasText: /all changes saved/i })
    .waitFor({ timeout: 90_000 });
  await page.getByRole("button", { name: "Save options" }).click();
  const destinations = page.getByRole("dialog", { name: "Save options" });
  await destinations.waitFor({ timeout: 30_000 });
  await destinations.getByRole("menuitem", { name: /Save in this browser/ }).waitFor();
  await destinations.getByRole("menuitem", { name: /Download a copy/ }).waitFor();
  // It must be painted above the document stage and tools, not merely exist
  // in the DOM below them.
  const sheetOnTop = await destinations.evaluate((sheet) => {
    const rect = sheet.getBoundingClientRect();
    const hit = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + Math.min(80, rect.height / 2),
    );
    return hit !== null && sheet.contains(hit);
  });
  if (!sheetOnTop) throw new Error("the phone save sheet opens behind the page");
  const disk = destinations.getByRole("menuitem", { name: /Save over/ });
  if (await disk.isEnabled()) throw new Error("save-over-disk offered without a writable handle");
  // A real tap on the download item: the sheet must stay open through
  // pointerdown, run the download, and close itself rather than passing the
  // pointerup/click through to the section bar (whose Organize tab sits behind
  // the sheet at the bottom of the screen).
  const download = destinations.getByRole("menuitem", { name: /Download a copy/ });
  const downloadBox = await download.boundingBox();
  if (downloadBox === null) throw new Error("the phone download option is not on screen");
  await page.evaluate(() => {
    window.__e2eDownload = undefined;
  });
  await page.touchscreen.tap(
    downloadBox.x + downloadBox.width / 2,
    downloadBox.y + downloadBox.height / 2,
  );
  await page.waitForFunction(() => window.__e2eDownload !== undefined, undefined, {
    timeout: 30_000,
  });
  const downloaded = await readCapturedBytes(page);
  if (String.fromCharCode(...downloaded.slice(0, 5)) !== "%PDF-") {
    throw new Error("the phone download did not produce PDF bytes");
  }
  await destinations.waitFor({ state: "detached", timeout: 10_000 });
  if ((await page.getByRole("dialog", { name: /Organize/i }).count()) > 0) {
    throw new Error("tapping download opened the Organize panel behind the sheet");
  }

  // Reopen it from the library on the phone: the edit is in the document.
  await page.goto(baseUrl);
  await page.getByRole("heading", { name: /open a pdf/i }).waitFor({ timeout: 30_000 });
  await page.locator(".mobile__recent li > button").first().click();
  await page.locator(".page__image").first().waitFor({ timeout: 60_000 });
  await page.locator(".mobile__tab", { hasText: "Search" }).click();
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Edited with a finger");
  await page.getByRole("button", { name: "Find" }).click();
  await page.getByText(/1 match/i).waitFor({ timeout: 30_000 });
  await page.getByRole("searchbox", { name: "Find in document" }).fill("Jane Doe");
  await page.getByRole("button", { name: "Find" }).click();
  await page.getByText(/no match for/i).waitFor({ timeout: 30_000 });
  step("phone journey", "tapped a line, edited in place, saved, reopened the saved copy");
});

journey("edit two different lines one after the other", async (page) => {
  await openFixture(page, "simple");
  await page.getByRole("button", { name: "Search" }).click();
  const search = page.getByRole("searchbox", { name: "Find in document" });
  await search.fill("Sample Document");
  await page.getByRole("button", { name: "Find" }).click();
  const firstHit = page.locator(".overlay-hit").first();
  await firstHit.waitFor({ timeout: 30_000 });
  await firstHit.scrollIntoViewIfNeeded();
  const firstBox = await firstHit.boundingBox();
  if (firstBox === null) throw new Error("the first line is not on screen");
  await page.mouse.click(firstBox.x + firstBox.width * 0.25, firstBox.y + firstBox.height / 2);
  const firstEditor = page.getByRole("textbox", { name: /Edit text on page/ });
  await firstEditor.waitFor({ timeout: 30_000 });
  await firstEditor.fill("Sample Heading");
  // Click straight on another line while the first commit is still landing.
  const canvas = page.locator(".page__canvas").first();
  const canvasBox = await canvas.boundingBox();
  if (canvasBox === null) throw new Error("the page is not on screen");
  await page.mouse.click(
    canvasBox.x + (80 / 612) * canvasBox.width,
    canvasBox.y + (128 / 792) * canvasBox.height,
  );
  const secondEditor = page.getByRole("textbox", { name: /Edit text on page/ });
  await secondEditor.waitFor({ timeout: 30_000 });
  await secondEditor.fill("This fixture was edited twice.");
  await secondEditor.press("Escape");
  await page.locator(".text-edit").waitFor({ state: "detached", timeout: 45_000 });
  const alerts = await page.locator(".text-edit__error").allInnerTexts();
  if (alerts.length > 0) throw new Error(`second edit failed: ${alerts.join("; ")}`);
  const bytes = await exportAndCapture(page);
  await mkdir(outDir, { recursive: true });
  await writeFile(resolve(outDir, "e2e-two-edits.pdf"), bytes);

  // Both edits must be in the exported bytes, verified on reopen, while the
  // two original lines are gone.
  await page.goto(baseUrl);
  await page.getByRole("heading", { name: /open a pdf/i }).waitFor({ timeout: 30_000 });
  await page.setInputFiles("[data-e2e-open]", resolve(outDir, "e2e-two-edits.pdf"));
  await page.locator(".page__image").first().waitFor({ timeout: 45_000 });
  await page.getByRole("button", { name: "Search" }).click();
  const reopenedSearch = page.getByRole("searchbox", { name: "Find in document" });
  for (const text of ["Sample Heading", "This fixture was edited twice."]) {
    await reopenedSearch.fill(text);
    await page.getByRole("button", { name: "Find" }).click();
    await page.getByText(/1 match/).waitFor({ timeout: 30_000 });
  }
  for (const text of ["Sample Document", "This fixture contains nothing"]) {
    await reopenedSearch.fill(text);
    await page.getByRole("button", { name: "Find" }).click();
    await page.getByText(/no match for/i).waitFor({ timeout: 30_000 });
  }
  step(
    "two edits",
    `both lines written, saved and verified after reopen (${bytes.byteLength} bytes)`,
  );
});

journey("edit unusually formatted lines in place without changing them", async (page) => {
  await openFixture(page, "formatted");
  await page.getByRole("button", { name: "Search" }).click();
  const search = page.getByRole("searchbox", { name: "Find in document" });
  const lines = [
    {
      text: "System Heading in Times Bold",
      family: /Times/,
      weight: "700",
      style: "normal",
      size: 17.5,
      color: [140, 14, 14],
    },
    {
      text: "Blue Helvetica with spacing",
      family: /Helvetica/,
      weight: "400",
      style: "normal",
      size: 12,
      color: [4, 66, 192],
    },
    {
      text: "Courier scaled and tracked",
      family: /Courier/,
      weight: "400",
      style: "normal",
      size: 10.5,
      color: [3, 66, 191],
      scaleX: 0.8,
    },
    {
      text: "Italic Times line",
      family: /Times/,
      weight: "400",
      style: "italic",
      size: 13,
      color: [56, 118, 56],
    },
    {
      text: "Second plain line target",
      family: /Helvetica/,
      weight: "400",
      style: "normal",
      size: 11,
      color: [3, 3, 3],
    },
    {
      text: "Mixed plain bold red tail",
      family: /Helvetica/,
      weight: "400",
      style: "normal",
      size: 12,
      color: [3, 3, 3],
    },
    {
      text: "Rotated line on page",
      family: /Helvetica/,
      weight: "400",
      style: "normal",
      size: 12,
      color: [3, 3, 3],
      rotation: 315,
    },
  ];
  const scale = await page
    .locator(".page__canvas")
    .first()
    .evaluate((canvas) => canvas.getBoundingClientRect().width / 612);
  async function openLine(text) {
    await search.fill(text);
    await page.getByRole("button", { name: "Find" }).click();
    const hit = page.locator(".overlay-hit").first();
    await hit.waitFor({ timeout: 30_000 });
    await hit.scrollIntoViewIfNeeded();
    const point = await hit.evaluate((polygon) => {
      const points = polygon.points;
      const matrix = polygon.getScreenCTM();
      if (matrix === null || points.numberOfItems === 0) {
        throw new Error("the search highlight has no geometry");
      }
      let x = 0;
      let y = 0;
      for (let index = 0; index < points.numberOfItems; index++) {
        const corner = points.getItem(index);
        x += matrix.a * corner.x + matrix.c * corner.y + matrix.e;
        y += matrix.b * corner.x + matrix.d * corner.y + matrix.f;
      }
      return { x: x / points.numberOfItems, y: y / points.numberOfItems };
    });
    const imageBefore = await page.locator(".page__image").first().getAttribute("src");
    await rememberPagePixels(page);
    await page.mouse.click(point.x, point.y);
    const editor = page.getByRole("textbox", { name: /Edit text on page/ });
    await editor.waitFor({ timeout: 30_000 });
    await page.waitForFunction(
      (previous) => {
        const img = document.querySelector(".page__image");
        return (
          img instanceof HTMLImageElement && img.complete && img.getAttribute("src") !== previous
        );
      },
      imageBefore,
      { timeout: 45_000 },
    );
    const imageOpen = await page.locator(".page__image").first().getAttribute("src");
    return { editor, imageOpen };
  }
  async function commitEditor(editor, imageOpen) {
    await editor.press("Escape");
    await page.locator(".text-edit").waitFor({ state: "detached", timeout: 45_000 });
    const alerts = await page.locator(".text-edit__error").allInnerTexts();
    if (alerts.length > 0) throw new Error(`line edit failed: ${alerts.join("; ")}`);
    await page.waitForFunction(
      (previous) => {
        const img = document.querySelector(".page__image");
        return (
          img instanceof HTMLImageElement &&
          img.complete &&
          img.naturalWidth > 0 &&
          img.getAttribute("src") !== previous
        );
      },
      imageOpen,
      { timeout: 45_000 },
    );
  }

  for (const line of lines) {
    const { editor, imageOpen } = await openLine(line.text);
    const look = await editor.evaluate((element) => {
      const style = getComputedStyle(element);
      const wrapper = element.closest(".text-edit");
      const ink = wrapper instanceof Element ? wrapper.querySelector(".text-edit__ink") : null;
      const inkStyle = ink instanceof Element ? getComputedStyle(ink) : null;
      return {
        family: style.fontFamily,
        weight: style.fontWeight,
        style: style.fontStyle,
        size: parseFloat(style.fontSize),
        color: inkStyle?.color ?? style.color,
        caret: style.caretColor,
        transform: wrapper instanceof Element ? getComputedStyle(wrapper).transform : "none",
      };
    });
    const colors = /rgb\((\d+), (\d+), (\d+)\)/.exec(look.color)?.slice(1).map(Number);
    if (
      !line.family.test(look.family) ||
      look.weight !== line.weight ||
      look.style !== line.style ||
      Math.abs(look.size - line.size * scale) > 0.8 ||
      colors === undefined ||
      colors.some((value, index) => Math.abs(value - line.color[index]) > 8)
    ) {
      throw new Error(`wrong look while editing ${line.text}: ${JSON.stringify(look)}`);
    }
    const caret = /rgb\((\d+), (\d+), (\d+)\)/.exec(look.caret)?.slice(1).map(Number);
    if (
      caret === undefined ||
      caret.some((value, index) => Math.abs(value - line.color[index]) > 16)
    ) {
      throw new Error(`the caret for ${line.text} is ${look.caret}, not its ink`);
    }
    const matrixText = /matrix\(([^)]+)\)/.exec(look.transform)?.[1];
    const matrix = matrixText?.split(",").map(Number);
    if (line.scaleX !== undefined) {
      if (matrix === undefined || Math.abs(matrix[0] - line.scaleX) > 0.05) {
        throw new Error(`${line.text} lost its horizontal scale: ${look.transform}`);
      }
    }
    if (line.rotation !== undefined) {
      const angle =
        matrix === undefined || matrix[0] === undefined || matrix[1] === undefined
          ? NaN
          : (Math.atan2(matrix[1], matrix[0]) * 180) / Math.PI;
      const expected = line.rotation > 180 ? line.rotation - 360 : line.rotation;
      if (!Number.isFinite(angle) || Math.abs(angle - expected) > 1) {
        throw new Error(`${line.text} lost its rotation: ${look.transform}`);
      }
    }
    await commitEditor(editor, imageOpen);
    const fidelity = await comparePagePixels(page);
    if (fidelity.mean > 8 || fidelity.farRatio > 0.02) {
      throw new Error(
        `${line.text} changed after an unchanged edit: mean ${fidelity.mean.toFixed(2)}, ` +
          `${(fidelity.farRatio * 100).toFixed(1)}% of pixels differ`,
      );
    }
    step(`unchanged ${line.text}`, `${fidelity.mean.toFixed(2)}/255 mean pixel difference`);
  }

  // An actual edit appends text to the mixed and rotated lines; the saved copy
  // must hold the updated lines and keep them searchable.
  for (const text of [
    "System Heading in Times Bold",
    "Mixed plain bold red tail",
    "Rotated line on page",
  ]) {
    const { editor, imageOpen } = await openLine(text);
    await editor.fill(`${text} edited`);
    await commitEditor(editor, imageOpen);
  }
  const bytes = await exportAndCapture(page);
  await mkdir(outDir, { recursive: true });
  await writeFile(resolve(outDir, "e2e-formatted-edited.pdf"), bytes);

  await page.goto(baseUrl);
  await page.getByRole("heading", { name: /open a pdf/i }).waitFor({ timeout: 30_000 });
  await page.setInputFiles("[data-e2e-open]", resolve(outDir, "e2e-formatted-edited.pdf"));
  await page.locator(".page__image").first().waitFor({ timeout: 45_000 });
  await page.getByRole("button", { name: "Search" }).click();
  const reopenedSearch = page.getByRole("searchbox", { name: "Find in document" });
  for (const text of [
    "System Heading in Times Bold edited",
    "Mixed plain bold red tail edited",
    "Rotated line on page edited",
  ]) {
    await reopenedSearch.fill(text);
    await page.getByRole("button", { name: "Find" }).click();
    await page.getByText(/1 match/).waitFor({ timeout: 30_000 });
  }
  step(
    "formatted lines",
    `7 unchanged rewrites stayed at the original pixels; edited lines reopened (${bytes.byteLength} bytes)`,
  );
});

/* ------------------------------------------------------------------ */
/* Run every declared journey                                           */
/* ------------------------------------------------------------------ */

const browser = await (
  browserName === "chromium" ? chromium : browserName === "webkit" ? webkit : firefox
).launch({ headless: true });

console.log(`--- end-to-end journeys (${browserName}) ---`);
const started = Date.now();

// Each journey gets its own context: its own IndexedDB (the library journeys
// write to it), its own page, and its own in-page download capture. Journeys
// share nothing but the process, so several run at once.
const workers = Math.max(1, Number(process.env.E2E_WORKERS ?? 3));
let cursor = 0;
const worker = async () => {
  const run = async () => {
    const item = journeys[cursor];
    if (item === undefined) return;
    cursor += 1;
    // Touch is on: a journey that exercises the phone layout taps, and a tap is
    // not a mouse click (they dispatch different events, which is what a real
    // finger produces).
    const context = await browser.newContext({ hasTouch: true });
    const page = await context.newPage();
    await installDownloadCapture(page);
    // A journey's own `step(...)` lines are its detail; the runner reports the
    // journey only when it did not print one, so the output stays one line per
    // journey even with several running at once.
    const printed = { lines: 0 };
    const write = process.stdout.write.bind(process.stdout);
    const capture = (chunk, ...rest) => {
      printed.lines += String(chunk).split("\n").length - 1;
      return write(chunk, ...rest);
    };
    try {
      process.stdout.write = capture;
      const startedAt = Date.now();
      await item.fn(page);
      passed += 1;
      if (printed.lines === 0) {
        write(`  ok   ${item.name} — ${((Date.now() - startedAt) / 1000).toFixed(1)}s\n`);
      }
    } catch (error) {
      fail(item.name, error);
    } finally {
      process.stdout.write = write;
      await context.close();
    }
    await run();
  };
  await run();
};

await Promise.all(Array.from({ length: Math.min(workers, journeys.length) }, worker));
await browser.close();

const elapsed = Math.round((Date.now() - started) / 1000);
console.log(
  `\n${passed}/${journeys.length} journeys passed in ${elapsed}s` +
    (failed > 0
      ? `\n${failures.map((failure) => `  ${failure.name}: ${failure.error?.message ?? failure.error}`).join("\n")}`
      : ""),
);
process.exit(failed > 0 ? 1 : 0);
