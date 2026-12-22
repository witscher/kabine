// A player in several teams has one main team; its coaches look after access, parents and leaving the club. Names invented.
import { beforeEach, describe, expect, it } from "vitest";
import { api, exec, freshDb, guardian, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "./helpers";

const mainOf = async (personId: number) => (await rows<{ team_id: number }>("SELECT team_id FROM team_memberships WHERE person_id = ? AND is_main = 1", personId)).map((r) => r.team_id);

let wc: number;
let wb: number;
let damen: number;
let coachC: string;
let coachB: string;
let admin: string;
let lina: number;

async function setUp() {
  await freshDb();
  await season();
  wc = await team("wC", "wC");
  wb = await team("wB", "wB");
  damen = await team("Damen", "D");
  const carla = await person("Carla");
  const berta = await person("Berta");
  await member(carla, wc, "coach");
  await member(berta, wb, "coach");
  coachC = await loginAs(carla);
  coachB = await loginAs(berta);
  admin = await loginAs(await person("Ada", { admin: true }));
  lina = await person("Lina", { birthYear: 2013 });
  await member(lina, wc);
}
beforeEach(setUp);

describe("Which team is the main team", () => {
  it("the first one, also when another coach takes the player in", async () => {
    expect(await mainOf(lina)).toEqual([wc]);
    expect((await api(`/teams/${wb}/players/existing`, { cookie: coachB, body: { personId: lina } })).status).toBe(201);
    expect(await mainOf(lina)).toEqual([wc]);
    // Standing in, coaching or being in a group makes none
    const group = await team("Eltern", "wC");
    await exec("UPDATE teams SET kind = 'group' WHERE id = ?", group);
    const kim = await person("Kim");
    await member(kim, group);
    await member(kim, wc, "helper");
    await member(kim, wb, "coach");
    expect(await mainOf(kim)).toEqual([]);
  });

  it("leaving it: the one team that remains takes over; with several an admin decides", async () => {
    await member(lina, wb);
    expect((await api(`/teams/${wc}/members/${lina}?role=player`, { method: "DELETE", cookie: coachC })).status).toBe(200);
    expect(await mainOf(lina)).toEqual([wb]);
    await member(lina, wc);
    await member(lina, damen);
    expect((await api(`/teams/${wb}/members/${lina}?role=player`, { method: "DELETE", cookie: coachB })).status).toBe(200);
    expect(await mainOf(lina)).toEqual([]);
    const open = await api("/admin/main-teams", { cookie: admin });
    // Suggested: the team of her own age class
    expect(open.body.open.map((x: any) => [x.person.id, x.teams.map((m: any) => m.name), x.suggestedTeamId])).toEqual([[lina, ["Damen", "wC"], wc]]);
  });

  it("deleting a team or the person works as before", async () => {
    await member(lina, wb);
    await exec("DELETE FROM teams WHERE id = ?", wc);
    expect(await mainOf(lina)).toEqual([wb]);
    await exec("DELETE FROM persons WHERE id = ?", lina);
    expect(await rows("SELECT * FROM team_memberships WHERE person_id = ?", lina)).toEqual([]);
  });

  it("only an admin changes it, to a team the person plays in; it is in the protocol", async () => {
    await member(lina, wb);
    const set = (cookie: string, teamId: number) => api("/admin/main-teams", { method: "PUT", cookie, body: { choices: [{ personId: lina, teamId }] } });
    expect((await set(coachB, wb)).status).toBe(403);
    expect((await api("/admin/main-teams", { cookie: coachB })).status).toBe(403);
    expect((await set(admin, damen)).status).toBe(400);
    expect((await set(admin, wb)).status).toBe(200);
    expect((await set(admin, wb)).status).toBe(200);
    expect(await mainOf(lina)).toEqual([wb]);
    expect(await rows("SELECT person_id, team_id FROM audit_log WHERE action = 'main_team'")).toEqual([{ person_id: lina, team_id: wb }]);
  });

  it("the season change takes the first team of each assignment", async () => {
    const next = await one<{ id: number }>("INSERT INTO seasons (name, starts_on, ends_on, is_current) VALUES ('Neu', '2027-07-01', '2028-06-30', 0) RETURNING id");
    const done = await api("/season-change/execute", {
      cookie: admin,
      body: { seasonId: next.id, confirmName: "Neu", assignments: [{ personId: lina, teamIds: [wb, wc], former: false }] },
    });
    expect(done.status).toBe(200);
    expect(await mainOf(lina)).toEqual([wb]);
    expect(await rows("SELECT team_id FROM team_memberships WHERE person_id = ?", lina)).toHaveLength(2);
  });
});

describe("What the other team's coach leaves to the main team", () => {
  let pia: number;
  beforeEach(async () => {
    await member(lina, wb);
    pia = await person("Pia");
    await guardian(pia, lina);
  });

  it("leaving the club, unlinking parents and a parent link", async () => {
    const attempts = (cookie: string) => [
      () => api(`/teams/${wb}/invites`, { cookie, body: { kind: "parent", personId: lina } }),
      () => api(`/guardianships/${pia}/${lina}`, { method: "DELETE", cookie }),
      () => api(`/persons/${pia}/leave`, { cookie, body: {} }),
      () => api(`/persons/${lina}/leave`, { cookie, body: {} }),
    ];
    for (const attempt of attempts(coachB)) {
      const res = await attempt();
      expect([res.status, res.body.error?.code]).toEqual([403, "main_team"]);
    }
    // Taking her out of the own team is always possible, and leaves the main team alone
    expect((await api(`/teams/${wb}/members/${lina}?role=player`, { method: "DELETE", cookie: coachB })).status).toBe(200);
    expect(await mainOf(lina)).toEqual([wc]);
  });

  it("the main team's coach does all of it", async () => {
    expect((await api(`/teams/${wc}/invites`, { cookie: coachC, body: { kind: "parent", personId: lina } })).status).toBe(201);
    expect((await api(`/guardianships/${pia}/${lina}`, { method: "DELETE", cookie: coachC })).status).toBe(200);
    expect((await api(`/persons/${lina}/leave`, { cookie: coachC, body: {} })).status).toBe(200);
  });

  it("a first access too: whoever used it would read the main team's chat", async () => {
    for (const id of [lina, pia]) {
      expect((await api(`/persons/${id}/personal-link`, { cookie: coachB, body: {} })).body.error?.code).toBe("admin_creates_link");
      expect((await api(`/persons/${id}/personal-link`, { cookie: coachC, body: {} })).status).toBe(201);
    }
  });

  it("a parent of siblings in two teams: either coach sets up the first access, only an admin replaces it", async () => {
    const theo = await person("Theo");
    await member(theo, damen);
    await guardian(pia, theo);
    expect((await api(`/persons/${pia}/personal-link`, { cookie: coachC, body: {} })).status).toBe(201);
    await loginAs(pia);
    expect((await api(`/persons/${pia}/personal-link`, { cookie: coachC, body: {} })).status).toBe(403);
    expect((await api(`/persons/${pia}/personal-link`, { cookie: admin, body: {} })).status).toBe(201);
  });

  it("the team page says so", async () => {
    const view = async (teamId: number, cookie: string) => (await api(`/teams/${teamId}`, { cookie })).body.players.find((p: any) => p.person.id === lina);
    const other = await view(wb, coachB);
    expect(other.severalTeams).toEqual({ main: { id: wc, name: "wC" } });
    expect(other.managedElsewhere).toBe("Die Stammmannschaft von Lina ist wC. Um Eltern und Vereinsaustritt kümmern sich deren Trainer oder ein Admin.");
    const main = await view(wc, coachC);
    expect([main.severalTeams.main.id, main.managedElsewhere, main.adminCreatesLink]).toEqual([wc, null, null]);
  });

  it("a player who is staff or a coach elsewhere stays with the main team", async () => {
    const tom = await person("Tom");
    const mum = await person("Mona");
    await member(tom, wc);
    await guardian(mum, tom);
    await exec("INSERT INTO team_memberships (person_id, team_id, role) VALUES (?, ?, 'staff')", tom, damen);
    await member(tom, wb, "coach");
    expect((await api(`/teams/${wc}/invites`, { cookie: coachC, body: { kind: "parent", personId: tom } })).status).toBe(201);
    expect((await api(`/guardianships/${mum}/${tom}`, { method: "DELETE", cookie: coachC })).status).toBe(200);
    // Coaches leave through an admin (rule 4), staff through the main team
    expect((await api(`/persons/${tom}/leave`, { cookie: coachC, body: {} })).status).toBe(403);
    await exec("DELETE FROM team_memberships WHERE person_id = ? AND role = 'coach'", tom);
    expect((await api(`/persons/${tom}/leave`, { cookie: coachC, body: {} })).status).toBe(200);
  });

  it("while it is open, only admins", async () => {
    await exec("UPDATE team_memberships SET is_main = 0 WHERE person_id = ?", lina);
    expect((await api(`/persons/${lina}/leave`, { cookie: coachC, body: {} })).status).toBe(403);
    expect((await api(`/persons/${lina}/leave`, { cookie: admin, body: {} })).status).toBe(200);
  });
});

describe("Data from before", () => {
  it("Upgrade: clear for players of one team, open for the others; the previous release keeps writing", async () => {
    await upgradeFrom("202612221000_core_main-team.sql");
    const [c, b] = [await team("wC", "wC"), await team("wB", "wB")];
    const [solo, both, stand] = [await person("Solo"), await person("Beate"), await person("Stine")];
    await member(solo, c);
    await member(both, c);
    await member(both, b);
    await member(stand, c);
    await member(stand, b, "helper");
    await migrateRest();
    expect([await mainOf(solo), await mainOf(both), await mainOf(stand)]).toEqual([[c], [], [c]]);
    const late = await person("Lotte");
    await member(late, b);
    expect(await mainOf(late)).toEqual([b]);
  });

  it("Restore: the mark comes along whatever the order; an export without it leaves several teams open", async () => {
    const restore = (rowsIn: object[]) =>
      api("/admin/restore/rows", {
        cookie: admin,
        body: { table: "team_memberships", rows: rowsIn, maps: { persons: { 1: nora, 2: mia }, teams: { 1: wc, 2: wb } } },
      });
    const nora = await person("Nora");
    const mia = await person("Mia");
    const row = (person_id: number, team_id: number, more = {}) => ({ person_id, team_id, role: "player", helper_trainings: 0, created_at: "2026-01-01T00:00:00.000Z", ...more });
    expect((await restore([row(1, 1, { is_main: 0 }), row(1, 2, { is_main: 1 })])).body.added).toBe(2);
    expect(await mainOf(nora)).toEqual([wb]);
    // The same again changes nothing
    expect((await restore([row(1, 1, { is_main: 0 }), row(1, 2, { is_main: 1 })])).body.added).toBe(0);
    expect(await mainOf(nora)).toEqual([wb]);
    // One row per chunk, as with a large export
    expect((await restore([row(2, 1)])).body.added).toBe(1);
    expect(await mainOf(mia)).toEqual([wc]);
    expect((await restore([row(2, 2)])).body.added).toBe(1);
    expect(await mainOf(mia)).toEqual([]);
  });
});
