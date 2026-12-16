/** Interactive debugging helper: `vpx scripts/debug.mjs <what>`. */
import { performance } from "node:perf_hooks";

const { openDocument } = await import("../src/pdf/engine/pdf-engine-adapter.ts");
const { readFixture } = await import("../test/helpers/fixture-files.ts");

const what = process.argv[2] ?? "all";

async function open(name, password) {
  const bytes = await readFixture(name);
  return openDocument(
    { fileName: `${name}.pdf`, bytes, ...(password ? { password } : {}) },
    { forceWasm: true },
  );
}

if (what === "all" || what === "text") {
  const doc = await open("simple");
  const page = (await doc.listPages())[0];
  const { text } = await doc.page(page.ref).text.get();
  console.log("TEXT:", JSON.stringify(text));
  const layout = await doc.page(page.ref).text.layout();
  console.log("charCount", layout.charCount, "runs", layout.runs.length);
  for (const run of layout.runs) {
    console.log(" run rotation", run.rotation, "chars", run.chars?.length ?? "?");
  }
  const first = layout.runs[0]?.chars?.[0];
  if (first) {
    console.log("first char box", JSON.stringify(first.rect ?? first));
  }
  const char = layout.charAt({ x: 80, y: 95 });
  console.log("charAt(80,95) =", char);
  const word = layout.wordAt({ x: 80, y: 95 });
  console.log("wordAt(80,95) =", JSON.stringify(word));
  const segs = word ? layout.segments(word) : [];
  console.log("segments", JSON.stringify(segs));
  await doc.close();
}

if (what === "all" || what === "form") {
  const doc = await open("form");
  const { fields, formKind } = await doc.engineDocument.forms.list();
  console.log("formKind", formKind, "fields", fields.length);
  for (const field of fields) {
    console.log(
      " field",
      field.name,
      field.kind,
      "value=",
      JSON.stringify(field.value ?? field.checked ?? field.selectedValues),
      "options=",
      JSON.stringify(field.options),
      "widgets=",
      field.widgets?.length,
    );
  }
  const text = fields.find((f) => f.kind === "text");
  try {
    const out = await doc.setFormValue(text.ref, { value: "Ada Lovelace" });
    console.log("setValue ok", JSON.stringify(out?.field?.value));
  } catch (error) {
    console.log("setValue failed", error.code, error.message, JSON.stringify(error.details));
  }
  await doc.close();
}

if (what === "all" || what === "redaction") {
  const doc = await open("redaction-adversarial");
  const pages = await doc.listPages();
  const text = await doc.page(pages[0].ref).text.get();
  console.log("PAGE1 TEXT:", JSON.stringify(text.slice(0, 400)));
  const { matches } = await doc.search({ text: "CLASSIFIED" });
  console.log(
    "CLASSIFIED matches",
    matches.length,
    JSON.stringify(matches.map((m) => m.segments.map((s) => s.rect))),
  );
  const all = await doc.page(pages[0].ref).annotations.list();
  console.log(
    "annots",
    all.annotations.map((a) => a.subtype),
  );
  await doc.close();
}

if (what === "all" || what === "password") {
  const bytes = await readFixture("password");
  const doc = await openDocument({ fileName: "password.pdf", bytes }, { forceWasm: true });
  console.log("state", JSON.stringify(doc.passwordState()));
  try {
    await doc.unlock("secret-fixture");
  } catch (error) {
    console.log("unlock failed", error.code, error.message);
  }
  console.log("state after", JSON.stringify(doc.passwordState()));
  await doc.close();
}

console.log("done", performance.now().toFixed(0), "ms");
