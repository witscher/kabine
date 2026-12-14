// The data cache behind useQuery (src/query-cache.ts), with fake loaders instead of the API.
import { afterEach, describe, expect, it, vi } from "vitest";
import { invalidateKeys, load, peek, reloadKey, subscribe } from "../src/query-cache";

class FakeError extends Error {
  constructor(readonly status: number) {
    super(`status ${status}`);
  }
}

/** A loader whose answers the test releases one by one. */
function controlled() {
  const pending: { resolve: (v: unknown) => void; reject: (e: unknown) => void }[] = [];
  const fetcher = vi.fn(() => new Promise<unknown>((resolve, reject) => pending.push({ resolve, reject })));
  return { fetcher, pending };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  vi.useRealTimers();
});

describe("query cache", () => {
  it("loads again after a running load when the data changed meanwhile", async () => {
    const { fetcher, pending } = controlled();
    const unsubscribe = subscribe("/a", fetcher, () => {});
    expect(fetcher).toHaveBeenCalledTimes(1);
    invalidateKeys(["/a"], () => fetcher);
    invalidateKeys(["/a"], () => fetcher);
    // The answer to the first request predates the change
    pending[0]!.resolve("old");
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(2);
    pending[1]!.resolve("new");
    await flush();
    expect(peek("/a")?.data).toBe("new");
    expect(fetcher).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it("a reload after saving waits for data loaded after the save", async () => {
    const { fetcher, pending } = controlled();
    const unsubscribe = subscribe("/b", fetcher, () => {});
    const done = reloadKey("/b", fetcher);
    pending[0]!.resolve("before");
    await flush();
    pending[1]!.resolve("after");
    await done;
    expect(peek("/b")?.data).toBe("after");
    unsubscribe();
  });

  it("does not keep a failed load as fresh: opening the screen again retries", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockRejectedValueOnce(new FakeError(0)).mockResolvedValueOnce("ok");
    subscribe("/c", fetcher, () => {})();
    await vi.advanceTimersByTimeAsync(0);
    expect(peek("/c")?.error).toBeInstanceOf(FakeError);
    // Right after the failure (a screen that remounts on the error) no retry
    subscribe("/c", fetcher, () => {})();
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    subscribe("/c", fetcher, () => {})();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(peek("/c")?.data).toBe("ok");
    expect(peek("/c")?.error).toBeUndefined();
  });

  it("keeps the data when a background refresh fails for lack of connection or a server error", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce("data").mockRejectedValueOnce(new FakeError(0)).mockRejectedValueOnce(new FakeError(503));
    await load("/d", fetcher);
    await load("/d", fetcher, true);
    await load("/d", fetcher, true);
    expect(peek("/d")?.data).toBe("data");
    expect(peek("/d")?.error).toBeUndefined();
    expect(peek("/d")?.stale).toBe(true);
  });

  it("shows the error when the data is gone or no longer accessible", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce("data").mockRejectedValueOnce(new FakeError(404));
    await load("/e", fetcher);
    await load("/e", fetcher, true);
    expect(peek("/e")?.error).toBeInstanceOf(FakeError);
  });

  it("with poll, reloads every refreshMs while the screen is open, and no longer after it closes", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValue("x");
    const unsubscribe = subscribe("/f", fetcher, () => {}, 60_000, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetcher).toHaveBeenCalledTimes(3);
    unsubscribe();
    await vi.advanceTimersByTimeAsync(180_000);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("two screens with the same key poll once, not twice", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValue("x");
    const a = subscribe("/g", fetcher, () => {}, 60_000, true);
    const b = subscribe("/g", fetcher, () => {}, 60_000, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    a();
    b();
  });

  it("without poll, refreshMs only reloads when a screen opens older data (no timer: database reads)", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValue("x");
    const close = subscribe("/p", fetcher, () => {}, 10_000);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    close();
    subscribe("/p", fetcher, () => {}, 10_000)();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("revalidates a stale entry when a screen opens it, without refreshMs too", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce("one").mockResolvedValueOnce("two");
    await load("/h", fetcher);
    subscribe("/h", fetcher, () => {})();
    expect(fetcher).toHaveBeenCalledTimes(1);
    invalidateKeys(["/h"], () => fetcher);
    const unsubscribe = subscribe("/h", fetcher, () => {});
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(peek("/h")?.data).toBe("two");
    unsubscribe();
  });
});
