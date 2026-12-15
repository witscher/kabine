// Chat pushes, the unread marker, refused messages and who may mute whom. Names are invented.
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatRoom } from "../worker/chat/room";
import { chatStub } from "../worker/domain/chat";
import type { PushJob } from "../worker/domain/notify";
import { api, exec, freshDb, guardian, loginAs, member, one, person, season, team } from "./helpers";

async function connect(teamId: number, cookie: string) {
  const res = await exports.default.fetch(
    new Request(`http://localhost:5173/api/chat/${teamId}/connect`, { headers: { upgrade: "websocket", cookie, origin: "http://localhost:5173" } }),
  );
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  ws.accept();
  const messages: any[] = [];
  const waiters: (() => void)[] = [];
  ws.addEventListener("message", (e) => {
    messages.push(JSON.parse(e.data as string));
    waiters.splice(0).forEach((w) => w());
  });
  const next = (type: string) =>
    new Promise<any>((resolve) => {
      const look = () => {
        const found = messages.find((m) => m.type === type && !m.seen);
        if (!found) return void waiters.push(look);
        found.seen = true;
        resolve(found);
      };
      look();
    });
  return { ws, next };
}

const settle = () => new Promise((r) => setTimeout(r, 50));

let wd: number;
let coach: number;
let kid: number;
let mum: number;
let pushes: PushJob[];

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  coach = await person("Coachy");
  kid = await person("Kira");
  mum = await person("Mona");
  await member(coach, wd, "coach");
  await member(kid, wd);
  await guardian(mum, kid);
  pushes = [];
  vi.spyOn(env.PUSH_QUEUE, "sendBatch").mockImplementation(async (jobs) => {
    pushes.push(...[...jobs].map((j) => j.body as PushJob));
    return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } } as unknown as QueueSendBatchResponse;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const accountOf = async (personId: number) => (await one<{ id: number }>("SELECT id FROM accounts WHERE person_id = ?", personId)).id;
const alarm = () => runInDurableObject(chatStub(env, wd), (room: ChatRoom) => room.alarm());

describe("chat pushes", () => {
  it("a parent mentioned by name gets the mention push, not the chat push for the same message as well", async () => {
    const coachCookie = await loginAs(coach);
    const mumCookie = await loginAs(mum);
    await loginAs(kid);
    await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) SELECT id, 'https://push.example/' || id, 'k', 'a' FROM accounts");
    // Mona writes once, so she can be mentioned
    const m = await connect(wd, mumCookie);
    await m.next("hello");
    m.ws.send(JSON.stringify({ type: "send", text: "Hello everyone" }));
    await m.next("ack");
    m.ws.close();
    await alarm();
    pushes = [];

    const c = await connect(wd, coachCookie);
    await c.next("hello");
    c.ws.send(JSON.stringify({ type: "send", text: "@Mona M. can you drive on Saturday?", mentions: [mum] }));
    expect((await c.next("message")).message.mentions).toEqual([mum]);
    c.ws.close();
    await settle();
    const mumAccount = await accountOf(mum);
    expect(pushes.filter((p) => p.payload.tag?.startsWith("mention-")).flatMap((p) => p.accountIds)).toEqual([mumAccount]);
    pushes = [];
    await alarm();
    const chatPush = pushes.filter((p) => p.payload.tag === `chat-${wd}`).flatMap((p) => p.accountIds);
    // Kira still gets the chat push, her mother only the mention
    expect(chatPush).toContain(await accountOf(kid));
    expect(chatPush).not.toContain(mumAccount);
  });

  it("a bundle is not lost when queuing fails: the next run of the alarm sends it", async () => {
    const coachCookie = await loginAs(coach);
    await loginAs(kid);
    await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) SELECT id, 'https://push.example/' || id, 'k', 'a' FROM accounts");
    const c = await connect(wd, coachCookie);
    await c.next("hello");
    c.ws.send(JSON.stringify({ type: "send", text: "Training at 5 today" }));
    await c.next("ack");
    c.ws.close();
    vi.mocked(env.PUSH_QUEUE.sendBatch).mockRejectedValueOnce(new Error("queue overloaded"));
    await expect(alarm()).rejects.toThrow("queue overloaded");
    expect(pushes).toEqual([]);
    await alarm();
    expect(pushes.map((p) => p.payload.body)).toEqual(["Coachy M.: Training at 5 today"]);
    // Sent once: a further run finds nothing new
    await alarm();
    expect(pushes).toHaveLength(1);
  });
});

describe("chat state", () => {
  it("the newest message marker only moves forward", async () => {
    const c = await connect(wd, await loginAs(coach));
    await c.next("hello");
    c.ws.send(JSON.stringify({ type: "send", text: "One" }));
    const id = (await c.next("ack")).id as number;
    // As if a later message had finished first
    await exec("UPDATE chat_state SET last_message_id = ? WHERE team_id = ?", id + 5, wd);
    c.ws.send(JSON.stringify({ type: "send", text: "Two" }));
    await c.next("ack");
    c.ws.close();
    await settle();
    expect(await one("SELECT last_message_id FROM chat_state WHERE team_id = ?", wd)).toEqual({ last_message_id: id + 5 });
  });

  it("a refused message names its clientId, so the app can put the text back", async () => {
    const kidCookie = await loginAs(kid);
    await exec("INSERT INTO chat_mutes (team_id, person_id, muted_by) VALUES (?, ?, ?)", wd, kid, coach);
    const k = await connect(wd, kidCookie);
    await k.next("hello");
    k.ws.send(JSON.stringify({ type: "send", text: "Hi", clientId: "c123" }));
    expect(await k.next("error")).toMatchObject({ clientId: "c123" });
    k.ws.close();
  });
});

describe("muting", () => {
  it("coaches mute players and parents, only admins mute coaches, nobody mutes admins", async () => {
    const other = await person("Carla");
    await member(other, wd, "coach");
    const admin = await person("Ada", { admin: true });
    const coachCookie = await loginAs(coach);
    const adminCookie = await loginAs(admin);
    const mute = (cookie: string, personId: number, muted = true) => api(`/chat/${wd}/mutes/${personId}`, { cookie, body: { muted } });
    expect((await mute(coachCookie, other)).status).toBe(403);
    expect((await mute(coachCookie, admin)).status).toBe(403);
    expect((await mute(coachCookie, kid)).status).toBe(200);
    expect((await mute(coachCookie, mum)).status).toBe(200);
    expect((await mute(adminCookie, other)).status).toBe(200);
    // Unmuting always works, e.g. for a mute from before this rule
    expect((await mute(coachCookie, other, false)).status).toBe(200);
  });
});
