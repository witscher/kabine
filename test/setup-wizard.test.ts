// Setup wizard: sport profile applied to a fresh installation. Invented names.
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveClub } from "../worker/domain/club";
import { holidaySource } from "../worker/domain/holidays";
import { seasonAround } from "../shared/sports";
import { api, exec, freshDb, loginAs, person, rows } from "./helpers";

afterEach(() => vi.restoreAllMocks());

describe("Einrichtungsassistent", () => {
  it("Saison um heute aus dem Saisonbeginn der Sportart", () => {
    expect(seasonAround("2026-10-18", { month: 7, day: 1 })).toEqual({ name: "2026/27", startsOn: "2026-07-01", endsOn: "2027-06-30" });
    expect(seasonAround("2027-03-01", { month: 7, day: 1 })).toEqual({ name: "2026/27", startsOn: "2026-07-01", endsOn: "2027-06-30" });
    expect(seasonAround("2027-03-01", { month: 1, day: 1 })).toEqual({ name: "2027", startsOn: "2027-01-01", endsOn: "2027-12-31" });
  });

  it("frische Installation mit Bundesland: die erste Saison bekommt gleich Ferien und Feiertage", async () => {
    await freshDb();
    await saveClub(env.DB, { country: "DE", subdivision: "DE-BW" });
    const school = vi.spyOn(holidaySource, "school").mockResolvedValue([{ name: "Herbstferien", startsOn: "2026-10-26", endsOn: "2026-10-30" }]);
    vi.spyOn(holidaySource, "public").mockResolvedValue([{ name: "Allerheiligen", startsOn: "2026-11-01", endsOn: "2026-11-01" }]);
    const cookie = await loginAs(await person("Ada", { admin: true }));
    expect((await api("/admin/setup/sport", { cookie, body: { sport: "handball", season: { name: "2026/27", startsOn: "2026-07-01", endsOn: "2027-06-30" } } })).status).toBe(200);
    expect(school).toHaveBeenCalledWith(expect.objectContaining({ subdivision: "DE-BW" }), "2026-07-01", "2027-06-30");
    expect(await rows("SELECT name, imported FROM holiday_periods")).toEqual([{ name: "Herbstferien", imported: 1 }]);
    expect(await rows("SELECT day FROM public_holidays")).toEqual([{ day: "2026-11-01" }]);
  });

  it("frische Installation: Saison, Altersklassen und Dienste der Sportart in der Vereinssprache", async () => {
    await freshDb();
    const cookie = await loginAs(await person("Ada", { admin: true }));
    const before = await api("/admin/setup", { cookie });
    expect(before.body).toMatchObject({ setupDone: false, season: null, ageClasses: 0, teams: 0 });
    expect((await api("/admin/setup/sport", { cookie, body: { sport: "handball" } })).status).toBe(200);
    const after = await api("/admin/setup", { cookie });
    expect(after.body.season).not.toBeNull();
    expect(after.body.ageClasses).toBe(8);
    expect(await rows("SELECT code, name FROM duty_types WHERE event_id IS NULL ORDER BY sort")).toEqual([
      { code: "kiosk", name: "Kuchen & Theke" },
      { code: "timekeeper", name: "Zeitnehmer" },
      { code: "scorer", name: "Sekretär" },
      { code: "shirts", name: "Trikots waschen" },
      { code: "referee", name: "Jugendschiedsrichter" },
    ]);
    expect(await rows("SELECT name, default_for FROM duty_templates ORDER BY default_for")).toEqual([
      { name: "Heimspiel Erwachsene", default_for: null },
      { name: "Auswärtsspiel", default_for: "away" },
      { name: "Heimspiel", default_for: "home" },
    ]);
    // Der Jugendschiedsrichter ist ein Dienst der Mannschaft, mit Freigabe durch Admins
    expect(await rows("SELECT who_parents, who_referees, needs_skill, skill_grant FROM duty_types WHERE code = 'referee'")).toEqual([
      { who_parents: 1, who_referees: 0, needs_skill: 1, skill_grant: "admin" },
    ]);
    // Zweiter Lauf mit anderer Sportart: Saison und Altersklassen bleiben, Dienste werden ersetzt
    await api("/admin/setup/sport", { cookie, body: { sport: "football" } });
    expect((await api("/admin/setup", { cookie })).body.ageClasses).toBe(8);
    expect(await rows("SELECT code FROM duty_types WHERE event_id IS NULL ORDER BY sort")).toEqual([{ code: "kiosk" }, { code: "linesman" }, { code: "shirts" }]);
    // Mannschaften des Assistenten: die Aktiven bekommen beim Abschluss die Vorlage der Erwachsenen
    for (const [name, ageClassCode] of [["Herren 1", "Adults"], ["D-Jugend", "D"]]) {
      expect((await api("/teams", { cookie, body: { name, ageClassCode, gender: "m", level: 1 } })).status).toBe(201);
    }
    expect((await api("/admin/setup/done", { cookie, body: {} })).status).toBe(200);
    expect((await api("/club")).body.setupDone).toBe(true);
    // Der Verein startet mit dem Abschluss (Hilfe → Was ist neu zählt ab diesem Tag); ein zweiter Abschluss ändert ihn nicht
    expect((await api("/club")).body.startedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await exec("UPDATE app_meta SET value = json_set(value, '$.startedOn', '2026-10-01') WHERE key = 'club'");
    expect((await api("/admin/setup/done", { cookie, body: {} })).status).toBe(200);
    expect((await api("/club")).body.startedOn).toBe("2026-10-01");
    expect(await rows("SELECT t.name, d.name AS template FROM teams t LEFT JOIN duty_templates d ON d.id = t.home_template_id ORDER BY t.name")).toEqual([
      { name: "D-Jugend", template: null },
      { name: "Herren 1", template: "Heimspiel Erwachsene" },
    ]);
  });

  it("Volleyball: die Mannschaft stellt das Schiedsgericht selbst, die Vorlage dafür bekommt keine Mannschaft fest", async () => {
    await freshDb();
    const cookie = await loginAs(await person("Ada", { admin: true }));
    expect((await api("/admin/setup/sport", { cookie, body: { sport: "volleyball" } })).status).toBe(200);
    expect((await api("/admin/setup", { cookie })).body.ageClasses).toBe(7);
    expect(await rows("SELECT code, name, who_parents, who_players, who_coaches, who_referees, needs_skill, skill_grant FROM duty_types WHERE event_id IS NULL ORDER BY sort")).toEqual([
      { code: "referee", name: "Schiedsrichter", who_parents: 1, who_players: 1, who_coaches: 1, who_referees: 0, needs_skill: 1, skill_grant: "self" },
      { code: "scorer", name: "Schreiber", who_parents: 1, who_players: 1, who_coaches: 0, who_referees: 0, needs_skill: 1, skill_grant: "self" },
      { code: "linesman", name: "Linienrichter", who_parents: 0, who_players: 1, who_coaches: 0, who_referees: 0, needs_skill: 0, skill_grant: "self" },
      { code: "setup", name: "Auf- und Abbau", who_parents: 1, who_players: 1, who_coaches: 0, who_referees: 0, needs_skill: 0, skill_grant: "self" },
      { code: "kiosk", name: "Kuchen & Theke", who_parents: 1, who_players: 0, who_coaches: 0, who_referees: 0, needs_skill: 0, skill_grant: "self" },
      { code: "shirts", name: "Trikots waschen", who_parents: 1, who_players: 0, who_coaches: 0, who_referees: 0, needs_skill: 0, skill_grant: "self" },
    ]);
    for (const [name, ageClassCode] of [["Damen 1", "Adults"], ["wU16", "U16"]]) {
      expect((await api("/teams", { cookie, body: { name, ageClassCode, gender: "f", level: 1 } })).status).toBe(201);
    }
    expect((await api("/admin/setup/done", { cookie, body: {} })).status).toBe(200);
    expect(await rows("SELECT t.name, d.name AS template FROM teams t LEFT JOIN duty_templates d ON d.id = t.home_template_id ORDER BY t.name")).toEqual([
      { name: "Damen 1", template: "Heimspiel Aktive" },
      { name: "wU16", template: null },
    ]);
    expect(await rows("SELECT dt.code, i.slots FROM duty_template_items i JOIN duty_templates t ON t.id = i.template_id JOIN duty_types dt ON dt.id = i.duty_type_id WHERE t.name = 'Schiedsgericht' ORDER BY i.sort")).toEqual([
      { code: "referee", slots: 2 },
      { code: "scorer", slots: 1 },
      { code: "linesman", slots: 2 },
    ]);
  });
});
