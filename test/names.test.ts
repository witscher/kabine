// How the club shows names (shared/names.ts, worker/domain/names.ts): the rule itself, and that no last name reaches
// other parents and players where the club shows first names only. All names are invented.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { linkNames, type NameStyle, nameLabels } from "../shared/names";
import { familyLabel } from "../worker/domain/events";
import { saveClub } from "../worker/domain/club";
import { api, eventIn, exec, freshDb, guardian, loginAs, member, one, person, season, team } from "./helpers";

const people = (...names: [string, string | null][]) => names.map(([firstName, lastName], i) => ({ id: i + 1, firstName, lastName }));
const labels = (style: NameStyle, ...names: [string, string | null][]) => [...nameLabels(people(...names), style).entries()].sort((a, b) => a[0] - b[0]).map(([, name]) => name);

describe("nameLabels", () => {
  it("shows the first name, and an initial only where two share it", () => {
    expect(labels("first", ["Lina", "Berger"], ["Mara", "Sand"])).toEqual(["Lina", "Mara"]);
    expect(labels("first", ["Lina", "Berger"], ["Mara", "Sand"], ["Lina", "Kohl"])).toEqual(["Lina B.", "Mara", "Lina K."]);
    // Capitals do not make two names different
    expect(labels("first", ["lina", "Berger"], ["Lina", "Kohl"])).toEqual(["lina B.", "Lina K."]);
  });

  it("adds letters until equal initials differ, also with first name and initial", () => {
    expect(labels("first", ["Lina", "Berger"], ["Lina", "Bohn"])).toEqual(["Lina Be.", "Lina Bo."]);
    expect(labels("initial", ["Lina", "Berger"], ["Lina", "Bohn"], ["Mara", "Sand"])).toEqual(["Lina Be.", "Lina Bo.", "Mara S."]);
    expect(labels("initial", ["Lina", "Berg"], ["Lina", "Berger"])).toEqual(["Lina Berg", "Lina Berge."]);
  });

  it("the same full name stays short, a missing last name is just the first name", () => {
    expect(labels("first", ["Lina", "Berger"], ["Lina", "Berger"])).toEqual(["Lina B.", "Lina B."]);
    expect(labels("first", ["Lina", null], ["Lina", "Berger"])).toEqual(["Lina", "Lina B."]);
    expect(labels("full", ["Lina", null], ["Lina", "Berger"])).toEqual(["Lina", "Lina Berger"]);
  });

  it("the same person twice in a list is no collision", () => {
    const lina = { id: 1, firstName: "Lina", lastName: "Berger" };
    expect(nameLabels([lina, { ...lina }], "first").get(1)).toBe("Lina");
  });

  it("invitation links show at most the initial, then the birth year", () => {
    const list = [
      { id: 1, first_name: "Lina", last_name: "Berger", birth_year: 2014 },
      { id: 2, first_name: "Lina", last_name: "Bohn", birth_year: 2015 },
      { id: 3, first_name: "Mara", last_name: "Sand", birth_year: 2014 },
    ];
    expect(linkNames(list, "first")).toEqual(["Lina B. (2014)", "Lina B. (2015)", "Mara"]);
    expect(linkNames(list, "full")).toEqual(["Lina B. (2014)", "Lina B. (2015)", "Mara S."]);
  });

  it("families share the ending of their name", () => {
    const family = people(["Kim", "Kaiser"], ["Lea", "Kaiser"]);
    const mixed = people(["Kim", "Kaiser"], ["Tom", "Bach"]);
    expect(familyLabel(family, nameLabels(family, "full"))).toMatch(/^Kim (und|and) Lea Kaiser$/);
    expect(familyLabel(family, nameLabels(family, "initial"))).toMatch(/^Kim (und|and) Lea K\.$/);
    expect(familyLabel(family, nameLabels(family, "first"))).toMatch(/^Kim (und|and) Lea$/);
    expect(familyLabel(mixed, nameLabels(mixed, "initial"))).toMatch(/^Kim K\. (und|and) Tom B\.$/);
  });
});

describe("names other people see", () => {
  let d: number;
  let c: number;
  let linaD: number;
  let mara: number;
  let coach: number;
  let mum: number;
  let dad: number;
  let special: number;
  let past: number;

  beforeEach(async () => {
    await freshDb();
    await season();
    d = await team("wD", "wD");
    c = await team("wC", "wC");
    await exec("UPDATE teams SET show_responses = 1, helper_plan = 1, parents_enabled = 1");
    linaD = await person("Lina", { lastName: "Berghammer" });
    const linaC = await person("Lina", { lastName: "Kohlmeise" });
    mara = await person("Mara", { lastName: "Sandgruber" });
    coach = await person("Kim", { lastName: "Trautwein" });
    mum = await person("Petra", { lastName: "Dornfelder" });
    await member(coach, d, "coach");
    await member(coach, c, "coach");
    await member(linaD, d);
    await member(mara, d);
    await member(linaC, c);
    await guardian(mum, linaD);
    dad = await person("Rolf", { lastName: "Ahornblatt" });
    await guardian(dad, mara);
    special = await eventIn(d, 5, { kind: "special", title: "Grillfest" });
    await exec("INSERT INTO event_teams (event_id, team_id) VALUES (?, ?)", special, c);
    await exec("UPDATE events SET created_by = ? WHERE id = ?", coach, special);
    past = await eventIn(d, -2, { kind: "special", title: "Weinfest" });
    const type = (await one<{ id: number }>("SELECT id FROM duty_types ORDER BY id LIMIT 1")).id;
    for (const e of [special, past]) {
      const start = (await one<{ starts_at: string }>("SELECT starts_at FROM events WHERE id = ?", e)).starts_at;
      const block = await one<{ id: number }>(
        "INSERT INTO event_duties (event_id, duty_type_id, starts_at, ends_at, slots) VALUES (?, ?, ?, ?, 3) RETURNING id",
        e,
        type,
        start,
        `${start.slice(0, 10)}T20:00`,
      );
      await exec("INSERT INTO duties (event_id, event_duty_id, duty_type_id, person_id, child_id) VALUES (?, ?, ?, ?, ?)", e, block.id, type, mum, linaD);
      await exec("INSERT INTO duties (event_id, event_duty_id, duty_type_id, person_id) VALUES (?, ?, ?, ?)", e, block.id, type, linaC);
    }
  });

  const roster = async (cookie: string) => ((await api(`/events/${special}`, { cookie })).body.roster as { name: string }[]).map((r) => r.name);
  const helpers = async () => JSON.stringify((await api(`/duties?teamId=${d}`, { cookie: await loginAs(dad) })).body);

  it("first names; two of the same first name from different teams get an initial, in the event and in the helper plan", async () => {
    await saveClub(env.DB, { nameStyle: "first" });
    const cookie = await loginAs(mara);
    expect(await roster(cookie)).toEqual(["Lina B.", "Lina K.", "Mara"]);
    // Alone in her team's training there is only one Lina
    const training = await eventIn(d, 3);
    expect((await api(`/events/${training}`, { cookie })).body.roster.map((r: { name: string }) => r.name)).toEqual(["Lina", "Mara"]);
    const plan = await helpers();
    expect(plan).toContain('"Petra"');
    expect(plan).toContain('"Lina K."');
    expect(plan).toContain('"Lina B."');
  });

  it("several teams in one helper plan are one list", async () => {
    await saveClub(env.DB, { nameStyle: "first" });
    const type = (await one<{ id: number }>("SELECT id FROM duty_types ORDER BY id LIMIT 1")).id;
    // One Petra helps at an event of the wD, another at one of the wC
    const petra = await person("Petra", { lastName: "Zeisig" });
    await exec("DELETE FROM duties");
    const event = await eventIn(c, 6, { kind: "special", title: "Turnier" });
    for (const [e, who] of [[special, mum], [event, petra]] as const) {
      const block = await one<{ id: number }>("INSERT INTO event_duties (event_id, duty_type_id, starts_at, ends_at, slots) SELECT id, ?, starts_at, ends_at, 3 FROM events WHERE id = ? RETURNING id", type, e);
      await exec("INSERT INTO duties (event_id, event_duty_id, duty_type_id, person_id) VALUES (?, ?, ?, ?)", e, block.id, type, who);
    }
    await exec("DELETE FROM event_teams WHERE event_id = ? AND team_id = ?", special, c);
    const cookie = await loginAs(coach);
    const plan = async (teams: string) => JSON.stringify((await api(`/duties?teamIds=${teams}`, { cookie })).body);
    expect(await plan(`${d}`)).toContain('"Petra"');
    const both = await plan(`${d},${c}`);
    expect(both).toContain('"Petra D."');
    expect(both).toContain('"Petra Z."');
  });

  it("first name and initial, first and last name", async () => {
    const cookie = await loginAs(mara);
    await saveClub(env.DB, { nameStyle: "initial" });
    expect(await roster(cookie)).toEqual(["Lina B.", "Lina K.", "Mara S."]);
    await saveClub(env.DB, { nameStyle: "full" });
    expect(await roster(cookie)).toEqual(["Lina Berghammer", "Lina Kohlmeise", "Mara Sandgruber"]);
    expect(await helpers()).toContain('"Petra Dornfelder"');
  });

  it("a coach with the first name of a player is told apart on the event page", async () => {
    await saveClub(env.DB, { nameStyle: "first" });
    await member(await person("Kim", { lastName: "Zander" }), d);
    const body = (await api(`/events/${special}`, { cookie: await loginAs(coach) })).body;
    expect(body.leaders.map((l: { name: string }) => l.name)).toEqual(["Kim T."]);
    expect(body.organizers.creator.name).toBe("Kim T.");
    expect(body.participants.find((p: any) => p.person.lastName === "Zander")).toMatchObject({ name: "Kim Z.", person: { lastName: "Zander" } });
  });

  it("no page for players and parents carries someone else's last name", async () => {
    await saveClub(env.DB, { nameStyle: "first" });
    const paths = ["/session", "/teams", `/teams/${d}`, "/events", `/events/${special}`, `/events/${past}`, `/duties?teamId=${d}`, "/duties/club", "/duties/teams", `/duties/teams/${d}/top`, "/duties/help-out", "/duties/stats/me", "/stats/me", "/chat/rooms", "/messages", "/avatars", "/badge"];
    const all = ["Berghammer", "Kohlmeise", "Sandgruber", "Trautwein", "Dornfelder", "Ahornblatt"];
    for (const [who, own] of [
      [mara, ["Sandgruber"]],
      [mum, ["Dornfelder", "Berghammer"]],
      [dad, ["Ahornblatt", "Sandgruber"]],
    ] as const) {
      const cookie = await loginAs(who);
      for (const path of paths) {
        const res = await api(path, { cookie });
        const text = JSON.stringify(res.body);
        for (const last of all) if (!(own as readonly string[]).includes(last)) expect(text.includes(last), `${path} (${res.status}) shows ${last}`).toBe(false);
      }
    }
    // The check looks at real content
    expect(await helpers()).toContain('"Petra"');
  });

  it("only admins change the setting; it is in the audit log", async () => {
    const admin = await loginAs(await person("Ada", { admin: true }));
    expect((await api("/admin/club", { method: "PUT", cookie: await loginAs(coach), body: { nameStyle: "full" } })).status).toBe(403);
    expect((await api("/admin/club", { method: "PUT", cookie: admin, body: { nameStyle: "nickname" } })).status).toBe(400);
    expect((await api("/admin/club", { method: "PUT", cookie: admin, body: { nameStyle: "full" } })).body.nameStyle).toBe("full");
    expect((await one<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE action = 'name_style'")).n).toBe(1);
  });
});
