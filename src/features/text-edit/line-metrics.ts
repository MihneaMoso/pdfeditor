/**
 * Measuring what a line of text looks like, and how the engine draws a
 * replacement for it.
 *
 * The engine does not report the font family, weight, italic face, ink colour
 * or spacing of existing text. So the current bytes are opened once in a
 * throwaway document, one blank page is added, and each run of the line is
 * drawn in every candidate face at a known box. Comparing the resulting glyph
 * geometry with the page's own glyph geometry identifies the face, the
 * horizontal scale and the letter spacing; the glyph offset from the box is
 * read at the same time so the replacement lands on the original glyph origin.
 * Nothing here touches the user's document.
 */

import { openDocument } from "../../pdf/engine/pdf-engine-adapter.ts";
import type { PdfFontInfo } from "../../pdf/engine/types.ts";

export interface PagePointLike {
  x: number;
  y: number;
}

export interface ObservedLineRun {
  /** Offset and length in the edited line's text. */
  offset: number;
  length: number;
  text: string;
  fontSize: number;
  rotation: number;
  glyphs: readonly unknown[];
  rect: { x: number; y: number; width: number; height: number };
  /** First glyph's loose upper-left corner, the anchor the write lands on. */
  anchor: PagePointLike;
}

export interface MeasuredLineRun {
  offset: number;
  length: number;
  text: string;
  /** Engine font name, for the browser-side editor. */
  fontName: string;
  /** Rich-text family name. */
  family: string;
  weight: number;
  italic: boolean;
  fontSize: number;
  letterSpacing: number;
  horizontalScale: number;
}

export interface MeasuredLineRuns {
  runs: MeasuredLineRun[];
  /** Glyph offset of the first run, the amount the write box is shifted. */
  dxRatio: number;
  dyTopRatio: number;
  /** First glyph's loose upper-left corner in page points. */
  anchor: PagePointLike;
  rotation: number;
  /** False when no candidate face could be probed; fallbacks are returned. */
  measured: boolean;
}

export interface MeasureLineRunsRequest {
  bytes: Uint8Array;
  runs: readonly ObservedLineRun[];
  faces: readonly PdfFontInfo[];
}

/** Fallback offsets when the probe cannot run (an encrypted document, for
 * example): the engine's observed ratios for a standard font. */
export const FALLBACK_METRICS = {
  dxRatio: 0,
  dyTopRatio: -0.115,
} as const;

/** Each probe band is this many type sizes tall, so bands cannot overlap. */
const PROBE_LINE_HEIGHT = 2.6;
const PROBE_INSET = 40;
/** Keep probe pages inside the PDF page-size ceiling. */
const MAX_PROBE_PAGE_HEIGHT = 14_000;

interface Quad {
  upperLeft: PagePointLike;
  upperRight: PagePointLike;
  lowerLeft: PagePointLike;
  lowerRight: PagePointLike;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Loose = Rect | Quad;

interface RawGlyph {
  loose?: Loose | null;
  tight?: Loose | null;
  empty?: boolean;
  space?: boolean;
}

interface Shape {
  width: number;
  height: number;
  step: number | null;
  tightWidth: number | null;
  tightHeight: number | null;
  tightLeft: number | null;
  tightTop: number | null;
  empty: boolean;
  space: boolean;
}

interface GlyphSequence {
  text: string;
  glyphs: Shape[];
}

interface Score {
  face: PdfFontInfo;
  score: number;
  horizontalScale: number;
  letterSpacing: number;
}

const isQuad = (value: Loose | null | undefined): value is Quad =>
  value !== null && value !== undefined && typeof value === "object" && "upperLeft" in value;

const sub = (a: PagePointLike, b: PagePointLike): PagePointLike => ({
  x: a.x - b.x,
  y: a.y - b.y,
});
const dot = (a: PagePointLike, b: PagePointLike): number => a.x * b.x + a.y * b.y;
const norm = (a: PagePointLike): PagePointLike => {
  const length = Math.hypot(a.x, a.y);
  return length > 0 ? { x: a.x / length, y: a.y / length } : { x: 1, y: 0 };
};

function looseOrigin(loose: Loose): PagePointLike {
  return isQuad(loose) ? loose.upperLeft : { x: loose.x, y: loose.y };
}

function looseSize(
  loose: Loose,
  u: PagePointLike,
  v: PagePointLike,
): { width: number; height: number } {
  if (isQuad(loose)) {
    return {
      width: dot(sub(loose.upperRight, loose.upperLeft), u),
      height: dot(sub(loose.lowerLeft, loose.upperLeft), v),
    };
  }
  return { width: loose.width, height: loose.height };
}

/** Turn a layout run's glyphs into shape numbers comparable across faces. */
function extractSequence(glyphs: readonly unknown[], text: string): GlyphSequence {
  const raw = glyphs as readonly RawGlyph[];
  const first = raw.find((glyph) => glyph?.loose && !glyph.empty);
  let u: PagePointLike = { x: 1, y: 0 };
  let v: PagePointLike = { x: 0, y: 1 };
  if (first?.loose !== null && first?.loose !== undefined && isQuad(first.loose)) {
    u = norm(sub(first.loose.upperRight, first.loose.upperLeft));
    v = norm(sub(first.loose.lowerLeft, first.loose.upperLeft));
  }

  const shapes: Shape[] = [];
  for (let index = 0; index < raw.length; index++) {
    const glyph = raw[index];
    const loose = glyph?.loose;
    const empty = !loose || glyph?.empty === true;
    const space = text[index] === " " || text[index] === "\t";
    if (empty) {
      shapes.push({
        width: 0,
        height: 0,
        step: null,
        tightWidth: null,
        tightHeight: null,
        tightLeft: null,
        tightTop: null,
        empty: true,
        space,
      });
      continue;
    }
    const { width, height } = looseSize(loose, u, v);
    const origin = looseOrigin(loose);
    let step: number | null = null;
    const next = raw[index + 1];
    if (next?.loose && !next.empty) {
      step = dot(sub(looseOrigin(next.loose), origin), u);
    }
    let tightWidth: number | null = null;
    let tightHeight: number | null = null;
    let tightLeft: number | null = null;
    let tightTop: number | null = null;
    if (glyph?.tight && !space && width > 0 && height > 0) {
      const tight = looseSize(glyph.tight, u, v);
      const tightOrigin = looseOrigin(glyph.tight);
      tightWidth = tight.width / width;
      tightHeight = tight.height / height;
      tightLeft = dot(sub(tightOrigin, origin), u) / width;
      tightTop = dot(sub(tightOrigin, origin), v) / height;
    }
    shapes.push({
      width,
      height,
      step,
      tightWidth,
      tightHeight,
      tightLeft,
      tightTop,
      empty: false,
      space,
    });
  }
  return { text: text.slice(0, raw.length), glyphs: shapes };
}

/** Drop leading and trailing spaces: the engine trims them from probe runs. */
function trimSequence(sequence: GlyphSequence): GlyphSequence {
  let first = 0;
  let last = sequence.glyphs.length;
  while (first < last && sequence.text[first] === " ") first++;
  while (last > first && sequence.text[last - 1] === " ") last--;
  return {
    text: sequence.text.slice(first, last),
    glyphs: sequence.glyphs.slice(first, last),
  };
}

const median = (values: readonly number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

/**
 * Compare one observed run against a candidate face's probe. Returns `null`
 * when the two cannot be compared glyph for glyph.
 */
function scoreAgainst(
  face: PdfFontInfo,
  observed: GlyphSequence,
  probe: GlyphSequence,
): Score | null {
  const a = trimSequence(observed);
  const b = trimSequence(probe);
  if (a.glyphs.length === 0 || a.glyphs.length !== b.glyphs.length) return null;

  const ratios: number[] = [];
  const heightRatios: number[] = [];
  const steps: Array<{ observed: number; probe: number }> = [];
  const tightErrors: number[] = [];
  for (let index = 0; index < a.glyphs.length; index++) {
    const left = a.glyphs[index];
    const right = b.glyphs[index];
    if (left === undefined || right === undefined) continue;
    if (left.empty || right.empty) continue;
    if (!left.space && !right.space && left.width > 0 && right.width > 0) {
      ratios.push(left.width / right.width);
      if (left.height > 0 && right.height > 0) {
        heightRatios.push(left.height / right.height);
      }
    }
    if (
      left.step !== null &&
      right.step !== null &&
      !left.space &&
      !right.space &&
      !left.empty &&
      !right.empty
    ) {
      steps.push({ observed: left.step, probe: right.step });
    }
    if (
      !left.space &&
      !right.space &&
      left.tightWidth !== null &&
      right.tightWidth !== null &&
      left.tightHeight !== null &&
      right.tightHeight !== null &&
      left.tightLeft !== null &&
      right.tightLeft !== null &&
      left.tightTop !== null &&
      right.tightTop !== null
    ) {
      tightErrors.push(
        Math.abs(left.tightWidth - right.tightWidth) +
          Math.abs(left.tightHeight - right.tightHeight) +
          Math.abs(left.tightLeft - right.tightLeft) +
          Math.abs(left.tightTop - right.tightTop),
      );
    }
  }
  if (ratios.length === 0) return null;
  const horizontalScale = median(ratios);
  if (!(horizontalScale > 0.05 && horizontalScale < 10)) return null;

  const widthError =
    ratios.reduce((sum, ratio) => sum + Math.abs(Math.log(ratio / horizontalScale)), 0) /
    ratios.length;
  const heightError =
    heightRatios.length === 0
      ? 0
      : heightRatios.reduce((sum, ratio) => sum + Math.abs(ratio - 1), 0) / heightRatios.length;
  const spacingValues = steps.map((step) => step.observed / horizontalScale - step.probe);
  const letterSpacing = median(spacingValues);
  const spacingError =
    spacingValues.length === 0
      ? 0
      : spacingValues.reduce((sum, value) => sum + Math.abs(value - letterSpacing), 0) /
        spacingValues.length;
  const tightError =
    tightErrors.length === 0
      ? 0
      : tightErrors.reduce((sum, value) => sum + value, 0) / tightErrors.length;

  return {
    face,
    score: widthError * 5 + heightError * 5 + spacingError * 1.5 + tightError * 0.8,
    horizontalScale,
    letterSpacing,
  };
}

/**
 * Prefer a face on an exact tie: a regular face over an oblique one when
 * nothing in the glyph shapes tells them apart, then normal weight.
 */
function isBetterScore(next: Score, current: Score | null): boolean {
  if (current === null) return true;
  if (next.score < current.score - 1e-6) return true;
  if (next.score > current.score + 1e-6) return false;
  if (next.face.italic !== current.face.italic) return !next.face.italic;
  if (next.face.weight !== current.face.weight) {
    if (next.face.weight === 400) return true;
    if (current.face.weight === 400) return false;
    return next.face.weight < current.face.weight;
  }
  return false;
}

function fallbackRun(run: ObservedLineRun): MeasuredLineRun {
  return {
    offset: run.offset,
    length: run.length,
    text: run.text,
    fontName: "helvetica",
    family: "Helvetica",
    weight: 400,
    italic: false,
    fontSize: run.fontSize > 0 ? run.fontSize : 11,
    letterSpacing: 0,
    horizontalScale: 1,
  };
}

/**
 * Probe every candidate face for every run and return each run's measured
 * look plus the line's write offset. Never throws: a probe that cannot run
 * yields the honest fallback style.
 */
export async function measureLineRuns(request: MeasureLineRunsRequest): Promise<MeasuredLineRuns> {
  const rotation = request.runs[0]?.rotation ?? 0;
  const anchor = request.runs[0]?.anchor ?? { x: 0, y: 0 };
  const fallback = (): MeasuredLineRuns => ({
    runs: request.runs.map(fallbackRun),
    dxRatio: FALLBACK_METRICS.dxRatio,
    dyTopRatio: FALLBACK_METRICS.dyTopRatio,
    anchor,
    rotation,
    measured: false,
  });
  if (request.runs.length === 0 || request.faces.length === 0) return fallback();

  const maxFontSize = Math.max(...request.runs.map((run) => run.fontSize), 1);
  const lineHeight = maxFontSize * PROBE_LINE_HEIGHT;
  let widest = 1;
  for (const run of request.runs) {
    const estimate = Math.max(run.rect.width, run.text.length * run.fontSize * 1.2);
    widest = Math.max(widest, estimate);
  }
  const pageWidth = Math.max(900, widest * 1.5 + 320);
  const maxBandsPerPage = Math.max(
    1,
    Math.floor((MAX_PROBE_PAGE_HEIGHT - PROBE_INSET * 2) / lineHeight),
  );

  interface ProbeBand {
    runIndex: number;
    face: PdfFontInfo;
    pageIndex: number;
    localIndex: number;
  }
  const bands: ProbeBand[] = [];
  for (let runIndex = 0; runIndex < request.runs.length; runIndex++) {
    for (const face of request.faces) {
      const index = bands.length;
      bands.push({
        runIndex,
        face,
        pageIndex: Math.floor(index / maxBandsPerPage),
        localIndex: index % maxBandsPerPage,
      });
    }
  }
  const pageCount = Math.floor((bands.length - 1) / maxBandsPerPage) + 1;

  let copy: Awaited<ReturnType<typeof openDocument>> | null = null;
  try {
    copy = await openDocument({ fileName: "measure-line.pdf", bytes: request.bytes });
    const before = await copy.listPages();
    for (let index = 0; index < pageCount; index++) {
      const count = Math.min(maxBandsPerPage, bands.length - index * maxBandsPerPage);
      const height = Math.max(lineHeight, PROBE_INSET * 2 + count * lineHeight);
      await copy.insertBlankPage({ size: { width: pageWidth, height }, count: 1 }, "end");
    }
    const pages = await copy.listPages();
    const probePages = pages.slice(before.length);
    if (probePages.length < pageCount) return fallback();

    // Draw every candidate once; all probes share the throwaway copy's page.
    for (const band of bands) {
      const page = probePages[band.pageIndex];
      const run = request.runs[band.runIndex];
      if (page === undefined || run === undefined) continue;
      const box = {
        x: PROBE_INSET,
        y: PROBE_INSET + band.localIndex * lineHeight,
        width: pageWidth - PROBE_INSET * 2,
        height: lineHeight,
      };
      const style = {
        family: band.face.familyName,
        weight: band.face.weight,
        italic: band.face.italic,
        size: run.fontSize,
        color: "#000000",
        decoration: [],
        script: "normal",
        letterSpacing: 0,
        horizontalScale: 1,
      };
      const created = await copy.createAnnotation(page.ref, {
        subtype: "free-text",
        box,
        contents: run.text,
        richText: {
          body: style,
          paragraphs: [{ runs: [{ text: run.text, style }] }],
        },
        color: "#ffffff",
        interiorColor: null,
        strokeWidth: 0,
        opacity: 1,
      } as never);
      await copy.flattenAnnotations(page.ref, [created.ref]);
    }

    // Collect the glyphs each probe actually drew, band by band.
    const bandGlyphs = bands.map(() => ({ glyphs: [] as unknown[], text: "" }));
    for (let pageIndex = 0; pageIndex < probePages.length; pageIndex++) {
      const page = probePages[pageIndex];
      if (page === undefined) continue;
      const enginePage = copy.page(page.ref);
      const layout = await enginePage.text.layout();
      const pageBands: ProbeBand[] = [];
      for (const band of bands) {
        if (band.pageIndex === pageIndex) pageBands.push(band);
      }
      for (const run of layout.runs) {
        if (!run.glyphs.length) continue;
        const rect = run.rect;
        if (rect.width <= 0 && rect.height <= 0) continue;
        const center = rect.y + rect.height / 2;
        const localIndex = Math.round((center - PROBE_INSET - lineHeight * 0.48) / lineHeight);
        const band = pageBands[localIndex];
        if (band === undefined) continue;
        // Only accept runs inside this band's vertical slot.
        const bandTop = PROBE_INSET + band.localIndex * lineHeight;
        if (rect.y < bandTop - lineHeight * 0.4 || rect.y > bandTop + lineHeight) continue;
        const bandIndex = bands.indexOf(band);
        const target = bandGlyphs[bandIndex];
        if (target === undefined) continue;
        const part = await enginePage.text.slice({
          start: run.start,
          count: run.glyphs.length,
        });
        target.glyphs.push(...run.glyphs);
        target.text += part;
      }
    }

    const probeByBand = bands.map((band, index) => {
      const observed = request.runs[band.runIndex];
      const collected = bandGlyphs[index];
      if (observed === undefined || collected === undefined || collected.glyphs.length === 0) {
        return null;
      }
      const observedSequence = extractSequence(observed.glyphs, observed.text);
      const probeSequence = extractSequence(collected.glyphs, collected.text);
      return scoreAgainst(band.face, observedSequence, probeSequence);
    });

    const bestByRun: Array<Score | null> = request.runs.map(() => null);
    for (let index = 0; index < bands.length; index++) {
      const band = bands[index];
      const score = probeByBand[index];
      if (band === undefined || score === null || score === undefined) continue;
      const current = bestByRun[band.runIndex] ?? null;
      if (isBetterScore(score, current)) bestByRun[band.runIndex] = score;
    }

    // The probe offset of the first run, from its own probe band glyphs.
    let dxRatio = FALLBACK_METRICS.dxRatio;
    let dyTopRatio = FALLBACK_METRICS.dyTopRatio;
    const firstBest = bestByRun[0] ?? null;
    if (firstBest !== null) {
      const firstBandIndex = bands.findIndex(
        (band) => band.runIndex === 0 && band.face === firstBest.face,
      );
      const firstBand = bands[firstBandIndex];
      const collected = bandGlyphs[firstBandIndex];
      if (firstBand !== undefined && collected !== undefined) {
        const firstGlyph = (collected.glyphs as readonly RawGlyph[]).find(
          (glyph) => glyph?.loose && !glyph.empty,
        );
        if (firstGlyph?.loose !== null && firstGlyph?.loose !== undefined) {
          const origin = looseOrigin(firstGlyph.loose);
          const size = request.runs[0]?.fontSize ?? 11;
          dxRatio = (origin.x - PROBE_INSET) / size;
          dyTopRatio = (origin.y - (PROBE_INSET + firstBand.localIndex * lineHeight)) / size;
        }
      }
    }

    const runs = request.runs.map((run, index): MeasuredLineRun => {
      const best = bestByRun[index] ?? null;
      if (best === null) return fallbackRun(run);
      return {
        offset: run.offset,
        length: run.length,
        text: run.text,
        fontName: best.face.name,
        family: best.face.familyName,
        weight: best.face.weight,
        italic: best.face.italic,
        fontSize: run.fontSize > 0 ? run.fontSize : 11,
        letterSpacing: best.letterSpacing,
        horizontalScale: best.horizontalScale,
      };
    });

    // A line with several runs is laid out on one baseline by the engine, so
    // its vertical origin depends on the largest run, not only the first. Probe
    // the combined runs once to read the line's real start offset.
    if (runs.length > 1 && runs.some((_run, index) => bestByRun[index] !== null)) {
      try {
        await copy.insertBlankPage({ size: { width: pageWidth, height: lineHeight * 2 } }, "end");
        const allPages = await copy.listPages();
        const combinedPage = allPages[allPages.length - 1];
        if (combinedPage !== undefined) {
          const firstRun = runs[0]!;
          const styleOf = (run: MeasuredLineRun) => ({
            family: run.family,
            weight: run.weight,
            italic: run.italic,
            size: run.fontSize,
            color: "#000000",
            decoration: [],
            script: "normal" as const,
            letterSpacing: run.letterSpacing,
            horizontalScale: run.horizontalScale,
          });
          const box = {
            x: PROBE_INSET,
            y: PROBE_INSET,
            width: pageWidth - PROBE_INSET * 2,
            height: lineHeight,
          };
          const created = await copy.createAnnotation(combinedPage.ref, {
            subtype: "free-text",
            box,
            contents: runs.map((run) => run.text).join(""),
            richText: {
              body: styleOf(firstRun),
              paragraphs: [{ runs: runs.map((run) => ({ text: run.text, style: styleOf(run) })) }],
            },
            color: "#ffffff",
            interiorColor: null,
            strokeWidth: 0,
            opacity: 1,
          } as never);
          await copy.flattenAnnotations(combinedPage.ref, [created.ref]);
          const combinedLayout = await copy.page(combinedPage.ref).text.layout();
          const firstGlyph = (combinedLayout.runs as ReadonlyArray<{ glyphs?: readonly unknown[] }>)
            .flatMap((run) => (run.glyphs ?? []) as readonly RawGlyph[])
            .find((glyph) => glyph?.loose && !glyph.empty);
          if (firstGlyph?.loose !== null && firstGlyph?.loose !== undefined) {
            const origin = looseOrigin(firstGlyph.loose);
            const size = firstRun.fontSize > 0 ? firstRun.fontSize : 11;
            dxRatio = (origin.x - PROBE_INSET) / size;
            dyTopRatio = (origin.y - PROBE_INSET) / size;
          }
        }
      } catch {
        // Keep the single-run measurement; the write still lands on the line.
      }
    }

    const anyMeasured = bestByRun.some((score) => score !== null);
    return {
      runs,
      dxRatio,
      dyTopRatio,
      anchor,
      rotation,
      measured: anyMeasured,
    };
  } catch {
    return fallback();
  } finally {
    await copy?.close().catch(() => undefined);
  }
}
