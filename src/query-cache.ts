// The data cache behind useQuery (src/store.ts), without Preact and without the API client, so
// test/query-cache.test.ts can check it with fake loaders: one entry per key, subscribers, loading,
// invalidation and the configured refresh interval.

export interface Entry {
  data?: unknown;
  error?: unknown;
  promise?: Promise<void>;
  /** A reload asked for while a load was running: it starts right after that one. */
  again?: Promise<void>;
  loadedAt?: number;
  failedAt?: number;
  stale: boolean;
}

export type Fetcher = () => Promise<unknown>;

/** A screen opened again shortly after a failure does not retry at once (no loop when a screen remounts on the error). */
const RETRY_ON_MOUNT_AFTER_MS = 1_000;

const cache = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();
const fetchers = new Map<string, Fetcher>();

export function peek(key: string): Entry | undefined {
  return cache.get(key);
}

function notify(key: string) {
  for (const fn of listeners.get(key) ?? []) fn();
}

function visible(key: string): boolean {
  return (listeners.get(key)?.size ?? 0) > 0;
}

/** The app is in the background (no document in the tests). */
function appHidden(): boolean {
  return (globalThis as { document?: { visibilityState?: string } }).document?.visibilityState === "hidden";
}

/** No connection, or the server failed or is busy: says nothing about the data, which stays on screen. */
function transient(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === "number" && (status === 0 || status >= 500);
}

/**
 * Loads a key. A running load is shared; with `fresh` (data changed, pull to refresh, a reload after saving)
 * a running load may have started before the change, so one more load follows it.
 */
export function load(key: string, fetcher: Fetcher, fresh = false): Promise<void> {
  const entry = cache.get(key) ?? { stale: true };
  if (entry.promise) {
    if (!fresh) return entry.promise;
    entry.again ??= entry.promise.then(() => {
      entry.again = undefined;
      return load(key, fetcher);
    });
    return entry.again;
  }
  entry.promise = fetcher()
    .then(
      (data) => {
        entry.data = data;
        entry.error = undefined;
        entry.loadedAt = Date.now();
        entry.failedAt = undefined;
        entry.stale = false;
      },
      (err: unknown) => {
        // A failed load is never fresh: the next opening tries again
        entry.stale = true;
        entry.failedAt = Date.now();
        // A failed background refresh keeps the data on screen; "not found" or "no access" still shows
        if (entry.data !== undefined && transient(err)) return;
        entry.error = err;
      },
    )
    .finally(() => {
      entry.promise = undefined;
      notify(key);
    });
  cache.set(key, entry);
  notify(key);
  return entry.promise;
}

/**
 * A screen shows a key: loads it when missing, stale or older than `refreshMs`. Only with `poll` it also reloads
 * every `refreshMs` while the screen is open and the app in front: every poll costs database reads on the club's
 * plan, so only the tab bar's chat dot polls. Returns the unsubscribe function.
 */
export function subscribe(key: string, fetcher: Fetcher, onChange: () => void, refreshMs?: number, poll = false): () => void {
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key)!.add(onChange);
  fetchers.set(key, fetcher);
  const now = Date.now();
  const entry = cache.get(key);
  const failedJustNow = !!entry?.failedAt && now - entry.failedAt < RETRY_ON_MOUNT_AFTER_MS;
  const tooOld = !!entry?.loadedAt && !!refreshMs && now - entry.loadedAt > refreshMs;
  if (!entry || (entry.stale && !failedJustNow) || tooOld) void load(key, fetcher);
  let timer: ReturnType<typeof setInterval> | undefined;
  if (refreshMs && poll) {
    timer = setInterval(() => {
      if (appHidden()) return;
      const e = cache.get(key);
      // Another screen with the same key (or a change) may have loaded it a moment ago
      if (e?.promise || (e?.loadedAt && Date.now() - e.loadedAt < refreshMs / 2)) return;
      void load(key, fetcher);
    }, refreshMs);
  }
  return () => {
    listeners.get(key)?.delete(onChange);
    if (timer !== undefined) clearInterval(timer);
  };
}

/** Reload with the fetcher of the screen that shows the key, or the given one. */
export function reloadKey(key: string, fallback: Fetcher): Promise<void> {
  return load(key, fetchers.get(key) ?? fallback, true);
}

/** Replace the data of a key, e.g. with the answer of a change. */
export function setData(key: string, data: unknown) {
  const e = cache.get(key) ?? { stale: false };
  e.data = data;
  cache.set(key, e);
  notify(key);
}

/** Marks all keys with these prefixes as stale and reloads the visible ones (with `fallback` for keys without a fetcher). */
export function invalidateKeys(prefixes: string[], fallback: (key: string) => Fetcher) {
  for (const [key, entry] of cache) {
    if (!prefixes.some((p) => key.startsWith(p))) continue;
    entry.stale = true;
    if (visible(key)) void load(key, fetchers.get(key) ?? fallback(key), true);
  }
}

/** Reload everything: visible data right away (the promise waits for it), the rest on next opening. */
export function refreshAll(fallback: (key: string) => Fetcher): Promise<void> {
  const loads: Promise<void>[] = [];
  for (const [key, entry] of cache) {
    entry.stale = true;
    if (visible(key)) loads.push(load(key, fetchers.get(key) ?? fallback(key), true));
  }
  return Promise.all(loads).then(() => undefined);
}

export function clearAll() {
  cache.clear();
}
