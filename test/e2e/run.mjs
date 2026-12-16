/**
 * Build the app, preview it, and run the browser journeys against it.
 *
 * The preview server serves the real production build, so the journeys also
 * exercise the emitted worker and WebAssembly assets.
 */

import { spawn } from "node:child_process";

const root = new URL("../..", import.meta.url).pathname;
const port = Number(process.env.E2E_PORT ?? 4173);
const baseUrl = `http://localhost:${port}/`;

const run = (command, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += String(chunk);
      if (process.env.E2E_VERBOSE) process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      output += String(chunk);
      if (process.env.E2E_VERBOSE) process.stderr.write(chunk);
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve(output) : reject(new Error(output.slice(-2000))),
    );
  });

console.log("building the production bundle…");
await run("./node_modules/.bin/vp", ["build"]);

console.log(`previewing on ${baseUrl}`);
const preview = spawn("./node_modules/.bin/vp", ["preview", "--port", String(port)], {
  cwd: root,
  stdio: ["ignore", "pipe", "pipe"],
  detached: true,
  env: { ...process.env, FORCE_COLOR: "0" },
});
let previewStopped = false;
function stopPreview() {
  if (previewStopped || preview.pid === undefined) return;
  previewStopped = true;
  try {
    // `vp` is a launcher; kill its whole process group so the preview server
    // does not outlive this runner.
    process.kill(-preview.pid, "SIGTERM");
  } catch {
    preview.kill();
  }
}
process.on("exit", stopPreview);
process.on("SIGINT", () => {
  stopPreview();
  process.exit(130);
});
let previewOutput = "";
preview.stdout.on("data", (chunk) => {
  previewOutput += String(chunk);
});
preview.stderr.on("data", (chunk) => {
  previewOutput += String(chunk);
});

// Wait until the server answers.
let ready = false;
for (let attempt = 0; attempt < 40 && !ready; attempt++) {
  try {
    const response = await fetch(baseUrl);
    ready = response.ok;
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
if (!ready) {
  stopPreview();
  console.error(previewOutput.slice(-2000));
  console.error("the preview server did not start");
  process.exit(1);
}

// Inherit stdio so the journeys report each step as it completes.
const journeys = spawn("node", ["test/e2e/journeys.mjs"], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, E2E_BASE_URL: baseUrl },
});
const exitCode = await new Promise((resolve) => {
  journeys.on("error", () => resolve(1));
  journeys.on("exit", (code) => resolve(code ?? 1));
});
stopPreview();
if (exitCode === 0) console.log("\nend-to-end journeys passed");
process.exit(exitCode === 0 ? 0 : 1);
