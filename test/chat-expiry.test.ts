// Chats empty themselves after the days the club chose (expireChats), and names in the chat (chatIdentity).
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { chatStub, expireChats } from "../worker/domain/chat";
import { loadClub, saveClub } from "../worker/domain/club";
import { api, exec, freshDb, guardian, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "./helpers";

const DAY = 86_400_000;

async function hello(teamId: number, cookie: string): Promise<any> {
  const res = await exports.default.fetch(
    new Request(`http://localhost:5173/api/chat/${teamId}/connect`, { headers: { upgrade: "websocket", cookie, origin: "http://localhost:5173" } }),
  );
  const ws = res.webSocket!;
  ws.accept();
  const first = await new Promise((resolve) => ws.addEventListener("message", (e) => resolve(JSON.parse(e.data as string)), { once: true }));
  ws.close();
  return first;
}

let d: number;
let coach: number;
let alma: number;

const post = (personId: number, name: string, text: string) =>
  chatStub(env, d).fetch("https://chat.internal/post", { method: "POST", headers: { "x-team-id": String(d) }, body: JSON.stringify({ personId, name, text }) });
const age = (id: number, days: number) =>
  runInDurableObject(chatStub(env, d), (_, state) => {
    state.storage.sql.exec("UPDATE messages SET created_at = ? WHERE id = ?", new Date(Date.now() - days * DAY).toISOString(), id);
  });
const texts = () => runInDurableObject(chatStub(env, d), (_, state) => state.storage.sql.exec<{ text: string }>("SELECT text FROM messages ORDER BY id").toArray().map((m) => m.text));

async function setUp() {
  await season();
  d = await team("wD", "wD");
  coach = await person("Kim", { lastName: "Trautwein" });
  alma = await person("Alma", { lastName: "Sand" });
  await member(coach, d, "coach");
  await member(alma, d);
}

describe("chat messages delete themselves", () => {
  beforeEach(async () => {
    await freshDb();
    await setUp();
    await post(alma, "Alma", "alt");
    await post(coach, "Kim", "mittel");
    await post(coach, "Kim", "neu");
    await age(1, 40);
    await age(2, 20);
  });

  it("only what is older than the club's days goes, with reactions and mentions, and does not count as unread", async () => {
    await saveClub(env.DB, { chatDays: 30 });
    await exec("INSERT INTO chat_mentions (team_id, message_id, person_id) VALUES (?, 1, ?), (?, 3, ?)", d, alma, d, alma);
    await runInDurableObject(chatStub(env, d), (_, state) => {
      state.storage.sql.exec("INSERT INTO reactions (message_id, person_id, emoji, created_at) VALUES (1, ?, '👍', '2026-01-01T00:00:00Z')", coach);
    });
    const cookie = await loginAs(alma);
    const room = async () => (await api("/chat/rooms", { cookie })).body.rooms[0];
    expect((await room()).unreadCount).toBe(3);
    await expireChats(env, Date.now());
    expect(await texts()).toEqual(["mittel", "neu"]);
    expect(await rows("SELECT message_id FROM chat_mentions")).toEqual([{ message_id: 3 }]);
    expect(await runInDurableObject(chatStub(env, d), (_, state) => state.storage.sql.exec("SELECT * FROM reactions").toArray())).toEqual([]);
    expect(await room()).toMatchObject({ unread: true, unreadCount: 2 });
    // All gone: nothing left to read, and new messages count again
    await expireChats(env, Date.now() + 60 * DAY);
    expect(await texts()).toEqual([]);
    expect(await room()).toMatchObject({ unread: false, unreadCount: 0, lastMessageAt: null });
    await post(coach, "Kim", "wieder da");
    expect(await room()).toMatchObject({ unread: true, unreadCount: 1 });
  });

  it("former people of whom nothing is left disappear, current ones stay", async () => {
    await saveClub(env.DB, { chatDays: 30 });
    await runInDurableObject(chatStub(env, d), (_, state) => {
      state.storage.sql.exec("UPDATE authors SET is_former = 1 WHERE person_id = ?", alma);
    });
    await expireChats(env, Date.now());
    const authors = await runInDurableObject(chatStub(env, d), (_, state) => state.storage.sql.exec("SELECT person_id FROM authors").toArray());
    expect(authors).toEqual([{ person_id: coach }]);
  });

  it("0 keeps everything; a new club starts with 30 days, one from before the setting with 0", async () => {
    await saveClub(env.DB, { chatDays: 0 });
    await expireChats(env, Date.now() + 400 * DAY);
    expect(await texts()).toHaveLength(3);
    await exec("UPDATE app_meta SET value = '{\"name\":\"SV Muster\"}' WHERE key = 'club'");
    expect(await loadClub(env.DB)).toMatchObject({ chatDays: 0, nameStyle: "first" });
    await exec("DELETE FROM app_meta WHERE key = 'club'");
    expect(await loadClub(env.DB)).toMatchObject({ chatDays: 30, nameStyle: "first" });
  });

  it("only admins choose the days, from the list", async () => {
    const admin = await loginAs(await person("Ada", { admin: true }));
    expect((await api("/admin/club", { method: "PUT", cookie: await loginAs(coach), body: { chatDays: 7 } })).status).toBe(403);
    expect((await api("/admin/club", { method: "PUT", cookie: admin, body: { chatDays: 1 } })).status).toBe(400);
    expect((await api("/admin/club", { method: "PUT", cookie: admin, body: { chatDays: 14 } })).body.chatDays).toBe(14);
  });
});

describe("names in the chat", () => {
  it("follow the setting; equal first names and the children of parents are told apart", async () => {
    await freshDb();
    await setUp();
    await saveClub(env.DB, { nameStyle: "first" });
    await exec("UPDATE teams SET parents_enabled = 1");
    const other = await person("Alma", { lastName: "Kohl" });
    const mum = await person("Petra", { lastName: "Sand" });
    await member(other, d);
    await guardian(mum, alma);
    await hello(d, await loginAs(coach));
    await hello(d, await loginAs(mum));
    await hello(d, await loginAs(other));
    const authors = await runInDurableObject(chatStub(env, d), (_, state) => state.storage.sql.exec<{ name: string; label: string | null }>("SELECT name, label FROM authors ORDER BY name").toArray());
    expect(authors).toEqual([
      { name: "Alma K.", label: null },
      { name: "Kim", label: "coach" },
      { name: "Petra", label: 'parent:["Alma S."]' },
    ]);
  });
});

it("upgrade: chats a club already has keep their unread count", async () => {
  await upgradeFrom("202612231200_core_chat-expiry.sql");
  await setUp();
  await exec("INSERT INTO chat_state (team_id, last_message_id, last_message_at) VALUES (?, 5, '2026-12-01T10:00:00Z')", d);
  await migrateRest();
  expect(await one("SELECT last_message_id, cleared_to FROM chat_state WHERE team_id = ?", d)).toEqual({ last_message_id: 5, cleared_to: 0 });
  expect((await api("/chat/rooms", { cookie: await loginAs(alma) })).body.rooms[0]).toMatchObject({ unread: true, unreadCount: 5 });
});
