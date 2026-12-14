// Helper duties from the start of an event on (adding helpers afterwards, the event page shows who helped) and the
// info for helpers. All names invented.
import { beforeEach, describe, expect, it } from "vitest";
import { api, eventIn, exec, freshDb, guardian, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "../../../test/helpers";

let wd: number;
let coach: number;
let kim: number;
let lea: number;
let mona: number;
let monaCookie: string;
let coachCookie: string;

async function game(teamId: number, days: number) {
  const id = await eventIn(teamId, days, { kind: "game", time: "14:00" });
  await exec("UPDATE events SET external_ref = 'handball4all:g' || id, is_home = 1, home_team = 'SV Example', guest_team = 'SG Rival' WHERE id = ?", id);
  return id;
}

/** Block of an event by duty type code; the list generates the blocks first. */
async function blockOf(eventId: number, code: string): Promise<number> {
  await api(`/duties?teamId=${wd}`, { cookie: coachCookie });
  const row = await one<{ id: number }>(
    "SELECT ed.id FROM event_duties ed JOIN duty_types dt ON dt.id = ed.duty_type_id WHERE ed.event_id = ? AND dt.code = ? ORDER BY ed.id LIMIT 1",
    eventId,
    code,
  );
  return row.id;
}

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  await exec("UPDATE teams SET helper_plan = 1 WHERE id = ?", wd);
  coach = await person("Tara");
  kim = await person("Kim", { lastName: "Kaiser" });
  lea = await person("Lea", { lastName: "Lang" });
  mona = await person("Mona", { lastName: "Kaiser" });
  await member(coach, wd, "coach");
  await member(kim, wd);
  await member(lea, wd);
  await guardian(mona, kim);
  monaCookie = await loginAs(mona);
  coachCookie = await loginAs(coach);
});

describe("adding helpers after the start", () => {
  it("coaches add and remove entries, nobody signs up themselves", async () => {
    const past = await game(wd, -1);
    const block = await blockOf(past, "kuchen");
    await exec("UPDATE event_duties SET slots = 3 WHERE id = ?", block);
    expect((await api("/duties", { cookie: monaCookie, body: { blockId: block } })).body.error.code).toBe("game_in_past");
    expect((await api("/duties", { cookie: monaCookie, body: { blockId: block, onBehalfPersonId: mona } })).status).toBe(403);
    // Coaches too: not by signing up, but through the choice (themselves as well)
    expect((await api("/duties", { cookie: coachCookie, body: { blockId: block } })).body.error.code).toBe("game_in_past");
    expect((await api("/duties", { cookie: coachCookie, body: { blockId: block, onBehalfPersonId: coach } })).status).toBe(201);
    expect((await api("/duties", { cookie: coachCookie, body: { blockId: block, manualName: "Grandma Gerda" } })).status).toBe(201);
    const entries = await rows<{ id: number; person_id: number | null; manual_name: string | null }>(
      "SELECT id, person_id, manual_name FROM duties WHERE event_duty_id = ? ORDER BY id",
      block,
    );
    expect(entries.map((e) => e.person_id ?? e.manual_name)).toEqual([coach, "Grandma Gerda"]);
    expect((await api(`/duties/${entries[1]!.id}`, { method: "DELETE", cookie: coachCookie })).status).toBe(200);
    // The sheet "Add helpers" loads the past event
    expect((await api(`/duties/events/${past}/manage`, { cookie: coachCookie })).body.isPast).toBe(true);
    // Lists of approved people (youth referees) stay closed
    const referee = await blockOf(past, "referee");
    expect((await api("/duties", { cookie: coachCookie, body: { blockId: referee, manualName: "Grandma Gerda" } })).body.error.code).toBe("game_in_past");
  });

  it("organisers of a special event add helpers long after it, also for a team without a helper plan", async () => {
    const ma = await team("mA", "mA");
    const olga = await person("Olga", { lastName: "Ort" });
    await member(olga, ma);
    const event = await eventIn(ma, -20, { kind: "special", title: "Club party" });
    // An organiser (creators are coaches or admins, whose rights end with the role: docs/dev/security.md)
    await exec("INSERT INTO event_organizers (event_id, person_id) VALUES (?, ?)", event, olga);
    const olgaCookie = await loginAs(olga);
    const day = (await one<{ d: string }>("SELECT substr(starts_at, 1, 10) AS d FROM events WHERE id = ?", event)).d;
    const block = await api(`/duties/events/${event}/blocks`, { cookie: olgaCookie, body: { newTypeName: "Setup", startsAt: `${day}T10:00`, endsAt: `${day}T12:00`, slots: 2 } });
    expect(block.status).toBe(201);
    expect((await api("/duties", { cookie: olgaCookie, body: { blockId: block.body.id, manualName: "Otto" } })).status).toBe(201);
    expect((await api("/duties", { cookie: olgaCookie, body: { blockId: block.body.id } })).body.error.code).toBe("game_in_past");
    // Someone else of the team cannot
    const max = await person("Max");
    await member(max, ma);
    expect((await api("/duties", { cookie: await loginAs(max), body: { blockId: block.body.id, manualName: "Otto" } })).status).toBe(403);
  });
});

describe("event page: helpers from the start on", () => {
  it("shows every duty with names for good, to whoever sees the helper plan", async () => {
    const past = await game(wd, -3);
    const jerseys = await blockOf(past, "trikots");
    expect((await api("/duties", { cookie: coachCookie, body: { blockId: jerseys, onBehalfPersonId: mona, childId: kim } })).status).toBe(201);
    const forMona = (await api(`/events/${past}`, { cookie: monaCookie })).body.modules.duties;
    expect(forMona.past.canManage).toBe(false);
    const block = forMona.past.blocks.find((b: any) => b.id === jerseys);
    expect(block.entries).toEqual([expect.objectContaining({ name: "Mona K.", mine: true, child: "Kim K." })]);
    // No "Sign up" after the start
    expect(block.roles).toEqual([]);
    expect((await api(`/events/${past}`, { cookie: coachCookie })).body.modules.duties.past.canManage).toBe(true);
    // Lea plays in a team with parents: no helper plan for her, nothing on the event page
    expect((await api(`/events/${past}`, { cookie: await loginAs(lea) })).body.modules.duties).toBeUndefined();
    // Before the start the event page has no such section (the Helpers tab shows it)
    const upcoming = await game(wd, 3);
    expect((await api(`/events/${upcoming}`, { cookie: monaCookie })).body.modules.duties).toBeUndefined();
  });

  it("no section for coaches at past games of a team without a helper plan, nor for trainings", async () => {
    const ma = await team("mA", "mA");
    await member(coach, ma, "coach");
    const past = await game(ma, -2);
    expect((await api(`/events/${past}`, { cookie: coachCookie })).body.modules.duties).toBeUndefined();
    const training = await eventIn(wd, -1, { kind: "training" });
    expect((await api(`/events/${training}`, { cookie: coachCookie })).body.modules.duties).toBeUndefined();
    // A past game with the helper plan but no duties: the coach can still add helpers
    const empty = await game(wd, -2);
    await exec("UPDATE events SET duties_generated = 3 WHERE id = ?", empty);
    expect((await api(`/events/${empty}`, { cookie: coachCookie })).body.modules.duties).toEqual({ helperNotes: null, past: { blocks: [], canManage: true } });
  });
});

describe("info for helpers", () => {
  it("managers store it silently; whoever sees the helper plan reads it in the plan and on the event page", async () => {
    const home = await game(wd, 5);
    const away = await game(wd, 9);
    const notes = (eventId: number, body: unknown, cookie = coachCookie) => api(`/duties/events/${eventId}/helper-notes`, { method: "PUT", cookie, body });
    expect((await notes(home, { helperNotes: "  Please bring the cake to the hall by 13:30  " })).status).toBe(200);
    const list = await api(`/duties?teamId=${wd}`, { cookie: monaCookie });
    expect(list.body.games.find((g: any) => g.id === home).helperNotes).toBe("Please bring the cake to the hall by 13:30");
    expect(list.body.games.find((g: any) => g.id === away).helperNotes).toBeNull();
    expect((await api(`/events/${home}`, { cookie: monaCookie })).body.modules.duties).toEqual({ helperNotes: "Please bring the cake to the hall by 13:30", past: null });
    // Not for whoever does not see the helper plan
    expect((await api(`/events/${home}`, { cookie: await loginAs(lea) })).body.modules.duties).toBeUndefined();
    // Hiding is untouched
    expect((await one<{ duty_hidden: number }>("SELECT duty_hidden FROM events WHERE id = ?", home)).duty_hidden).toBe(0);
    // Parents may not, nor too long
    expect((await notes(home, { helperNotes: "x" }, monaCookie)).status).toBe(403);
    expect((await notes(home, { helperNotes: "x".repeat(1001) })).status).toBe(400);
    // Empty removes it
    expect((await notes(home, { helperNotes: "" })).status).toBe(200);
    expect((await api(`/events/${home}`, { cookie: monaCookie })).body.modules.duties).toBeUndefined();
  });

  it("upgrade: events get an empty info", async () => {
    await upgradeFrom("202612110100_duties_helper-notes.sql");
    await season();
    const tm = await team("wD", "wD");
    const id = await eventIn(tm, 3, { kind: "game" });
    await migrateRest();
    expect(await one("SELECT helper_notes FROM events WHERE id = ?", id)).toEqual({ helper_notes: null });
    await exec("UPDATE events SET helper_notes = 'Key in the box' WHERE id = ?", id);
    expect(await one("SELECT helper_notes FROM events WHERE id = ?", id)).toEqual({ helper_notes: "Key in the box" });
  });
});
