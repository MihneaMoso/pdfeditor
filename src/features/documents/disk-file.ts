/**
 * Optional File System Access API support: open a PDF while keeping the
 * handle to the file it came from, and write edited bytes back over it.
 *
 * Everything degrades to the plain File API. Browsers without the picker
 * (Firefox, Safari) simply never get a handle, and the app says so instead of
 * offering an action it cannot honour. A handle never grants blanket access:
 * permission is re-checked at every save.
 */

/** The slice of the File System Access API this app uses, typed by hand so the
 * app does not depend on DOM lib coverage. */
export interface FilePickerOptions {
  mode?: "read" | "readwrite";
}

export interface FileSystemWritableLike {
  write: (data: ArrayBuffer | Blob | string) => Promise<void>;
  close: () => Promise<void>;
}

export interface FileSystemFileHandleLike {
  readonly name: string;
  readonly kind: "file";
  getFile: () => Promise<File>;
  queryPermission: (options?: FilePickerOptions) => Promise<PermissionState>;
  requestPermission: (options?: FilePickerOptions) => Promise<PermissionState>;
  createWritable: () => Promise<FileSystemWritableLike>;
}

export type DiskHandle = FileSystemFileHandleLike;

type OpenFilePickerWindow = {
  showOpenFilePicker: (options?: {
    types?: { description: string; accept: Record<string, string[]> }[];
    multiple?: boolean;
  }) => Promise<FileSystemFileHandleLike[]>;
};

const pickerWindow = (): OpenFilePickerWindow | null => {
  if (typeof window === "undefined") return null;
  const candidate = window as unknown as Partial<OpenFilePickerWindow>;
  return typeof candidate.showOpenFilePicker === "function"
    ? (candidate as OpenFilePickerWindow)
    : null;
};

export const canOpenWithHandle = (): boolean => pickerWindow() !== null;

/** True when this document's bytes could ever be written back to disk. */
export const canWriteHandle = (handle: DiskHandle | null): handle is DiskHandle =>
  handle !== null && typeof handle.createWritable === "function";

/** Ask the user for a PDF on disk, returning the file and — when the browser
 * allows it — the handle to write back to later. `null` when the user cancels. */
export async function pickPdfWithHandle(): Promise<{
  file: File;
  handle: DiskHandle | null;
} | null> {
  const pick = pickerWindow();
  if (pick === null) return null;
  let handle: FileSystemFileHandleLike;
  try {
    const handles = await pick.showOpenFilePicker({
      types: [{ description: "PDF document", accept: { "application/pdf": [".pdf"] } }],
      multiple: false,
    });
    const first = handles[0];
    if (first === undefined) return null;
    handle = first;
  } catch {
    // A cancelled picker throws AbortError; anything else means no file.
    return null;
  }
  return { file: await handle.getFile(), handle };
}

export type WriteBackOutcome =
  | { kind: "written"; name: string }
  | { kind: "denied" }
  | { kind: "stale"; message: string }
  | { kind: "unsupported" };

/**
 * Write `bytes` back over the file `handle` points at. The document is only
 * touched after the user grants write permission in the browser's own prompt,
 * and any failure leaves the original file intact.
 */
export async function writeToHandle(
  handle: DiskHandle,
  bytes: Uint8Array,
): Promise<WriteBackOutcome> {
  if (!canWriteHandle(handle)) return { kind: "unsupported" };
  try {
    const options: FilePickerOptions = { mode: "readwrite" };
    const permission =
      (await handle.queryPermission(options)) === "granted" ||
      (await handle.requestPermission(options)) === "granted";
    if (!permission) return { kind: "denied" };
    const writable = await handle.createWritable();
    // Copy so the bytes are stable, exactly like a download does.
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    await writable.write(buffer);
    await writable.close();
    return { kind: "written", name: handle.name };
  } catch (error) {
    // A revoked, moved or replaced file refuses the write; nothing was lost.
    return {
      kind: "stale",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
