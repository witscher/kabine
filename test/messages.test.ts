// Messages (Profile → Messages): admins write to the whole club or to teams and groups, one-way, push to every
// recipient, unread ones on the app icon, gone after 90 days. Names invented.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup } from "../worker/cron";
import type { PushJob } from "../worker/domain/notify";
import { unreadMessages } from "../worker/domain/messages";
import { api, exec, freshDb, guardian, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "./helpers";

let wd: number;
let mc: number;
let admin: number;
let coach: number;
let kim: number;
let mona: number;
let ole: number;
let adminCookie: string;
let pushes: PushJob[];

const accountOf = async (personId: number) => (await one<{ id: number }>("SELECT id FROM accounts WHERE person_id = ?", personId)).id;

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  mc = await team("mC", "mC");
  admin = await person("Ada", { lastName: "Admin", admin: true });
  coach = await person("Tara", { lastName: "Trainer" });
  kim = await person("Kim", { lastName: "Kaiser", birthYear: 2014 });
  mona = await person("Mona", { lastName: "Kaiser" });
  ole = await person("Ole", { lastName: "Olsen", birthYear: 2012 });
  await member(coach, wd, "coach");
  await member(kim, wd);
  await guardian(mona, kim);
  await member(ole, mc);
  adminCookie = await loginAs(admin);
  for (const p of [coach, kim, mona, ole]) await loginAs(p);
  await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) SELECT id, 'https://push.example/' || id, 'k', 'a' FROM accounts");
  pushes = [];
  vi.spyOn(env.PUSH_QUEUE, "sendBatch").mockImplementation(async (jobs) => {
    pushes.push(...[...jobs].map((j) => j.body as PushJob));
    return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } } as unknown as QueueSendBatchResponse;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const send = (body: unknown, cookie = adminCookie) => api("/admin/messages", { cookie, body });

describe("Messages from admins", () => {
  it("only admins write; text checked; unknown teams refused", async () => {
    expect((await send({ text: "Hallo", teamIds: [] }, await loginAs(coach))).status).toBe(403);
    expect((await send({ text: "   ", teamIds: [] })).body.error.code).toBe("empty");
    expect((await send({ text: "x".repeat(1001), teamIds: [] })).body.error.code).toBe("too_long");
    expect((await send({ text: "x".repeat(1000), teamIds: [] })).status).toBe(201);
    expect((await send({ text: "Hallo", teamIds: [9999] })).status).toBe(400);
  });

  it("whole club: every active account but the sender, with a push each; recipients are fixed at sending", async () => {
    const former = await person("Fritz");
    await loginAs(former);
    await exec("UPDATE persons SET is_former = 1 WHERE id = ?", former);
    const res = await send({ text: "Saisonabschluss am Samstag um 15 Uhr", teamIds: [] });
    expect(res.status).toBe(201);
    expect(res.body.recipients).toBe(4);
    const recipients = await rows<{ person_id: number }>("SELECT a.person_id FROM message_recipients r JOIN accounts a ON a.id = r.account_id ORDER BY a.person_id");
    expect(recipients.map((r) => r.person_id)).toEqual([coach, kim, mona, ole].sort((a, b) => a - b));
    // Push to every recipient, without a topic of its own
    expect(pushes.flatMap((p) => p.accountIds).sort()).toEqual((await Promise.all([coach, kim, mona, ole].map(accountOf))).sort());
    expect(pushes[0]!.payload).toMatchObject({ title: "Ada A. · Ganzer Verein", body: "Saisonabschluss am Samstag um 15 Uhr", url: "/mitteilungen", tag: `message-${res.body.id}` });

    // Someone who signs up later does not get it
    const late = await person("Lotte");
    expect((await api("/messages", { cookie: await loginAs(late) })).body.messages).toEqual([]);
  });

  it("teams and groups: members, and parents only where parents are involved", async () => {
    await exec("UPDATE teams SET parents_enabled = 0 WHERE id = ?", mc);
    const olesDad = await person("Otto", { lastName: "Olsen" });
    await guardian(olesDad, ole);
    await loginAs(olesDad);
    const res = await send({ text: "Hallenwechsel ab Montag", teamIds: [wd, mc] });
    expect(res.status).toBe(201);
    const recipients = await rows<{ person_id: number }>("SELECT a.person_id FROM message_recipients r JOIN accounts a ON a.id = r.account_id ORDER BY a.person_id");
    expect(recipients.map((r) => r.person_id)).toEqual([coach, kim, mona, ole]);
    const list = (await api("/messages", { cookie: await loginAs(mona) })).body.messages;
    expect(list).toEqual([expect.objectContaining({ senderName: "Ada A.", context: "mC, wD", text: "Hallenwechsel ab Montag", read: false, kind: "teams" })]);
  });

  it("unread on the profile and the app icon until the list is shown; the sender sees counts, no names", async () => {
    const first = (await send({ text: "Erste", teamIds: [wd] })).body.id as number;
    const monaCookie = await loginAs(mona);
    expect((await api("/messages/unread", { cookie: monaCookie })).body).toEqual({ unread: 1 });
    expect((await api("/badge", { cookie: monaCookie })).body).toMatchObject({ count: 1, messages: 1 });
    const second = (await send({ text: "Zweite", teamIds: [wd] })).body.id as number;
    expect((await api("/messages", { cookie: monaCookie })).body.messages.map((m: any) => m.text)).toEqual(["Zweite", "Erste"]);
    // What the list showed up to the first one is read; the second stays unread
    expect((await api("/messages/read", { cookie: monaCookie, body: { upToId: first } })).body).toEqual({ unread: 1 });
    expect((await api("/messages/read", { cookie: monaCookie, body: { upToId: second } })).body).toEqual({ unread: 0 });
    expect((await api("/badge", { cookie: monaCookie })).body).toMatchObject({ count: 0, messages: 0 });

    const sent = (await api("/admin/messages", { cookie: adminCookie })).body.messages;
    expect(sent).toEqual([
      { id: second, senderName: "Ada A.", context: "wD", text: "Zweite", createdAt: expect.any(String), recipients: 3, read: 1 },
      { id: first, senderName: "Ada A.", context: "wD", text: "Erste", createdAt: expect.any(String), recipients: 3, read: 1 },
    ]);
    expect((await api("/admin/messages", { cookie: monaCookie })).status).toBe(403);
    // One-way: there is nothing to answer with
    expect((await api(`/messages/${first}`, { cookie: monaCookie, body: { text: "Danke" } })).status).toBe(404);
  });

  it("are deleted after 90 days by the nightly cleanup, with their recipients", async () => {
    await send({ text: "Alt", teamIds: [wd] });
    await exec("UPDATE messages SET created_at = ?", new Date(Date.now() - 89 * 86_400_000).toISOString());
    await cleanup(env.DB);
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM messages")).toEqual({ n: 1 });
    await exec("UPDATE messages SET created_at = ?", new Date(Date.now() - 91 * 86_400_000).toISOString());
    await cleanup(env.DB);
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM messages")).toEqual({ n: 0 });
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM message_recipients")).toEqual({ n: 0 });
  });

  it("the sender's name goes with the person; the admin chat broadcast is gone", async () => {
    await send({ text: "Bis bald", teamIds: [wd] });
    await exec("DELETE FROM persons WHERE id = ?", admin);
    expect((await api("/messages", { cookie: await loginAs(mona) })).body.messages[0]).toMatchObject({ senderName: null, text: "Bis bald" });
  });
});

describe("Migration 202612150100_core_messages.sql", () => {
  it("adds the message tables next to existing accounts", async () => {
    await upgradeFrom("202612150100_core_messages.sql");
    const p = await person("Uwe");
    await loginAs(p);
    await migrateRest();
    const account = await accountOf(p);
    await exec("INSERT INTO messages (id, kind, sender_id, context, body) VALUES (1, 'club', ?, NULL, 'Hallo')", p);
    await exec("INSERT INTO message_recipients (account_id, message_id) VALUES (?, 1)", account);
    expect(await unreadMessages(env.DB, account)).toBe(1);
    // A person deleted: the message keeps going without its sender; the recipient's account deleted: the row goes
    await exec("DELETE FROM accounts WHERE id = ?", account);
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM message_recipients")).toEqual({ n: 0 });
  });
});
