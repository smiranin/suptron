import { useSyncExternalStore } from 'react';

/** Below this width the Remote is a phone: one thing at a time. The threshold of `@suptron/ui`. */
const PHONE_BREAKPOINT = 768;
const NARROW_QUERY = `(max-width: ${PHONE_BREAKPOINT - 1}px)`;

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(NARROW_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function isNarrow(): boolean {
  return window.matchMedia(NARROW_QUERY).matches;
}

/**
 * True on a phone-wide screen. Read before the first paint, so a phone never shows the panel of
 * the current Slot for a frame while the width is still unknown.
 */
export function useNarrowScreen(): boolean {
  return useSyncExternalStore(subscribe, isNarrow);
}
