// Administration → Events: trainings, games and special events of all teams, page by page, with filters by team, venue
// and kind. Light on purpose: no responses, squads or duties (docs/dev/design.md, Special events and own games).
import type { AllEventsPage } from "../../shared/types";
import type { Actor } from "../auth/actor";
import { all, list } from "../lib/db";
import { nowLocal, todayLocal } from "../lib/time";
import { cachedTeamInfo, type EventCursor, type EventRow, eventTitle } from "./events";
import { showKinds } from "./event-page";

export interface AllEventsFilter {
  teamId?: number;
  locationId?: number;
  show: "all" | "training" | "game" | "other";
  past: boolean;
  after?: EventCursor | null;
  limit: number;
}

type Row = Pick<EventRow, "id" | "kind" | "title" | "starts_at" | "ends_at" | "club_wide" | "cancelled_at" | "home_team" | "guest_team" | "is_home" | "loc_name">;

/**
 * The next page from today on, or backwards from now. Without a team the events are read in the order of the index on
 * starts_at and stop at the page size; with a team only the team's events and those of the whole club are looked at.
 */
export async function listAllEvents(db: D1Database, actor: Actor, f: AllEventsFilter): Promise<AllEventsPage> {
  const dir = f.past ? " DESC" : "";
  const teams = await cachedTeamInfo(db, actor.versions);
  const params: (string | number)[] = [f.after?.startsAt ?? (f.past ? nowLocal() : `${todayLocal()}T00:00`)];
  const param = (value: string | number) => `?${params.push(value)}`;
  const range = `e.starts_at ${f.past ? "<=" : ">="} ?1`;
  let where = range;
  if (f.after) where += ` AND (e.starts_at, e.id) ${f.past ? "<" : ">"} (?1, ${param(f.after.id)})`;
  if (f.locationId != null) where += ` AND e.location_id = ${param(f.locationId)}`;
  const kind = showKinds(f.show)?.[0];
  if (kind) {
    // Special events of training groups count as trainings, as in the event overview (docs/dev/decisions.md, "Training groups")
    const groups = teams.filter((tm) => tm.training_group === 1).map((tm) => tm.id);
    const ofGroup = () => `EXISTS (SELECT 1 FROM event_teams tg WHERE tg.event_id = e.id AND tg.team_id IN (SELECT value FROM json_each(${param(list(groups))})))`;
    if (kind === "training" && groups.length) where += ` AND (e.kind = 'training' OR (e.kind = 'special' AND ${ofGroup()}))`;
    else where += ` AND e.kind = ${param(kind)}${kind === "special" && groups.length ? ` AND NOT ${ofGroup()}` : ""}`;
  }
  let ids = "";
  let from = "events e";
  if (f.teamId != null) {
    ids = `WITH ids(id) AS MATERIALIZED (
      SELECT event_id FROM event_teams WHERE team_id = ${param(f.teamId)}
      UNION SELECT e.id FROM events e WHERE e.club_wide = 1 AND ${range}) `;
    from = "ids CROSS JOIN events e ON e.id = ids.id";
  }
  const rows = await all<Row>(
    db,
    `${ids}SELECT e.id, e.kind, e.title, e.starts_at, e.ends_at, e.club_wide, e.cancelled_at, e.home_team, e.guest_team, e.is_home, COALESCE(e.place, l.name) AS loc_name
       FROM ${from} LEFT JOIN locations l ON l.id = e.location_id
      WHERE ${where} ORDER BY e.starts_at${dir}, e.id${dir} LIMIT ${param(f.limit + 1)}`,
    ...params,
  );
  const page = rows.slice(0, f.limit);
  const links = page.length
    ? await all<{ event_id: number; team_id: number }>(db, "SELECT event_id, team_id FROM event_teams WHERE event_id IN (SELECT value FROM json_each(?))", list(page.map((e) => e.id)))
    : [];
  const teamIds = new Map<number, Set<number>>();
  for (const x of links) teamIds.set(x.event_id, (teamIds.get(x.event_id) ?? new Set()).add(x.team_id));
  const last = page.at(-1);
  return {
    events: page.map((e) => {
      // In the order of the team list, by name
      const own = teams.filter((tm) => teamIds.get(e.id)?.has(tm.id)).map((tm) => ({ id: tm.id, name: tm.name }));
      return {
        id: e.id,
        kind: e.kind,
        title: eventTitle(e, own),
        startsAt: e.starts_at,
        endsAt: e.ends_at,
        teams: own,
        clubWide: e.club_wide === 1,
        cancelled: e.cancelled_at != null,
        location: e.loc_name,
      };
    }),
    next: rows.length > f.limit && last ? `${last.starts_at}_${last.id}` : null,
  };
}
