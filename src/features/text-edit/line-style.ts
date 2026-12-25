/**
 * The formatting of a line's text runs, and how an edit keeps it.
 *
 * A line can be made of several styled runs — a bold red phrase inside body
 * text, a tracked heading, a horizontal scale on a monospaced line. When the
 * line's text changes, the parts that stayed keep the style they had, and the
 * inserted or replaced middle takes the style at the point it replaced.
 */

/** One run's formatting, as the engine's rich text writes it. */
export interface RunFormat {
  /** Engine font name, for the browser-side editor. */
  fontName: string;
  /** Rich-text family name. */
  family: string;
  weight: number;
  italic: boolean;
  /** Points. */
  fontSize: number;
  /** Points added after every glyph. */
  letterSpacing: number;
  /** 1 = normal. */
  horizontalScale: number;
  /** `#RRGGBB`. */
  color: string;
}

/** A measured run of the original line. */
export interface StyledSourceRun {
  offset: number;
  length: number;
  text: string;
  style: RunFormat;
}

/** A run of the edited line. */
export interface StyledTextRun {
  text: string;
  style: RunFormat;
}

const formatKey = (style: RunFormat): string =>
  [
    style.fontName,
    style.family,
    style.weight,
    style.italic,
    style.fontSize,
    style.letterSpacing,
    style.horizontalScale,
    style.color,
  ].join("|");

export const sameRunFormat = (a: RunFormat, b: RunFormat): boolean => formatKey(a) === formatKey(b);

const commonPrefixLength = (a: string, b: string): number => {
  const limit = Math.min(a.length, b.length);
  let index = 0;
  while (index < limit && a[index] === b[index]) index++;
  return index;
};

const commonSuffixLength = (a: string, b: string, prefix: number): number => {
  const limit = Math.min(a.length, b.length) - prefix;
  let length = 0;
  while (length < limit && a[a.length - 1 - length] === b[b.length - 1 - length]) {
    length++;
  }
  return length;
};

/** The style at `position` in the original text, clamped to the line. */
function styleAt(position: number, runs: readonly StyledSourceRun[], oldLength: number): RunFormat {
  if (runs.length === 0) {
    return {
      fontName: "helvetica",
      family: "Helvetica",
      weight: 400,
      italic: false,
      fontSize: 11,
      letterSpacing: 0,
      horizontalScale: 1,
      color: "#1a1712",
    };
  }
  const clamped = Math.max(0, Math.min(Math.max(0, oldLength - 1), position));
  const exact = runs.find((run) => clamped >= run.offset && clamped < run.offset + run.length);
  if (exact !== undefined) return exact.style;
  // A whitespace-only stretch was not measured; use the style before it, or
  // the first measured run when the line starts with such a stretch.
  let preceding: StyledSourceRun | undefined;
  for (const run of runs) {
    if (run.offset + run.length <= clamped) preceding = run;
    else break;
  }
  return (preceding ?? runs[0]!).style;
}

/**
 * Lay the new text out as styled runs of the original line's styles.
 *
 * The unchanged prefix and suffix keep their own runs; characters inserted or
 * replaced in the middle take the original style at that position. Adjacent
 * runs with the same formatting are merged, and a line that was only ever one
 * style stays one run.
 */
export function mapTextToRuns(
  newText: string,
  oldText: string,
  runs: readonly StyledSourceRun[],
): StyledTextRun[] {
  if (newText === "") return [];
  if (runs.length <= 1) {
    return [{ text: newText, style: styleAt(0, runs, oldText.length) }];
  }
  const prefix = commonPrefixLength(oldText, newText);
  const suffix = commonSuffixLength(oldText, newText, prefix);
  const middleStart = prefix;
  const middleEnd = newText.length - suffix;
  const middleStyle = styleAt(prefix, runs, oldText.length);

  const mapped: StyledTextRun[] = [];
  const push = (text: string, style: RunFormat): void => {
    if (text === "") return;
    const last = mapped[mapped.length - 1];
    if (last !== undefined && sameRunFormat(last.style, style)) {
      last.text += text;
    } else {
      mapped.push({ text, style });
    }
  };
  for (let index = 0; index < newText.length; index++) {
    let style: RunFormat;
    if (index < middleStart) {
      style = styleAt(index, runs, oldText.length);
    } else if (index >= middleEnd) {
      style = styleAt(oldText.length - (newText.length - index), runs, oldText.length);
    } else {
      style = middleStyle;
    }
    push(newText[index]!, style);
  }
  return mapped;
}
