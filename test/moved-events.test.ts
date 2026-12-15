// A moved event: an attendance record of the old date goes while the new start is ahead, reminders for the new date
// come again, but not after a small move. Invented names.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { recordAttendance } from "../worker/domain/attendance";
import { importGames } from "../worker/domain/fixtures";
import { addDays, addMinutesLocal, nowLocal, todayLocal, utcIso } from "../worker/lib/time";
import { api, exec, freshDb, loginAs, member, one, person, rows, season, team } from "./helpers";

const ddmmyy = (date: string) => {
  const [y, m, d] = date.split("-");
  return `${d}.${m}.${y!.slice(2)}`;
};
const game = (date: string, time: string) => ({
  gID: "1", gNo: "71", gDate: ddmmyy(date), gTime: time, gGymnasiumID: "10", gGymnasiumName: "Vereinshalle",
  gHomeTeam: "TV Heimverein", gGuestTeam: "HSG Andere", gHomeGoals: " ", gGuestGoals: " ",
});
const payload = (games: object[]) => [
  { head: { name: "weibliche D-Jugend Testliga" }, content: { actualGames: [{ gClassID: "555", games: [] }], futureGames: { gClassID: "555", games }, teamsList: [{ teamID: "999", teamName: "TV Heimverein" }] } },
];

let wd: number;
let coach: number;
let kira: number;

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  await exec("UPDATE teams SET fixture_connector = 'handball4all', fixture_source = ?, fixture_synced_at = ? WHERE id = ?", JSON.stringify({ orgId: 1, leagueId: 555, teamId: 999, portal: null }), utcIso(), wd);
  await exec("INSERT INTO locations (id, name, kind, external_ref) VALUES (1, 'Vereinshalle', 'hall', 'handball4all:10')");
  coach = await person("Tina");
  kira = await person("Kira", { birthYear: 2015 });
  await member(coach, wd, "coach");
  await member(kira, wd);
});

const teamRow = () => one<any>("SELECT * FROM teams WHERE id = ?", wd);
const flags = (id: number) =>
  one<{ attendance_recorded_at: string | null; reminder_sent_at: string | null; game_reminder_sent_at: string | null }>(
    "SELECT attendance_recorded_at, reminder_sent_at, game_reminder_sent_at FROM events WHERE id = ?",
    id,
  );

async function pastGame() {
  const id = (
    await one<{ id: number }>(
      "INSERT INTO events (kind, starts_at, ends_at, location_id, external_ref, is_home, home_team, guest_team, squad_published_at) VALUES ('game', ?, ?, 1, 'handball4all:1', 1, 'TV Heimverein', 'HSG Andere', ?) RETURNING id",
      `${addDays(todayLocal(), -2)}T14:00`,
      `${addDays(todayLocal(), -2)}T15:30`,
      utcIso(Date.now() - 10 * 86_400_000),
    )
  ).id;
  await exec("INSERT INTO event_teams (event_id, team_id) VALUES (?, ?)", id, wd);
  await exec("INSERT INTO nominations (event_id, person_id) VALUES (?, ?)", id, kira);
  return id;
}

describe("A game moved by the schedule after its date", () => {
  it("loses the record of the old date and is reminded again", async () => {
    const id = await pastGame();
    expect(await recordAttendance(env.DB)).toBe(1);
    await exec("UPDATE events SET reminder_sent_at = ?, game_reminder_sent_at = ? WHERE id = ?", utcIso(Date.now() - 4 * 86_400_000), utcIso(Date.now() - 4 * 86_400_000), id);
    expect((await flags(id)).attendance_recorded_at).not.toBeNull();
    expect(await rows("SELECT person_id FROM attendance WHERE event_id = ?", id)).toEqual([{ person_id: kira }]);

    await importGames(env, await teamRow(), payload([game(addDays(todayLocal(), 6), "14:00")]));
    expect(await one("SELECT starts_at FROM events WHERE id = ?", id)).toEqual({ starts_at: `${addDays(todayLocal(), 6)}T14:00` });
    expect(await flags(id)).toEqual({ attendance_recorded_at: null, reminder_sent_at: null, game_reminder_sent_at: null });
    expect(await rows("SELECT person_id FROM attendance WHERE event_id = ?", id)).toEqual([]);
    // Not recorded again before the new date
    expect(await recordAttendance(env.DB)).toBe(0);
  });

  it("a small move after the reminder does not remind again", async () => {
    const day = addDays(todayLocal(), 2);
    await importGames(env, await teamRow(), payload([game(day, "14:00")]));
    const id = (await one<{ id: number }>("SELECT id FROM events WHERE external_ref = 'handball4all:1'")).id;
    const sent = utcIso(Date.now() - 3_600_000);
    await exec("UPDATE events SET game_reminder_sent_at = ? WHERE id = ?", sent, id);
    await importGames(env, await teamRow(), payload([game(day, "15:00")]));
    expect((await flags(id)).game_reminder_sent_at).toBe(sent);
  });
});

describe("An imported game", () => {
  it("lasts the playing time of the team's age class", async () => {
    await exec("UPDATE age_classes SET game_minutes = 75 WHERE code = 'wD'");
    const day = addDays(todayLocal(), 4);
    await importGames(env, await teamRow(), payload([game(day, "14:00")]));
    expect(await one("SELECT starts_at, ends_at FROM events WHERE external_ref = 'handball4all:1'")).toEqual({ starts_at: `${day}T14:00`, ends_at: `${day}T15:15` });
  });
});

describe("A training moved by the coach", () => {
  async function training(startsAt: string, reminderSentAt: string) {
    const id = (await one<{ id: number }>("INSERT INTO events (kind, starts_at, ends_at, reminder_sent_at) VALUES ('training', ?, ?, ?) RETURNING id", startsAt, addMinutesLocal(startsAt, 90), reminderSentAt)).id;
    await exec("INSERT INTO event_teams (event_id, team_id) VALUES (?, ?)", id, wd);
    return id;
  }

  it("is reminded again for the new date, but not after a small move", async () => {
    // Starts in 20 hours: deadline in 14 hours, the reminder went an hour ago
    const start = addMinutesLocal(nowLocal(), 20 * 60);
    const sent = utcIso(Date.now() - 3_600_000);
    const cookie = await loginAs(coach);
    const small = await training(start, sent);
    const res = await api(`/events/${small}`, { method: "PATCH", cookie, body: { startsAt: addMinutesLocal(start, 30), endsAt: addMinutesLocal(start, 120) } });
    expect(res.status).toBe(200);
    expect((await flags(small)).reminder_sent_at).toBe(sent);

    const big = await training(start, sent);
    const later = addMinutesLocal(start, 2 * 24 * 60);
    expect((await api(`/events/${big}`, { method: "PATCH", cookie, body: { startsAt: later, endsAt: addMinutesLocal(later, 90) } })).status).toBe(200);
    expect((await flags(big)).reminder_sent_at).toBeNull();
  });

  it("cannot be moved into the past", async () => {
    const start = addMinutesLocal(nowLocal(), 3 * 24 * 60);
    const cookie = await loginAs(coach);
    const id = await training(start, utcIso());
    const yesterday = addMinutesLocal(nowLocal(), -24 * 60);
    const res = await api(`/events/${id}`, { method: "PATCH", cookie, body: { startsAt: yesterday, endsAt: addMinutesLocal(yesterday, 90) } });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe("Der Termin muss in der Zukunft liegen.");
    expect((await one<{ starts_at: string }>("SELECT starts_at FROM events WHERE id = ?", id)).starts_at).toBe(start);
    // Other changes of the event still work
    expect((await api(`/events/${id}`, { method: "PATCH", cookie, body: { notes: "Halle B" } })).status).toBe(200);
  });
});
