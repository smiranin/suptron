import type { LiveStatus } from './LiveEvents';

/** How long after a failed load a view tries again. */
export const LOAD_RETRY_MS = 3000;

/** The one rule of when a live view loads its state, fed by the view and by its subscription. */
export interface ReloadOnReopen {
  /** Loads now; a retry still waiting is dropped. */
  load(): void;
  /** Every status of the view's subscription: each `open` but the first loads again. */
  onStatus(status: LiveStatus): void;
  /** The stream could not replay what was missed: load again. */
  onResync(): void;
  /** The view is gone: no more loads, no retry. */
  dispose(): void;
}

/**
 * The rule both live views share. A view loads its state when it mounts, loads again on every
 * `open` of its subscription except the first and on every `resync`, and tries a failed load
 * again after `retryMs` for as long as it is mounted. `load` resolves when the view has its
 * answer ("not found" included) and rejects only for a failure worth another try.
 */
export function reloadOnReopen(
  load: () => Promise<void>,
  retryMs: number = LOAD_RETRY_MS,
): ReloadOnReopen {
  let disposed = false;
  let opened = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  // Only the latest load may schedule a retry; an older one that fails late is ignored.
  let generation = 0;

  const clearRetry = () => {
    if (retry !== null) clearTimeout(retry);
    retry = null;
  };

  const run = () => {
    if (disposed) return;
    clearRetry();
    const current = ++generation;
    load().catch((error: unknown) => {
      if (disposed || current !== generation) return;
      console.error('[suptron] load failed, trying again', error);
      retry = setTimeout(run, retryMs);
    });
  };

  return {
    load: run,
    onStatus(status) {
      if (status !== 'open') return;
      if (opened) run();
      opened = true;
    },
    onResync: run,
    dispose() {
      disposed = true;
      clearRetry();
    },
  };
}
