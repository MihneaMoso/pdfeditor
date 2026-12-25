/**
 * Fixture loading.
 *
 * Generated PDFs live in `test/fixtures` and are read from disk in Node, or
 * fetched over HTTP in the browser. Regenerate them with `vp run fixtures`.
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
export const FIXTURE_NAMES = [
  "simple",
  "multipage",
  "graphics",
  "rotated-text",
  "form",
  "annotated",
  "large",
  "redaction-adversarial",
  "password",
  "formatted",
] as const;

export type FixtureName = (typeof FIXTURE_NAMES)[number];

function fixturesDir(): string {
  return resolve(import.meta.dirname, "..", "fixtures");
}

export function fixturePath(name: string): string {
  return resolve(fixturesDir(), `${name}.pdf`);
}

/** Read a fixture as bytes (Node only — browser tests fetch over HTTP). */
export async function readFixture(name: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(fixturePath(name)));
}

/** The user password of the encrypted fixture. */
export const FIXTURE_PASSWORD = "secret-fixture";
