/**
 * Regenerates the synthetic PDF fixtures in test/fixtures.
 *
 * Usage: `vp run fixtures` (or `vpx scripts/generate-fixtures.mjs`).
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const { buildAllFixtures, FIXTURES } = await import(resolve(root, "src/pdf/fixtures/fixtures.ts"));
const { validateWrittenPdfs } = await import(resolve(root, "src/pdf/fixtures/validate.ts"));

const outDir = resolve(root, "test/fixtures");
await mkdir(outDir, { recursive: true });

const fixtures = buildAllFixtures();
for (const definition of FIXTURES) {
  const bytes = fixtures.get(definition.name);
  if (!bytes) throw new Error(`fixture ${definition.name} produced no bytes`);
  const path = resolve(outDir, `${definition.name}.pdf`);
  await writeFile(path, bytes);
  console.log(`${definition.name}.pdf — ${bytes.byteLength} bytes — ${definition.describe}`);
}

const report = validateWrittenPdfs(fixtures);
for (const line of report) console.log(`  ${line}`);
console.log(`\n${FIXTURES.length} fixtures written to ${outDir}`);
