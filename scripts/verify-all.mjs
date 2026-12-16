/**
 * Run the verification suite, in parallel where it is safe.
 *
 * The four fast checks (format/lint/type check, unit + PDF integration tests,
 * the engine proof of concept and the independent poppler redaction check) are
 * independent of each other and take about a second each, so they run at the
 * same time. The browser journeys take longer and run last, and can be skipped
 * for the fast loop with `E2E_SKIP=1`.
 *
 * Usage: `vpx ./scripts/verify-all.mjs [--fast]` or `vp run verify`.
 */

import { spawn } from "node:child_process";

const root = new URL("..", import.meta.url).pathname;
const fast = process.argv.includes("--fast") || process.env.VERIFY_FAST === "1";

const CHECKS = [
  { label: "format / lint / types", command: "./node_modules/.bin/vp", args: ["check"] },
  { label: "project type check (tsc -b)", command: "./node_modules/.bin/tsc", args: ["-b"] },
  { label: "unit + PDF tests", command: "./node_modules/.bin/vp", args: ["test", "run"] },
  { label: "engine proof of concept", command: "./node_modules/.bin/vp", args: ["run", "poc"] },
  {
    label: "independent redaction checks",
    command: "./node_modules/.bin/vp",
    args: ["run", "verify-redaction"],
  },
];

async function runCheck({ label, command, args }) {
  const started = Date.now();
  const child = spawn(command, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += String(chunk);
  });
  child.stderr.on("data", (chunk) => {
    output += String(chunk);
  });
  const code = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (value) => resolve(value ?? 1));
  });
  return { label, code, output, ms: Date.now() - started };
}

console.log(`--- verification${fast ? " (fast: no browser journeys)" : ""} ---`);
const results = await Promise.all(
  CHECKS.map(async (check) => {
    const result = await runCheck(check);
    const seconds = (result.ms / 1000).toFixed(1);
    console.log(`${result.code === 0 ? "ok  " : "FAIL"} ${result.label.padEnd(30)} ${seconds}s`);
    if (result.code !== 0) console.log(result.output.slice(-3000));
    return result;
  }),
);

let exitCode = results.every((result) => result.code === 0) ? 0 : 1;

let e2e = null;
if (exitCode === 0 && !fast && process.env.E2E_SKIP !== "1") {
  e2e = await runCheck({
    label: "browser journeys",
    command: "./node_modules/.bin/vp",
    args: ["run", "e2e"],
  });
  if (e2e.code === 0) {
    // The same production bundle a static host serves: a plain file server over
    // `dist/`, no dev server, no preview plugin.
    const smoke = await runCheck({
      label: "deployed-bundle smoke",
      command: "./node_modules/.bin/vpx",
      args: ["scripts/static-smoke.mjs"],
    });
    e2e = {
      label: "browser journeys + deployed bundle",
      code: Math.max(e2e.code, smoke.code),
      output: smoke.output,
      ms: e2e.ms + smoke.ms,
    };
  }
  console.log(
    `${e2e.code === 0 ? "ok  " : "FAIL"} ${e2e.label.padEnd(30)} ${(e2e.ms / 1000).toFixed(1)}s`,
  );
  if (e2e.code !== 0) console.log(e2e.output.slice(-4000));
  exitCode = e2e.code === 0 ? 0 : 1;
}

const total =
  (results.reduce((sum, result) => sum + result.ms, 0) + (e2e === null ? 0 : e2e.ms)) / 1000;
console.log(
  `--- ${exitCode === 0 ? "all checks passed" : "checks failed"} (${total.toFixed(1)}s) ---`,
);
process.exit(exitCode);
