// Group links (a team's player and parent link, shared/invites.ts) once the team is set up: a join through them waits
// for a coach of the team. The person can sign in, but until then sees nothing of any team (worker/app.ts), gets no
// pushes or helper plan mails, and a parent is not linked to the child yet (docs/dev/security.md, trust model).
import { t } from "@lingui/core/macro";
import { type GroupLinkCounts, type GroupLinkKind, teamSetUp } from "../../shared/invites";
import { shortName } from "../../shared/names";
import { all, first, list, stmt } from "../lib/db";
import { ApiError, badRequest, conflict } from "../lib/http";
import { utcIso } from "../lib/time";
import { revalidateChatAccess } from "./chat";
import { loadClub } from "./club";
import { assertGuardianCapacity } from "./invites";
import { audit } from "./audit";
import { notifyCoaches } from "./notify";
import { currentLocale } from "../i18n";

/** Undecided requests are declined after this many days by the hourly job: an access must not wait forever. */
export const JOIN_REQUEST_DAYS = 30;

/** SQL: the person's access came into being through a group link and waits for a coach (person: an SQL expression). */
export const waitingSql = (person: string) => `EXISTS (SELECT 1 FROM join_requests jr_w WHERE jr_w.person_id = ${person} AND jr_w.new_access = 1)`;

/**
 * SQL: a person a group link never offers or links (person: an SQL expression). Admins and people with a coach or
 * staff role in any team need a personal link: a shared link would hand their rights to whoever picks the name.
 */
export const privilegedSql = (person: string) =>
  `(EXISTS (SELECT 1 FROM persons pv WHERE pv.id = ${person} AND pv.is_admin = 1)
    OR EXISTS (SELECT 1 FROM team_memberships pv_m WHERE pv_m.person_id = ${person} AND pv_m.role IN ('coach', 'staff')))`;

/** Group links of this club are switched on (Administration → People). Off, they cannot be created and stop working. */
export async function groupLinksOn(db: D1Database): Promise<boolean> {
  return (await loadClub(db)).groupLinks;
}

export const GROUP_LINKS_OFF = () => t`This link is no longer valid. Please ask your coach for a personal link.`;

/** Players of the team and how many of them have an access, or a parent with one (shared/invites.ts). */
export async function groupLinkCounts(db: D1Database, teamId: number): Promise<GroupLinkCounts> {
  const row = await first<{ players: number; player: number | null; parent: number | null }>(
    db,
    `SELECT count(*) AS players,
            sum(EXISTS (SELECT 1 FROM accounts a WHERE a.person_id = p.id AND a.disabled_at IS NULL) AND NOT ${waitingSql("p.id")}) AS player,
            sum(EXISTS (SELECT 1 FROM guardianships g JOIN persons gp ON gp.id = g.guardian_id AND gp.is_former = 0
                          JOIN accounts a ON a.person_id = g.guardian_id AND a.disabled_at IS NULL
                         WHERE g.child_id = p.id AND NOT ${waitingSql("g.guardian_id")})) AS parent
       FROM team_memberships tm JOIN persons p ON p.id = tm.person_id
      WHERE tm.team_id = ? AND tm.role = 'player' AND p.is_former = 0 AND p.is_active = 1`,
    teamId,
  );
  return { players: row?.players ?? 0, player: row?.player ?? 0, parent: row?.parent ?? 0 };
}

/** Does a join through this group link wait for a coach? */
export async function needsApproval(db: D1Database, teamId: number, kind: GroupLinkKind): Promise<boolean> {
  const counts = await groupLinkCounts(db, teamId);
  return teamSetUp(kind, counts[kind], counts.players);
}

const teamUrl = (teamId: number) => `/team/${teamId}?tab=einladungen`;

/**
 * Tells the team's coaches about a join through a group link: in the start phase what happened, once the team is set
 * up that someone waits for their approval. Short names, like on the link itself.
 */
export async function notifyGroupJoin(
  env: Env,
  input: { teamId: number; personId: number; childIds: number[]; waiting: boolean },
): Promise<void> {
  const people = await all<{ id: number; first_name: string; last_name: string | null }>(
    env.DB,
    "SELECT id, first_name, last_name FROM persons WHERE id IN (SELECT value FROM json_each(?))",
    list([input.personId, ...input.childIds]),
  );
  const team = await first<{ name: string }>(env.DB, "SELECT name FROM teams WHERE id = ?", input.teamId);
  const self = people.find((p) => p.id === input.personId);
  if (!self || !team) return;
  const name = shortName(self.first_name, self.last_name);
  const children = people.filter((p) => input.childIds.includes(p.id)).map((p) => p.first_name);
  const teamName = team.name;
  try {
    await notifyCoaches(env, [input.teamId], () => {
      const kids = new Intl.ListFormat(currentLocale(), { type: "conjunction" }).format(children);
      let body: string;
      if (!children.length) body = input.waiting ? t`Waiting for your approval: ${name} (player) via the team link` : t`New via the team link: ${name} (player)`;
      else body = input.waiting ? t`Waiting for your approval: ${name} as parent of ${kids}` : t`${name} linked as parent of ${kids}`;
      return { title: teamName, body, url: teamUrl(input.teamId), tag: `join-${input.teamId}` };
    });
  } catch (err) {
    console.warn("Join notice not sent", err instanceof Error ? err.message : err);
  }
}

/** A player's access through the player link waits for a coach. */
export function playerRequestStmt(db: D1Database, teamId: number, personId: number): D1PreparedStatement {
  return stmt(db, "INSERT OR IGNORE INTO join_requests (team_id, person_id, child_id, new_access, created_at) VALUES (?, ?, NULL, 1, ?)", teamId, personId, utcIso());
}

/** A parent's link to children through the parent link waits for a coach; newAccess: the parent's access is new too. */
export function parentRequestStmts(db: D1Database, teamId: number, personId: number, childIds: number[], newAccess: boolean): D1PreparedStatement[] {
  return childIds.map((childId) =>
    stmt(
      db,
      "INSERT OR IGNORE INTO join_requests (team_id, person_id, child_id, new_access, created_at) VALUES (?, ?, ?, ?, ?)",
      teamId,
      personId,
      childId,
      newAccess ? 1 : 0,
      utcIso(),
    ),
  );
}

export interface JoinRequestView {
  person: { id: number; firstName: string; lastName: string | null };
  kind: "player" | "parent";
  /** Parent link: the children asked for (first and last name, the coach knows them) */
  children: { id: number; firstName: string; lastName: string | null }[];
  createdAt: string;
}

/** Waiting joins of a team, for its coaches (invitations tab). */
export async function teamJoinRequests(db: D1Database, teamId: number): Promise<JoinRequestView[]> {
  const rows = await all<{
    person_id: number;
    first_name: string;
    last_name: string | null;
    child_id: number | null;
    child_first: string | null;
    child_last: string | null;
    created_at: string;
  }>(
    db,
    `SELECT jr.person_id, p.first_name, p.last_name, jr.child_id, c.first_name AS child_first, c.last_name AS child_last, jr.created_at
       FROM join_requests jr JOIN persons p ON p.id = jr.person_id LEFT JOIN persons c ON c.id = jr.child_id
      WHERE jr.team_id = ?
      ORDER BY jr.created_at, jr.id`,
    teamId,
  );
  const byPerson = new Map<number, JoinRequestView>();
  for (const r of rows) {
    const view = byPerson.get(r.person_id) ?? {
      person: { id: r.person_id, firstName: r.first_name, lastName: r.last_name },
      kind: r.child_id == null ? ("player" as const) : ("parent" as const),
      children: [],
      createdAt: r.created_at,
    };
    if (r.child_id != null) view.children.push({ id: r.child_id, firstName: r.child_first ?? "", lastName: r.child_last });
    byPerson.set(r.person_id, view);
  }
  return [...byPerson.values()];
}

async function requestsOf(db: D1Database, teamId: number, personId: number) {
  const rows = await all<{ child_id: number | null; new_access: number }>(
    db,
    "SELECT child_id, new_access FROM join_requests WHERE team_id = ? AND person_id = ?",
    teamId,
    personId,
  );
  if (!rows.length) throw new ApiError(404, "request_gone", t`This request has already been decided.`);
  return rows;
}

/**
 * A coach approves: the access counts from now on, a parent is linked to the children asked for (those still in the
 * team, as long as fewer than two parents are linked).
 */
export async function approveJoin(env: Env, teamId: number, personId: number): Promise<void> {
  const db = env.DB;
  const rows = await requestsOf(db, teamId, personId);
  const asked = rows.flatMap((r) => (r.child_id == null ? [] : [r.child_id]));
  let childIds: number[] = [];
  if (asked.length) {
    childIds = (
      await all<{ person_id: number }>(
        db,
        `SELECT tm.person_id FROM team_memberships tm JOIN persons p ON p.id = tm.person_id
          WHERE tm.team_id = ? AND tm.role = 'player' AND p.is_former = 0 AND tm.person_id IN (SELECT value FROM json_each(?))`,
        teamId,
        list(asked),
      )
    ).map((r) => r.person_id);
    if (!childIds.length) throw conflict(t`The children asked for no longer belong to this team. Please decline the request.`, "child_gone");
    if (childIds.includes(personId)) throw badRequest(t`Invalid selection.`);
    await assertGuardianCapacity(db, childIds, personId);
  }
  await db.batch([
    ...childIds.map((childId) => stmt(db, "INSERT OR IGNORE INTO guardianships (guardian_id, child_id) VALUES (?, ?)", personId, childId)),
    stmt(db, "DELETE FROM join_requests WHERE team_id = ? AND person_id = ?", teamId, personId),
    // A coach vouched for the access: it no longer waits, also where it asked in another team
    ...(rows.some((r) => r.new_access === 1) ? [stmt(db, "UPDATE join_requests SET new_access = 0 WHERE person_id = ?", personId)] : []),
  ]);
  // New guardianships open the children's chats; a player's open sockets (there are none while waiting) check anew
  await revalidateChatAccess(env, { personIds: [personId] });
}

/**
 * Declines a waiting join, or ends an old one: the parent is not linked; an access that came into being through the
 * join is removed (a player's account, a new parent with no other role in the club as a whole). The person of a
 * player stays in the roster.
 */
export async function declineJoin(db: D1Database, teamId: number, personId: number): Promise<void> {
  const rows = await requestsOf(db, teamId, personId);
  const statements = [stmt(db, "DELETE FROM join_requests WHERE team_id = ? AND person_id = ?", teamId, personId)];
  if (rows.some((r) => r.new_access === 1)) {
    // Not while the access still waits in another team: that team's coaches decide there
    const elsewhere = `NOT EXISTS (SELECT 1 FROM join_requests WHERE person_id = ?1 AND new_access = 1)`;
    if (rows.some((r) => r.child_id == null)) {
      // Not the access of someone who became a coach or admin meanwhile
      const staff = `EXISTS (SELECT 1 FROM persons WHERE id = ?1 AND is_admin = 1) OR EXISTS (SELECT 1 FROM team_memberships WHERE person_id = ?1 AND role = 'coach')`;
      statements.push(stmt(db, `DELETE FROM accounts WHERE person_id = ?1 AND ${elsewhere} AND NOT (${staff})`, personId));
    } else {
      statements.push(
        stmt(
          db,
          `DELETE FROM persons WHERE id = ?1 AND is_admin = 0 AND ${elsewhere}
             AND NOT EXISTS (SELECT 1 FROM guardianships WHERE guardian_id = ?1 OR child_id = ?1)
             AND NOT EXISTS (SELECT 1 FROM team_memberships WHERE person_id = ?1)`,
          personId,
        ),
        // Still there (another role meanwhile): the access stays, but no longer waits
        stmt(db, `UPDATE join_requests SET new_access = 0 WHERE person_id = ?1 AND ${elsewhere}`, personId),
      );
    }
  }
  await db.batch(statements);
}

/** Nightly: declines requests nobody decided within JOIN_REQUEST_DAYS, with an entry in the protocol. */
export async function expireJoinRequests(db: D1Database, now = Date.now()): Promise<number> {
  const old = await all<{ team_id: number; person_id: number; parent: number }>(
    db,
    "SELECT team_id, person_id, max(child_id IS NOT NULL) AS parent FROM join_requests WHERE created_at < ? GROUP BY team_id, person_id LIMIT 50",
    utcIso(now - JOIN_REQUEST_DAYS * 86_400_000),
  );
  for (const r of old) {
    await audit(db, null, "join_declined", { personId: r.person_id, teamId: r.team_id, detail: { expired: true, ...(r.parent ? { parent: true } : {}) } });
    await declineJoin(db, r.team_id, r.person_id);
  }
  return old.length;
}

/** A personal link the coach sent for a person stands for the coach's approval of that person's own access. */
export function personalLinkApproves(db: D1Database, personId: number): D1PreparedStatement[] {
  return [
    stmt(db, "DELETE FROM join_requests WHERE person_id = ? AND child_id IS NULL", personId),
    // A parent's links to children still wait for the coach; the access itself no longer does
    stmt(db, "UPDATE join_requests SET new_access = 0 WHERE person_id = ?", personId),
  ];
}
