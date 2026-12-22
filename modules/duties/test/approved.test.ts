// Duties of approved people: "adults only" and approvals count for whoever does the duty. Invented names.
import { beforeEach, describe, expect, it } from "vitest";
import { todayLocal } from "../../../worker/lib/time";
import { api, eventIn, exec, freshDb, guardian, loginAs, member, one, person, season, team } from "../../../test/helpers";

let referee: number;
let game: number;
let coachCookie: string;

beforeEach(async () => {
  await freshDb();
  await season();
  referee = (await one<{ id: number }>("SELECT id FROM duty_types WHERE code = 'referee'")).id;
  const wd = await team("wD", "wD");
  const coach = await person("Tara");
  await member(coach, wd, "coach");
  coachCookie = await loginAs(coach);
  game = await eventIn(wd, 5, { kind: "game", time: "11:00" });
  await exec("UPDATE events SET external_ref = 'handball4all:g1', is_home = 1, home_team = 'SV Musterstadt', guest_team = 'SG Gegner' WHERE id = ?", game);
});

describe("Adults only, for a duty of approved people from all teams", () => {
  it("counts the age of whoever does it", async () => {
    const year = Number(todayLocal().slice(0, 4));
    const wb = await team("wB", "wB");
    const kim = await person("Kim", { birthYear: year - 14 });
    const mona = await person("Mona");
    const lena = await person("Lena", { birthYear: year - 30 });
    await member(kim, wb);
    await member(lena, wb);
    await guardian(mona, kim);
    for (const id of [kim, lena]) await exec("INSERT INTO skill_grants (person_id, duty_type_id) VALUES (?, ?)", id, referee);
    await exec("UPDATE duty_types SET adults_only = 1 WHERE id = ?", referee);
    const blockId = (await api(`/duties/qualified/${referee}`, { cookie: coachCookie })).body.games[0].blocks[0].id;
    const sign = (cookie: string, body: object) => api("/duties", { cookie, body: { blockId, ...body } });
    for (const [cookie, body] of [
      [await loginAs(kim), {}],
      [await loginAs(mona), { childId: kim }],
      [coachCookie, { onBehalfPersonId: kim }],
    ] as const) {
      const res = await sign(cookie, body);
      expect(res.body.error?.code).toBe("adults_only");
    }
    expect((await sign(await loginAs(lena), {})).status).toBe(201);
  });
});
