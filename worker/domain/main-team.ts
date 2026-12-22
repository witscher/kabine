import { t } from "@lingui/core/macro";
// The main team of a player who plays in several teams (team_memberships.is_main). The database keeps it by itself
// where it is clear (triggers in migrations/202612221000_core_main-team.sql): the first team is the main team, and when
// a player leaves it and one other team remains, that one takes over. An admin changes it, and decides where it is open.
// It says who is responsible for the player, nothing about the right to play: the associations' rules differ too much.
import type { PersonRef, TeamRef } from "../../shared/types";
import type { Actor } from "../auth/actor";
import { all, list, stmt } from "../lib/db";
import { badRequest } from "../lib/http";
import { auditStmt } from "./audit";

export interface OpenMainTeam {
  person: PersonRef;
  birthYear: number | null;
  teams: TeamRef[];
  /** Youth: the team of the player's own age class; otherwise the team they were in first */
  suggestedTeamId: number;
}

/** Players of several teams without a main team. */
export async function openMainTeams(db: D1Database): Promise<OpenMainTeam[]> {
  const rows = await all<{ id: number; first_name: string; last_name: string | null; birth_year: number | null; team_id: number; team_name: string }>(
    db,
    `SELECT p.id, p.first_name, p.last_name, p.birth_year, te.id AS team_id, te.name AS team_name
       FROM persons p JOIN team_memberships tm ON tm.person_id = p.id AND tm.role = 'player'
       JOIN teams te ON te.id = tm.team_id AND te.kind = 'team'
       LEFT JOIN age_classes ac ON ac.code = te.age_class_code AND ac.season_id = (SELECT id FROM seasons WHERE is_current = 1)
      WHERE p.is_former = 0 AND NOT EXISTS (SELECT 1 FROM team_memberships o WHERE o.person_id = p.id AND o.is_main = 1)
      ORDER BY p.first_name, p.last_name, p.id,
               coalesce(ac.is_youth = 1 AND p.birth_year BETWEEN coalesce(ac.birth_year_min, 0) AND coalesce(ac.birth_year_max, 9999), 0) DESC,
               tm.created_at, tm.rowid`,
  );
  const out = new Map<number, OpenMainTeam>();
  for (const r of rows) {
    // The first row of a person is the suggestion
    const entry = out.get(r.id) ?? {
      person: { id: r.id, firstName: r.first_name, lastName: r.last_name },
      birthYear: r.birth_year,
      teams: [],
      suggestedTeamId: r.team_id,
    };
    entry.teams.push({ id: r.team_id, name: r.team_name });
    out.set(r.id, entry);
  }
  for (const e of out.values()) e.teams.sort((a, b) => a.name.localeCompare(b.name));
  return [...out.values()];
}

/** Sets main teams; each has to be a team the person plays in. Written to the protocol where something changes. */
export async function setMainTeams(db: D1Database, actor: Actor, choices: { personId: number; teamId: number }[]): Promise<void> {
  const pairs = JSON.stringify(choices.map((x) => ({ p: x.personId, t: x.teamId })));
  const valid = await all<{ person_id: number; team_id: number; is_main: number }>(
    db,
    `SELECT tm.person_id, tm.team_id, tm.is_main FROM json_each(?) j
       JOIN team_memberships tm ON tm.person_id = json_extract(j.value, '$.p') AND tm.team_id = json_extract(j.value, '$.t') AND tm.role = 'player'
       JOIN teams te ON te.id = tm.team_id AND te.kind = 'team'`,
    pairs,
  );
  if (new Set(valid.map((v) => v.person_id)).size !== choices.length || valid.length !== choices.length)
    throw badRequest(t`The main team has to be a team the person plays in.`);
  const changed = valid.filter((v) => v.is_main !== 1);
  if (!changed.length) return;
  await db.batch([
    // Exactly one per person, in one statement
    stmt(
      db,
      `UPDATE team_memberships SET is_main = (role = 'player' AND team_id = (SELECT json_extract(value, '$.t') FROM json_each(?1) WHERE json_extract(value, '$.p') = person_id))
        WHERE person_id IN (SELECT value FROM json_each(?2))`,
      pairs,
      list(changed.map((v) => v.person_id)),
    ),
    ...changed.map((v) => auditStmt(db, actor, "main_team", { personId: v.person_id, teamId: v.team_id })),
  ]);
}

/**
 * Restoring an export from before main teams: the order of its rows says nothing, so the mark the trigger gave the first
 * one goes again for players of several teams. An admin decides then.
 */
export async function reopenMainTeams(db: D1Database, personIds: number[]): Promise<void> {
  await stmt(
    db,
    `UPDATE team_memberships SET is_main = 0
      WHERE is_main = 1 AND person_id IN (SELECT value FROM json_each(?))
        AND (SELECT count(*) FROM team_memberships o JOIN teams t ON t.id = o.team_id AND t.kind = 'team'
              WHERE o.person_id = team_memberships.person_id AND o.role = 'player') > 1`,
    list([...new Set(personIds)]),
  ).run();
}
