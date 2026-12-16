/**
 * Structural validation for generated PDFs.
 *
 * Deliberately independent of any PDF engine: it re-parses the byte stream the
 * writer produced and checks that the xref offsets point back at every object
 * header. Used by the fixture generator and by unit tests so a broken fixture is
 * caught before integration tests waste time on it.
 */

/** Byte-for-byte ASCII decode: PDF offsets are byte offsets, not UTF-16 indices. */
function asLatin1(bytes: Uint8Array): string {
  let out = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return out;
}

export function findPdfHeader(bytes: Uint8Array): boolean {
  const head = asLatin1(bytes.subarray(0, 8));
  return head === "%PDF-1.7";
}

export function findStartXref(bytes: Uint8Array): number {
  const text = asLatin1(bytes);
  const at = text.lastIndexOf("startxref");
  if (at < 0) throw new Error("no startxref");
  const rest = text.slice(at + "startxref".length).trim();
  const value = Number.parseInt(rest.split(/\s/)[0], 10);
  if (!Number.isFinite(value) || value <= 0) throw new Error("bad startxref value");
  return value;
}

export interface XrefValidation {
  ok: boolean;
  problems: string[];
}

export function validateXref(bytes: Uint8Array): XrefValidation {
  const problems: string[] = [];
  const text = asLatin1(bytes);
  const start = findStartXref(bytes);
  const table = text.slice(start);
  const headerMatch = /^xref\s+0\s+(\d+)/.exec(table);
  if (!headerMatch) {
    problems.push("xref table header missing");
    return { ok: false, problems };
  }
  const size = Number.parseInt(headerMatch[1], 10);
  const rows = table
    .slice(headerMatch[0].length)
    .split("\n")
    .slice(1, 20 * size + 1);
  let checked = 0;
  for (let index = 1; index < size; index++) {
    const row = rows[index];
    if (row === undefined) {
      problems.push(`xref row ${index} missing`);
      continue;
    }
    const match = /^(\d{10}) (\d{5}) ([nf])/.exec(row);
    if (!match) {
      problems.push(`xref row ${index} malformed: ${JSON.stringify(row)}`);
      continue;
    }
    if (match[3] === "n") {
      const offset = Number.parseInt(match[1], 10);
      const at = text.slice(offset, offset + 24);
      if (!at.startsWith(`${index} 0 obj`)) {
        problems.push(
          `object ${index} not at offset ${offset}: ${JSON.stringify(at.slice(0, 20))}`,
        );
      }
      checked++;
    }
  }
  if (!text.trimEnd().endsWith("%%EOF")) problems.push("file does not end with %%EOF");
  return { ok: problems.length === 0, problems, checked } as XrefValidation;
}

export function validatePdf(name: string, bytes: Uint8Array): string[] {
  const problems: string[] = [];
  if (!findPdfHeader(bytes)) problems.push(`${name}: bad header`);
  try {
    const { problems: xrefProblems } = validateXref(bytes);
    problems.push(...xrefProblems.map((p) => `${name}: ${p}`));
  } catch (error) {
    problems.push(`${name}: ${(error as Error).message}`);
  }
  return problems;
}

export function validateWrittenPdfs(fixtures: Map<string, Uint8Array>): string[] {
  const lines: string[] = [];
  let bad = 0;
  for (const [name, bytes] of fixtures) {
    const problems = validatePdf(name, bytes);
    if (problems.length === 0) lines.push(`ok   ${name}`);
    else {
      bad++;
      lines.push(`FAIL ${name}: ${problems.join("; ")}`);
    }
  }
  if (bad > 0) throw new Error(`${bad} generated fixture(s) failed structural validation`);
  return lines;
}
