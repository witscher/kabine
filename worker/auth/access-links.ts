import { t } from "@lingui/core/macro";
// Who is responsible for a person. A player may play in several teams; one of them is the main team
// (team_memberships.is_main, worker/domain/main-team.ts), and only its coaches and admins look after the access, the
// parent links and leaving the club. A coach can take players from other teams into their own team; that must not be a
// way into those people's access, nor to remove them from the club.
//
// The teams responsible for a person:
//   - a player with a main team: that team, not the others they play or stand in for
//   - a player of several teams without one (an admin has not decided yet): all of them
//   - staff and groups: always their team or group; a stand-in without a team of their own: the team they stand in for
//   - parents: also the teams responsible for their children
import { all, list } from "../lib/db";
import { forbidden } from "../lib/http";
import { utcIso } from "../lib/time";
import type { Actor } from "./actor";

interface Responsible {
  teamId: number;
  name: string;
  isGroup: boolean;
  /** The person's own main team (not that of a child) */
  isMain: boolean;
  /** Only because someone who plays elsewhere coaches or helps as staff here: no say in their leaving or their parents */
  aside: boolean;
}

/** Per person: the teams and groups responsible, sorted by name, and whether the person has an access. */
async function responsibleTeams(db: D1Database, personIds: number[]): Promise<Map<number, { hasAccount: boolean; teams: Responsible[] }>> {
  const out = new Map<number, { hasAccount: boolean; teams: Responsible[] }>();
  if (!personIds.length) return out;
  const rows = await all<{ person_id: number; has_account: number; team_id: number; name: string; is_group: number; is_main: number; aside: number }>(
    db,
    `WITH targets AS (SELECT DISTINCT value AS id FROM json_each(?1)),
          members AS (
            SELECT id AS target, id AS member FROM targets
            UNION
            SELECT x.id, g.child_id FROM targets x JOIN guardianships g ON g.guardian_id = x.id
              JOIN persons ch ON ch.id = g.child_id AND ch.is_former = 0
          )
     SELECT m.target AS person_id, te.id AS team_id, te.name, te.kind = 'group' AS is_group,
            max(m.target = m.member AND tm.is_main = 1) AS is_main,
            min(tm.role = 'coach' OR (tm.role = 'staff' AND EXISTS (
              SELECT 1 FROM team_memberships o JOIN teams ot ON ot.id = o.team_id AND ot.kind = 'team'
               WHERE o.person_id = tm.person_id AND o.role IN ('player', 'helper')))) AS aside,
            EXISTS (SELECT 1 FROM accounts a WHERE a.person_id = m.target) AS has_account
       FROM members m JOIN team_memberships tm ON tm.person_id = m.member JOIN teams te ON te.id = tm.team_id
      WHERE NOT (te.kind = 'team' AND tm.role IN ('player', 'helper') AND tm.is_main = 0
                 AND EXISTS (SELECT 1 FROM team_memberships o WHERE o.person_id = tm.person_id AND o.is_main = 1))
      GROUP BY m.target, te.id
      ORDER BY te.name`,
    list(personIds),
  );
  for (const r of rows) {
    const entry = out.get(r.person_id) ?? { hasAccount: r.has_account === 1, teams: [] };
    entry.teams.push({ teamId: r.team_id, name: r.name, isGroup: r.is_group === 1, isMain: r.is_main === 1, aside: r.aside === 1 });
    out.set(r.person_id, entry);
  }
  return out;
}

/** The hint shown instead of the link, and the server's answer to the request. */
function accessText(firstName: string, foreign: Responsible[]): string {
  const main = foreign.find((x) => x.isMain)?.name;
  if (main) return t`${firstName}'s main team is ${main}. Its coaches or an admin look after the access.`;
  return adminCreatesLinkText(firstName, foreign.map((x) => x.name));
}

function adminCreatesLinkText(firstName: string, teams: string[]): string {
  const names = teams.join(", ");
  return t`${firstName} is also part of ${names}. A new access for an existing account is created here by an admin, because other coaches are responsible for ${firstName} too.`;
}

/**
 * Persons whose access the actor does not look after, with the hint to show instead of the link. Replacing an existing
 * access takes every responsible team or group; for a first access one of the responsible teams is enough (e.g. a
 * parent of siblings in two teams). Empty for admins.
 */
export async function accessNotManaged(db: D1Database, actor: Actor, persons: { id: number; firstName: string }[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (actor.isAdmin) return out;
  const own = new Set(actor.coachTeamIds);
  const responsible = await responsibleTeams(db, persons.map((p) => p.id));
  for (const p of persons) {
    const entry = responsible.get(p.id);
    if (!entry) continue;
    const foreign = entry.teams.filter((x) => !own.has(x.teamId));
    const teams = entry.teams.filter((x) => !x.isGroup);
    const blocked = entry.hasAccount ? foreign.length > 0 : teams.length > 0 && !teams.some((x) => own.has(x.teamId));
    if (blocked) out.set(p.id, accessText(p.firstName, foreign));
  }
  return out;
}

/** Throws 403 when the actor may not create a personal link for this person or remove their access. */
export async function assertManagesAccess(db: D1Database, actor: Actor, person: { id: number; firstName: string }): Promise<void> {
  const hint = (await accessNotManaged(db, actor, [person])).get(person.id);
  if (hint) throw forbidden(hint, "admin_creates_link");
}

/**
 * Persons whose leaving the club and parent links the actor does not look after, with the hint. Groups do not count:
 * they have no say in who belongs to the club; nor do teams the player coaches. Empty for admins.
 */
export async function personNotManaged(db: D1Database, actor: Actor, persons: { id: number; firstName: string }[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (actor.isAdmin) return out;
  const own = new Set(actor.coachTeamIds);
  const responsible = await responsibleTeams(db, persons.map((p) => p.id));
  for (const p of persons) {
    const foreign = (responsible.get(p.id)?.teams ?? []).filter((x) => !x.isGroup && !x.aside && !own.has(x.teamId));
    if (!foreign.length) continue;
    const firstName = p.firstName;
    const main = foreign.find((x) => x.isMain)?.name;
    const names = foreign.map((x) => x.name).join(", ");
    out.set(
      p.id,
      main
        ? t`${firstName}'s main team is ${main}. Its coaches or an admin look after the parents and leaving the club.`
        : t`${firstName} is also part of ${names}. An admin looks after the parents and leaving the club, because other coaches are responsible for ${firstName} too.`,
    );
  }
  return out;
}

/** Throws 403 when other coaches are responsible for this person: leaving the club, parent links. */
export async function assertManagesPerson(db: D1Database, actor: Actor, person: { id: number; firstName: string }): Promise<void> {
  const hint = (await personNotManaged(db, actor, [person])).get(person.id);
  if (hint) throw forbidden(hint, "main_team");
}

/** For this long after being linked, a parent does not replace the access of a child several teams are responsible for. */
export const NEW_PARENT_DAYS = 30;

/**
 * Parents replace their child's access themselves. A parent linked only recently does not when the child is in several
 * teams or groups: a coach of one of them could otherwise link themselves with a parent link and so get around the rule
 * above. A first access, and children in one team, are not affected.
 */
export async function assertNotNewParent(db: D1Database, actor: Actor, child: { id: number; firstName: string }, now = Date.now()): Promise<void> {
  const teams = await all<{ name: string }>(
    db,
    `SELECT DISTINCT te.name FROM team_memberships tm JOIN teams te ON te.id = tm.team_id
      WHERE tm.person_id = ?1 AND EXISTS (SELECT 1 FROM accounts a WHERE a.person_id = ?1)
        AND EXISTS (SELECT 1 FROM guardianships g WHERE g.guardian_id = ?2 AND g.child_id = ?1 AND g.created_at > ?3)
      ORDER BY te.name`,
    child.id,
    actor.personId,
    utcIso(now - NEW_PARENT_DAYS * 86_400_000),
  );
  if (teams.length > 1) throw forbidden(adminCreatesLinkText(child.firstName, teams.map((x) => x.name)), "admin_creates_link");
}
