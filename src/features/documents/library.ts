/**
 * The in-app document library: files the user saved inside the app.
 *
 * Everything lives in one IndexedDB database on the device — there is no
 * upload and no account (the workspace is local-first). An entry keeps the
 * exact bytes the engine produced at save time, so reopening a saved document
 * is as faithful as reopening the original. The original file on disk is
 * never modified by a library save; writing back over the original is a
 * separate, explicitly chosen action.
 */

export interface LibraryEntry {
  id: string;
  fileName: string;
  bytes: Uint8Array;
  savedAt: number;
}

const DB_NAME = "pdf-editor-library";
const DB_VERSION = 1;
const STORE = "documents";

/** Metadata of an entry, without its bytes: light enough to list. */
export type LibraryEntryInfo = Omit<LibraryEntry, "bytes">;

const hasIndexedDb = (): boolean => typeof indexedDB !== "undefined" && indexedDB !== null;

const request = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("indexeddb request failed"));
  });

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, DB_VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" });
        store.createIndex("savedAt", "savedAt");
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error ?? new Error("could not open the document library"));
  });
}

/**
 * Write `bytes` as the saved version of document `id`. A library save is
 * non-destructive: the bytes on disk stay as they were.
 */
export async function saveToLibrary(entry: LibraryEntry): Promise<void> {
  if (!hasIndexedDb()) throw new Error("this browser has no local document store");
  const db = await openDatabase();
  try {
    await request(
      db
        .transaction(STORE, "readwrite")
        .objectStore(STORE)
        .put({ ...entry, savedAt: Date.now() }),
    );
  } finally {
    db.close();
  }
}

/** The library's documents, newest first (bytes not included). */
export async function listLibrary(): Promise<LibraryEntryInfo[]> {
  if (!hasIndexedDb()) return [];
  const db = await openDatabase();
  try {
    const all = await request(
      db.transaction(STORE, "readonly").objectStore(STORE).getAll() as IDBRequest<LibraryEntry[]>,
    );
    return all
      .map(({ id, fileName, savedAt }) => ({ id, fileName, savedAt }))
      .sort((a, b) => b.savedAt - a.savedAt);
  } finally {
    db.close();
  }
}

/** Whether two listings describe the same documents in the same order. */
export function sameEntries(
  a: readonly LibraryEntryInfo[],
  b: readonly LibraryEntryInfo[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (entry, index) =>
      entry.id === b[index].id &&
      entry.fileName === b[index].fileName &&
      entry.savedAt === b[index].savedAt,
  );
}

/** The full bytes of a saved document, or `null` when it is gone. */
export async function readFromLibrary(id: string): Promise<LibraryEntry | null> {
  if (!hasIndexedDb()) return null;
  const db = await openDatabase();
  try {
    const found = await request(
      db.transaction(STORE, "readonly").objectStore(STORE).get(id) as IDBRequest<
        LibraryEntry | undefined
      >,
    );
    return found ?? null;
  } finally {
    db.close();
  }
}

export async function deleteFromLibrary(id: string): Promise<void> {
  if (!hasIndexedDb()) return;
  const db = await openDatabase();
  try {
    await request(db.transaction(STORE, "readwrite").objectStore(STORE).delete(id));
  } finally {
    db.close();
  }
}

/** A short, honest label for when an entry was saved. */
export function savedAgo(savedAt: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - savedAt) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  const months = Math.round(days / 30);
  return `${months} month${months === 1 ? "" : "s"} ago`;
}
