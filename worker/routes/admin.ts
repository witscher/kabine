import { select, t } from "@lingui/core/macro";
import { Hono } from "hono";
import { z } from "zod";
import { type AppEnv, intParam, requireActor } from "../app";
import { requireAdmin } from "../auth/actor";
import { listAllEvents } from "../domain/all-events";
import { listExtraEvents } from "../domain/extra-events";
import { ensureGenerated, generateTrainings } from "../domain/generate";
import { completeLimits, FULL_LIMITS, type LimitRow, toLimits } from "../domain/child-limits";
import { holidayPeriods, holidaySourceLabel, importRegionHolidays, MAX_HOLIDAY_DAYS } from "../domain/holidays";
import { all, first, run, stmt } from "../lib/db";
import { reconnectChats } from "../domain/chat";
import { badRequest, conflict, forbidden, notFound, parse, readJson } from "../lib/http";
import { eachDay, isDate, todayLocal, utcIso } from "../lib/time";
import { loadClub, ownVenue } from "../domain/club";
import { birthYears, SPORTS, type SportId } from "../../shared/sports";
import type { Locale } from "../../shared/i18n";
import type { AdminOverview } from "../../shared/types";

export const adminRoutes = new Hono<AppEnv>();

// Training locations ------------------------------------------------------------

adminRoutes.get("/locations", async (c) => {
  requireActor(c);
  const rows = await all<{ id: number; name: string; address: string | null; map_url: string | null; kind: "hall" | "custom" | "external"; used: number }>(
    c.env.DB,
    `SELECT l.id, l.name, l.address, l.map_url, l.kind,
            EXISTS (SELECT 1 FROM training_rules r WHERE r.location_id = l.id) AS used
       FROM locations l
      WHERE ? = 1 OR l.kind <> 'external'
      ORDER BY CASE l.kind WHEN 'hall' THEN 0 WHEN 'custom' THEN 1 ELSE 2 END, l.name`,
    c.req.query("all") === "1" ? 1 : 0,
  );
  return c.json({
    locations: rows.map((l) => ({ id: l.id, name: l.name, address: l.address, mapUrl: l.map_url, kind: l.kind, inUse: l.used === 1 })),
  });
});

const urlField = z
  .string()
  .trim()
  .max(500)
  .refine((u) => /^https:\/\//.test(u), { error: () => t`Please enter an https link.` });

const locationSchema = z.object({
  name: z.string().trim().min(1, { error: () => t`Please enter a name.` }).max(80),
  address: z.string().trim().max(200).nullable().optional(),
  mapUrl: urlField.nullable().optional(),
});

adminRoutes.post("/locations", async (c) => {
  const actor = requireActor(c);
  if (!actor.isAdmin && !actor.coachTeamIds.length) throw forbidden(t`Training locations are created by coaches and admins.`);
  // The club's own halls or pitches are added by admins (Administration → Training venues); coaches add other venues
  const input = parse(locationSchema.extend({ kind: z.enum(["hall", "custom"]).default("custom") }), await readJson(c.req.raw));
  if (input.kind === "hall") requireAdmin(actor);
  const row = await first<{ id: number }>(
    c.env.DB,
    "INSERT INTO locations (name, address, map_url, kind) VALUES (?, ?, ?, ?) RETURNING id",
    input.name,
    input.address ?? null,
    input.mapUrl ?? null,
    input.kind,
  );
  return c.json({ id: row!.id }, 201);
});

adminRoutes.patch("/locations/:id", async (c) => {
  const actor = requireActor(c);
  const loc = await first<{ id: number; kind: string; name: string; address: string | null; map_url: string | null }>(
    c.env.DB,
    "SELECT * FROM locations WHERE id = ?",
    intParam(c, "id"),
  );
  if (!loc) throw notFound();
  if (loc.kind !== "custom") requireAdmin(actor);
  else if (!actor.isAdmin && !actor.coachTeamIds.length) throw forbidden();
  const input = parse(locationSchema.partial(), await readJson(c.req.raw));
  await run(
    c.env.DB,
    "UPDATE locations SET name = ?, address = ?, map_url = ? WHERE id = ?",
    input.name ?? loc.name,
    input.address === undefined ? loc.address : input.address,
    input.mapUrl === undefined ? loc.map_url : input.mapUrl,
    loc.id,
  );
  return c.json({ ok: true });
});

adminRoutes.delete("/locations/:id", async (c) => {
  const actor = requireActor(c);
  const loc = await first<{ id: number; kind: string }>(c.env.DB, "SELECT id, kind FROM locations WHERE id = ?", intParam(c, "id"));
  if (!loc) throw notFound();
  const venue = ownVenue();
  if (loc.kind === "hall") throw conflict(select(venue, { hall: "The club's halls cannot be deleted.", pitch: "The club's pitches cannot be deleted.", other: "The club's own venues cannot be deleted." }));
  if (loc.kind === "external") requireAdmin(actor);
  else if (!actor.isAdmin && !actor.coachTeamIds.length) throw forbidden();
  const used = await first(c.env.DB, "SELECT 1 AS used FROM training_rules WHERE location_id = ?", loc.id);
  if (used) throw conflict(t`The location is still used in a training plan.`);
  await run(c.env.DB, "DELETE FROM locations WHERE id = ?", loc.id);
  return c.json({ ok: true });
});

// Holidays ------------------------------------------------------------------------

const holidaySchema = z
  .object({
    name: z.string().trim().min(1, { error: () => t`Please enter a name.` }).max(60),
    startsOn: z.string().refine(isDate, { error: () => t`Invalid date` }),
    endsOn: z.string().refine(isDate, { error: () => t`Invalid date` }),
  })
  .refine((h) => h.startsOn <= h.endsOn, { error: () => t`The end must be after the start.` })
  .refine((h) => eachDay(h.startsOn, h.endsOn).length <= MAX_HOLIDAY_DAYS, {
    error: () => {
      const days = MAX_HOLIDAY_DAYS;
      return t`A period may be at most ${days} days long.`;
    },
  });

adminRoutes.get("/holidays", async (c) => {
  requireActor(c);
  const periods = await holidayPeriods(c.env.DB);
  // Linked holiday plans per period (they follow changes)
  const plans = await all<{ holiday_period_id: number; n: number }>(
    c.env.DB,
    "SELECT holiday_period_id, count(*) AS n FROM training_plans WHERE holiday_period_id IS NOT NULL GROUP BY holiday_period_id",
  );
  const count = new Map(plans.map((p) => [p.holiday_period_id, p.n]));
  const publicHolidays = await all<{ day: string; name: string }>(c.env.DB, "SELECT day, name FROM public_holidays WHERE day >= ? ORDER BY day", todayLocal());
  return c.json({
    periods: periods.map((p) => ({ ...p, plans: count.get(p.id) ?? 0 })),
    publicHolidays,
    source: holidaySourceLabel(),
  });
});

/**
 * School and public holidays of the club's region for the current season. Otherwise they only come with the season
 * change, so a new installation (or a club that sets its region later) would have none.
 */
adminRoutes.post("/holidays/import", async (c) => {
  requireAdmin(requireActor(c));
  const db = c.env.DB;
  const club = await loadClub(db);
  if (!club.subdivision) throw badRequest(t`Choose the club's state or region first (Administration → Club → Language and region).`, "region_missing");
  const season = await first<{ starts_on: string; ends_on: string }>(db, "SELECT starts_on, ends_on FROM seasons WHERE is_current = 1");
  if (!season) throw badRequest(t`There is no current season yet.`, "no_season");
  let result: { periods: number; publicHolidays: number };
  try {
    result = await importRegionHolidays(db, { country: club.country, subdivision: club.subdivision, language: club.defaultLocale }, season.starts_on, season.ends_on);
  } catch (err) {
    console.warn("holiday import failed", err);
    throw conflict(t`The holiday calendar could not be reached. Please try again later.`, "holidays_unavailable");
  }
  await generateTrainings(db);
  return c.json(result);
});

/** Removes a public holiday, e.g. when the club trains on it after all; trainings are generated again. */
adminRoutes.delete("/public-holidays/:day", async (c) => {
  requireAdmin(requireActor(c));
  const day = c.req.param("day");
  if (!isDate(day)) throw badRequest(t`Invalid date`);
  await run(c.env.DB, "DELETE FROM public_holidays WHERE day = ?", day);
  await generateTrainings(c.env.DB);
  return c.json({ ok: true });
});

adminRoutes.post("/holidays", async (c) => {
  requireAdmin(requireActor(c));
  const input = parse(holidaySchema, await readJson(c.req.raw));
  const row = await first<{ id: number }>(
    c.env.DB,
    "INSERT INTO holiday_periods (name, starts_on, ends_on) VALUES (?, ?, ?) RETURNING id",
    input.name,
    input.startsOn,
    input.endsOn,
  );
  return c.json({ id: row!.id }, 201);
});

/** Changes a period; linked holiday plans take the new dates, trainings are recalculated. */
adminRoutes.patch("/holidays/:id", async (c) => {
  requireAdmin(requireActor(c));
  const id = intParam(c, "id");
  const input = parse(holidaySchema, await readJson(c.req.raw));
  const res = await c.env.DB.batch([
    stmt(c.env.DB, "UPDATE holiday_periods SET name = ?, starts_on = ?, ends_on = ?, updated_at = ? WHERE id = ?", input.name, input.startsOn, input.endsOn, utcIso(), id),
    stmt(c.env.DB, "UPDATE training_plans SET valid_from = ?, valid_to = ? WHERE holiday_period_id = ?", input.startsOn, input.endsOn, id),
  ]);
  if (!res[0]!.meta.changes) throw notFound(t`This holiday period does not exist.`);
  await generateTrainings(c.env.DB);
  return c.json({ ok: true, plans: res[1]!.meta.changes });
});

/** Deletes a period; linked holiday plans remain with their dates. */
adminRoutes.delete("/holidays/:id", async (c) => {
  requireAdmin(requireActor(c));
  const id = intParam(c, "id");
  const res = await run(c.env.DB, "DELETE FROM holiday_periods WHERE id = ?", id);
  if (!res.meta.changes) throw notFound(t`This holiday period does not exist.`);
  return c.json({ ok: true });
});

// Season and age classes -------------------------------------------------------

adminRoutes.get("/age-classes", async (c) => {
  requireActor(c);
  const season = await first<{ id: number; name: string; starts_on: string; ends_on: string }>(
    c.env.DB,
    "SELECT id, name, starts_on, ends_on FROM seasons WHERE is_current = 1",
  );
  const rows = season ? await all<AgeClassDbRow>(c.env.DB, "SELECT * FROM age_classes WHERE season_id = ? ORDER BY rank, code", season.id) : [];
  const required = season ? await requiredDuties(c.env.DB, season.id) : new Map<number, number[]>();
  return c.json({
    season: season ? { id: season.id, name: season.name, startsOn: season.starts_on, endsOn: season.ends_on } : null,
    ageClasses: rows.map((r) => ageClassJson(r, required)),
  });
});

export interface AgeClassDbRow extends LimitRow {
  id: number;
  code: string;
  name: string;
  rank: number;
  is_youth: number;
  birth_year_min: number | null;
  birth_year_max: number | null;
  game_minutes: number;
  youth_referee: number;
}

/** Duty types every home game of an age class gets (age_class_duties), per age class id, for a season. */
export async function requiredDuties(db: D1Database, seasonId: number): Promise<Map<number, number[]>> {
  const rows = await all<{ age_class_id: number; duty_type_id: number }>(
    db,
    `SELECT acd.age_class_id, acd.duty_type_id FROM age_class_duties acd JOIN age_classes ac ON ac.id = acd.age_class_id
      WHERE ac.season_id = ? ORDER BY acd.duty_type_id`,
    seasonId,
  );
  const out = new Map<number, number[]>();
  for (const r of rows) out.set(r.age_class_id, [...(out.get(r.age_class_id) ?? []), r.duty_type_id]);
  return out;
}

export function ageClassJson(r: AgeClassDbRow, required: Map<number, number[]>) {
  return {
    code: r.code,
    name: r.name,
    rank: r.rank,
    isYouth: r.is_youth === 1,
    birthYearMin: r.birth_year_min,
    birthYearMax: r.birth_year_max,
    gameMinutes: r.game_minutes,
    /** Duty types every home game of the class gets, e.g. a youth referee */
    requiredDuties: required.get(r.id) ?? [],
    childLimits: toLimits(r),
  };
}

export const ageClassSchema = z.object({
  code: z.string().trim().min(1).max(10),
  /** The class's code when the page loaded it: another one now means renamed, and its teams move along */
  was: z.string().max(10).optional(),
  name: z.string().trim().min(1).max(60),
  rank: z.number().int().min(0).max(20),
  isYouth: z.boolean(),
  birthYearMin: z.number().int().min(1900).max(2100).nullable(),
  birthYearMax: z.number().int().min(1900).max(2100).nullable(),
  gameMinutes: z.number().int().min(15).max(300).default(90),
  /** Duty types every home game of the class gets (e.g. a youth referee); left out: as before (an older app version) */
  requiredDuties: z.array(z.number().int().positive()).max(10).optional(),
  /** What players of this youth class may do themselves (children in the app); no effect on adult classes. */
  childLimits: z.object({ account: z.boolean(), respond: z.boolean(), chat: z.enum(["none", "read", "write"]), help: z.boolean() }).optional(),
});

type AgeClassInput = z.infer<typeof ageClassSchema>;

/**
 * Writes the age classes of a season anew. Without children's limits (an older app version) the previous ones
 * of the class with the same code stay, otherwise everything is allowed.
 */
export async function writeAgeClasses(db: D1Database, seasonId: number, ageClasses: AgeClassInput[], also: D1PreparedStatement[] = []): Promise<void> {
  const previous = await all<AgeClassDbRow>(db, "SELECT * FROM age_classes WHERE season_id = ?", seasonId);
  const before = new Map(previous.map((r) => [r.code, toLimits(r)]));
  const requiredBefore = await requiredDuties(db, seasonId);
  const requiredOf = (a: AgeClassInput) => a.requiredDuties ?? requiredBefore.get(previous.find((r) => r.code === (a.was ?? a.code))?.id ?? 0) ?? [];
  // Duty types taken by approved people from all teams: the previous release reads them as youth_referee
  const qualified = new Set((await all<{ id: number }>(db, "SELECT id FROM duty_types WHERE who_referees = 1")).map((r) => r.id));
  await db.batch([
    stmt(db, "DELETE FROM age_classes WHERE season_id = ?", seasonId),
    ...ageClasses.map((a) => {
      const l = a.childLimits ?? before.get(a.was ?? a.code) ?? before.get(a.code) ?? FULL_LIMITS;
      return stmt(
        db,
        `INSERT INTO age_classes (season_id, code, name, rank, is_youth, birth_year_min, birth_year_max, game_minutes, youth_referee,
                                  child_account, child_respond, child_chat, child_help)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        seasonId,
        a.code,
        a.name,
        a.rank,
        a.isYouth ? 1 : 0,
        a.birthYearMin,
        a.birthYearMax,
        a.gameMinutes,
        requiredOf(a).some((id) => qualified.has(id)) ? 1 : 0,
        l.account ? 1 : 0,
        l.account && l.respond ? 1 : 0,
        l.account ? l.chat : "none",
        l.account && l.help ? 1 : 0,
      );
    }),
    // The classes have new ids: their required duties anew (the old rows went with the classes)
    ...ageClasses.flatMap((a) =>
      requiredOf(a).map((dutyTypeId) =>
        stmt(
          db,
          `INSERT OR IGNORE INTO age_class_duties (age_class_id, duty_type_id)
           SELECT ac.id, dt.id FROM age_classes ac JOIN duty_types dt ON dt.id = ? AND dt.event_id IS NULL WHERE ac.season_id = ? AND ac.code = ?`,
          dutyTypeId,
          seasonId,
          a.code,
        ),
      ),
    ),
    ...also,
  ]);
}

/**
 * Teams find their class, and with it what children may do, by the code. A code that disappears would lift those limits
 * without anyone noticing: a renamed class takes its teams along (`rename`), otherwise the codes in use must stay.
 */
export async function keepTeamsInClasses(db: D1Database, seasonId: number, ageClasses: AgeClassInput[], rename: boolean): Promise<D1PreparedStatement[]> {
  const codes = new Set(ageClasses.map((a) => a.code));
  const renamed = new Map(rename ? ageClasses.filter((a) => a.was && a.was !== a.code && !codes.has(a.was)).map((a) => [a.was!, a.code]) : []);
  const lost = await all<{ name: string; age_class_code: string }>(
    db,
    `SELECT name, age_class_code FROM teams WHERE kind = 'team' AND age_class_code IN (SELECT code FROM age_classes WHERE season_id = ?1)
        AND age_class_code NOT IN (SELECT value FROM json_each(?2)) ORDER BY name`,
    seasonId,
    JSON.stringify([...codes, ...renamed.keys()]),
  );
  if (lost.length) {
    const teams = lost.map((x) => `${x.name} (${x.age_class_code})`).join(", ");
    throw conflict(t`These teams belong to an age group that would no longer exist: ${teams}. Please keep its code or give the teams another age group first.`, "age_class_in_use");
  }
  return [...renamed].flatMap(([was, code]) => [
    stmt(db, "UPDATE teams SET age_class_code = ? WHERE age_class_code = ? AND kind = 'team'", code, was),
    // A next season already prepared keeps the same codes
    stmt(
      db,
      `UPDATE age_classes SET code = ?1 WHERE code = ?2 AND season_id <> ?3 AND season_id IN (SELECT id FROM seasons WHERE starts_on > (SELECT starts_on FROM seasons WHERE id = ?3))
          AND NOT EXISTS (SELECT 1 FROM age_classes o WHERE o.season_id = age_classes.season_id AND o.code = ?1)`,
      code,
      was,
      seasonId,
    ),
  ]);
}

adminRoutes.put("/age-classes", async (c) => {
  requireAdmin(requireActor(c));
  const { ageClasses } = parse(z.object({ ageClasses: z.array(ageClassSchema).max(40) }), await readJson(c.req.raw));
  const codes = new Set(ageClasses.map((a) => a.code));
  if (codes.size !== ageClasses.length) throw badRequest(t`Each code may appear only once.`);
  for (const a of ageClasses) {
    if (a.birthYearMin != null && a.birthYearMax != null && a.birthYearMin > a.birthYearMax) {
      const name = a.name;
      throw badRequest(t`${name}: The oldest birth year must come before the youngest.`);
    }
  }
  const season = await first<{ id: number }>(c.env.DB, "SELECT id FROM seasons WHERE is_current = 1");
  if (!season) throw conflict(t`There is no current season.`);
  const moveTeams = await keepTeamsInClasses(c.env.DB, season.id, ageClasses, true);
  await writeAgeClasses(c.env.DB, season.id, ageClasses, moveTeams);
  // What children of an age class may do in the chat may have changed: every chat reconnects
  c.executionCtx.waitUntil(reconnectChats(c.env));
  // Without children's access and without parents only the coach could respond there: a hint for the admin
  const withoutParents = await all<{ name: string }>(
    c.env.DB,
    `SELECT t.name FROM teams t JOIN age_classes ac ON ac.code = t.age_class_code AND ac.season_id = ?
      WHERE t.kind = 'team' AND ac.is_youth = 1 AND ac.child_account = 0 AND t.parents_enabled = 0 ORDER BY t.name`,
    season.id,
  );
  return c.json({ ok: true, teamsWithoutParents: withoutParents.map((t) => t.name) });
});

/** The club's duty types by code (sport profile codes such as "referee"). */
export async function dutyCodes(db: D1Database): Promise<Map<string, number>> {
  const rows = await all<{ id: number; code: string }>(db, "SELECT id, code FROM duty_types WHERE code IS NOT NULL AND event_id IS NULL AND archived = 0");
  return new Map(rows.map((r) => [r.code, r.id]));
}

/** Age classes of a season from the club's sport profile (shared/sports.ts), names in the club language. */
export function ageClassesFromProfile(sport: SportId, startsOn: string, locale: Locale, dutyIds: Map<string, number>) {
  const startYear = Number(startsOn.slice(0, 4));
  return SPORTS[sport].ageClasses.map((a) => {
    const years = birthYears(a, startYear);
    return {
      code: a.code,
      name: a.name[locale],
      rank: a.rank,
      isYouth: a.youth,
      birthYearMin: years.min,
      birthYearMax: years.max,
      gameMinutes: a.gameMinutes,
      // Duty codes of the profile, as the club's duty types (a code the club no longer has is left out)
      requiredDuties: (a.requiredDuties ?? []).map((code) => dutyIds.get(code)).filter((id): id is number => id != null),
      childLimits: a.youth ? completeLimits(a.child) : FULL_LIMITS,
    };
  });
}

/** Proposal for the current season from the sport profile; saving stays with PUT /age-classes. */
adminRoutes.get("/age-classes/from-profile", async (c) => {
  requireAdmin(requireActor(c));
  const season = await first<{ starts_on: string }>(c.env.DB, "SELECT starts_on FROM seasons WHERE is_current = 1");
  if (!season) throw conflict(t`There is no current season.`);
  const club = await loadClub(c.env.DB);
  return c.json({ sport: club.sport, ageClasses: ageClassesFromProfile(club.sport, season.starts_on, club.defaultLocale, await dutyCodes(c.env.DB)) });
});

/** "2026-11-05T18:00_123": the last event of the page before (listAllEvents) */
const cursorField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}_\d{1,15}$/)
  .transform((v) => ({ startsAt: v.slice(0, 16), id: Number(v.slice(17)) }));

const allEventsSchema = z.object({
  teamId: z.coerce.number().int().positive().optional(),
  locationId: z.coerce.number().int().positive().optional(),
  show: z.enum(["all", "training", "game", "other"]).default("all"),
  past: z.enum(["1"]).optional(),
  after: cursorField.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

/** Administration → Events: trainings, games and special events of all teams, page by page. */
adminRoutes.get("/admin/events", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const { past, ...filter } = parse(allEventsSchema, c.req.query());
  await ensureGenerated(c.env.DB);
  return c.json(await listAllEvents(c.env.DB, actor, { ...filter, past: !!past }));
});

/** Figures for the start page of the administration, in one small query. */
adminRoutes.get("/admin/overview", async (c) => {
  requireAdmin(requireActor(c));
  const row = await first<{ people: number; holidays_missing: number; open_main_teams: number }>(
    c.env.DB,
    `SELECT (SELECT count(*) FROM persons WHERE is_former = 0) AS people,
            EXISTS (SELECT 1 FROM seasons s WHERE s.is_current = 1
                       AND EXISTS (SELECT 1 FROM teams t JOIN age_classes ac ON ac.code = t.age_class_code AND ac.season_id = s.id WHERE t.kind = 'team' AND ac.is_youth = 1)
                       AND NOT EXISTS (SELECT 1 FROM holiday_periods h WHERE h.starts_on <= s.ends_on AND h.ends_on >= s.starts_on)) AS holidays_missing,
            (SELECT count(DISTINCT tm.person_id) FROM team_memberships tm JOIN teams te ON te.id = tm.team_id AND te.kind = 'team' JOIN persons p ON p.id = tm.person_id
              WHERE tm.role = 'player' AND p.is_former = 0
                AND NOT EXISTS (SELECT 1 FROM team_memberships o WHERE o.person_id = tm.person_id AND o.is_main = 1)) AS open_main_teams`,
  );
  const overview: AdminOverview = { people: row!.people, holidaysMissing: row!.holidays_missing === 1, openMainTeams: row!.open_main_teams };
  return c.json(overview);
});

/** Upcoming events created by hand of all teams: only app versions before the page "Events" still ask for it. */
adminRoutes.get("/admin/extra-events", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  return c.json({ events: await listExtraEvents(c.env.DB, actor) });
});
