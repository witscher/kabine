// Personal calendar: matchday titles as in the app, no "null", a real end across the clock change, no duties
// while the duties module is off. Invented names.
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_MODULES } from "../shared/modules";
import { buildCalendar } from "../worker/domain/calendar";
import { saveClub } from "../worker/domain/club";
import { api, eventIn, exec, freshDb, guardian, loginAs, member, one, person, season, team } from "./helpers";

let wd: number;
let mia: number;
let paula: number;

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  mia = await person("Mia", { birthYear: 2014 });
  paula = await person("Paula");
  await member(mia, wd);
  await guardian(paula, mia);
});

async function feed(personId: number) {
  const cookie = await loginAs(personId);
  const { url } = (await api("/profile/calendar-token", { cookie, body: {} })).body;
  const res = await exports.default.fetch(new Request(`http://localhost:5173${new URL(url).pathname}`));
  expect(res.status).toBe(200);
  const ics = await res.text();
  return { ics, summaries: [...ics.matchAll(/^SUMMARY:(.*)$/gm)].map((m) => m[1]!.trim().replace(/\\,/g, ",")) };
}

async function dutyFor(eventId: number, personId: number, childId: number | null) {
  const block = await one<{ id: number }>(
    "INSERT INTO event_duties (event_id, duty_type_id, starts_at, ends_at, slots) SELECT id, 1, starts_at, strftime('%Y-%m-%dT%H:%M', starts_at, '+45 minutes'), 2 FROM events WHERE id = ? RETURNING id",
    eventId,
  );
  await exec("UPDATE events SET duties_generated = 3, duties_anchor = starts_at WHERE id = ?", eventId);
  await exec("INSERT INTO duties (event_id, event_duty_id, duty_type_id, person_id, child_id) VALUES (?, ?, 1, ?, ?)", eventId, block.id, personId, childId);
}

describe("Matchdays in the calendar", () => {
  it("have the title of the app, also in the meeting point and the duty", async () => {
    await exec("UPDATE teams SET helper_plan = 1 WHERE id = ?", wd);
    const home = await eventIn(wd, 3, { kind: "game", time: "10:00" });
    const away = await eventIn(wd, 4, { kind: "game", time: "10:00" });
    await exec("UPDATE events SET is_home = 1, home_team = 'SV Musterstadt', guest_team = 'Spieltag gF', meeting_time = '09:15' WHERE id = ?", home);
    await exec("UPDATE events SET is_home = 0, home_team = 'TSV Testdorf', guest_team = 'Spieltag gF' WHERE id = ?", away);
    await exec("INSERT INTO nominations (event_id, person_id) VALUES (?, ?), (?, ?)", home, mia, away, mia);
    await dutyFor(home, paula, mia);

    const app = (await api(`/events/${home}`, { cookie: await loginAs(mia) })).body.title as string;
    const appAway = (await api(`/events/${away}`, { cookie: await loginAs(mia) })).body.title as string;
    expect(app).toMatch(/^Heimspieltag/);
    expect(appAway).toBe("Spieltag bei TSV Testdorf");

    const { summaries } = await feed(mia);
    expect(summaries).toEqual([`Treffpunkt wD · ${app}`, `${app} · nominiert`, `${appAway} · nominiert`]);
    const parent = (await feed(paula)).summaries;
    expect(parent).toContain(`Helferdienst Kuchen & Theke · ${app} · für Mia`);
    expect(parent.join("\n")).not.toMatch(/Spieltag gF/);
  });

  it("never print null or undefined", async () => {
    await exec("UPDATE teams SET helper_plan = 1 WHERE id = ?", wd);
    const bare = await eventIn(wd, 3, { kind: "game" });
    const special = await eventIn(wd, 5, { kind: "special", title: "Sommerfest" });
    await exec("UPDATE events SET is_home = NULL, home_team = NULL, guest_team = NULL, title = NULL, meeting_time = '17:00' WHERE id = ?", bare);
    await exec("INSERT INTO nominations (event_id, person_id) VALUES (?, ?)", bare, mia);
    await dutyFor(bare, paula, mia);
    await dutyFor(special, paula, null);
    for (const who of [mia, paula]) {
      const { ics } = await feed(who);
      expect(ics).not.toMatch(/null|undefined/);
    }
  });
});

describe("End of an entry", () => {
  it("is a local DTEND, also across the clock change", () => {
    const ics = buildCalendar(
      "Test",
      [{ uid: "x@test", start: "2026-10-24T22:00", durationMinutes: 6 * 60, summary: "Nachtturnier", location: null, description: null, cancelled: false }],
      "2026-10-01T00:00:00.000Z",
      "Europe/Berlin",
    );
    expect(ics).toContain("DTSTART;TZID=Europe/Berlin:20261024T220000");
    expect(ics).toContain("DTEND;TZID=Europe/Berlin:20261025T040000");
    expect(ics).not.toMatch(/^DURATION:/m);
  });
});

describe("Duties module off", () => {
  it("lists no duties in the personal calendar", async () => {
    const game = await eventIn(wd, 3, { kind: "game" });
    await dutyFor(game, paula, mia);
    expect((await feed(paula)).summaries.some((s) => s.startsWith("Helferdienst"))).toBe(true);
    await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, duties: false } });
    expect((await feed(paula)).summaries.some((s) => s.startsWith("Helferdienst"))).toBe(false);
  });
});

describe("Duties of the children", () => {
  it("are in the parent's feed with the child's name first", async () => {
    const game = await eventIn(wd, 3, { kind: "game" });
    await dutyFor(game, mia, null);
    const parent = (await feed(paula)).summaries;
    expect(parent.some((s) => /^Mia: Helferdienst Kuchen & Theke · /.test(s))).toBe(true);
    expect((await feed(mia)).summaries.some((s) => s.startsWith("Helferdienst Kuchen & Theke"))).toBe(true);
    // Not for parents who are not in charge in the child's team
    await exec("UPDATE teams SET parents_enabled = 0 WHERE id = ?", wd);
    expect((await feed(paula)).summaries.some((s) => s.startsWith("Mia:"))).toBe(false);
  });
});

describe("Organisers of a special event", () => {
  it("get it in their feed as in the app", async () => {
    const wc = await team("wC", "wC");
    const olga = await person("Olga");
    const coach = await person("Carla");
    await member(coach, wc, "coach");
    await member(olga, wc, "coach");
    const fest = await eventIn(wd, 5, { kind: "special", title: "Sommerfest" });
    await exec("INSERT INTO event_organizers (event_id, person_id) VALUES (?, ?)", fest, olga);
    const list = (await api("/events", { cookie: await loginAs(olga) })).body.events as { id: number; organizing: boolean }[];
    expect(list.find((e) => e.id === fest)?.organizing).toBe(true);
    expect((await feed(olga)).summaries.some((s) => s.includes("Sommerfest"))).toBe(true);
    expect((await feed(coach)).summaries.some((s) => s.includes("Sommerfest"))).toBe(false);
  });
});
