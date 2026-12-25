/**
 * Opening documents.
 *
 * Everything that puts a document into the workspace — the file picker, a
 * file-system handle, drag and drop, the in-app library and the built-in
 * sample — lives here, so a shell only decides where the Open button is.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { openBytes, openFile } from "../features/documents/file-open.ts";
import { filesFromDrop } from "../features/documents/file-open.ts";
import type { Workspace } from "../features/documents/workspace.ts";
import {
  deleteFromLibrary,
  listLibrary,
  readFromLibrary,
  sameEntries,
  savedAgo,
  type LibraryEntryInfo,
} from "../features/documents/library.ts";
import { canOpenWithHandle, pickPdfWithHandle } from "../features/documents/disk-file.ts";
import type { DiskHandle } from "../features/documents/disk-file.ts";
import { SAMPLE_NAME, sampleDocumentBytes } from "../features/documents/sample.ts";

export interface DocumentOpening {
  /** The file input every "Open" path ends up using. */
  fileInput: React.ReactElement;
  /** Open through the file-system handle where the browser allows it. */
  pick: () => Promise<void>;
  /** Open the bytes of a dropped or chosen file. */
  openFiles: (files: File[] | FileList | null) => Promise<void>;
  /** Open a document stored in this app's library. */
  openFromLibrary: (id: string) => Promise<void>;
  /** Forget a stored document, without touching any file. */
  removeFromLibrary: (id: string) => Promise<void>;
  /** Open the built-in sample document. */
  openSample: () => Promise<void>;
  /** The stored documents, refreshed whenever nothing is open. */
  libraryDocs: LibraryEntryInfo[];
  refreshLibrary: () => Promise<void>;
  /** Whether a PDF is being dragged over the window. */
  dropActive: boolean;
  savedAgo: (savedAt: number) => string;
}

/**
 * Everything that puts a document into the workspace, so a shell only decides
 * *where* the Open button is.
 */
export function useDocumentOpening(workspace: Workspace): DocumentOpening {
  const [dropActive, setDropActive] = useState(false);
  const [libraryDocs, setLibraryDocs] = useState<LibraryEntryInfo[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const openDocuments = useCallback(
    async (items: { file: File; diskHandle?: DiskHandle | null }[]) => {
      for (const item of items) {
        workspace.store.set({ opening: { fileName: item.file.name } });
        try {
          const { session: opened } = await openFile(item.file, {
            diskHandle: item.diskHandle ?? null,
          });
          workspace.add(opened);
          await opened.open();
        } catch (error) {
          workspace.setError({ message: (error as Error).message, code: null });
        } finally {
          workspace.store.set({ opening: null });
        }
      }
    },
    [workspace],
  );

  const openFiles = useCallback(
    async (files: File[] | FileList | null) => {
      if (files === null) return;
      const list = files instanceof FileList ? [...files] : files;
      if (list.length === 0) return;
      await openDocuments(list.map((file) => ({ file })));
    },
    [openDocuments],
  );

  const refreshLibrary = useCallback(async () => {
    try {
      const next = await listLibrary();
      // Replace the list only when it actually differs. `listLibrary` builds a
      // fresh array every call, so an unconditional set is a state update with a
      // new identity — which renders the shell, which refreshes again, forever.
      setLibraryDocs((current) => (sameEntries(current, next) ? current : next));
    } catch {
      setLibraryDocs((current) => (current.length === 0 ? current : []));
    }
  }, []);

  const openFromLibrary = useCallback(
    async (id: string) => {
      let entry: Awaited<ReturnType<typeof readFromLibrary>>;
      try {
        entry = await readFromLibrary(id);
      } catch (error) {
        workspace.setError({ message: (error as Error).message, code: null });
        await refreshLibrary();
        return;
      }
      if (entry === null) {
        await refreshLibrary();
        return;
      }
      workspace.store.set({ opening: { fileName: entry.fileName } });
      try {
        const { session: opened } = await openBytes(entry.bytes, entry.fileName, { libraryId: id });
        workspace.add(opened);
        await opened.open();
      } catch (error) {
        workspace.setError({ message: (error as Error).message, code: null });
      } finally {
        workspace.store.set({ opening: null });
      }
    },
    [refreshLibrary, workspace],
  );

  const removeFromLibrary = useCallback(
    async (id: string) => {
      try {
        await deleteFromLibrary(id);
      } catch (error) {
        workspace.setError({ message: (error as Error).message, code: null });
      }
      await refreshLibrary();
    },
    [refreshLibrary, workspace],
  );

  const openSample = useCallback(async () => {
    workspace.store.set({ opening: { fileName: SAMPLE_NAME } });
    try {
      const { session: opened } = await openBytes(sampleDocumentBytes(), SAMPLE_NAME);
      workspace.add(opened);
      await opened.open();
    } catch (error) {
      workspace.setError({ message: (error as Error).message, code: null });
    } finally {
      workspace.store.set({ opening: null });
    }
  }, [workspace]);

  const pick = useCallback(async () => {
    if (canOpenWithHandle()) {
      const picked = await pickPdfWithHandle();
      if (picked === null) {
        // Cancelled, or the picker is unusable: fall back to the file input.
        fileInputRef.current?.click();
        return;
      }
      await openDocuments([{ file: picked.file, diskHandle: picked.handle }]);
      return;
    }
    fileInputRef.current?.click();
  }, [openDocuments]);

  // Drop target on the whole window.
  useEffect(() => {
    const onDragOver = (event: DragEvent): void => {
      if (event.dataTransfer === null) return;
      const hasPdf = [...(event.dataTransfer.types ?? [])].includes("Files");
      if (!hasPdf) return;
      event.preventDefault();
      setDropActive(true);
    };
    const onDragLeave = (): void => setDropActive(false);
    const onDrop = (event: DragEvent): void => {
      event.preventDefault();
      setDropActive(false);
      const files = filesFromDrop(event);
      if (files.length === 0) {
        workspace.setNotice({ text: "Drop a PDF file to open it.", tone: "info" });
        return;
      }
      void openDocuments(files.map((file) => ({ file })));
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [openDocuments, workspace]);

  return {
    fileInput: (
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="visually-hidden"
        aria-label="Open a PDF document"
        data-e2e-open
        onChange={(event) => {
          void openFiles(event.target.files);
          event.target.value = "";
        }}
      />
    ),
    pick,
    openFiles,
    openFromLibrary,
    removeFromLibrary,
    openSample,
    libraryDocs,
    refreshLibrary,
    dropActive,
    savedAgo,
  };
}

/**
 * The stored documents while nothing is open, which is when they show.
 *
 * The dependency is the refresh function itself, not the `opening` object that
 * carries it: that object is rebuilt on every render, so depending on it would
 * re-run this effect on every render — including the renders its own state
 * update causes, which is a loop that never stops while nothing is open. The
 * refresh is idempotent, so an extra call costs nothing.
 */
export function useLibraryWhenIdle(opening: DocumentOpening, idle: boolean): LibraryEntryInfo[] {
  const refresh = opening.refreshLibrary;
  useEffect(() => {
    if (!idle) return;
    void refresh();
  }, [idle, refresh]);
  return opening.libraryDocs;
}
