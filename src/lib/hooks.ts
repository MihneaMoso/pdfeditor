/**
 * Small behaviour hooks shared by the workspace.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** Subscribe to a CSS media query. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window === "undefined" ? false : window.matchMedia(query).matches,
  );
  useEffect(() => {
    const list = window.matchMedia(query);
    const onChange = (event: MediaQueryListEvent): void => setMatches(event.matches);
    setMatches(list.matches);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

export function useIsTouchLayout(): boolean {
  return useMediaQuery("(hover: none), (max-width: 820px)");
}

/** Call `handler` on `keydown`, ignoring keystrokes aimed at a text field. */
export function useKeyboardShortcuts(
  handler: (event: KeyboardEvent) => void,
  enabled = true,
): void {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target !== null) {
        const tag = target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) {
          return;
        }
      }
      handler(event);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handler, enabled]);
}

/**
 * Track an element's scroll offset, sampled on animation frames so that a
 * fast scroll produces one state update per frame rather than one per event.
 */
export function useScrollOffset<T extends HTMLElement>(): {
  ref: (node: T | null) => void;
  offset: number;
  viewport: number;
} {
  const [offset, setOffset] = useState(0);
  const [viewport, setViewport] = useState(0);
  const nodeRef = useRef<T | null>(null);
  const frame = useRef<number | null>(null);

  const sample = useCallback(() => {
    frame.current = null;
    const node = nodeRef.current;
    if (node === null) return;
    setOffset(node.scrollTop);
    setViewport(node.clientHeight);
  }, []);

  const schedule = useCallback(() => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(sample);
  }, [sample]);

  const ref = useCallback(
    (node: T | null) => {
      const previous = nodeRef.current;
      if (previous !== null && previous !== node) {
        previous.removeEventListener("scroll", schedule);
      }
      nodeRef.current = node;
      if (node === null) return;
      setOffset(node.scrollTop);
      setViewport(node.clientHeight);
      if (previous !== node) node.addEventListener("scroll", schedule, { passive: true });
    },
    [schedule],
  );

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      const node = nodeRef.current;
      node?.removeEventListener("scroll", schedule);
      nodeRef.current = null;
    },
    [schedule],
  );

  return { ref, offset, viewport };
}

/** Observe an element's size. */
export function useElementSize<T extends HTMLElement>(): [
  (node: T | null) => void,
  { width: number; height: number },
] {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver | null>(null);

  const ref = useCallback((node: T | null) => {
    observer.current?.disconnect();
    if (node === null) return;
    observer.current = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry === undefined) return;
      const box = entry.contentRect;
      setSize({ width: box.width, height: box.height });
    });
    observer.current.observe(node);
    setSize({ width: node.clientWidth, height: node.clientHeight });
  }, []);

  useLayoutEffect(() => () => observer.current?.disconnect(), []);

  return [ref, size];
}

/** Run `fn` at most once per `delay`, and always run it after the last call. */
export function useDebouncedCallback<A extends unknown[]>(
  fn: (...args: A) => void,
  delay: number,
): (...args: A) => void {
  const timer = useRef<number | null>(null);
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  return useCallback(
    (...args: A) => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        timer.current = null;
        latest.current(...args);
      }, delay);
    },
    [delay],
  );
}
