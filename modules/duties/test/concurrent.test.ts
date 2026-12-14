// Two requests that create the blocks of a game at the same time create each block once. Invented names.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { ensureEventDuties } from "../../../worker/domain/duties";
import { todayLocal } from "../../../worker/lib/time";
import { eventIn, exec, freshDb, one, rows, season, team } from "../../../test/helpers";

let wd: number;
let home: number;

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  await exec("UPDATE teams SET helper_plan = 1 WHERE id = ?", wd);
  home = await eventIn(wd, 5, { kind: "game", time: "14:00" });
  await exec("UPDATE events SET is_home = 1, home_team = 'SV Musterstadt', guest_team = 'SG Gegner' WHERE id = ?", home);
});

const blocks = () => rows<{ code: string }>("SELECT dt.code FROM event_duties ed JOIN duty_types dt ON dt.id = ed.duty_type_id WHERE ed.event_id = ? ORDER BY ed.sort, ed.id", home);

describe("Blocks of a game created at the same time", () => {
  it("creates each block once", async () => {
    await ensureEventDuties(env.DB, [home], todayLocal());
    const once = (await blocks()).map((b) => b.code);
    expect(once.length).toBeGreaterThan(1);
    expect(once).toContain("referee");

    await exec("DELETE FROM event_duties WHERE event_id = ?", home);
    await exec("UPDATE events SET duties_generated = 0, duties_anchor = NULL WHERE id = ?", home);
    await Promise.all([ensureEventDuties(env.DB, [home], todayLocal()), ensureEventDuties(env.DB, [home], todayLocal()), ensureEventDuties(env.DB, null, todayLocal())]);
    expect((await blocks()).map((b) => b.code)).toEqual(once);
    expect((await one<{ g: number }>("SELECT duties_generated AS g FROM events WHERE id = ?", home)).g).toBe(3);
  });

  it("moves the blocks of a moved game once", async () => {
    await ensureEventDuties(env.DB, [home], todayLocal());
    const before = await rows<{ starts_at: string }>("SELECT starts_at FROM event_duties WHERE event_id = ? ORDER BY id", home);
    const starts = (await one<{ s: string }>("SELECT starts_at AS s FROM events WHERE id = ?", home)).s;
    const later = starts.replace("T14:00", "T16:00");
    await exec("UPDATE events SET starts_at = ? WHERE id = ?", later, home);
    await Promise.all([ensureEventDuties(env.DB, [home], todayLocal()), ensureEventDuties(env.DB, [home], todayLocal()), ensureEventDuties(env.DB, null, todayLocal())]);
    const after = await rows<{ starts_at: string }>("SELECT starts_at FROM event_duties WHERE event_id = ? ORDER BY id", home);
    expect(after.map((b) => b.starts_at)).toEqual(before.map((b) => b.starts_at.replace(/T(\d\d)/, (_, h) => `T${String(Number(h) + 2).padStart(2, "0")}`)));
  });
});
