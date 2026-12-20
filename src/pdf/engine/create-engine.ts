/**
 * Engine construction.
 *
 * One `localEngine()` for the whole application, created lazily. Everything in
 * this file is browser-safe: no top-level worker or WASM work happens until a
 * document is opened, and the whole module is loaded lazily from the UI.
 */

import {
  localEngine,
  type LocalEngine,
  type LocalEngineRecipeOptions,
  type RecipeFontSpec,
} from "@embedpdf/engine";
import {
  OPEN_SANS_BOLD,
  OPEN_SANS_BOLD_ITALIC,
  OPEN_SANS_ITALIC,
  OPEN_SANS_REGULAR,
} from "./fonts/open-sans-data.ts";
import { PdfError } from "./errors.ts";

/**
 * The engine's own standard faces cover only Latin-1, and its built-in
 * fallbacks cover Hebrew and Arabic only. Any text containing a character
 * outside those (Romanian `ș`/`ț`, Polish `ł`, Czech `č`, …) would otherwise be
 * drawn as a missing-glyph box by a replacement. Open Sans covers Latin
 * Extended-A, Cyrillic and Greek; each weight/style is registered so fallback
 * glyphs match the line they replace. The font is bundled inline (OFL, see
 * `fonts/OpenSans-OFL.txt`) so the editor stays offline and self-contained.
 */
const UNICODE_FALLBACK_FONTS: readonly RecipeFontSpec[] = [
  {
    key: "open-sans-regular",
    familyName: "Open Sans",
    weight: 400,
    italic: false,
    url: OPEN_SANS_REGULAR,
  },
  {
    key: "open-sans-bold",
    familyName: "Open Sans",
    weight: 700,
    italic: false,
    url: OPEN_SANS_BOLD,
  },
  {
    key: "open-sans-italic",
    familyName: "Open Sans",
    weight: 400,
    italic: true,
    url: OPEN_SANS_ITALIC,
  },
  {
    key: "open-sans-bold-italic",
    familyName: "Open Sans",
    weight: 700,
    italic: true,
    url: OPEN_SANS_BOLD_ITALIC,
  },
];

export interface CreateEngineOptions {
  /**
   * Force the WebAssembly runtime instead of the native Node build.
   *
   * Used by the test suite so that Node runs exercise the same PDFium build the
   * browser uses.
   */
  forceWasm?: boolean;
  /** Extra engine options forwarded to `localEngine()`. */
  engineOptions?: LocalEngineRecipeOptions;
}

export interface PdfEngine {
  readonly kind: "local";
  /** Boot the worker and compile WASM ahead of the first document. */
  warmup(): void;
  /** Release the worker and every open document. */
  dispose(): Promise<void>;
}

export interface EngineFactory {
  create(options?: CreateEngineOptions): PdfEngine;
}

let cachedEngine: LocalEngine | null = null;
let cachedKey = "";

function engineKey(options: CreateEngineOptions | undefined): string {
  return JSON.stringify({
    forceWasm: options?.forceWasm ?? false,
    engine: options?.engineOptions ?? null,
  });
}

export function resolveEngine(options: CreateEngineOptions | undefined): LocalEngine {
  const key = engineKey(options);
  if (cachedEngine !== null && key === cachedKey) return cachedEngine;
  const localOptions: LocalEngineRecipeOptions = {
    ...(options?.engineOptions ?? {}),
    fallbackFonts: [...UNICODE_FALLBACK_FONTS, ...(options?.engineOptions?.fallbackFonts ?? [])],
  };
  if (options?.forceWasm === true) localOptions.runtime = { prefer: "wasm" };
  cachedEngine = localEngine(localOptions);
  cachedKey = key;
  return cachedEngine;
}

/** The one engine instance for the application. */
export function createPdfEngine(options?: CreateEngineOptions): PdfEngine {
  return {
    kind: "local",
    warmup() {
      try {
        resolveEngine(options).warmup();
      } catch (error) {
        throw new PdfError("engine-init-failed", (error as Error)?.message);
      }
    },
    async dispose() {
      if (cachedEngine === null) return;
      const engine = cachedEngine;
      cachedEngine = null;
      cachedKey = "";
      try {
        await engine.destroy();
      } catch {
        // Destroying an engine whose worker already died is not an error the
        // user can act on; the worker is gone either way.
      }
    },
  };
}

/** Test-only: forget the cached engine so a new one picks up new options. */
export function resetEngineForTests(): void {
  cachedEngine = null;
  cachedKey = "";
}
