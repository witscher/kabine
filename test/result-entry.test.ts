// Results entered by coaches (docs/dev/decisions.md, "Results entered by coaches"): who may, when, and that the game
// schedule has the last word. With handball4all as the source; invented names only.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { importGames } from "../worker/domain/fixtures";
import { addDays, nowLocal, todayLocal } from "../worker/lib/time";
import { api, eventIn, exec, freshDb, guardian, loginAs, member, migrateRest, one, person, season, team, upgradeFrom } from "./helpers";

let wd: number;
let coach: string;
let player: string;
let kid: number;

/** A game of the team that started this many hours ago. ref: from the game schedule, null: entered by hand. */
async function pastGame(ref: string | null, hoursAgo = 4): Promise<{ id: number; startsAt: string }> {
  const startsAt = nowLocal(Date.now() - hoursAgo * 3_600_000);
  const { id } = await one<{ id: number }>(
    "INSERT INTO events (kind, starts_at, ends_at, external_ref, home_team, guest_team, is_home) VALUES ('game', ?, ?, ?, 'TV Heimverein', 'HSG Andere', 1) RETURNING id",
    startsAt,
    startsAt,
    ref && `handball4all:${ref}`,
  );
  await exec("INSERT INTO event_teams (event_id, team_id) VALUES (?, ?)", id, wd);
  return { id, startsAt };
}

const enter = (id: number, cookie: string, result: unknown) => api(`/events/${id}/result`, { method: "PUT", cookie, body: { result } });
const stored = (id: number) => one<any>("SELECT home_goals AS h, guest_goals AS g, result_manual AS m FROM events WHERE id = ?", id);

/** A sync of the team's schedule with this one game. */
async function sync(startsAt: string, goals: [string, string]) {
  const [y, m, d] = startsAt.slice(0, 10).split("-");
  const data = [
    {
      head: { name: "Testliga" },
      content: {
        actualGames: [],
        futureGames: {
          gClassID: "555",
          games: [
            { gID: "42", gNo: "742", gDate: `${d}.${m}.${y!.slice(2)}`, gTime: startsAt.slice(11), gGymnasiumID: "10", gGymnasiumName: "Vereinshalle", gHomeTeam: "TV Heimverein", gGuestTeam: "HSG Andere", gHomeGoals: goals[0], gGuestGoals: goals[1] },
          ],
        },
        teamsList: [{ teamID: "999", teamName: "TV Heimverein" }],
      },
    },
  ];
  await importGames(env, await one<any>("SELECT * FROM teams WHERE id = ?", wd), data);
}

async function setUp() {
  await season();
  wd = await team("wD", "wD");
  await exec("UPDATE teams SET fixture_connector = 'handball4all', fixture_source = ? WHERE id = ?", JSON.stringify({ orgId: 1, leagueId: 555, teamId: 999, portal: null }), wd);
  const tina = await person("Tina");
  kid = await person("Kira", { birthYear: 2015 });
  await member(tina, wd, "coach");
  await member(kid, wd);
  coach = await loginAs(tina);
  player = await loginAs(kid);
}

describe("Entering a result", () => {
  beforeEach(async () => {
    await freshDb();
    await setUp();
  });

  it("coaches of the team and admins, not players, parents or coaches of other teams", async () => {
    const { id } = await pastGame(null);
    const mum = await person("Petra");
    await guardian(mum, kid);
    const other = await person("Uwe");
    await member(other, await team("wC", "wC"), "coach");
    for (const cookie of [player, await loginAs(mum), await loginAs(other)]) expect((await enter(id, cookie, { home: 1, guest: 0 })).status).toBe(403);
    expect((await api(`/events/${id}/result`, { method: "PUT", body: { result: null } })).status).toBe(401);
    expect(await stored(id)).toEqual({ h: null, g: null, m: 0 });

    expect((await enter(id, coach, { home: 25, guest: 22 })).status).toBe(200);
    expect((await api(`/events/${id}`, { cookie: player })).body.game).toMatchObject({ homeGoals: 25, guestGoals: 22, resultManual: true, source: null });
    // Corrected by an admin, then taken away again
    const admin = await loginAs(await person("Ada", { admin: true }));
    expect((await enter(id, admin, { home: 25, guest: 23 })).status).toBe(200);
    expect(await stored(id)).toEqual({ h: 25, g: 23, m: 1 });
    expect((await enter(id, coach, null)).status).toBe(200);
    expect(await stored(id)).toEqual({ h: null, g: null, m: 0 });
  });

  it("only for games that have started and take place, only whole numbers, both of them", async () => {
    const ahead = await eventIn(wd, 3, { kind: "game" });
    expect((await enter(ahead, coach, { home: 1, guest: 0 })).status).toBe(409);
    const training = await eventIn(wd, -3);
    expect((await enter(training, coach, { home: 1, guest: 0 })).status).toBe(400);
    const { id } = await pastGame(null);
    for (const bad of [{ home: -1, guest: 0 }, { home: 1.5, guest: 0 }, { home: 1000, guest: 0 }, { home: 3 }, { home: "3", guest: 1 }]) expect((await enter(id, coach, bad)).status).toBe(400);
    await exec("UPDATE events SET cancelled_at = '2026-01-01T00:00:00Z' WHERE id = ?", id);
    expect((await enter(id, coach, { home: 1, guest: 0 })).status).toBe(409);
  });

  it("the game schedule's result replaces it and is final; a sync without one leaves it", async () => {
    const { id, startsAt } = await pastGame("42");
    await enter(id, coach, { home: 25, guest: 22 });
    await sync(startsAt, [" ", " "]);
    expect(await stored(id)).toEqual({ h: 25, g: 22, m: 1 });
    await sync(startsAt, ["26", "22"]);
    expect(await stored(id)).toEqual({ h: 26, g: 22, m: 0 });
    for (const result of [{ home: 1, guest: 0 }, null]) expect((await enter(id, coach, result)).status).toBe(409);
    expect(await stored(id)).toEqual({ h: 26, g: 22, m: 0 });
    // Withdrawn at the source: gone here too, as before
    await sync(startsAt, [" ", " "]);
    expect(await stored(id)).toEqual({ h: null, g: null, m: 0 });
  });

  it("the app keeps asking the source for the official result", async () => {
    const { id } = await pastGame("42");
    // The weekly sync needs games ahead; here only the missing result counts
    const due = async () => (await api("/coach-hints", { cookie: coach })).body.autoSync.map((s: { teamId: number }) => s.teamId);
    await exec("UPDATE teams SET fixture_synced_at = ? WHERE id = ?", new Date(Date.now() - 4 * 3_600_000).toISOString(), wd);
    expect(await due()).toEqual([wd]);
    await enter(id, coach, { home: 25, guest: 22 });
    expect(await due()).toEqual([wd]);
    await exec("UPDATE events SET result_manual = 0 WHERE id = ?", id);
    expect(await due()).toEqual([]);
  });

  it("a game the schedule moves ahead again has no result", async () => {
    const { id } = await pastGame("42");
    await enter(id, coach, { home: 25, guest: 22 });
    await sync(`${addDays(todayLocal(), 7)}T14:00`, [" ", " "]);
    expect(await stored(id)).toEqual({ h: null, g: null, m: 0 });
  });
});

it("upgrade: results stored before come from the game schedule", async () => {
  await upgradeFrom("202612231300_core_manual-result.sql");
  await setUp();
  const { id } = await pastGame("42");
  await exec("UPDATE events SET home_goals = 25, guest_goals = 22 WHERE id = ?", id);
  await migrateRest();
  expect(await stored(id)).toEqual({ h: 25, g: 22, m: 0 });
  expect((await enter(id, coach, { home: 1, guest: 0 })).status).toBe(409);
});
