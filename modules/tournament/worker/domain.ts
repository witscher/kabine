// Tournament at a special event: loading, permissions, the view for the app, changes guarded by a version, clean-up.
// Rules without database: ../shared (plan, rules, suggest, draw).
import { t } from "@lingui/core/macro";
import { type Actor, actsFor, isCoachOfAny } from "../../../worker/auth/actor";
import { ownClubSport } from "../../../worker/domain/club";
import { dutyManagers, mayManageDuties } from "../../../worker/domain/duties";
import { cachedRoster, type EventRow, loadVisibleEvent } from "../../../worker/domain/events";
import { viewNames } from "../../../worker/domain/names";
import { enqueuePushEach, pushConfigured, type RecipientPair, recipientPairs, shortTime } from "../../../worker/domain/notify";
import { notifyLive } from "../../../worker/duties/hub";
import { type CacheVersions, fromCache } from "../../../worker/lib/cache";
import { all, first, list, run, stmt } from "../../../worker/lib/db";
import { conflict, forbidden, notFound } from "../../../worker/lib/http";
import { addDays, nowLocal, todayLocal } from "../../../worker/lib/time";
import type { NamedPerson } from "../../../shared/names";
import type { Entrant } from "../shared/draw";
import { groupCode, type Slot } from "../shared/plan";
import { allTables, type Game, podium } from "../shared/rules";
import { tournamentSport } from "../shared/sports";
import type { ClubTeam, Phase, RunningTournament, Setup, TeamPlan, TournamentAtEvent, TournamentView } from "../types";

/** A tournament nobody ended is over at this hour of the next morning, so nobody is stuck with it on home. */
const OVER_AT = "04:00";
/** Names, check-ins and teams go this many days after the event. */
const KEEP_NAMES_DAYS = 7;

export const channel = (eventId: number) => `tournament:${eventId}`;

// Stored ------------------------------------------------------------------------------------------

interface Row {
  event_id: number;
  phase: Phase;
  setup: string;
  plan: string | null;
  games: string | null;
  rehearsal: number;
  version: number;
}

/** With other clubs: teams entered by hand, no check-in. */
export const isNamed = (tour: Pick<Tournament, "setup"> | null): boolean => !!tour?.setup.named;

export interface Tournament {
  phase: Phase;
  setup: Setup;
  plan: TeamPlan | null;
  games: Game[] | null;
  /** Plan, games and entries are only the organisers' try before the event */
  rehearsal: boolean;
  version: number;
}

const read = (r: Row): Tournament => ({
  phase: r.phase,
  setup: JSON.parse(r.setup) as Setup,
  plan: r.plan ? (JSON.parse(r.plan) as TeamPlan) : null,
  games: r.games ? (JSON.parse(r.games) as Game[]) : null,
  rehearsal: r.rehearsal === 1,
  version: r.version,
});

export async function loadTournament(db: D1Database, eventId: number): Promise<Tournament | null> {
  const row = await first<Row>(db, "SELECT event_id, phase, setup, plan, games, rehearsal, version FROM tournaments WHERE event_id = ?", eventId);
  return row && read(row);
}

export interface EntryRow {
  id: number;
  person_id: number | null;
  first_name: string;
  last_name: string | null;
  guest: number;
  age_class: string | null;
  coach: number;
  team: number | null;
}

export function loadEntries(db: D1Database, eventId: number): Promise<EntryRow[]> {
  return all<EntryRow>(
    db,
    `SELECT te.id, te.person_id, COALESCE(p.first_name, te.guest_first) AS first_name,
            CASE WHEN te.person_id IS NULL THEN te.guest_last ELSE p.last_name END AS last_name,
            te.person_id IS NULL AS guest, te.age_class, te.coach, te.team
       FROM tournament_entries te LEFT JOIN persons p ON p.id = te.person_id
      WHERE te.event_id = ? ORDER BY te.id`,
    eventId,
  );
}

/** A team named on its own: "Team A1", where the bare "A1" would say little. */
function teamTitle(plan: TeamPlan, team: number): string {
  const no = plan.names[team]!;
  return groupCode(plan.format, team) === no ? t`Team ${no}` : no;
}

// Around the event --------------------------------------------------------------------------------

interface TeamRow {
  id: number;
  name: string;
  gender: "f" | "m" | "x";
  rank: number | null;
  youth: number;
}

interface AgeClass {
  code: string;
  name: string;
  rank: number;
}

export const clubTeams = (db: D1Database, versions: CacheVersions) =>
  fromCache(versions, "ref", "tournament-teams", () =>
    all<TeamRow>(
      db,
      `SELECT t.id, t.name, t.gender, ac.rank, t.kind = 'team' AND COALESCE(ac.is_youth, 0) = 1 AS youth FROM teams t
         LEFT JOIN age_classes ac ON ac.code = t.age_class_code AND ac.season_id = (SELECT id FROM seasons WHERE is_current = 1)
        ORDER BY t.name`,
    ),
  );

export const ageClasses = (db: D1Database, versions: CacheVersions) =>
  fromCache(versions, "ref", "tournament-age-classes", () =>
    all<AgeClass>(db, "SELECT code, name, rank FROM age_classes WHERE season_id = (SELECT id FROM seasons WHERE is_current = 1) ORDER BY rank"),
  );

/** For the choice of who plays. */
export const teamChoice = (teams: readonly TeamRow[]): ClubTeam[] => teams.map((tm) => ({ id: tm.id, name: tm.name, youth: tm.youth === 1 }));

/** Someone who may play: a player of a team that plays. */
interface Player extends NamedPerson {
  from: string;
  age: number | null;
  sex: "f" | "m" | null;
}

/** Someone who may check in, and as what. */
export interface Participant extends Player {
  coach: boolean;
  onlyCoach: boolean;
}

/** Coaches of the club's teams; helpers at training are in the roster. */
const clubCoaches = (db: D1Database, versions: CacheVersions) =>
  fromCache(versions, "roster", "tournament-coaches", () =>
    all<{ team_id: number; person_id: number; first_name: string; last_name: string | null }>(
      db,
      `SELECT tm.team_id, tm.person_id, p.first_name, p.last_name FROM team_memberships tm JOIN persons p ON p.id = tm.person_id
        WHERE tm.role = 'coach' AND p.is_former = 0 AND p.is_active = 1 ORDER BY p.first_name, p.last_name, p.id`,
    ),
  );

export interface Scope {
  event: EventRow;
  teamIds: number[];
  canManage: boolean;
  /** Invited teams and groups; at an event of the whole club all of them */
  invited: TeamRow[];
  /** Players, coaches and helpers at training of the club */
  members: Member[];
}

interface Member {
  team_id: number;
  person_id: number;
  first_name: string;
  last_name: string | null;
  role: string;
}

/**
 * Who may check in: the players of the invited teams that play; if every team gets a coach, also the coaches of these
 * teams. They never play then, even if they are players of another one, unless an organiser decides otherwise for them.
 */
export function participants(scope: Scope, setup: Pick<Setup, "coaches" | "out"> | null | undefined): Map<number, Participant> {
  const playing = new Map(scope.invited.filter((tm) => !setup?.out?.includes(tm.id)).map((tm) => [tm.id, tm]));
  const out = new Map<number, Participant>();
  const someone = (m: Member, team: TeamRow) => ({ id: m.person_id, firstName: m.first_name, lastName: m.last_name, from: team.name });
  for (const m of scope.members) {
    const team = playing.get(m.team_id);
    if (!team || m.role !== "player") continue;
    // In two of the teams: the younger one, where the person belongs by age
    const known = out.get(m.person_id);
    if (known && (known.age ?? Infinity) <= (team.rank ?? Infinity)) continue;
    out.set(m.person_id, { ...someone(m, team), age: team.rank, sex: team.gender === "x" ? null : team.gender, coach: false, onlyCoach: false });
  }
  if (!setup?.coaches) return out;
  // Helpers at training last: whoever plays in one of the teams plays
  for (const role of ["coach", "helper"]) {
    for (const m of scope.members) {
      const team = playing.get(m.team_id);
      if (!team || m.role !== role) continue;
      const known = out.get(m.person_id);
      if (!known) out.set(m.person_id, { ...someone(m, team), age: null, sex: null, coach: true, onlyCoach: true });
      else if (role === "coach") known.coach = true;
    }
  }
  return out;
}

/** The special event with its people, for whoever sees it; at an event of the whole club every player of the club. */
export async function loadScope(db: D1Database, actor: Actor, eventId: number): Promise<Scope | null> {
  const event = await loadVisibleEvent(db, actor, eventId);
  if (!event || event.kind !== "special") return null;
  const [teamRows, managers, teams, roster, leaders] = await Promise.all([
    all<{ team_id: number }>(db, "SELECT team_id FROM event_teams WHERE event_id = ?", eventId),
    dutyManagers(db, [eventId]),
    clubTeams(db, actor.versions),
    cachedRoster(db, actor.versions),
    clubCoaches(db, actor.versions),
  ]);
  const teamIds = teamRows.map((r) => r.team_id);
  const invited = teams.filter((tm) => event.club_wide === 1 || teamIds.includes(tm.id));
  const members: Member[] = [...roster.filter((m) => m.is_active === 1 && (m.role === "player" || m.role === "helper")), ...leaders.map((m) => ({ ...m, role: "coach" }))];
  // The same people who manage the event's helper duties: coaches of its teams, admins, creator, organisers
  return { event, teamIds, canManage: mayManageDuties(actor, teamIds, managers.get(eventId)), invited, members };
}

export async function requireScope(db: D1Database, actor: Actor, eventId: number): Promise<Scope> {
  const scope = await loadScope(db, actor, eventId);
  if (!scope) throw notFound(t`This event does not exist or you cannot see it.`);
  return scope;
}

export function requireManage(scope: Scope): void {
  if (!scope.canManage) throw forbidden(t`Only the organisers of this event may do this.`);
}

/** Oneself and the children, as far as they may take part (`people`: participants). A child stands in the hall itself, so its limits do not matter. */
export const ownPlayers = (actor: Actor, scope: Scope, people: ReadonlyMap<number, unknown>): number[] =>
  [actor.personId, ...actor.children.map((c) => c.id)].filter((id) => people.has(id) && actsFor(actor, id, scope.teamIds));

// Phases ------------------------------------------------------------------------------------------

export const isToday = (event: EventRow, now = Date.now()): boolean => {
  const date = event.starts_at.slice(0, 10);
  const local = nowLocal(now);
  return local >= `${date}T00:00` && local < `${addDays(date, 1)}T${OVER_AT}`;
};

/** The organisers can try the tournament out until the event begins; then only the real one counts. */
export const mayRehearse = (event: EventRow, now = Date.now()): boolean => !event.cancelled_at && nowLocal(now) < event.starts_at.slice(0, 16);

/**
 * Running as stored, but the event was cancelled or its night is over: ended. A rehearsal is over when the event begins,
 * as if there had been none. With other clubs the schedule stands days before.
 */
export function phaseNow(event: EventRow, tour: Tournament, now = Date.now()): Phase {
  if (tour.rehearsal) return mayRehearse(event, now) ? tour.phase : "setup";
  const running = tour.phase === "checkin" || tour.phase === "games";
  if (!running) return tour.phase;
  const ahead = isNamed(tour) && nowLocal(now) < event.starts_at.slice(0, 10);
  return event.cancelled_at || !(isToday(event, now) || ahead) ? "ended" : tour.phase;
}

export function defaultSetup(event: EventRow): Setup {
  return {
    fields: 1,
    start: event.starts_at.slice(11, 16),
    // The end of the event, if it is later on the same day
    finishBy: event.ends_at && event.ends_at.slice(0, 10) === event.starts_at.slice(0, 10) ? event.ends_at.slice(11, 16) : null,
    coaches: false,
    rules: tournamentSport(ownClubSport()).rules,
  };
}

// View --------------------------------------------------------------------------------------------

/** Ids of guests among the names: below zero, so they never meet a person's. */
const nameId = (e: EntryRow) => e.person_id ?? -e.id;

/** The tournament as this person may know it: of a rehearsal others see nothing, and nobody once it is over. */
export function seenBy(scope: Scope, tour: Tournament): Tournament {
  return tour.rehearsal && (!scope.canManage || !mayRehearse(scope.event)) ? { ...tour, phase: "setup", plan: null, games: null } : tour;
}

/** Numbers of the teams this person or a child is in, or coaches. */
function ownNamed(actor: Actor, tour: Tournament | null): number[] {
  const mine = new Set([...actor.memberships, ...[...actor.childMemberships.values()].flat()].map((m) => m.teamId));
  return (tour?.plan?.from ?? []).flatMap((from, no) => (mine.has(tour!.setup.named?.[from]?.team ?? -1) ? [no] : []));
}

export async function tournamentView(db: D1Database, actor: Actor, scope: Scope): Promise<TournamentView> {
  const { event, canManage } = scope;
  const stored = await loadTournament(db, event.id);
  const tour = stored && seenBy(scope, stored);
  if (!tour && !canManage) throw notFound(t`There is no tournament at this event.`);
  const [entries, classes, declined] = await Promise.all([
    // Before the start there are none, except those of a rehearsal this person must not see
    tour && tour.phase !== "setup" ? loadEntries(db, event.id) : [],
    ageClasses(db, actor.versions),
    // Who said no is for coaches and admins; an organiser without a team only sees who is not here
    tour && isCoachOfAny(actor, scope.teamIds) ? all<{ person_id: number }>(db, "SELECT person_id FROM responses WHERE event_id = ? AND status = 'no'", event.id) : [],
  ]);
  const phase = tour && phaseNow(event, tour);
  const people = participants(scope, tour?.setup);
  const names = viewNames([...people.values(), ...entries.map((e) => ({ id: nameId(e), firstName: e.first_name, lastName: e.last_name }))]);
  const named = isNamed(tour);
  const own = named ? [] : ownPlayers(actor, scope, people);
  // Teams that may still change: nobody but the organisers sees them, so nobody tells a child a wrong one
  const drawn = canManage || !!tour?.games;
  const byPerson = new Map(entries.filter((e) => e.person_id != null).map((e) => [e.person_id!, e]));
  const no = new Set(declined.map((d) => d.person_id));
  const open = canManage && !named && (phase === "checkin" || phase === "games");
  return {
    eventId: event.id,
    title: event.title ?? "",
    startsAt: event.starts_at,
    endsAt: event.ends_at,
    sport: ownClubSport(),
    phase,
    rehearsal: !!tour?.rehearsal && phase !== "setup",
    today: isToday(event) && !event.cancelled_at,
    canManage,
    setup: tour?.setup ?? defaultSetup(event),
    plan: drawn ? (tour?.plan ?? null) : null,
    games: tour?.games ?? null,
    entries: entries.map((e) => ({
      id: e.id,
      name: names.get(nameId(e))!,
      from: e.person_id != null ? (people.get(e.person_id)?.from ?? null) : (classes.find((a) => a.code === e.age_class)?.name ?? null),
      guest: e.guest === 1,
      mine: e.person_id != null && own.includes(e.person_id),
      coach: e.coach === 1,
      onlyCoach: e.person_id != null && !!people.get(e.person_id)?.onlyCoach,
      team: drawn ? e.team : null,
    })),
    mine: own.map((id) => ({ personId: id, name: names.get(id)!, self: id === actor.personId, coach: byPerson.has(id) ? byPerson.get(id)!.coach === 1 : people.get(id)!.coach, entryId: byPerson.get(id)?.id ?? null })),
    own: drawn ? ownNamed(actor, tour) : [],
    teams: canManage ? teamChoice(scope.invited) : null,
    missing: open
      ? [...people.values()].filter((p) => !byPerson.has(p.id)).map((p) => ({ personId: p.id, name: names.get(p.id)!, from: p.from, coach: p.coach, declined: no.has(p.id) }))
      : null,
    ageClasses: open ? classes.map((a) => ({ code: a.code, name: a.name })) : null,
  };
}

// Changes -----------------------------------------------------------------------------------------

export interface Change {
  phase?: Phase;
  setup?: Setup;
  plan?: TeamPlan | null;
  games?: Game[] | null;
  rehearsal?: boolean;
  /** Tournament teams by entry id */
  teams?: Map<number, number | null>;
  /** Nobody is checked in any more */
  clear?: boolean;
  /** Everyone's role anew: those who coach, by person id; all others play. Nobody has a team then */
  coaching?: number[];
}

/** Away with everything that was only tried out. */
export const FRESH = { plan: null, games: null, rehearsal: false, clear: true } as const;

/**
 * Changes a tournament. Two devices at once: the second one finds another version, reads again and decides anew (at most
 * a few times). Teams of entries change in the same transaction, only when the version was still right.
 */
export async function change(env: Env, eventId: number, decide: (tour: Tournament) => Change | Promise<Change>): Promise<Tournament> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const tour = await loadTournament(env.DB, eventId);
    if (!tour) throw notFound(t`There is no tournament at this event.`);
    const next = await decide(tour);
    const after = { ...tour, ...next, version: tour.version + 1 };
    const json = (v: unknown) => (v == null ? null : JSON.stringify(v));
    const statements = [
      stmt(
        env.DB,
        "UPDATE tournaments SET phase = ?, setup = ?, plan = ?, games = ?, rehearsal = ?, version = version + 1 WHERE event_id = ? AND version = ?",
        after.phase,
        JSON.stringify(after.setup),
        json(after.plan),
        json(after.games),
        after.rehearsal ? 1 : 0,
        eventId,
        tour.version,
      ),
    ];
    if (next.teams) {
      statements.push(
        stmt(
          env.DB,
          `UPDATE tournament_entries SET team = (SELECT json_extract(j.value, '$[1]') FROM json_each(?1) j WHERE json_extract(j.value, '$[0]') = tournament_entries.id)
            WHERE event_id = ?2 AND id IN (SELECT json_extract(value, '$[0]') FROM json_each(?1))
              AND changes() = 1`,
          JSON.stringify([...next.teams]),
          eventId,
        ),
      );
    }
    if (next.coaching) {
      statements.push(
        stmt(
          env.DB,
          `UPDATE tournament_entries SET team = NULL, coach = CASE WHEN person_id IN (SELECT value FROM json_each(?1)) THEN 1 ELSE 0 END
            WHERE event_id = ?2 AND changes() = 1`,
          list(next.coaching),
          eventId,
        ),
      );
    }
    if (next.clear) statements.push(stmt(env.DB, "DELETE FROM tournament_entries WHERE event_id = ? AND changes() = 1", eventId));
    const [res] = await env.DB.batch(statements);
    if (res!.meta.changes) return after;
  }
  throw conflict(t`Somebody else changed the tournament at the same time. Please try again.`, "busy");
}

/**
 * The teams are confirmed: everyone who checked in hears where they play (or whom they coach) and when first, parents
 * for their children. One push per account, also with two children in different teams.
 */
export async function tellTeams(env: Env, scope: Scope, tour: Tournament, exclude: number[]): Promise<void> {
  const { plan, games } = tour;
  if (!plan || !games || !pushConfigured(env)) return;
  const placed = (await loadEntries(env.DB, scope.event.id)).filter((e) => e.person_id != null && e.team != null);
  const teamOf = new Map(placed.map((e) => [e.person_id!, e.team!]));
  const coaching = new Set(placed.filter((e) => e.coach).map((e) => e.person_id!));
  const pairs = await recipientPairs(env.DB, [...teamOf.keys()], "tournament", scope.teamIds);
  const mine = new Map<number, RecipientPair[]>();
  for (const p of pairs) mine.set(p.account_id, [...(mine.get(p.account_id) ?? []), p]);
  const line = (p: RecipientPair): string => {
    const no = teamOf.get(p.person_id)!;
    const team = teamTitle(plan, no);
    const name = p.first_name;
    const where = coaching.has(p.person_id)
      ? p.self
        ? t`You coach ${team}.`
        : t`${name} coaches ${team}.`
      : p.self
        ? t`You play in ${team}.`
        : t`${name} plays in ${team}.`;
    const plays = (s: Slot) => "team" in s && s.team === no;
    const next = games.find((g) => plays(g.home) || plays(g.guest));
    if (!next) return where;
    const other = plays(next.home) ? next.guest : next.home;
    const opponent = "team" in other ? plan.names[other.team]! : "";
    const at = shortTime(next.startsAt);
    const field = next.field;
    return `${where} ${tour.setup.fields > 1 ? t`First game at ${at} on field ${field} against ${opponent}.` : t`First game at ${at} against ${opponent}.`}`;
  };
  const title = scope.event.title ?? "";
  await enqueuePushEach(
    env,
    [...mine.keys()],
    (account) => ({
      title: t`${title}: the teams are drawn`,
      body: mine
        .get(account)!
        .sort((a, b) => b.self - a.self || a.first_name.localeCompare(b.first_name))
        .map(line)
        .join("\n"),
      url: "/",
      tag: `tournament-${scope.event.id}`,
    }),
    { exclude },
  );
}

/** Tells every open phone to load again. */
export const tellAll = (env: Env, eventId: number) => notifyLive(env, channel(eventId));

/** Entries as the draw sees them, without the coaches. */
export function entrants(entries: readonly EntryRow[], scope: Scope, setup: Setup, classes: readonly AgeClass[]): (Entrant & { team: number | null })[] {
  const people = participants(scope, setup);
  return entries.filter((e) => !e.coach).map((e) => {
    const player = e.person_id != null ? people.get(e.person_id) : undefined;
    return { id: e.id, age: player?.age ?? classes.find((a) => a.code === e.age_class)?.rank ?? null, sex: player?.sex ?? null, team: e.team };
  });
}

/** Whole numbers from the system's random source, for everything that is drawn. */
export const random = (): number => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;

// Hooks -------------------------------------------------------------------------------------------

/**
 * The running tournament that concerns this person, for home: who may play (or a child) and has not declined, or who
 * runs it. A rehearsal never stands there. Without a running tournament one read of a nearly always empty index.
 */
export async function runningFor(db: D1Database, actor: Actor, now = Date.now()): Promise<RunningTournament | null> {
  const today = todayLocal(now);
  const rows = await all<{ event_id: number; setup: string }>(
    db,
    `SELECT t.event_id, t.setup FROM tournaments t CROSS JOIN events e ON e.id = t.event_id
      WHERE t.phase IN ('checkin', 'games') AND t.rehearsal = 0 AND e.cancelled_at IS NULL AND e.starts_at >= ? AND e.starts_at < ? ORDER BY e.starts_at`,
    `${addDays(today, -1)}T00:00`,
    `${addDays(today, 1)}T00:00`,
  );
  for (const r of rows) {
    const scope = await loadScope(db, actor, r.event_id);
    if (!scope || !isToday(scope.event, now)) continue;
    const own = ownPlayers(actor, scope, participants(scope, JSON.parse(r.setup) as Setup));
    if (!scope.canManage) {
      // With other clubs too: the players of the invited teams, though nobody checks in
      if (!own.length) continue;
      const out = await all<{ person_id: number }>(
        db,
        `SELECT r.person_id FROM responses r WHERE r.event_id = ?1 AND r.person_id IN (SELECT value FROM json_each(?2)) AND r.status = 'no'
            AND NOT EXISTS (SELECT 1 FROM tournament_entries te WHERE te.event_id = ?1 AND te.person_id = r.person_id)`,
        r.event_id,
        list(own),
      );
      if (out.length === own.length) continue;
    }
    return { eventId: r.event_id, title: scope.event.title ?? "" };
  }
  return null;
}

export async function atEvent(db: D1Database, actor: Actor, event: EventRow, teamIds: number[]): Promise<TournamentAtEvent | null> {
  if (event.kind !== "special") return null;
  const [tour, managers] = await Promise.all([loadTournament(db, event.id), dutyManagers(db, [event.id])]);
  const canManage = mayManageDuties(actor, teamIds, managers.get(event.id));
  if (!tour && (!canManage || event.cancelled_at || event.starts_at.slice(0, 10) < todayLocal())) return null;
  const { plan, games } = tour ?? {};
  const [winner] = plan && games && tour ? podium(plan.format, games, allTables(plan.format, plan.names.length, games, tour.setup.rules, plan.lots)) : [];
  const today = isToday(event) && !event.cancelled_at;
  if (tour && (tour.rehearsal || tour.phase === "setup")) {
    const rehearsal = !canManage || !mayRehearse(event) ? null : tour.rehearsal ? "running" : "possible";
    return { named: isNamed(tour), phase: "setup", canManage, rehearsal: isNamed(tour) ? null : rehearsal, today, winner: null };
  }
  return { named: isNamed(tour), phase: tour && phaseNow(event, tour), canManage, rehearsal: null, today, winner: winner != null ? teamTitle(plan!, winner) : null };
}

/** Hourly: names, check-ins and teams of tournaments a week ago; the results stay with the event. */
export function deleteOldNames(db: D1Database, now = Date.now()): Promise<D1Result> {
  return run(
    db,
    "DELETE FROM tournament_entries WHERE event_id IN (SELECT t.event_id FROM tournaments t CROSS JOIN events e ON e.id = t.event_id WHERE e.starts_at < ?)",
    `${addDays(todayLocal(now), -KEEP_NAMES_DAYS)}T00:00`,
  );
}
