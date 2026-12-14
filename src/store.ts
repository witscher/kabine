// Small data cache with subscriptions: pages load via useQuery, after
// changes the affected keys are reloaded via invalidate(). The cache itself is in query-cache.ts.
import { useCallback, useEffect, useReducer, useRef, useState } from "preact/hooks";
import { api, ApiError } from "./api";
import { clearAll, invalidateKeys, peek, refreshAll, reloadKey, setData, subscribe, type Fetcher } from "./query-cache";

function fetcherFor(path: string): Fetcher {
  return () =>
    api.get(path).catch((err: unknown) => {
      throw err instanceof ApiError ? err : new ApiError(0, "error", String(err));
    });
}

/**
 * Loads `path` and keeps it; with `refreshMs` it loads again when the screen opens and the data is older. With
 * `poll` it also reloads that often while the screen is open and the app in front (query-cache.ts).
 */
export function useQuery<T>(path: string | null, opts: { refreshMs?: number; poll?: boolean } = {}) {
  const [, force] = useReducer((n: number) => n + 1, 0);
  const pathRef = useRef(path);
  pathRef.current = path;
  const rendered = useRef<{ data?: unknown; error?: unknown }>({});

  useEffect(() => {
    if (!path) return;
    const fn = () => force(0);
    const entry = peek(path);
    // Between rendering and this subscription the response may already have arrived.
    // The notification then went nowhere: render once more.
    if (entry && (entry.data !== rendered.current.data || entry.error !== rendered.current.error)) fn();
    return subscribe(path, fetcherFor(path), fn, opts.refreshMs, opts.poll);
  }, [path, opts.refreshMs, opts.poll]);

  const entry = path ? peek(path) : undefined;
  rendered.current = { data: entry?.data, error: entry?.error };
  const reload = useCallback(async () => {
    const p = pathRef.current;
    if (p) await reloadKey(p, fetcherFor(p));
  }, []);
  const mutate = useCallback((data: T) => {
    const p = pathRef.current;
    if (p) setData(p, data);
  }, []);

  return {
    data: entry?.data as T | undefined,
    error: entry?.error as ApiError | undefined,
    loading: !!path && (!entry || (!!entry.promise && entry.data === undefined)),
    refreshing: !!entry?.promise,
    reload,
    mutate,
  };
}

/**
 * A search sent as POST with the search text in the body, so it never ends up in a URL (request logs record
 * URLs). Not cached; only the answer to the latest body counts. body null: no search.
 */
export function useSearch<T>(path: string, body: Record<string, unknown> | null) {
  const [state, setState] = useState<{ data?: T; error?: ApiError }>({});
  const key = body ? `${path} ${JSON.stringify(body)}` : null;
  useEffect(() => {
    if (!body) return setState({});
    let current = true;
    api
      .post<T>(path, body)
      .then((data) => current && setState({ data }))
      .catch((error: ApiError) => current && setState({ error }));
    return () => {
      current = false;
    };
  }, [key]);
  return state;
}

/** Marks all keys with this prefix as stale and reloads the visible ones. */
export function invalidate(...prefixes: string[]) {
  invalidateKeys(prefixes, fetcherFor);
}

/** Reload everything: visible data right away (the promise waits for it), the rest on next opening. */
export function refreshVisible(): Promise<void> {
  return refreshAll(fetcherFor);
}

export function clearCache() {
  clearAll();
}
