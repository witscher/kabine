// Whose vote it is when people go or families fall apart, and what the result gives away. Invented names.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_MODULES } from "../../../shared/modules";
import { api, exec, freshDb, guardian, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "../../../test/helpers";
import { saveClub } from "../../../worker/domain/club";
import { addDays, todayLocal } from "../../../worker/lib/time";
import { runPolls } from "../worker/domain";

let wd: number;
let coachCookie: string;
let adminCookie: string;

beforeEach(async () => {
  await freshDb();
  await season();
  await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, polls: true } });
  wd = await team("wD", "wD");
  const coach = await person("Tara");
  await member(coach, wd, "coach");
  coachCookie = await loginAs(coach);
  adminCookie = await loginAs(await person("Ada", { admin: true }));
});

const create = async (extra: object = {}) =>
  (
    await api("/polls", {
      cookie: coachCookie,
      body: { teamId: wd, kind: "choice", title: "Wohin?", whoPlayers: true, endsAt: `${addDays(todayLocal(), 7)}T20:00`, options: [{ label: "A" }, { label: "B" }], ...extra },
    })
  ).body.id as number;
const poll = async (id: number, cookie: string) => (await api(`/polls/${id}`, { cookie })).body;

describe("Votes", () => {
  it("of a deleted person do not pass to the next new one", async () => {
    const lina = (await one<{ id: number }>("INSERT INTO persons (first_name, last_name) VALUES ('Lina', 'Muster') RETURNING id")).id;
    await member(lina, wd);
    const id = await create();
    const linas = await loginAs(lina);
    const view = await poll(id, linas);
    await api(`/polls/${id}/ballot`, { method: "PUT", cookie: linas, body: { unitId: view.myUnits[0].unitId, answers: [{ optionId: view.options[0].id, size: "", value: 1 }] } });
    expect((await api(`/admin/persons/${lina}`, { method: "DELETE", cookie: adminCookie })).status).toBe(200);

    await exec("INSERT INTO persons (first_name, last_name) VALUES ('Nele', 'Neu')");
    const nele = (await one<{ id: number }>("SELECT id FROM persons WHERE first_name = 'Nele'")).id;
    expect(nele).toBe(lina); // the same number again
    await member(nele, wd);
    await runPolls(env); // hourly
    const hers = await poll(id, await loginAs(nele));
    expect(hers.myUnits[0].answers).toBeNull();
    expect(await rows("SELECT a.value FROM poll_answers a JOIN poll_ballots b ON b.poll_id = a.poll_id AND b.unit_id = a.unit_id WHERE b.unit_id > 1000000000")).toEqual([{ value: 1 }]);
  });

  it("Upgrade: votes left behind by deleted people are set apart, others stay", async () => {
    await upgradeFrom("202612220200_polls_deleted-voters.sql");
    const nora = await person("Nora");
    await exec("INSERT INTO polls (id, kind, title, ends_at) VALUES (1, 'choice', 'Test', '2030-01-01T20:00')");
    await exec("INSERT INTO poll_options (id, poll_id, sort, label) VALUES (1, 1, 1, 'A')");
    for (const unit of [nora, 9999]) {
      await exec("INSERT INTO poll_ballots (poll_id, unit_id, updated_at) VALUES (1, ?, '2026-12-01')", unit);
      await exec("INSERT INTO poll_answers (poll_id, unit_id, option_id, value) VALUES (1, ?, 1, 1)", unit);
    }
    await exec("INSERT INTO poll_voters (poll_id, unit_id, person_id, is_member, can_vote) VALUES (1, ?1, ?1, 1, 1)", nora);
    await migrateRest();
    const ballots = (await rows<{ unit_id: number }>("SELECT unit_id FROM poll_ballots ORDER BY unit_id")).map((r) => r.unit_id);
    expect(ballots[0]).toBe(nora);
    expect(ballots[1]).toBeGreaterThan(1_000_000_000);
    expect((await rows<{ unit_id: number }>("SELECT unit_id FROM poll_answers ORDER BY unit_id")).map((r) => r.unit_id)).toEqual(ballots);
  });

  it("of a family that fell apart stay with whoever voted; the other part votes anew", async () => {
    const kim = await person("Kim");
    const lou = await person("Lou");
    const mona = await person("Mona");
    await member(kim, wd);
    await member(lou, wd);
    await guardian(mona, kim);
    await guardian(mona, lou);
    const id = await create({ perFamily: true, whoParents: true });
    const kims = await loginAs(kim);
    const view = await poll(id, kims);
    expect(view.total).toBe(1);
    await api(`/polls/${id}/ballot`, { method: "PUT", cookie: kims, body: { unitId: view.myUnits[0].unitId, answers: [{ optionId: view.options[0].id, size: "", value: 1 }] } });
    await exec("DELETE FROM guardianships WHERE child_id = ?", lou);
    await runPolls(env); // hourly
    const lous = await loginAs(lou);
    const mine = (await poll(id, kims)).myUnits[0];
    const other = (await poll(id, lous)).myUnits[0];
    expect(mine.answers).toHaveLength(1);
    expect(other.unitId).not.toBe(mine.unitId);
    expect(other.answers).toBeNull();
  });

  it("an order reported as paid is not withdrawn", async () => {
    const kim = await person("Kim");
    await member(kim, wd);
    const id = await create({ kind: "order", options: [{ label: "Mütze", priceCents: 2500 }] });
    const cookie = await loginAs(kim);
    const view = await poll(id, cookie);
    const unitId = view.myUnits[0].unitId;
    await api(`/polls/${id}/ballot`, { method: "PUT", cookie, body: { unitId, answers: [{ optionId: view.options[0].id, size: "", value: 1 }] } });
    await exec("UPDATE poll_ballots SET reported_cents = 2500, reported_at = '2026-12-01T10:00:00.000Z'");
    const res = await api(`/polls/${id}/ballot/${unitId}`, { method: "DELETE", cookie });
    expect([res.status, res.body.error.code]).toEqual([409, "already_paid"]);
  });

  it("the result of an anonymous poll stands in the order of the answers, not of the votes", async () => {
    const people = [await person("Kim"), await person("Lou"), await person("Mia")];
    for (const p of people) await member(p, wd);
    const id = await create({ anonymous: true, options: [{ label: "A" }, { label: "B" }, { label: "C" }] });
    const cookies = await Promise.all(people.map((p) => loginAs(p)));
    const labels = (await poll(id, cookies[0]!)).options.map((o: any) => o.id) as number[];
    for (const [i, cookie] of cookies.entries()) {
      const unitId = (await poll(id, cookie)).myUnits[0].unitId;
      await api(`/polls/${id}/ballot`, { method: "PUT", cookie, body: { unitId, answers: [{ optionId: labels[2 - i], size: "", value: 1 }] } });
    }
    expect((await poll(id, coachCookie)).tallies.map((x: any) => x.optionId)).toEqual(labels);
  });
});
