// Free text as the place of a special event or a game created by hand (docs/dev/decisions.md). Names invented.
import { beforeEach, describe, expect, it } from "vitest";
import { addDays, todayLocal } from "../worker/lib/time";
import { api, eventIn, exec, freshDb, hall, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "./helpers";

const PLACE = "Grillplatz am See";
let wd: number;
let venue: number;
let coach: string;
let admin: string;

const day = () => addDays(todayLocal(), 10);
const stored = (id: number) => one<{ location_id: number | null; place: string | null }>("SELECT location_id, place FROM events WHERE id = ?", id);
const shown = async (id: number) => (await api(`/events/${id}`, { cookie: coach })).body.location;

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  venue = await hall("Halle Nord");
  const c = await person("Tina");
  await member(c, wd, "coach");
  coach = await loginAs(c);
  admin = await loginAs(await person("Ada", { admin: true }));
});

describe("Free text as the place", () => {
  it("special event: shown everywhere, never in the lists of venues", async () => {
    const before = (await rows("SELECT id FROM locations")).length;
    const res = await api("/events", { method: "POST", cookie: coach, body: { title: "Grillen", startsAt: `${day()}T17:00`, teamIds: [wd], place: `  ${PLACE} ` } });
    expect(res.status).toBe(201);
    const id = res.body.id as number;
    expect(await stored(id)).toEqual({ location_id: null, place: PLACE });
    expect(await shown(id)).toEqual({ id: null, name: PLACE, address: null, mapUrl: null, kind: "custom" });
    const all = (await api("/admin/events", { cookie: admin })).body.events as { id: number; location: string | null }[];
    expect(all.find((e) => e.id === id)!.location).toBe(PLACE);
    expect((await rows("SELECT id FROM locations")).length).toBe(before);
    expect(JSON.stringify((await api("/locations?all=1", { cookie: admin })).body)).not.toContain(PLACE);
  });

  it("changes between a venue and free text, never both at once", async () => {
    const id = await eventIn(wd, 5, { kind: "special", title: "Ausflug", locationId: venue });
    const patch = (body: unknown) => api(`/events/${id}`, { method: "PATCH", cookie: coach, body });
    expect((await patch({ locationId: null, place: PLACE })).status).toBe(200);
    expect(await stored(id)).toEqual({ location_id: null, place: PLACE });
    // Something else changes: the place stays
    expect((await patch({ title: "Ausflug ins Grüne" })).status).toBe(200);
    expect(await stored(id)).toEqual({ location_id: null, place: PLACE });
    expect((await patch({ locationId: venue, place: null })).status).toBe(200);
    expect(await stored(id)).toEqual({ location_id: venue, place: null });
    expect((await shown(id)).name).toBe("Halle Nord");
    // An app from before the update only knows venues: "none" keeps the text, a venue replaces it
    await patch({ place: PLACE });
    expect((await patch({ title: "Ausflug", locationId: null })).status).toBe(200);
    expect(await stored(id)).toEqual({ location_id: null, place: PLACE });
    expect((await patch({ locationId: venue })).status).toBe(200);
    expect(await stored(id)).toEqual({ location_id: venue, place: null });
    expect((await patch({ locationId: null, place: "" })).status).toBe(200);
    expect(await stored(id)).toEqual({ location_id: null, place: null });
    expect(await shown(id)).toBeNull();
    expect((await patch({ locationId: 9999 })).status).toBe(400);
    expect((await patch({ place: "x".repeat(121) })).status).toBe(400);
  });

  it("game created by hand: yes; game from a schedule and training: no", async () => {
    const res = await api(`/duties/teams/${wd}/games`, { method: "POST", cookie: coach, body: { opponent: "SG Muster", isHome: false, date: day(), time: "15:00", place: PLACE } });
    expect(res.status).toBe(201);
    expect((await shown(res.body.id)).name).toBe(PLACE);
    expect((await api(`/events/${res.body.id}`, { method: "PATCH", cookie: coach, body: { place: "Sportpark Süd" } })).status).toBe(200);
    expect((await shown(res.body.id)).name).toBe("Sportpark Süd");

    const official = await eventIn(wd, 6, { kind: "game", locationId: venue });
    await exec("UPDATE events SET external_ref = 'handball4all:7' WHERE id = ?", official);
    const training = await eventIn(wd, 3, { locationId: venue });
    for (const id of [official, training]) {
      expect((await api(`/events/${id}`, { method: "PATCH", cookie: coach, body: { place: PLACE } })).status).toBe(400);
      expect(await stored(id)).toEqual({ location_id: venue, place: null });
    }
  });

  it("the home game day names the new place at once", async () => {
    const id = await eventIn(wd, 6, { kind: "game", locationId: venue });
    const version = () => one<{ version: number }>("SELECT version FROM cache_versions WHERE name = 'duties'");
    const before = await version();
    await exec("UPDATE events SET location_id = NULL, place = ? WHERE id = ?", PLACE, id);
    const between = (await version()).version;
    expect(between).toBeGreaterThan(before.version);
    await exec("UPDATE events SET place = 'Sportpark Süd' WHERE id = ?", id);
    expect((await version()).version).toBeGreaterThan(between);
  });
});

describe("Update", () => {
  it("events of a club keep their venue", async () => {
    await upgradeFrom("202612241000_core_event-place.sql");
    await season();
    const t = await team("wC", "wC");
    const where = await hall("Halle Süd");
    const special = await eventIn(t, 4, { kind: "special", title: "Fotoshooting", locationId: where });
    const without = await eventIn(t, 5, { kind: "special", title: "Kinoabend" });
    await exec("UPDATE events SET location_id = NULL WHERE id = ?", without);
    await migrateRest();
    expect(await stored(special)).toEqual({ location_id: where, place: null });
    expect(await stored(without)).toEqual({ location_id: null, place: null });
  });
});
