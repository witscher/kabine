// The push queue retries only the devices whose push service asked for it, not the whole job. Invented names.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushJob } from "../worker/domain/notify";
import { b64url, randomBytes } from "../worker/lib/crypto";
import { handleQueue } from "../worker/queue";
import { exec, freshDb, loginAs, one, person } from "./helpers";

let ida: number;
let lea: number;
const calls: string[] = [];
let failing = new Set<string>();

async function subscribe(personId: number, endpoint: string) {
  await loginAs(personId);
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const p256dh = b64url(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
  await exec(
    "INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) SELECT id, ?, ?, ? FROM accounts WHERE person_id = ?",
    endpoint,
    p256dh,
    b64url(randomBytes(16)),
    personId,
  );
  return (await one<{ id: number }>("SELECT id FROM push_subscriptions WHERE endpoint = ?", endpoint)).id;
}

function message(body: PushJob, attempts = 1) {
  const m = { body, attempts, id: "m", timestamp: new Date(), acked: false, retried: false, ack: () => void (m.acked = true), retry: () => void (m.retried = true) };
  return m;
}

beforeEach(async () => {
  await freshDb();
  ida = await person("Ida");
  lea = await person("Lea");
  calls.length = 0;
  failing = new Set();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    return new Response(null, { status: failing.has(url) ? 503 : 201 });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Push queue", () => {
  it("retries only the device that failed", async () => {
    const idaSub = await subscribe(ida, "https://fcm.googleapis.com/fcm/send/ida");
    await subscribe(lea, "https://fcm.googleapis.com/fcm/send/lea");
    const accounts = (await one<{ ids: string }>("SELECT json_group_array(id) AS ids FROM accounts")).ids;
    const sent: { body: PushJob; delaySeconds?: number }[] = [];
    const testEnv = { ...env, PUSH_QUEUE: { send: async (body: PushJob, opts?: { delaySeconds?: number }) => void sent.push({ body, delaySeconds: opts?.delaySeconds }) } } as unknown as Env;

    failing.add("https://fcm.googleapis.com/fcm/send/ida");
    const first = message({ accountIds: JSON.parse(accounts), payload: { title: "Training", body: "Heute 18 Uhr", url: "/" } });
    await handleQueue({ messages: [first], queue: "kabine-push", ackAll: () => {}, retryAll: () => {} } as unknown as MessageBatch<PushJob>, testEnv);
    expect(calls.sort()).toEqual(["https://fcm.googleapis.com/fcm/send/ida", "https://fcm.googleapis.com/fcm/send/lea"]);
    expect(first).toMatchObject({ acked: true, retried: false });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body.subscriptionIds).toEqual([idaSub]);
    expect(sent[0]!.delaySeconds).toBeGreaterThan(0);

    // The retry goes to Ida's device only
    calls.length = 0;
    failing.clear();
    const second = message(sent[0]!.body);
    await handleQueue({ messages: [second], queue: "kabine-push", ackAll: () => {}, retryAll: () => {} } as unknown as MessageBatch<PushJob>, testEnv);
    expect(calls).toEqual(["https://fcm.googleapis.com/fcm/send/ida"]);
    expect(second.acked).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it("does not send again when only the bookkeeping afterwards fails", async () => {
    await subscribe(ida, "https://fcm.googleapis.com/fcm/send/ida");
    await exec("CREATE TRIGGER t_fail BEFORE UPDATE ON push_subscriptions BEGIN SELECT RAISE(ABORT, 'busy'); END");
    const m = message({ accountIds: [(await one<{ id: number }>("SELECT id FROM accounts")).id], payload: { title: "Training", body: "Heute", url: "/" } });
    await handleQueue({ messages: [m], queue: "kabine-push", ackAll: () => {}, retryAll: () => {} } as unknown as MessageBatch<PushJob>, env);
    expect(calls).toHaveLength(1);
    expect(m).toMatchObject({ acked: true, retried: false });
  });

  it("gives up after three attempts", async () => {
    await subscribe(ida, "https://fcm.googleapis.com/fcm/send/ida");
    failing.add("https://fcm.googleapis.com/fcm/send/ida");
    const sent: PushJob[] = [];
    const testEnv = { ...env, PUSH_QUEUE: { send: async (body: PushJob) => void sent.push(body) } } as unknown as Env;
    let job: PushJob = { accountIds: [(await one<{ id: number }>("SELECT id FROM accounts")).id], payload: { title: "Training", body: "Heute", url: "/" } };
    for (let i = 0; i < 5; i++) {
      const m = message(job);
      await handleQueue({ messages: [m], queue: "kabine-push", ackAll: () => {}, retryAll: () => {} } as unknown as MessageBatch<PushJob>, testEnv);
      expect(m.acked).toBe(true);
      if (sent.length === i) break;
      job = sent[i]!;
    }
    expect(calls).toHaveLength(3);
  });
});
