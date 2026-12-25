/**
 * Browser download utilities.
 *
 * The path is a Blob + object URL + anchor click using the standard File API;
 * the File System Access API is not required.
 */

/** Trigger a download of `bytes` as `filename`. */
export async function downloadBytes(
  bytes: Uint8Array,
  filename: string,
  mime = "application/pdf",
): Promise<void> {
  // Copy: a Uint8Array over a transferred or pooled buffer must not move once
  // the blob is created, because the browser reads it lazily.
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const blob = new Blob([buffer], { type: mime });
  downloadViaAnchor(blob, filename);
}

function downloadViaAnchor(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  // The browser needs the URL to remain valid until it has started reading the
  // blob, so release it on a later task rather than immediately.
  const release = (): void => URL.revokeObjectURL(url);
  if (typeof requestIdleCallback === "function") {
    requestIdleCallback(release, { timeout: 4000 });
  } else {
    setTimeout(release, 4000);
  }
}

/** Open the native file picker. `accept` uses the same syntax as an input's. */
export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.style.display = "none";
    document.body.append(input);
    const cleanup = (): void => {
      input.remove();
    };
    input.addEventListener("change", () => {
      cleanup();
      resolve(input.files === null ? [] : [...input.files]);
    });
    input.addEventListener("cancel", () => {
      cleanup();
      resolve([]);
    });
    input.click();
  });
}

/** Open the native file picker for PDFs. */
export function pickPdfFiles(multiple = false): Promise<File[]> {
  return pickFiles("application/pdf,.pdf", multiple);
}

/** Open the native picker for raster images a user may place on a page. */
export async function pickImageFile(): Promise<File | null> {
  const files = await pickFiles("image/png,image/jpeg,image/webp", false);
  const file = files[0];
  if (file === undefined) return null;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error("That file is not a PNG, JPEG or WebP image.");
  }
  return file;
}

/** A filesystem-safe name for a download. */
export function sanitizeFileName(name: string, fallback = "document"): string {
  // Strip control characters, Windows-hostile punctuation and path separators,
  // then drop leading dots and whitespace so `../../x` cannot escape the
  // download directory.
  const cleaned = Array.from(name)
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join("")
    .replace(/["*/:<>?\\|]+/g, "")
    .replace(/^[.\s]+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .replace(/\.+$/, "");
  return cleaned === "" ? fallback : cleaned;
}

/** Append a suffix before the `.pdf` extension. */
export function withSuffix(fileName: string, suffix: string): string {
  const safe = sanitizeFileName(fileName, "document");
  return safe.toLowerCase().endsWith(".pdf")
    ? `${safe.slice(0, -4)}${suffix}.pdf`
    : `${safe}${suffix}.pdf`;
}
