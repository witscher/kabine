// API of the tournament module, mounted under /api. Everyone who sees the event sees its tournament; the organisers run it
// (domain.ts, loadScope). Every change answers with the new view and tells all open phones to load again.
import { t } from "@lingui/core/macro";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { type AppEnv, intParam, requireActor } from "../../../worker/app";
import { isCoachOfAny } from "../../../worker/auth/actor";
import { notifyPersons } from "../../../worker/domain/notify";
import { liveHubStub } from "../../../worker/duties/hub";
import { all, list, run } from "../../../worker/lib/db";
import { badRequest, conflict, forbidden, lineText, notFound, parse, readJson, upgradeHeaders } from "../../../worker/lib/http";
import { isTime, nowLocal } from "../../../worker/lib/time";
import { drawTeams, shuffled, swapPartner, teamForLatecomer } from "../shared/draw";
import { FORMAT, FORMATS, MAX_FIELDS, MAX_TEAMS, planGames, plusMinutes } from "../shared/plan";
import { allTables, type Game, laterGameChanged, resolveGames, type Rules } from "../shared/rules";
import { firstGame, PAUSE_MINUTES } from "../shared/suggest";
import {
  ageClasses,
  change,
  channel,
  entrants,
  FRESH,
  isToday,
  loadEntries,
  loadTournament,
  mayRehearse,
  ownPlayers,
  phaseNow,
  random,
  requireManage,
  requireScope,
  seenBy,
  type Scope,
  tellAll,
  tellTeams,
  type Tournament,
  tournamentView,
} from "./domain";

export const routes = new Hono<AppEnv>();
type Ctx = Context<AppEnv>;

const NOT_RUNNING = () => conflict(t`The tournament is not running.`, "not_running");
const LATER_GAME = () => conflict(t`Then other teams would play in a later game that already has a result. Delete that result first.`, "later_game");
const NO_TEAMS = () => conflict(t`No teams have been drawn yet.`, "no_teams");

const declinedAt = async (db: D1Database, eventId: number) =>
  new Set((await all<{ person_id: number }>(db, "SELECT person_id FROM responses WHERE event_id = ? AND status = 'no'", eventId)).map((r) => r.person_id));

async function open(c: Ctx) {
  const actor = requireActor(c);
  return { actor, scope: await requireScope(c.env.DB, actor, intParam(c, "id")) };
}

async function openAsManager(c: Ctx) {
  const opened = await open(c);
  requireManage(opened.scope);
  return opened;
}

/** The new view after a change; everyone else loads it when told. */
async function done(c: Ctx, scope: Scope) {
  c.executionCtx.waitUntil(tellAll(c.env, scope.event.id));
  return c.json(await tournamentView(c.env.DB, requireActor(c), scope));
}

const isRunning = (scope: Scope, tour: Tournament) => ["checkin", "games"].includes(phaseNow(scope.event, tour));

routes.get("/tournament/:id", async (c) => {
  const { actor, scope } = await open(c);
  return c.json(await tournamentView(c.env.DB, actor, scope));
});

routes.get("/tournament/:id/live", async (c) => {
  const { scope } = await open(c);
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") throw badRequest(t`Expected a WebSocket connection.`);
  return liveHubStub(c.env, channel(scope.event.id)).fetch(new Request("https://duties.internal/connect", { headers: upgradeHeaders(c.req.raw) }));
});

// Setting up, starting, ending --------------------------------------------------------------------

const points = z.number().int().min(0).max(10);
const setupSchema = z.object({
  fields: z.number().int().min(1).max(MAX_FIELDS),
  start: z.string().refine(isTime),
  finishBy: z.string().refine(isTime).nullable(),
  rules: z.object({ win: points, draw: points, loss: points, tiebreak: z.enum(["difference", "direct"]), cap: z.number().int().min(1).max(99).nullable() }),
});

routes.put("/tournament/:id/setup", async (c) => {
  const { scope } = await openAsManager(c);
  const setup = parse(setupSchema, await readJson(c.req.raw));
  if (setup.finishBy && setup.finishBy <= setup.start) throw badRequest(t`The end must be after the start.`);
  if (setup.rules.win <= setup.rules.loss) throw badRequest(t`A win must count more than a loss.`);
  if (scope.event.cancelled_at) throw conflict(t`The event is cancelled.`, "cancelled");
  const created = await run(c.env.DB, "INSERT OR IGNORE INTO tournaments (event_id, setup) VALUES (?, ?)", scope.event.id, JSON.stringify(setup));
  // Once there is a schedule only the scoring still changes; fields and times are in it
  if (!created.meta.changes) {
    await change(c.env, scope.event.id, (tour) => {
      const { setup: before, plan, games } = tour;
      // A rehearsal that is over has no say any more
      if (tour.rehearsal && phaseNow(scope.event, tour) === "setup") return { ...FRESH, phase: "setup", setup };
      if (!plan || !games) return { setup };
      const tables = (rules: Rules) => allTables(plan.format, plan.names.length, games, rules, plan.lots);
      if (laterGameChanged(games, games, tables(before.rules), tables(setup.rules))) throw LATER_GAME();
      return { setup: { ...before, rules: setup.rules } };
    });
  }
  return done(c, scope);
});

routes.post("/tournament/:id/start", async (c) => {
  const { actor, scope } = await openAsManager(c);
  if (scope.event.cancelled_at) throw conflict(t`The event is cancelled.`, "cancelled");
  if (!isToday(scope.event)) throw conflict(t`The tournament can be started on the day of the event.`, "not_today");
  let first = false;
  await change(c.env, scope.event.id, (tour) => {
    first = tour.phase === "setup" || tour.rehearsal;
    if (tour.rehearsal) return { ...FRESH, phase: "checkin" };
    return tour.phase === "ended" ? { phase: tour.games ? "games" : "checkin" } : first ? { phase: "checkin" } : {};
  });
  if (first) {
    const { event, teamIds } = scope;
    const declined = await declinedAt(c.env.DB, event.id);
    const title = event.title ?? "";
    c.executionCtx.waitUntil(
      notifyPersons(
        c.env,
        [...scope.players.keys()].filter((id) => !declined.has(id)),
        "tournament",
        () => ({ title: t`${title}: check-in is open`, body: t`Are you there? Tap “I'm here”, then the teams are drawn.`, url: "/", tag: `tournament-${event.id}` }),
        { teamIds, exclude: [actor.accountId] },
      ),
    );
  }
  return done(c, scope);
});

/** Before the event the organisers play it through: the same steps, but nobody else sees or hears of it. */
routes.post("/tournament/:id/rehearse", async (c) => {
  const { scope } = await openAsManager(c);
  if (!mayRehearse(scope.event)) throw conflict(t`The event has begun or is cancelled. A trial run is only possible before.`, "too_late");
  await change(c.env, scope.event.id, (tour) => {
    if (tour.rehearsal) return {};
    if (tour.phase !== "setup") throw conflict(t`The tournament has already started.`, "started");
    return { ...FRESH, phase: "checkin", rehearsal: true };
  });
  return done(c, scope);
});

/** The end; of a rehearsal nothing stays but the settings. */
routes.post("/tournament/:id/end", async (c) => {
  const { scope } = await openAsManager(c);
  await change(c.env, scope.event.id, (tour) => (tour.rehearsal ? { ...FRESH, phase: "setup" } : { phase: "ended" }));
  return done(c, scope);
});

/** Back by one, two or all steps: results; also teams and schedule; everything with the check-ins. */
routes.post("/tournament/:id/reset", async (c) => {
  const { scope } = await openAsManager(c);
  const { what } = parse(z.object({ what: z.enum(["results", "teams", "all"]) }), await readJson(c.req.raw));
  if (what === "all") {
    await run(c.env.DB, "DELETE FROM tournaments WHERE event_id = ?", scope.event.id);
  } else {
    const entries = what === "teams" ? await loadEntries(c.env.DB, scope.event.id) : [];
    await change(c.env, scope.event.id, (tour) =>
      what === "results"
        ? { games: tour.games?.map((g) => ({ ...g, score: null })) ?? null }
        : { plan: null, games: null, phase: tour.phase === "games" ? "checkin" : tour.phase, teams: new Map(entries.map((e) => [e.id, null])) },
    );
  }
  return done(c, scope);
});

// Who is there ------------------------------------------------------------------------------------

/** After the draw whoever comes joins one of the smallest teams at once. */
async function joinTeam(c: Ctx, scope: Scope, entryId: number): Promise<void> {
  const tour = await loadTournament(c.env.DB, scope.event.id);
  if (!tour?.plan) return;
  const [entries, classes] = await Promise.all([loadEntries(c.env.DB, scope.event.id), ageClasses(c.env.DB, requireActor(c).versions)]);
  const people = entrants(entries, scope, classes);
  const who = people.find((p) => p.id === entryId);
  if (!who || who.team != null) return;
  const placed = people.filter((p): p is typeof p & { team: number } => p.team != null);
  await run(c.env.DB, "UPDATE tournament_entries SET team = ? WHERE id = ? AND team IS NULL", teamForLatecomer(who, placed, tour.plan.names.length, random), entryId);
}

async function requireRunning(c: Ctx, scope: Scope): Promise<Tournament> {
  const tour = await loadTournament(c.env.DB, scope.event.id);
  if (!tour || !isRunning(scope, seenBy(scope, tour))) throw NOT_RUNNING();
  return tour;
}

routes.post("/tournament/:id/entries", async (c) => {
  const { actor, scope } = await open(c);
  const { personId } = parse(z.object({ personId: z.number().int() }), await readJson(c.req.raw));
  if (!scope.canManage && !ownPlayers(actor, scope).includes(personId)) throw forbidden(t`You can only act for yourself or your children.`);
  if (!scope.players.has(personId)) throw notFound(t`This person is not invited.`);
  await requireRunning(c, scope);
  const res = await run(
    c.env.DB,
    "INSERT OR IGNORE INTO tournament_entries (event_id, person_id, added_by) VALUES (?, ?, ?)",
    scope.event.id,
    personId,
    actor.personId,
  );
  if (res.meta.changes) await joinTeam(c, scope, res.meta.last_row_id);
  return done(c, scope);
});

/** Rehearsal only: everyone invited at once, so there is something to draw. Without those who declined, for whoever may know that. */
routes.post("/tournament/:id/entries/all", async (c) => {
  const { actor, scope } = await openAsManager(c);
  const declined = isCoachOfAny(actor, scope.teamIds) ? await declinedAt(c.env.DB, scope.event.id) : new Set<number>();
  const tour = await requireRunning(c, scope);
  if (!tour.rehearsal) throw conflict(t`Everyone at once is only possible in a trial run.`, "no_rehearsal");
  if (tour.plan) throw conflict(t`The teams are drawn already.`, "teams_drawn");
  // Asked again in the statement: the tournament may really start at this moment
  await run(
    c.env.DB,
    `INSERT OR IGNORE INTO tournament_entries (event_id, person_id, added_by)
     SELECT t.event_id, j.value, ?1 FROM tournaments t, json_each(?2) j WHERE t.event_id = ?3 AND t.rehearsal = 1`,
    actor.personId,
    list([...scope.players.keys()].filter((p) => !declined.has(p))),
    scope.event.id,
  );
  return done(c, scope);
});

const guestSchema = z.object({ firstName: lineText().pipe(z.string().min(1).max(40)), lastName: lineText().pipe(z.string().max(40)).nullish(), ageClass: z.string().max(20).nullish() });

routes.post("/tournament/:id/guests", async (c) => {
  const { actor, scope } = await openAsManager(c);
  const guest = parse(guestSchema, await readJson(c.req.raw));
  await requireRunning(c, scope);
  const classes = await ageClasses(c.env.DB, actor.versions);
  if (guest.ageClass && !classes.some((a) => a.code === guest.ageClass)) throw badRequest(t`This age class does not exist.`);
  const res = await run(
    c.env.DB,
    "INSERT INTO tournament_entries (event_id, guest_first, guest_last, age_class, added_by) VALUES (?, ?, ?, ?, ?)",
    scope.event.id,
    guest.firstName,
    guest.lastName || null,
    guest.ageClass || null,
    actor.personId,
  );
  await joinTeam(c, scope, res.meta.last_row_id);
  return done(c, scope);
});

routes.delete("/tournament/:id/entries/:entryId", async (c) => {
  const { actor, scope } = await open(c);
  // First of all, so nobody learns from the answer who is in a rehearsal
  const running = scope.canManage ? null : await requireRunning(c, scope);
  const entry = (await loadEntries(c.env.DB, scope.event.id)).find((e) => e.id === intParam(c, "entryId"));
  if (!entry) return done(c, scope);
  if (running) {
    if (entry.person_id == null || !ownPlayers(actor, scope).includes(entry.person_id)) throw forbidden(t`You can only act for yourself or your children.`);
    // A drawn team would lose somebody without the organisers knowing
    if (running.plan) throw conflict(t`The teams are being drawn. Please tell an organiser.`, "teams_drawn");
  }
  await run(c.env.DB, "DELETE FROM tournament_entries WHERE id = ?", entry.id);
  return done(c, scope);
});

// Teams and schedule ------------------------------------------------------------------------------

routes.post("/tournament/:id/draw", async (c) => {
  const { actor, scope } = await openAsManager(c);
  const input = parse(
    z.object({ format: z.enum(FORMATS), teams: z.number().int().min(2).max(MAX_TEAMS), minutes: z.number().int().min(3).max(90) }),
    await readJson(c.req.raw),
  );
  if (!FORMAT[input.format].fits(input.teams)) throw badRequest(t`This format does not fit this number of teams.`);
  const classes = await ageClasses(c.env.DB, actor.versions);
  await change(c.env, scope.event.id, async (tour) => {
    if (!isRunning(scope, tour)) throw NOT_RUNNING();
    if (tour.games) throw conflict(t`The teams are confirmed already.`, "confirmed");
    const entries = await loadEntries(c.env.DB, scope.event.id);
    if (entries.length < input.teams) throw conflict(t`There are fewer people than teams.`, "too_few");
    const known = tour.plan?.names ?? [];
    return {
      plan: {
        format: input.format,
        minutes: input.minutes,
        names: Array.from({ length: input.teams }, (_, i) => {
          const no = i + 1;
          return known[i] ?? t`Team ${no}`;
        }),
        lots: shuffled(Array.from({ length: input.teams }, (_, i) => i), random),
      },
      teams: drawTeams(entrants(entries, scope, classes), input.teams, random),
    };
  });
  return done(c, scope);
});

routes.post("/tournament/:id/swap", async (c) => {
  const { actor, scope } = await openAsManager(c);
  const { entryId } = parse(z.object({ entryId: z.number().int() }), await readJson(c.req.raw));
  const classes = await ageClasses(c.env.DB, actor.versions);
  await change(c.env, scope.event.id, async (tour) => {
    if (!tour.plan) throw NO_TEAMS();
    const people = entrants(await loadEntries(c.env.DB, scope.event.id), scope, classes).filter((p): p is typeof p & { team: number } => p.team != null);
    const who = people.find((p) => p.id === entryId);
    if (!who) throw notFound();
    const partner = swapPartner(who, people, random);
    if (!partner) throw conflict(t`There is nobody to swap with.`, "nobody");
    return { teams: new Map([[who.id, partner.team], [partner.id, who.team]]) };
  });
  return done(c, scope);
});

routes.put("/tournament/:id/teams/:no", async (c) => {
  const { scope } = await openAsManager(c);
  // In the address counted from 1 like the default names
  const no = intParam(c, "no") - 1;
  const { name } = parse(z.object({ name: lineText().pipe(z.string().min(1).max(24)) }), await readJson(c.req.raw));
  await change(c.env, scope.event.id, (tour) => {
    if (!tour.plan || no >= tour.plan.names.length) throw NO_TEAMS();
    return { plan: { ...tour.plan, names: tour.plan.names.map((n, i) => (i === no ? name : n)) } };
  });
  return done(c, scope);
});

routes.post("/tournament/:id/confirm", async (c) => {
  const { actor, scope } = await openAsManager(c);
  const classes = await ageClasses(c.env.DB, actor.versions);
  let first = false;
  const confirmed = await change(c.env, scope.event.id, async (tour) => {
    if (!isRunning(scope, tour)) throw NOT_RUNNING();
    if (!tour.plan) throw NO_TEAMS();
    first = !tour.games;
    if (!first) return {};
    // Whoever checked in just while the teams were drawn has none yet
    const people = entrants(await loadEntries(c.env.DB, scope.event.id), scope, classes);
    const placed = people.filter((p): p is typeof p & { team: number } => p.team != null);
    const teams = new Map<number, number>();
    for (const p of people.filter((x) => x.team == null)) {
      const team = teamForLatecomer(p, placed, tour.plan.names.length, random);
      placed.push({ ...p, team });
      teams.set(p.id, team);
    }
    const start = firstGame(scope.event.starts_at.slice(0, 10), tour.setup.start, nowLocal());
    const length = tour.plan.minutes + PAUSE_MINUTES;
    const { games } = planGames(tour.plan.format, tour.plan.names.length, tour.setup.fields);
    return { phase: "games", games: games.map((g): Game => ({ ...g, startsAt: plusMinutes(start, g.slot * length), score: null })), ...(teams.size ? { teams } : {}) };
  });
  if (first && !confirmed.rehearsal) c.executionCtx.waitUntil(tellTeams(c.env, scope, confirmed, [actor.accountId]));
  return done(c, scope);
});

const goals = z.number().int().min(0).max(999);

routes.put("/tournament/:id/games/:no", async (c) => {
  const { scope } = await openAsManager(c);
  const no = intParam(c, "no");
  const { score } = parse(z.object({ score: z.tuple([goals, goals]).nullable() }), await readJson(c.req.raw));
  await change(c.env, scope.event.id, ({ plan, games, setup }) => {
    const game = games?.find((g) => g.no === no);
    if (!plan || !games || !game) throw notFound(t`This game does not exist.`);
    const tables = (list: Game[]) => allTables(plan.format, plan.names.length, list, setup.rules, plan.lots);
    const after = games.map((g) => (g.no === no ? { ...g, score } : g));
    if (score && game.stage !== "group") {
      const who = resolveGames(games, tables(games)).get(no)!;
      if (who.home == null || who.guest == null) throw conflict(t`It is not certain yet who plays this game.`, "not_certain");
      if (score[0] === score[1]) throw badRequest(t`This game needs a winner: enter the result after extra time or penalties.`, "needs_winner");
    }
    if (laterGameChanged(games, after, tables(games), tables(after))) {
      throw LATER_GAME();
    }
    return { games: after };
  });
  return done(c, scope);
});

/** Late, or a break: all games without a result move. */
routes.post("/tournament/:id/shift", async (c) => {
  const { scope } = await openAsManager(c);
  const { minutes } = parse(z.object({ minutes: z.number().int().min(-120).max(120) }), await readJson(c.req.raw));
  await change(c.env, scope.event.id, ({ games }) => {
    if (!games) throw NO_TEAMS();
    return { games: games.map((g) => (g.score ? g : { ...g, startsAt: plusMinutes(g.startsAt, minutes) })) };
  });
  return done(c, scope);
});
