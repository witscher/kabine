// "Who helps" on the duty plan and the time block, taking turns fairly, tasks at special events, "Can you do this?".
// All names invented.
import { beforeEach, describe, expect, it } from "vitest";
import { addDays, todayLocal } from "../../../worker/lib/time";
import { api, eventIn, exec, freshDb, guardian, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "../../../test/helpers";

let wd: number;
let md: number;
let herren: number;
let kim: number;
let mona: number;
let paul: number;
let hugo: number;
let theo: number;
let admin: string;
let counter: number;
const as = (id: number) => loginAs(id);
const NOBODY = { parents: false, players: false, coaches: false, members: false };
const ALL = { parents: true, players: true, coaches: true, members: false };

async function game(teamId: number, days: number) {
  const id = await eventIn(teamId, days, { kind: "game", time: "18:00" });
  await exec("UPDATE events SET external_ref = 'x:' || id, is_home = 1, home_team = 'SV Musterstadt', guest_team = 'SG Gegner' WHERE id = ?", id);
  return id;
}

async function people() {
  await season();
  herren = await team("Herren 1", "F", { gender: "m" });
  await exec("UPDATE teams SET parents_enabled = 0 WHERE id = ?", herren);
  wd = await team("wD", "wD");
  md = await team("mD", "wD", { gender: "m" });
  await exec("UPDATE teams SET helper_plan = 1");
  kim = await person("Kim", { lastName: "Kaiser", birthYear: 2014 });
  mona = await person("Mona", { lastName: "Kaiser" });
  const ben = await person("Ben", { lastName: "Berg", birthYear: 2014 });
  paul = await person("Paul", { lastName: "Berg" });
  hugo = await person("Hugo", { lastName: "Herr" });
  theo = await person("Theo", { lastName: "Tal" });
  await member(kim, wd);
  await guardian(mona, kim);
  await member(ben, md);
  await guardian(paul, ben);
  await member(hugo, herren);
  await member(theo, wd, "coach");
}

async function plan(teamId: number, items: Record<string, unknown>[], id?: number) {
  const body = { name: "Heimspiel", items: items.map((i) => ({ slots: 2, beforeMin: 30, afterMin: 0, taskWhen: "after", ...i })) };
  const res = id ? await api(`/admin/duty-templates/${id}`, { method: "PUT", cookie: admin, body }) : await api("/admin/duty-templates", { cookie: admin, body });
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  const tpl = id ?? (res.body.id as number);
  await exec("UPDATE teams SET home_template_id = ? WHERE id = ?", tpl, teamId);
  return tpl;
}

const blockOf = async (eventId: number, cookie = admin) => (await api(`/duties/events/${eventId}/manage`, { cookie })).body.blocks[0];
const signup = async (personId: number, blockId: number, body: Record<string, unknown> = {}) => api("/duties", { cookie: await as(personId), body: { blockId, ...body } });

describe("Migration", () => {
  it("keeps the helpers of existing lines and blocks", async () => {
    await upgradeFrom("202612240900_duties_who-helps.sql");
    await people();
    const g = await game(wd, 5);
    const parents = (await one<{ id: number }>("INSERT INTO duty_types (name, mode, who_parents) VALUES ('Theke', 'onsite', 1) RETURNING id")).id;
    const coach = (await one<{ id: number }>("INSERT INTO duty_types (name, mode, who_parents, assign_only) VALUES ('Kasse', 'onsite', 1, 1) RETURNING id")).id;
    const block = async (type: number, mode: string, teams: string | null) =>
      (
        await one<{ id: number }>(
          "INSERT INTO event_duties (event_id, duty_type_id, starts_at, ends_at, slots, helper_mode, helper_teams) SELECT id, ?, starts_at, starts_at, 5, ?, ? FROM events WHERE id = ? RETURNING id",
          type,
          mode,
          teams,
          g,
        )
      ).id;
    const own = await block(parents, "default", null);
    const other = await block(parents, "teams", JSON.stringify([md]));
    const assigned = await block(coach, "default", null);
    await exec("UPDATE events SET duties_generated = 3, duties_anchor = starts_at WHERE id = ?", g);
    await migrateRest();
    expect(await rows("SELECT DISTINCT who, assign_only FROM event_duties")).toEqual([{ who: null, assign_only: null }]);
    // Own team: the parent herself; other team: the child does it, signed up by the parent; assigned: nobody
    expect((await signup(mona, own)).status).toBe(201);
    expect((await signup(paul, own)).status).toBe(403);
    expect((await signup(paul, other)).status).toBe(201);
    expect((await one<{ n: string }>("SELECT p.first_name AS n FROM duties d JOIN persons p ON p.id = d.person_id WHERE d.event_duty_id = ?", other)).n).toBe("Ben");
    expect((await signup(mona, other)).status).toBe(403);
    expect((await signup(mona, assigned)).body.error.code).toBe("assign_only");
  });
});

describe("Who helps", () => {
  beforeEach(async () => {
    await freshDb();
    await people();
    admin = await as(await person("Ada", { admin: true }));
    counter = (await one<{ id: number }>("INSERT INTO duty_types (name, mode, who_parents) VALUES ('Theke', 'onsite', 1) RETURNING id")).id;
  });

  it("the plan decides, not the duty type", async () => {
    await plan(wd, [{ dutyTypeId: counter, who: { ...NOBODY, coaches: true }, assignOnly: false }]);
    const b = await blockOf(await game(wd, 5));
    expect(b).toMatchObject({ who: { ...NOBODY, coaches: true }, assignOnly: false });
    expect((await signup(mona, b.id)).status).toBe(403);
    expect((await signup(theo, b.id)).status).toBe(201);
  });

  it("parents of other teams do the duty themselves", async () => {
    await plan(herren, [{ dutyTypeId: counter, helperMode: "teams", helperTeams: [wd, md], who: { ...NOBODY, parents: true } }]);
    const g = await game(herren, 5);
    const b = await blockOf(g);
    const cookie = await as(mona);
    expect((await api("/duties/help-out", { cookie })).body.games.map((x: { id: number }) => x.id)).toEqual([g]);
    expect((await signup(mona, b.id)).status).toBe(201);
    expect(await one("SELECT person_id, child_id FROM duties")).toEqual({ person_id: mona, child_id: kim });
    // The child itself and players of the event's own team are not asked
    expect((await signup(kim, b.id)).status).toBe(403);
    expect((await signup(hugo, b.id)).status).toBe(403);
  });

  it("parents and players of another team: the parent chooses", async () => {
    await plan(herren, [{ dutyTypeId: counter, helperMode: "teams", helperTeams: [wd], who: { ...NOBODY, parents: true, players: true } }]);
    const b = await blockOf(await game(herren, 5));
    expect((await signup(mona, b.id, { childId: kim })).status).toBe(201);
    expect((await signup(mona, b.id, { childId: null })).status).toBe(201);
    expect((await rows<{ person_id: number }>("SELECT person_id FROM duties ORDER BY id")).map((r) => r.person_id)).toEqual([kim, mona]);
  });

  it("the coach assigns only at this block, and only who fits", async () => {
    await plan(wd, [{ dutyTypeId: counter, who: { ...NOBODY, parents: true }, assignOnly: true }]);
    const b = await blockOf(await game(wd, 5));
    expect((await signup(mona, b.id)).body.error.code).toBe("assign_only");
    const cookie = await as(theo);
    expect((await api("/duties", { cookie, body: { blockId: b.id, onBehalfPersonId: hugo } })).body.error.code).toBe("not_in_who");
    expect((await api("/duties", { cookie, body: { blockId: b.id, onBehalfPersonId: mona } })).status).toBe(201);
    // Changed for this event: from now on people sign up themselves
    expect((await api(`/duties/blocks/${b.id}`, { method: "PATCH", cookie, body: { assignOnly: false, who: { ...NOBODY, coaches: true } } })).status).toBe(200);
    expect((await signup(theo, b.id)).status).toBe(201);
  });

  it("somebody has to help", async () => {
    const res = await api("/admin/duty-templates", { cookie: admin, body: { name: "Leer", items: [{ dutyTypeId: counter, slots: 1, beforeMin: 0, afterMin: 0, taskWhen: "after", who: NOBODY }] } });
    expect(res.body.error.code).toBe("who_empty");
  });

  it("asks once whether one can do it", async () => {
    await exec("UPDATE duty_types SET needs_skill = 1 WHERE id = ?", counter);
    await plan(wd, [{ dutyTypeId: counter, who: { ...NOBODY, parents: true } }]);
    const [b1, b2] = [await blockOf(await game(wd, 5)), await blockOf(await game(wd, 6))];
    expect((await signup(mona, b1.id)).body.error.code).toBe("skill_missing");
    expect((await signup(mona, b1.id, { confirmSkill: true })).status).toBe(201);
    expect((await signup(mona, b2.id)).status).toBe(201);
    // Timekeeper and scorer are one switch in the profile: one answer counts for both
    await exec("DELETE FROM skill_consents");
    await exec("DELETE FROM duties");
    await exec("UPDATE duty_types SET code = 'timekeeper' WHERE id = ?", counter);
    const scorer = (await exec("INSERT INTO duty_types (name, code, mode, who_parents, needs_skill) VALUES ('Sekretariat', 'scorer', 'onsite', 1, 1)")).meta.last_row_id;
    await signup(mona, b1.id, { confirmSkill: true });
    expect((await rows<{ duty_type_id: number }>("SELECT duty_type_id FROM skill_consents ORDER BY duty_type_id")).map((r) => r.duty_type_id)).toEqual(expect.arrayContaining([counter, scorer]));
    // Not for duties an admin approves
    await exec("UPDATE duty_types SET skill_grant = 'admin' WHERE id = ?", counter);
    await exec("DELETE FROM duties");
    expect((await signup(mona, b1.id, { confirmSkill: true })).status).toBeGreaterThanOrEqual(400);
  });
});

describe("Taking turns", () => {
  beforeEach(async () => {
    await freshDb();
    await people();
    admin = await as(await person("Ada", { admin: true }));
    counter = (await one<{ id: number }>("INSERT INTO duty_types (name, mode, who_parents) VALUES ('Ordner', 'onsite', 0) RETURNING id")).id;
  });
  const turns = async (ids: number[]) => {
    for (const id of ids) await blockOf(id);
    const all = await rows<{ event_id: number; rotate_team_id: number }>("SELECT event_id, rotate_team_id FROM event_duties WHERE helper_mode = 'rotate'");
    return ids.map((id) => all.find((r) => r.event_id === id)!.rotate_team_id);
  };

  it("a changed list does not make a team go twice in a row, a new team comes first", async () => {
    const line = (helperTeams: number[]) => [{ dutyTypeId: counter, helperMode: "rotate", helperTeams, who: { ...NOBODY, players: true } }];
    const tpl = await plan(herren, line([wd, md]));
    const ids = [await game(herren, 3), await game(herren, 10), await game(herren, 17), await game(herren, 24)];
    expect(await turns(ids)).toEqual([wd, md, wd, md]);
    // Someone is entered for the second game: it keeps its team when the plan changes
    const b = await blockOf(ids[1]!);
    await api("/duties", { cookie: admin, body: { blockId: b.id, manualName: "Oma Erna" } });
    const we = await team("wE", "wE");
    await plan(herren, line([md, wd, we]), tpl);
    const after = await turns(ids);
    expect(after[1]).toBe(md);
    expect(after).toContain(we);
    for (let i = 1; i < after.length; i++) expect(after[i]).not.toBe(after[i - 1]);
  });

  it("a cancelled game does not count", async () => {
    await plan(herren, [{ dutyTypeId: counter, helperMode: "rotate", helperTeams: [wd, md], who: { ...NOBODY, players: true } }]);
    const first = await game(herren, 3);
    expect(await turns([first])).toEqual([wd]);
    await exec("UPDATE events SET cancelled_at = '2026-01-01T00:00:00Z' WHERE id = ?", first);
    expect(await turns([await game(herren, 10)])).toEqual([wd]);
  });
});

describe("Special events: tasks and shifts", () => {
  const day = addDays(todayLocal(), 10);
  beforeEach(async () => {
    await freshDb();
    await people();
    admin = await as(await person("Ada", { admin: true }));
  });

  it("tasks are due at the start or after the end and follow the event", async () => {
    const cookie = await as(theo);
    const at = (time: string) => `${day}T${time}`;
    const res = await api("/events", {
      cookie,
      body: {
        title: "Kuchenverkauf",
        startsAt: at("10:00"),
        endsAt: at("14:00"),
        teamIds: [wd],
        duties: [
          { newTypeName: "Waffelteig", newMode: "task", noteAllowed: true, who: ALL, startsAt: at("10:00"), endsAt: at("10:00"), slots: 3 },
          { newTypeName: "Theke", adultsOnly: true, who: ALL, startsAt: at("10:00"), endsAt: at("12:00"), slots: 2 },
        ],
      },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body.id as number;
    expect((await api(`/duties/events/${id}/blocks`, { cookie, body: { newTypeName: "Aufräumen", newMode: "task", when: "end", who: ALL, slots: 2 } })).status).toBe(201);
    const blocks = (await api(`/duties/events/${id}/manage`, { cookie })).body.blocks as { id: number; label: string; mode: string; startsAt: string }[];
    const of = (label: string) => blocks.find((b) => b.label === label)!;
    expect(of("Waffelteig")).toMatchObject({ mode: "task", noteAllowed: true, startsAt: at("10:00") });
    expect(of("Aufräumen")).toMatchObject({ mode: "task", startsAt: at("14:00") });
    // Everyone invited: mother, coach and the player with her own access; the counter only adults
    expect((await signup(mona, of("Waffelteig").id, { note: "ohne Nüsse" })).status).toBe(201);
    expect((await signup(theo, of("Waffelteig").id)).status).toBe(201);
    expect((await signup(kim, of("Waffelteig").id)).status).toBe(201);
    expect((await signup(kim, of("Theke").id)).body.error.code).toBe("adults_only");
    expect((await signup(paul, of("Aufräumen").id)).status).toBe(403);
    // Only the end moves: the task after the event goes along, the rest stays
    expect((await api(`/events/${id}`, { method: "PATCH", cookie, body: { endsAt: at("16:00") } })).status).toBe(200);
    const moved = (await api(`/duties/events/${id}/manage`, { cookie })).body.blocks as typeof blocks;
    expect(moved.map((b) => [b.label, b.startsAt.slice(11)]).sort()).toEqual([["Aufräumen", "16:00"], ["Theke", "10:00"], ["Waffelteig", "10:00"]]);
  });
});
