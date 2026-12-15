// Polls: the creator and admins write a one-way message to everyone who voted (core messages through
// worker/module-api.ts). Names invented.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_MODULES } from "../../../shared/modules";
import { api, exec, freshDb, guardian, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "../../../test/helpers";
import { saveClub } from "../../../worker/domain/club";
import { addDays, todayLocal } from "../../../worker/lib/time";

let wd: number;
let coach: number;
let cocoach: number;
let admin: number;
let kim: number;
let lea: number;
let mona: number;
let paul: number;
let max: number;
let coachCookie: string;

beforeEach(async () => {
  await freshDb();
  await season();
  await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, polls: true } });
  wd = await team("wD", "wD");
  coach = await person("Tara", { lastName: "Trainer" });
  cocoach = await person("Cora", { lastName: "Co" });
  admin = await person("Ada", { lastName: "Admin", admin: true });
  kim = await person("Kim", { lastName: "Kaiser", birthYear: 2014 });
  lea = await person("Lea", { lastName: "Lang", birthYear: 2014 });
  mona = await person("Mona", { lastName: "Kaiser" });
  paul = await person("Paul", { lastName: "Kaiser" });
  max = await person("Max", { lastName: "Lang" });
  await member(coach, wd, "coach");
  await member(cocoach, wd, "coach");
  for (const p of [kim, lea]) await member(p, wd);
  await guardian(mona, kim);
  await guardian(paul, kim);
  await guardian(max, lea);
  for (const p of [kim, lea, paul, max, admin, cocoach]) await loginAs(p);
  coachCookie = await loginAs(coach);
});

async function createPoll(): Promise<{ id: number; option: number }> {
  const body = {
    teamId: wd,
    kind: "order",
    title: "Vereinsmützen",
    options: [{ label: "Mütze", priceCents: 1200 }],
    whoPlayers: true,
    endsAt: `${addDays(todayLocal(), 7)}T20:00`,
  };
  const id = (await api("/polls", { cookie: coachCookie, body })).body.id as number;
  const detail = (await api(`/polls/${id}`, { cookie: coachCookie })).body;
  return { id, option: detail.options[0].id };
}

const recipientsOf = async (messageId: number) =>
  (await rows<{ person_id: number }>("SELECT a.person_id FROM message_recipients r JOIN accounts a ON a.id = r.account_id WHERE r.message_id = ? ORDER BY a.person_id", messageId)).map(
    (r) => r.person_id,
  );

describe("Message to participants", () => {
  it("to everyone who voted, from the creator and admins only; nobody voted yet: no_recipients", async () => {
    const { id, option } = await createPoll();
    const monaCookie = await loginAs(mona);
    expect((await api(`/polls/${id}`, { cookie: coachCookie })).body.canMessage).toBe(true);
    expect((await api(`/polls/${id}`, { cookie: await loginAs(cocoach) })).body.canMessage).toBe(false);
    expect((await api(`/polls/${id}`, { cookie: monaCookie })).body.canMessage).toBe(false);

    const early = await api(`/polls/${id}/messages`, { cookie: coachCookie, body: { text: "Abholung am Samstag" } });
    expect(early.status).toBe(400);
    expect(early.body.error.code).toBe("no_recipients");

    // Mona orders for Kim: Mona and Paul can vote for that unit, they get it; Lea's family did not order
    expect((await api(`/polls/${id}/ballot`, { method: "PUT", cookie: monaCookie, body: { unitId: kim, answers: [{ optionId: option, value: 2 }] } })).status).toBe(200);
    const sent = await api(`/polls/${id}/messages`, { cookie: coachCookie, body: { text: "Die Mützen liegen ab Samstag in der Halle." } });
    expect(sent.status).toBe(201);
    expect(await recipientsOf(sent.body.id)).toEqual([mona, paul].sort((a, b) => a - b));
    expect((await api("/messages", { cookie: monaCookie })).body.messages[0]).toMatchObject({
      kind: "poll",
      senderName: "Tara T.",
      context: "Vereinsmützen",
      text: "Die Mützen liegen ab Samstag in der Halle.",
      read: false,
    });

    // Co-managing coaches and participants do not write, nor see the list
    for (const cookie of [await loginAs(cocoach), monaCookie]) {
      expect((await api(`/polls/${id}/messages`, { cookie, body: { text: "Hallo" } })).status).toBe(403);
      expect((await api(`/polls/${id}/messages`, { cookie })).status).toBe(403);
    }
    // Admins do
    expect((await api(`/polls/${id}/messages`, { cookie: await loginAs(admin), body: { text: "Bitte bar bezahlen." } })).status).toBe(201);
    expect((await api(`/polls/${id}/messages`, { cookie: coachCookie, body: { text: "x".repeat(1001) } })).body.error.code).toBe("too_long");

    // The sender sees counts, no names
    await api("/messages/read", { cookie: monaCookie, body: { upToId: sent.body.id } });
    const list = (await api(`/polls/${id}/messages`, { cookie: coachCookie })).body.messages;
    expect(list.map((m: any) => [m.text, m.recipients, m.read])).toEqual([
      ["Bitte bar bezahlen.", 2, 0],
      ["Die Mützen liegen ab Samstag in der Halle.", 2, 1],
    ]);
    expect(JSON.stringify(list)).not.toContain("Mona");
  });

  it("deleting the poll keeps the message for its recipients", async () => {
    const { id, option } = await createPoll();
    const monaCookie = await loginAs(mona);
    await api(`/polls/${id}/ballot`, { method: "PUT", cookie: monaCookie, body: { unitId: kim, answers: [{ optionId: option, value: 1 }] } });
    await api(`/polls/${id}/messages`, { cookie: coachCookie, body: { text: "Abholung am Samstag" } });
    expect((await api(`/polls/${id}`, { method: "DELETE", cookie: coachCookie })).status).toBe(200);
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM poll_messages")).toEqual({ n: 0 });
    expect((await api("/messages", { cookie: monaCookie })).body.messages.map((m: any) => m.context)).toEqual(["Vereinsmützen"]);
  });
});

describe("Migration 202612150110_polls_messages.sql", () => {
  it("links messages to existing polls", async () => {
    await upgradeFrom("202612150110_polls_messages.sql");
    await exec("INSERT INTO polls (id, kind, title, ends_at) VALUES (7, 'choice', 'Abschlussfahrt', '2027-01-01T20:00')");
    await exec("INSERT INTO messages (id, kind, context, body) VALUES (3, 'poll', 'Abschlussfahrt', 'Hallo')");
    await migrateRest();
    await exec("INSERT INTO poll_messages (message_id, poll_id) VALUES (3, 7)");
    await exec("DELETE FROM polls WHERE id = 7");
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM poll_messages")).toEqual({ n: 0 });
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM messages")).toEqual({ n: 1 });
  });
});
