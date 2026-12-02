import { useSyncExternalStore } from 'react';

type Entries = Record<string, unknown>;
const history = () =>
  typeof window === 'undefined' ? undefined : window.history;
const entries = (): Entries => (history()?.state as Entries | null) ?? {};

// pushState fires no event: these listeners hear our own pushes, popstate the back/forward ones.
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('popstate', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('popstate', listener);
  };
}

/**
 * State kept in the browser history entry, so the mouse back/forward buttons
 * (see main.ts) return to the previous screen. `resetsOthers` starts a fresh
 * entry: a new screen never inherits a stale detail of another one.
 */
export function useHistoryState<T>(
  key: string,
  initial: T,
  { resetsOthers = false } = {},
) {
  // history.state keeps its identity until the entry changes, so snapshots are stable.
  const value = useSyncExternalStore(
    subscribe,
    () => {
      const state = entries();
      return key in state ? (state[key] as T) : initial;
    },
    () => initial,
  );
  const push = (next: T) => {
    if (Object.is(next, value)) return;
    history()?.pushState(
      resetsOthers ? { [key]: next } : { ...entries(), [key]: next },
      '',
    );
    for (const listener of listeners) listener();
  };
  return [value, push] as const;
}
