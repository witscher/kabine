// Event overview page by page ("More events"). The server filters what the browser used to
// filter (relevance, team) and returns only the next `limit` events. Only these are checked
// and loaded with details, not all events of the season.
// See docs/dev/design.md, Database read load.
import { isRelevantEvent } from "../../shared/relevance";
import type { EventKind, EventPage, EventShow, EventSummary, TrainingBreak } from "../../shared/types";
import type { Actor } from "../auth/actor";
import { all, list } from "../lib/db";
import { addDays, nowLocal, todayLocal } from "../lib/time";
import { dutyManagers, loadHelpersNeeded, loadMyDuties } from "./duties";
import {
  type EventContext,
  type EventCursor,
  type EventListFilter,
  type EventRow,
  cachedTeamInfo,
  fitsListFilter,
  listFilterSql,
  loadEventContext,
  loadVisibleEvent,
  mergeContexts,
  toSummary,
  visibleEventBatch,
} from "./events";
import { HORIZON_DAYS } from "./generate";
import { moduleEventPage, moduleEventSummaries } from "../modules";
import { teamsWithOutcomeWord } from "./league-table";

const hasResult = (s: EventSummary) => s.game?.homeGoals != null && s.game.guestGoals != null;

/** How far the server looks for the next own event for the large card (like the former 70 days). */
const NEXT_CARD_DAYS = 70;
/** Check a few more events than needed, in case some are not relevant. */
const MARGIN = 10;

interface Item {
  row: EventRow;
  summary: EventSummary;
}

/** Summary with own duties and organisers, without helpers needed and carpools. */
async function summarize(db: D1Database, actor: Actor, rows: EventRow[], now: number): Promise<{ ctx: EventContext; items: Item[] }> {
  const [ctx, duties, managers] = await Promise.all([
    loadEventContext(db, rows),
    loadMyDuties(
      db,
      actor,
      rows.filter((e) => e.kind !== "training").map((e) => e.id),
    ),
    dutyManagers(
      db,
      rows.filter((e) => e.kind === "special").map((e) => e.id),
    ),
  ]);
  const items = rows.map((row) => ({
    row,
    summary: { ...toSummary(row, ctx, actor, now), myDuties: duties.get(row.id) ?? [], organizing: !!managers.get(row.id)?.has(actor.personId) },
  }));
  return { ctx, items };
}

/** Event for the large card ("Your next event"), as in the event overview. */
function nextCardCandidate(s: EventSummary): boolean {
  // Optional trainings only once accepted
  return !s.cancelled && s.mine.some((m) => (m.participant && (!m.optional || m.status === "yes")) || m.helpRequest?.status === "open");
}

const day = (s: EventSummary) => s.startsAt.slice(0, 10);

/**
 * Events from `from` (until `to`) in which oneself or a child takes part as player, helper,
 * nominee or requested helper: candidates for the large card. IDs only; whether the parents are
 * in charge and whether it really is an own event is decided afterwards by the summary.
 */
export async function ownCandidates(db: D1Database, actor: Actor, from: string, to: string, filter?: EventListFilter): Promise<number[]> {
  const people = list([actor.personId, ...actor.children.map((c) => c.id)]);
  const params: (string | number)[] = [people, from, to];
  const filterSql = listFilterSql(filter, params);
  const rows = await all<{ id: number }>(
    db,
    `WITH own(id) AS MATERIALIZED (
       SELECT et.event_id FROM team_memberships tm JOIN event_teams et ON et.team_id = tm.team_id
        WHERE tm.person_id IN (SELECT value FROM json_each(?1)) AND tm.role IN ('player', 'helper')
       UNION SELECT event_id FROM nominations WHERE person_id IN (SELECT value FROM json_each(?1))
       UNION SELECT event_id FROM help_requests WHERE person_id IN (SELECT value FROM json_each(?1)) AND status = 'open'
     )
     SELECT e.id FROM own CROSS JOIN events e ON e.id = own.id
      WHERE e.starts_at >= ?2 AND e.starts_at < ?3 AND e.cancelled_at IS NULL${filterSql}
      ORDER BY e.starts_at, e.id LIMIT 30`,
    ...params,
  );
  return rows.map((r) => r.id);
}

/** Kinds of events behind a chip of the event overview; null: all. */
export function showKinds(show: EventShow): EventKind[] | null {
  return show === "all" ? null : show === "other" ? ["special"] : [show];
}

export async function loadEventPage(
  db: D1Database,
  actor: Actor,
  opts: {
    limit: number;
    past: boolean;
    /** Team buttons of the event overview: the selected teams, null for all, [] for none (docs/dev/decisions.md) */
    teamIds: number[] | null;
    /** Kind chip; default all */
    show?: EventShow;
    /** Query parameters of the modules by module id (`fans.games=1`), for their own rows (hook eventPage) */
    moduleParams?: Record<string, Record<string, string>>;
  },
): Promise<EventPage> {
  const now = Date.now();
  const nowL = nowLocal();
  const today = todayLocal();
  const kinds = showKinds(opts.show ?? "all");
  const trainings = !kinds || kinds.includes("training");
  // Rows of the modules (e.g. games one follows) in the window of the page; to the end of the season while the core has
  // no more
  const modulePage = (window: { from: string; to: string }) =>
    moduleEventPage(db, actor, { past: opts.past, kinds, limit: opts.limit, ...window }, opts.moduleParams ?? {});
  const fullWindow = opts.past ? { from: "0000-01-01T00:00", to: nowL } : { from: `${today}T00:00`, to: "9999-12-31T00:00" };
  // No own team selected: nothing of the core to read, only what the modules add
  if (opts.teamIds?.length === 0) {
    return { events: [], hasMore: false, live: [], next: [], openHelp: [], trainingsUntil: null, breaks: [], modules: await modulePage(fullWindow) };
  }
  // The selection goes into the queries, so a narrow selection does not walk through the whole season
  // Special events of training groups count as trainings for the kind chips; the groups come from the cache
  const trainingGroups = kinds ? (await cachedTeamInfo(db, actor.versions)).filter((tm) => tm.training_group === 1).map((tm) => tm.id) : [];
  const filter: EventListFilter | undefined = opts.teamIds || kinds ? { teamIds: opts.teamIds, kinds, trainingGroups } : undefined;
  const fits = (s: EventSummary) => isRelevantEvent(s) && fitsListFilter(s, filter);
  // No upper date: events only exist for the current season, the season change deletes the old ones
  const range = opts.past
    ? { from: "0000-01-01T00:00", to: nowL, desc: true }
    : { from: `${today}T00:00`, to: "9999-12-31T00:00", desc: false };
  const cap = `${addDays(today, NEXT_CARD_DAYS)}T00:00`;

  const page: Item[] = [];
  const live: Item[] = [];
  let ctx: EventContext | null = null;
  let after: EventCursor | null = null;
  let hasMore = false;
  let done = false;
  while (!done && !hasMore) {
    const batch = await visibleEventBatch(db, actor, { ...range, size: Math.max(opts.limit + 1 - page.length, 0) + MARGIN, after, filter });
    after = batch.last;
    done = batch.done;
    const part = await summarize(db, actor, batch.rows, now);
    ctx = ctx ? mergeContexts(ctx, part.ctx) : part.ctx;
    for (const item of part.items) {
      const s = item.summary;
      if (!fits(s)) continue;
      if (opts.past) {
        // Running events stay under "Upcoming" until they end
        if (!s.isPast || s.isRunning) continue;
        if (page.length < opts.limit) page.push(item);
        else hasMore = true;
      } else if (s.isPast && !s.isRunning) {
        // Already started today: for the live card; the app checks whether the window is still open
        if (s.kind === "game" && !s.cancelled) live.push(item);
        continue;
      } else {
        // Running: stays in the list; games also for the live card (the app shows them once)
        if (s.isRunning && s.kind === "game") live.push(item);
        const last = page.at(-1)?.summary;
        if (page.length < opts.limit || (!!last && day(s) === day(last))) page.push(item);
        else hasMore = true;
      }
      if (hasMore) break;
    }
  }

  // Large card: if the next own event lies beyond the page, it is added specifically (at most 70 days)
  let next: Item[] = [];
  if (!opts.past && !page.some((i) => nextCardCandidate(i.summary))) {
    const known = new Set([...page, ...live].map((i) => i.row.id));
    const from = page.at(-1)?.summary.startsAt ?? nowL;
    const own = (await ownCandidates(db, actor, from, cap, filter)).filter((id) => !known.has(id));
    for (let i = 0; i < own.length && !next.length; i += 6) {
      const rows = (await Promise.all(own.slice(i, i + 6).map((id) => loadVisibleEvent(db, actor, id)))).filter((r): r is EventRow => !!r);
      const part = await summarize(db, actor, rows, now);
      const hits = part.items.filter((x) => fits(x.summary) && nextCardCandidate(x.summary));
      if (!hits.length) continue;
      ctx = ctx ? mergeContexts(ctx, part.ctx) : part.ctx;
      // Further own events on the same day (two games on a Sunday)
      next = hits.filter((x) => day(x.summary) === day(hits[0]!.summary));
    }
  }

  // Open help requests to oneself or the children, also beyond the page (cards at the top)
  let openHelp: Item[] = [];
  if (!opts.past) {
    const ids = await all<{ event_id: number }>(
      db,
      `SELECT h.event_id FROM help_requests h JOIN events e ON e.id = h.event_id
        WHERE h.status = 'open' AND h.person_id IN (SELECT value FROM json_each(?)) AND e.starts_at >= ?`,
      list([actor.personId, ...actor.children.map((c) => c.id)]),
      `${today}T00:00`,
    );
    const known = new Map([...page, ...live, ...next].map((i) => [i.row.id, i]));
    const missing = [...new Set(ids.map((r) => r.event_id))].filter((id) => !known.has(id));
    const rows = (await Promise.all(missing.map((id) => loadVisibleEvent(db, actor, id)))).filter((r): r is EventRow => !!r);
    const extra = rows.length ? await summarize(db, actor, rows, now) : null;
    if (extra) ctx = ctx ? mergeContexts(ctx, extra.ctx) : extra.ctx;
    openHelp = [...known.values(), ...(extra?.items ?? [])]
      .filter((i) => fits(i.summary) && !i.summary.isPast && i.summary.mine.some((m) => m.helpRequest?.status === "open"))
      .sort((a, b) => a.summary.startsAt.localeCompare(b.summary.startsAt) || a.row.id - b.row.id);
  }

  // Helpers needed and module data only for what the app shows
  const shown = [...new Map([...page, ...live, ...next, ...openHelp].map((i) => [i.row.id, i.row])).values()];
  const [needed, extras] =
    opts.past || !ctx
      ? [new Map<number, number>(), new Map<number, Record<string, unknown>>()]
      : await Promise.all([
          loadHelpersNeeded(
            db,
            actor,
            shown.filter((e) => e.kind !== "training").map((e) => e.id),
            nowL,
          ),
          moduleEventSummaries(db, actor, shown, ctx, now),
        ]);
  // Outcome word at results, for the youngest only with a league table; asked only when such a game shown has a result
  const scored = [...page, ...live, ...next, ...openHelp].filter((i) => hasResult(i.summary));
  const wordTeams = await teamsWithOutcomeWord(db, ctx ? [...new Set(scored.flatMap((i) => i.summary.teams.map((tm) => tm.id)))].flatMap((id) => ctx!.teams.get(id) ?? []) : []);
  const finish = ({ row, summary }: Item): EventSummary => ({
    ...summary,
    // Whoever (or whose family) already has a duty gets no call
    helpersNeeded: summary.myDuties.length ? 0 : (needed.get(row.id) ?? 0),
    modules: extras.get(row.id) ?? {},
    game: summary.game && hasResult(summary) ? { ...summary.game, outcomeWord: summary.teams.some((tm) => wordTeams.has(tm.id)) } : summary.game,
  });
  // With more pages the window ends with the last day of this page (whole days, as the page)
  const lastDay = page.at(-1)?.summary.startsAt.slice(0, 10);
  const window =
    hasMore && lastDay
      ? opts.past
        ? { from: `${lastDay}T00:00`, to: nowL }
        : { from: `${today}T00:00`, to: `${addDays(lastDay, 1)}T00:00` }
      : fullWindow;
  return {
    events: page.map(finish),
    hasMore,
    live: live.map(finish),
    next: next.map(finish),
    openHelp: openHelp.map(finish),
    // Trainings only: the note from when on only games follow, and holiday plans
    trainingsUntil: opts.past || !trainings ? null : addDays(today, HORIZON_DAYS),
    breaks: opts.past || !trainings ? [] : await trainingBreaks(db, actor, today, opts.teamIds),
    modules: await modulePage(window),
  };
}

/**
 * Holiday plans of the teams one plays, coaches or looks after (and the children's), so the
 * timeline can say why trainings differ or are missing. Plans with the same name and period
 * are shown once with all their teams.
 */
export async function trainingBreaks(db: D1Database, actor: Actor, today: string, selected: number[] | null): Promise<TrainingBreak[]> {
  const own = [...actor.memberships.map((m) => m.teamId), ...[...actor.childMemberships.values()].flat().map((m) => m.teamId)];
  const teamIds = selected != null ? own.filter((id) => selected.includes(id)) : own;
  if (!teamIds.length) return [];
  const rows = await all<{ name: string; valid_from: string; valid_to: string; training: number; team_name: string }>(
    db,
    `SELECT p.name, p.valid_from, p.valid_to, t.name AS team_name,
            EXISTS (SELECT 1 FROM training_rules r WHERE r.plan_id = p.id) AS training
       FROM training_plans p JOIN teams t ON t.id = p.team_id
      WHERE p.kind = 'holiday' AND p.valid_to >= ? AND p.team_id IN (SELECT value FROM json_each(?))
      ORDER BY p.valid_from, p.valid_to, t.name`,
    today,
    list([...new Set(teamIds)]),
  );
  const out = new Map<string, TrainingBreak>();
  for (const r of rows) {
    const key = `${r.name}|${r.valid_from}|${r.valid_to}|${r.training}`;
    const entry = out.get(key) ?? { name: r.name, startsOn: r.valid_from, endsOn: r.valid_to, training: r.training === 1, teams: [] };
    if (!entry.teams.includes(r.team_name)) entry.teams.push(r.team_name);
    out.set(key, entry);
  }
  return [...out.values()];
}
