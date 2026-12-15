// What a squad change keeps: a decline of a player who still takes part (whole team at games), and the
// nominations of the other team in a derby of two own teams with an automatic squad. Invented names.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { syncAutoSquads } from "../worker/domain/auto-squad";
import { api, eventIn, exec, freshDb, loginAs, member, person, rows, season, team } from "./helpers";

let wd: number;
let coach: number;
let ida: number;
let lea: number;
let coachCookie: string;

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  coach = await person("Theo");
  ida = await person("Ida", { birthYear: 2014 });
  lea = await person("Lea", { birthYear: 2014 });
  await member(coach, wd, "coach");
  await member(ida, wd);
  await member(lea, wd);
  coachCookie = await loginAs(coach);
});

const responses = (eventId: number) => rows<{ person_id: number; status: string }>("SELECT person_id, status FROM responses WHERE event_id = ? ORDER BY person_id", eventId);
const nominated = async (eventId: number) => (await rows<{ person_id: number }>("SELECT person_id FROM nominations WHERE event_id = ? ORDER BY person_id", eventId)).map((r) => r.person_id);

describe("Whole team at games: taken out of the squad", () => {
  it("keeps the decline of a player who still takes part", async () => {
    await exec("UPDATE teams SET game_all_players = 1 WHERE id = ?", wd);
    const game = await eventIn(wd, 3, { kind: "game" });
    expect((await api(`/events/${game}/squad`, { method: "PUT", cookie: coachCookie, body: { personIds: [ida, lea] } })).status).toBe(200);
    expect((await api(`/events/${game}/responses`, { cookie: await loginAs(lea), body: { personId: lea, status: "no", reason: "Krank" } })).status).toBe(200);

    expect((await api(`/events/${game}/squad`, { method: "PUT", cookie: coachCookie, body: { personIds: [ida] } })).status).toBe(200);
    expect(await responses(game)).toEqual([{ person_id: lea, status: "no" }]);
    const lp = (await api(`/events/${game}`, { cookie: await loginAs(lea) })).body.mine[0];
    expect(lp).toMatchObject({ participant: true, nominated: false, status: "no" });
  });

  it("keeps it too when the automatic squad drops the player", async () => {
    await exec("UPDATE teams SET game_all_players = 1 WHERE id = ?", wd);
    await api(`/teams/${wd}/core-squad`, { method: "PUT", cookie: coachCookie, body: { personIds: [ida, lea] } });
    expect((await api(`/teams/${wd}`, { method: "PATCH", cookie: coachCookie, body: { autoSquad: true } })).status).toBe(200);
    const game = await eventIn(wd, 3, { kind: "game" });
    await syncAutoSquads(env.DB, null);
    expect(await nominated(game)).toEqual([ida, lea]);
    await api(`/events/${game}/responses`, { cookie: await loginAs(lea), body: { personId: lea, status: "no", reason: "Krank" } });

    await api(`/teams/${wd}/core-squad`, { method: "PUT", cookie: coachCookie, body: { personIds: [ida] } });
    expect(await nominated(game)).toEqual([ida]);
    expect(await responses(game)).toEqual([{ person_id: lea, status: "no" }]);
  });

  it("still deletes it without the whole team at games", async () => {
    const game = await eventIn(wd, 3, { kind: "game" });
    await api(`/events/${game}/squad`, { method: "PUT", cookie: coachCookie, body: { personIds: [ida, lea] } });
    await api(`/events/${game}/responses`, { cookie: await loginAs(lea), body: { personId: lea, status: "no", reason: "Krank" } });
    await api(`/events/${game}/squad`, { method: "PUT", cookie: coachCookie, body: { personIds: [ida] } });
    expect(await responses(game)).toEqual([]);
  });
});

describe("Derby of two own teams with an automatic squad", () => {
  it("keeps the nominations of both teams", async () => {
    const wd2 = await team("wD 2", "wD", { level: 2 });
    const coach2 = await person("Tilda");
    const mia = await person("Mia", { birthYear: 2015 });
    await member(coach2, wd2, "coach");
    await member(mia, wd2);
    const coach2Cookie = await loginAs(coach2);
    const derby = await eventIn(wd, 4, { kind: "game" });
    await exec("INSERT INTO event_teams (event_id, team_id) VALUES (?, ?)", derby, wd2);

    await api(`/teams/${wd}/core-squad`, { method: "PUT", cookie: coachCookie, body: { personIds: [ida, lea] } });
    await api(`/teams/${wd2}/core-squad`, { method: "PUT", cookie: coach2Cookie, body: { personIds: [mia] } });
    expect((await api(`/teams/${wd}`, { method: "PATCH", cookie: coachCookie, body: { autoSquad: true } })).status).toBe(200);
    expect((await api(`/teams/${wd2}`, { method: "PATCH", cookie: coach2Cookie, body: { autoSquad: true } })).status).toBe(200);
    expect(await nominated(derby)).toEqual([ida, lea, mia]);

    // The sync of one team, and of all teams, keeps the other team's nominations
    await syncAutoSquads(env.DB, [wd]);
    expect(await nominated(derby)).toEqual([ida, lea, mia]);
    await syncAutoSquads(env.DB, null);
    expect(await nominated(derby)).toEqual([ida, lea, mia]);
  });
});

describe("A nominated player who became inactive", () => {
  it("does not block saving the squad, but cannot be added anew", async () => {
    const game = await eventIn(wd, 3, { kind: "game" });
    expect((await api(`/events/${game}/squad`, { method: "PUT", cookie: coachCookie, body: { personIds: [ida, lea] } })).status).toBe(200);
    await exec("UPDATE persons SET is_active = 0 WHERE id = ?", lea);
    const nova = await person("Nova", { birthYear: 2014 });
    await member(nova, wd);

    expect((await api(`/events/${game}/squad`, { method: "PUT", cookie: coachCookie, body: { personIds: [ida, lea, nova] } })).status).toBe(200);
    expect(await nominated(game)).toEqual([ida, lea, nova]);
    expect((await api(`/events/${game}/squad`, { method: "PUT", cookie: coachCookie, body: { personIds: [ida, nova] } })).status).toBe(200);
    expect(await nominated(game)).toEqual([ida, nova]);
    expect((await api(`/events/${game}/squad`, { method: "PUT", cookie: coachCookie, body: { personIds: [ida, lea, nova] } })).status).toBe(400);
  });
});
