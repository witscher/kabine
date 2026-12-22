// Squads, age groups and moved events found in the review of December 2026. Invented names.

import { beforeEach, describe, expect, it } from "vitest";
import { addDays, todayLocal } from "../worker/lib/time";
import { api, eventIn, exec, freshDb, loginAs, member, one, person, rows, season, team } from "./helpers";

let wd: number;
let coach: number;
let coachCookie: string;
let adminCookie: string;
let ida: number;
let lea: number;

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
  adminCookie = await loginAs(await person("Ada", { admin: true }));
});

const nominated = async (eventId: number) => (await rows<{ person_id: number }>("SELECT person_id FROM nominations WHERE event_id = ? ORDER BY person_id", eventId)).map((r) => r.person_id);
const squad = (game: number, personIds: number[], cookie = coachCookie) => api(`/events/${game}/squad`, { method: "PUT", cookie, body: { personIds } });

describe("Squad", () => {
  it("two own teams against each other: each coach sets the own team's squad", async () => {
    const wd2 = await team("wD 2", "wD", { level: 2 });
    const tilda = await person("Tilda");
    const mia = await person("Mia", { birthYear: 2015 });
    await member(tilda, wd2, "coach");
    await member(mia, wd2);
    const tildas = await loginAs(tilda);
    const game = await eventIn(wd, 3, { kind: "game" });
    await exec("INSERT INTO event_teams (event_id, team_id) VALUES (?, ?)", game, wd2);
    expect((await squad(game, [ida, lea])).status).toBe(200);
    expect((await api(`/events/${game}/squad`, { cookie: tildas })).body.team.id).toBe(wd2);
    expect((await squad(game, [mia], tildas)).status).toBe(200);
    expect(await nominated(game)).toEqual([ida, lea, mia]);
    expect((await squad(game, [ida])).status).toBe(200);
    expect(await nominated(game)).toEqual([ida, mia]);
  });

  it("whoever leaves the team leaves its squads ahead, past ones stay", async () => {
    const ahead = await eventIn(wd, 3, { kind: "game" });
    const past = await eventIn(wd, 4, { kind: "game" });
    await squad(ahead, [ida, lea]);
    await squad(past, [ida, lea]);
    await exec("UPDATE events SET starts_at = '2026-01-10T10:00' WHERE id = ?", past);
    expect((await api(`/teams/${wd}/members/${lea}?role=player`, { method: "DELETE", cookie: coachCookie })).status).toBe(200);
    expect(await nominated(ahead)).toEqual([ida]);
    expect(await nominated(past)).toEqual([ida, lea]);
  });

  it("an answer to a request that was withdrawn meanwhile does not nominate", async () => {
    const wc = await team("wC", "wC");
    const carla = await person("Carla");
    await member(carla, wc, "coach");
    const carlas = await loginAs(carla);
    const game = await eventIn(wc, 3, { kind: "game" });
    expect((await api(`/events/${game}/help-requests`, { cookie: carlas, body: { personId: ida } })).status).toBe(201);
    const { id } = await one<{ id: number }>("SELECT id FROM help_requests WHERE event_id = ?", game);
    // Both at the same moment: the withdrawal lands between the answer's read and its write
    await exec("CREATE TRIGGER t_withdraw BEFORE UPDATE ON help_requests WHEN NEW.status = 'accepted' BEGIN SELECT RAISE(IGNORE); END");
    const res = await api(`/help-requests/${id}/answer`, { cookie: await loginAs(ida), body: { accept: true } });
    await exec("DROP TRIGGER t_withdraw");
    expect(res.status).toBe(409);
    expect(await nominated(game)).toEqual([]);
    expect((await api(`/help-requests/${id}/answer`, { cookie: await loginAs(ida), body: { accept: true } })).status).toBe(200);
    expect(await nominated(game)).toEqual([ida]);
  });

  it("two core squad switches at once keep both", async () => {
    const [a, b] = await Promise.all([ida, lea].map((id) => api(`/teams/${wd}/core-squad/${id}`, { cookie: coachCookie, body: { core: true } })));
    expect([a!.status, b!.status]).toEqual([200, 200]);
    expect(await rows("SELECT person_id FROM core_squad ORDER BY person_id")).toEqual([{ person_id: ida }, { person_id: lea }]);
    await api(`/teams/${wd}/core-squad/${ida}`, { cookie: coachCookie, body: { core: false } });
    expect(await rows("SELECT person_id FROM core_squad")).toEqual([{ person_id: lea }]);
    const stranger = await person("Sina");
    expect((await api(`/teams/${wd}/core-squad/${stranger}`, { cookie: coachCookie, body: { core: true } })).status).toBe(400);
  });
});

describe("Age groups", () => {
  const classes = async () => (await api("/age-classes", { cookie: adminCookie })).body.ageClasses as any[];
  const save = (ageClasses: any[]) => api("/age-classes", { method: "PUT", cookie: adminCookie, body: { ageClasses } });

  it("a renamed code takes its teams along, with what children may do", async () => {
    await exec("UPDATE age_classes SET child_respond = 0 WHERE code = 'wD'");
    const list = await classes();
    expect((await save(list.map((a) => (a.code === "wD" ? { ...a, was: "wD", code: "U13" } : { ...a, was: a.code })))).status).toBe(200);
    expect(await one("SELECT age_class_code FROM teams WHERE id = ?", wd)).toEqual({ age_class_code: "U13" });
    expect(await one("SELECT child_respond FROM age_classes WHERE code = 'U13'")).toEqual({ child_respond: 0 });
  });

  it("a code in use cannot disappear, and a team takes only codes that exist", async () => {
    const res = await save((await classes()).filter((a) => a.code !== "wD"));
    expect([res.status, res.body.error.code]).toEqual([409, "age_class_in_use"]);
    expect(res.body.error.message).toContain("wD");
    expect((await save((await classes()).filter((a) => a.code !== "wA"))).status).toBe(200);
    expect((await api(`/teams/${wd}`, { method: "PATCH", cookie: adminCookie, body: { ageClassCode: "nix" } })).status).toBe(400);
    expect((await api(`/teams/${wd}`, { method: "PATCH", cookie: adminCookie, body: { ageClassCode: "wC" } })).status).toBe(200);
  });
});

describe("Moved events", () => {
  it("take their helper slots along", async () => {
    const day = addDays(todayLocal(), 10);
    const created = await api("/events", {
      cookie: adminCookie,
      body: { title: "Turnier", startsAt: `${day}T10:00`, teamIds: [wd], clubWide: false, duties: [{ newTypeName: "Grill", startsAt: `${day}T11:00`, endsAt: `${day}T13:00`, slots: 2 }] },
    });
    expect(created.status).toBe(201);
    const next = addDays(day, 7);
    expect((await api(`/events/${created.body.id}`, { method: "PATCH", cookie: adminCookie, body: { startsAt: `${next}T12:00` } })).status).toBe(200);
    expect(await rows("SELECT starts_at, ends_at FROM event_duties")).toEqual([{ starts_at: `${next}T13:00`, ends_at: `${next}T15:00` }]);
  });

  it("an unknown venue is refused instead of failing", async () => {
    const startsAt = `${addDays(todayLocal(), 10)}T10:00`;
    expect((await api("/events", { cookie: adminCookie, body: { title: "Fest", startsAt, teamIds: [wd], clubWide: false, duties: [], locationId: 999 } })).status).toBe(400);
  });
});

describe("Calendar switches", () => {
  it("one switch leaves the others as they are", async () => {
    await api("/profile/calendar-token", { cookie: coachCookie, body: {} });
    await api("/profile/calendar", { method: "PUT", cookie: coachCookie, body: { training: false } });
    await api("/profile/calendar", { method: "PUT", cookie: coachCookie, body: { games: false } });
    expect(await one("SELECT training, games FROM calendar_tokens")).toEqual({ training: 0, games: 0 });
  });
});
