// Administration → Events (all teams) and the figures of the administration's start page. Names invented.
import { beforeEach, describe, expect, it } from "vitest";
import { api, eventIn, exec, freshDb, hall, loginAs, member, person, season, team } from "./helpers";

let wd: number;
let mb: number;
let admin: number;
let cookie: string;

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  mb = await team("mB", "wB");
  admin = await person("Ada", { admin: true });
  cookie = await loginAs(admin);
});

const list = async (query = "") => {
  const res = await api(`/admin/events${query}`, { cookie });
  expect(res.status).toBe(200);
  return res.body as { events: { id: number; title: string; teams: { name: string }[] }[]; next: string | null };
};
const ids = async (query = "") => (await list(query)).events.map((e) => e.id);

describe("Administration → Events", () => {
  it("shows trainings, games and special events of all teams, admins only", async () => {
    const training = await eventIn(wd, 2);
    const game = await eventIn(mb, 3, { kind: "game" });
    await exec("UPDATE events SET is_home = 0, home_team = 'HSG Beispiel', external_ref = 'handball4all:1' WHERE id = ?", game);
    const special = await eventIn(wd, 4, { kind: "special", title: "Fotoshooting" });
    await exec("INSERT INTO event_teams (event_id, team_id) VALUES (?, ?)", special, mb);
    const over = await eventIn(wd, -3);

    const { events, next } = await list();
    expect(events.map((e) => e.id)).toEqual([training, game, special]);
    expect(next).toBeNull();
    expect(events[1]!.title).toContain("HSG Beispiel");
    expect(events[2]).toMatchObject({ title: "Fotoshooting", teams: [{ name: "mB" }, { name: "wD" }], cancelled: false, clubWide: false });
    expect(await ids("?past=1")).toEqual([over]);

    const coach = await person("Tina");
    await member(coach, wd, "coach");
    expect((await api("/admin/events", { cookie: await loginAs(coach) })).status).toBe(403);
    expect((await api("/admin/events")).status).toBe(401);
  });

  it("filters by team, venue and kind; events of the whole club belong to every team", async () => {
    const north = await hall("Halle Nord");
    const training = await eventIn(wd, 2, { locationId: north });
    const other = await eventIn(mb, 2, { time: "19:00", locationId: north });
    const game = await eventIn(wd, 3, { kind: "game" });
    const party = await eventIn(mb, 5, { kind: "special", title: "Sommerfest" });
    await exec("UPDATE events SET club_wide = 1 WHERE id = ?", party);
    await exec("DELETE FROM event_teams WHERE event_id = ?", party);

    expect(await ids(`?teamId=${wd}`)).toEqual([training, game, party]);
    expect(await ids(`?locationId=${north}`)).toEqual([training, other]);
    expect(await ids(`?teamId=${wd}&locationId=${north}`)).toEqual([training]);
    expect(await ids("?show=game")).toEqual([game]);
    expect(await ids(`?show=other&teamId=${mb}`)).toEqual([party]);
    expect((await api("/admin/events?show=nothing", { cookie })).status).toBe(400);
  });

  it("special events of a training group count as trainings", async () => {
    await exec("UPDATE teams SET kind = 'group', training_group = 1 WHERE id = ?", mb);
    const training = await eventIn(wd, 1);
    const grouped = await eventIn(mb, 2, { kind: "special", title: "Torwarttraining" });
    const special = await eventIn(wd, 3, { kind: "special", title: "Fotoshooting" });
    expect(await ids("?show=training")).toEqual([training, grouped]);
    expect(await ids("?show=other")).toEqual([special]);
  });

  it("pages without gaps or doubles, also at the same start time and backwards", async () => {
    const same = [await eventIn(wd, 2), await eventIn(mb, 2), await eventIn(wd, 2)];
    const later = await eventIn(wd, 3);
    const walk = async (query: string) => {
      const out: number[][] = [];
      let next: string | null = null;
      do {
        const page = await list(`?limit=2${query}${next ? `&after=${next}` : ""}`);
        out.push(page.events.map((e) => e.id));
        next = page.next;
      } while (next);
      return out;
    };
    expect(await walk("")).toEqual([[same[0], same[1]], [same[2], later]]);
    expect(await walk(`&teamId=${wd}`)).toEqual([[same[0], same[2]], [later]]);
    await exec("UPDATE events SET starts_at = '2020-01-01T18:00'");
    expect((await walk("&past=1")).flat()).toEqual([later, same[2], same[1], same[0]]);
    expect((await api("/admin/events?after=x", { cookie })).status).toBe(400);
  });
});

describe("Start page of the administration", () => {
  it("counts people and names gaps; admins only", async () => {
    await person("Lina");
    expect((await api("/admin/overview", { cookie })).body).toEqual({ people: 2, holidaysMissing: true, openMainTeams: 0 });
    await exec("INSERT INTO holiday_periods (name, starts_on, ends_on) VALUES ('Winterferien', '2026-12-21', '2027-01-05')");
    const both = await person("Mia");
    await member(both, wd);
    await member(both, mb);
    await exec("UPDATE team_memberships SET is_main = 0 WHERE person_id = ?", both);
    expect((await api("/admin/overview", { cookie })).body).toEqual({ people: 3, holidaysMissing: false, openMainTeams: 1 });
    const coach = await person("Tina");
    await member(coach, wd, "coach");
    expect((await api("/admin/overview", { cookie: await loginAs(coach) })).status).toBe(403);
  });

  it("a club without youth teams misses no school holidays", async () => {
    await exec("UPDATE teams SET age_class_code = 'F'");
    expect((await api("/admin/overview", { cookie })).body.holidaysMissing).toBe(false);
  });

  it("names of the coaches in the list of teams: for admins only", async () => {
    const coach = await person("Tina", { lastName: "Tor" });
    await member(coach, wd, "coach");
    const teams = (await api("/teams", { cookie })).body.teams as { id: number; coachNames: string[] | null }[];
    expect(teams.find((x) => x.id === wd)!.coachNames).toEqual(["Tina Tor"]);
    expect(teams.find((x) => x.id === mb)!.coachNames).toEqual([]);
    expect((await api("/teams", { cookie: await loginAs(coach) })).body.teams[0].coachNames).toBeNull();
  });
});
