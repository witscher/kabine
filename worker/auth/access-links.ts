import { t } from "@lingui/core/macro";
// A personal link on an existing access signs out its devices and hands the access to whoever opens the link
// (worker/routes/join.ts). A coach creates one only for people the coach alone is responsible for: someone who is
// also in a team or group the coach does not lead (for parents: whose children are) gets theirs from an admin. A
// coach can take players from other teams into their own team; that must not be a way into those people's access.
// People without an access are not affected: a link for them takes nothing away from anyone.
import { all, list } from "../lib/db";
import { forbidden } from "../lib/http";
import type { Actor } from "./actor";

/**
 * Per person with an access: the teams and groups of that person, and of their children, that the actor does not
 * coach, sorted by name. Persons without an access, or with nothing outside the actor's teams, are missing. Empty for
 * admins.
 */
export async function otherResponsibleTeams(db: D1Database, actor: Actor, personIds: number[]): Promise<Map<number, string[]>> {
  const out = new Map<number, string[]>();
  if (actor.isAdmin || !personIds.length) return out;
  const rows = await all<{ person_id: number; name: string }>(
    db,
    `WITH targets AS (SELECT DISTINCT value AS id FROM json_each(?1) WHERE EXISTS (SELECT 1 FROM accounts a WHERE a.person_id = value)),
          linked AS (
            SELECT x.id AS person_id, tm.team_id FROM targets x JOIN team_memberships tm ON tm.person_id = x.id
            UNION
            SELECT x.id, tm.team_id FROM targets x JOIN guardianships g ON g.guardian_id = x.id
              JOIN persons ch ON ch.id = g.child_id AND ch.is_former = 0
              JOIN team_memberships tm ON tm.person_id = g.child_id
          )
     SELECT DISTINCT l.person_id, te.name FROM linked l JOIN teams te ON te.id = l.team_id
      WHERE l.team_id NOT IN (SELECT value FROM json_each(?2))
      ORDER BY te.name`,
    list(personIds),
    list(actor.coachTeamIds),
  );
  for (const r of rows) out.set(r.person_id, [...(out.get(r.person_id) ?? []), r.name]);
  return out;
}

/** The hint shown instead of the link, and the server's answer to the request. */
export function adminCreatesLinkText(firstName: string, teams: string[]): string {
  const names = teams.join(", ");
  return t`${firstName} is also part of ${names}. A new access for an existing account is created here by an admin, because other coaches are responsible for ${firstName} too.`;
}

/** Throws 403 when the actor may not replace this person's existing access with a personal link. */
export async function assertMayReplaceAccess(db: D1Database, actor: Actor, person: { id: number; firstName: string }): Promise<void> {
  const teams = (await otherResponsibleTeams(db, actor, [person.id])).get(person.id);
  if (teams?.length) throw forbidden(adminCreatesLinkText(person.firstName, teams), "admin_creates_link");
}
