// Turning push on (src/push-subscribe.ts): the device counts as on only once the server saved its subscription.
import { describe, expect, it } from "vitest";
import { type PushManagerLike, subscribeWithServer } from "../src/push-subscribe";

/** A browser's push manager: hands out subscriptions and keeps the current one. */
function fakeManager() {
  const state = { current: null as string | null, made: 0 };
  const manager: PushManagerLike = {
    async subscribe() {
      const endpoint = `https://push.example/${++state.made}`;
      state.current = endpoint;
      return {
        toJSON: () => ({ endpoint }),
        unsubscribe: async () => {
          if (state.current === endpoint) state.current = null;
          return true;
        },
      };
    },
  };
  return { manager, state };
}

const key = new Uint8Array(new ArrayBuffer(65));
const taken = (err: unknown) => err instanceof Error && err.message === "endpoint_taken";

describe("Turning push on", () => {
  it("keeps the subscription once the server saved it", async () => {
    const { manager, state } = fakeManager();
    const saved: unknown[] = [];
    await subscribeWithServer(manager, key, async (s) => void saved.push(s), taken);
    expect(saved).toEqual([{ endpoint: "https://push.example/1" }]);
    expect(state.current).toBe("https://push.example/1");
  });

  it("leaves no subscription in the browser when the server did not save it, and fails", async () => {
    const { manager, state } = fakeManager();
    await expect(
      subscribeWithServer(
        manager,
        key,
        async () => {
          throw new Error("offline");
        },
        taken,
      ),
    ).rejects.toThrow("offline");
    expect(state.current).toBeNull();
  });

  it("an endpoint known for another account: a fresh one, removed too if that fails", async () => {
    const { manager, state } = fakeManager();
    let calls = 0;
    await subscribeWithServer(
      manager,
      key,
      async () => {
        if (++calls === 1) throw new Error("endpoint_taken");
      },
      taken,
    );
    expect(state.current).toBe("https://push.example/2");

    const second = fakeManager();
    await expect(
      subscribeWithServer(
        second.manager,
        key,
        async () => {
          throw new Error("endpoint_taken");
        },
        taken,
      ),
    ).rejects.toThrow("endpoint_taken");
    expect(second.state.current).toBeNull();
  });
});
