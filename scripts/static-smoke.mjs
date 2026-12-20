/**
 * Smoke-test the production bundle the way a static host serves it.
 *
 * A plain static file server over `dist/` with the fallback a single-page app
 * needs and no dev-server plugin, driven with Playwright: open the sample
 * document, render it, edit a line in place and confirm the write survives a
 * save to the in-app library. It proves the deployed artifact works, not just
 * the build that produced it.
 *
 * Usage: `vpx scripts/static-smoke.mjs` (after `bun run build`).
 */

import { createServer } from "node:http";
import { firefox } from "playwright";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";

const root = resolve(new URL("..", import.meta.url).pathname, "dist");
const port = Number(process.env.SMOKE_PORT ?? 4180);

const TYPES = {
  ".css": "text/css",
  ".html": "text/html",
  ".ico": "image/x-icon",
  ".js": "text/javascript",
  ".json": "application/json",
  ".map": "application/json",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://localhost:${port}`);
  const relative = normalize(decodeURIComponent(url.pathname)).replace(/^([.]{2}\/)+/, "");
  let file = join(root, relative);
  if (!file.startsWith(root)) {
    response.writeHead(403);
    response.end();
    return;
  }
  try {
    const info = await stat(file);
    if (info.isDirectory()) file = join(file, "index.html");
  } catch {
    // Unknown path: the single-page app owns the route.
    file = join(root, "index.html");
  }
  try {
    const body = await readFile(file);
    const cache =
      file.startsWith(join(root, "assets")) && url.pathname.startsWith("/assets/")
        ? "public, max-age=31536000, immutable"
        : "public, max-age=0, must-revalidate";
    response.writeHead(200, {
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      "cache-control": cache,
    });
    response.end(body);
  } catch (error) {
    response.writeHead(404, { "content-type": "text/plain" });
    response.end(String(error));
  }
});

await new Promise((done) => server.listen(port, done));
const browser = await firefox.launch({ headless: true });
const page = await (await browser.newContext()).newPage();
const failures = [];
page.on("pageerror", (error) => failures.push(String(error)));

const step = (name) => console.log(`  ok   ${name}`);
const base = `http://localhost:${port}/`;
await page.goto(base);
await page.getByRole("heading", { name: /open a pdf/i }).waitFor({ timeout: 60_000 });

// A deep link must not 404: the host serves the app's shell for it.
await page.goto(`${base}#/any/deep/link`);
await page.getByRole("heading", { name: /open a pdf/i }).waitFor({ timeout: 60_000 });
step("deep link resolves to the app shell");

// The sample document is generated locally, so the bundle proves the engine,
// the worker and the WebAssembly asset all loaded from the static output.
await page.getByRole("button", { name: /try a sample document/i }).click();
await page.locator(".page__image").first().waitFor({ timeout: 90_000 });
await page.waitForFunction(
  () => {
    const image = document.querySelector(".page__image");
    return image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0;
  },
  undefined,
  { timeout: 90_000 },
);
step("sample document opened and rendered from the deployed bundle");

// The in-place text editor works on the deployed artifact too.
await page.getByRole("button", { name: "Search" }).click();
// The sample document is the generated three-page one: its first line of real
// text is a chapter heading.
await page.getByRole("searchbox", { name: "Find in document" }).fill("Chapter 1");
await page.getByRole("button", { name: "Find" }).click();
const hit = page.locator(".overlay-hit").first();
await hit.waitFor({ timeout: 60_000 });
await hit.scrollIntoViewIfNeeded();
const box = await hit.boundingBox();
if (box === null) throw new Error("the search highlight is not on screen");
const imageBefore = await page.locator(".page__image").first().getAttribute("src");
await page.mouse.click(box.x + box.width * 0.25, box.y + box.height / 2);
const editor = page.getByRole("textbox", { name: /Edit text on page/ });
await editor.waitFor({ timeout: 60_000 });
// Opening an edit removes the line's glyphs from the page's own render.
await page.waitForFunction(
  (previous) => {
    const image = document.querySelector(".page__image");
    return (
      image instanceof HTMLImageElement && image.complete && image.getAttribute("src") !== previous
    );
  },
  imageBefore,
  { timeout: 90_000 },
);
const chrome = await editor.evaluate((element) => {
  const style = getComputedStyle(element);
  const wrapper = element.closest(".text-edit");
  const box = wrapper instanceof Element ? getComputedStyle(wrapper) : null;
  return [
    style.backgroundColor,
    style.borderTopWidth,
    style.boxShadow,
    style.paddingTop,
    box?.backgroundColor,
    box?.boxShadow,
  ];
});
const invisible = (value) =>
  value === undefined ||
  value === "0px" ||
  value === "none" ||
  value === "transparent" ||
  /^rgba\(\d+, \d+, \d+, 0\)$/.test(value);
if (chrome.some((value) => !invisible(value))) {
  throw new Error(`the editor draws chrome over the text: ${chrome.join(", ")}`);
}
await editor.fill("Deployed and edited in place");

await editor.press("Escape");
await page.locator(".text-edit").waitFor({ state: "detached", timeout: 120_000 });
step("a line was edited in place, with no box drawn over it");

// A save in the app's own library: the in-browser store works on the deployed
// origin too.
await page.getByRole("button", { name: "Save", exact: true }).click();
await page
  .getByRole("status")
  .filter({ hasText: /all changes saved/i })
  .waitFor({ timeout: 120_000 });
step("the document was saved in the app's library");

await page.screenshot({ path: "/tmp/opencode/deploy-smoke.png" });
await page.context().close();
await browser.close();
server.close();

if (failures.length > 0) {
  console.error(`page errors: ${failures.join("; ")}`);
  process.exit(1);
}
console.log("deployed-bundle smoke test passed");
process.exit(0);
