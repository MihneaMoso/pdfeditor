/**
 * A minimal observable store.
 *
 * The application's state is separated into a few explicit stores rather than
 * one global one, so that a page render or a pointer move does not rerender the
 * whole application. No state-management library is involved.
 */

import { useCallback, useSyncExternalStore } from "react";

export type Listener = () => void;

export interface Store<T> {
  get(): T;
  set(patch: Partial<T> | ((current: T) => Partial<T>)): void;
  /**
   * Update state without waking subscribers. For a value the component that
   * owns the edit already renders itself (a text draft on every keystroke):
   * the store still holds the latest value for save/close, while the rest of
   * the app is not rerendered per character.
   */
  setSilent(patch: Partial<T> | ((current: T) => Partial<T>)): void;
  subscribe(listener: Listener): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<Listener>();

  const emit = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const apply = (patch: Partial<T> | ((current: T) => Partial<T>), notify: boolean): void => {
    const next = typeof patch === "function" ? patch(state) : patch;
    let changed = false;
    for (const key of Object.keys(next) as (keyof T)[]) {
      if (!Object.is(state[key], next[key])) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    state = { ...state, ...next };
    if (notify) emit();
  };

  return {
    get: () => state,
    set(patch) {
      apply(patch, true);
    },
    setSilent(patch) {
      apply(patch, false);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Subscribe a component to a slice of a store. */
export function useStore<T extends object, S>(store: Store<T>, select: (state: T) => S): S {
  const subscribe = useCallback((listener: Listener) => store.subscribe(listener), [store]);
  return useSyncExternalStore(
    subscribe,
    () => select(store.get()),
    () => select(store.get()),
  );
}
