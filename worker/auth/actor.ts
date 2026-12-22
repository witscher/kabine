import { t } from "@lingui/core/macro";
import type { ChildLimits, ChildPermission, ChildPermissions, PersonRef, Role } from "../../shared/types";
import { CHILD_LIMITED, LIMITED_TEAMS_SQL, type LimitRow, toLimits } from "../domain/child-limits";
import { CACHE_VERSIONS_SQL, type CacheVersions, fromCache, toVersions } from "../lib/cache";
import { all } from "../lib/db";
import { forbidden } from "../lib/http";
import { utcIso } from "../lib/time";
import type { SessionRow } from "./session";

export interface Membership {
  teamId: number;
  role: Role;
  helperTrainings: boolean;
  /** Parents are involved in this team (admin setting). */
  parentsEnabled: boolean;
}

/** Who acts in this request, and what may they do? */
export interface Actor {
  session: SessionRow;
  accountId: number;
  personId: number;
  firstName: string;
  lastName: string | null;
  isAdmin: boolean;
  /** Linked children. The teams the parents are in charge for are in childMemberships. */
  children: PersonRef[];
  /** Birth years of oneself and the children (helper duties "adults only"); null when not known. */
  birthYear: number | null;
  childBirthYears: Map<number, number | null>;
  /** This person is a child with at least one linked parent. */
  hasGuardians: boolean;
  /** Permissions granted by the parents. They apply only in teams where parents are involved. */
  permissions: ChildPermissions;
  memberships: Membership[];
  /** Teams of the linked children. */
  childMemberships: Map<number, Membership[]>;
  /** Teams whose age class or team settings limit children (worker/domain/child-limits.ts); missing teams allow everything. */
  teamLimits: Map<number, ChildLimits>;
  coachTeamIds: number[];
  /**
   * Versions of the cache per Worker instance (worker/lib/cache.ts), read in the same batch as the actor: data of the
   * request from the cache needs no query of its own (`fromCache(actor.versions, …)`).
   */
  versions: CacheVersions;
  /** Admins only: view the app from another perspective (see worker/auth/view-as.ts). */
  viewAs?: ViewMode;
  /** Nothing may be changed in this view (another person). */
  readOnly?: boolean;
  /** Admin view "referee": approved for every duty taken from all teams (e.g. youth referee) without an approval. */
  refereeOverride?: boolean;
  /** Admin works as a coach or parent (accounts.coach_mode): admin rights are suspended, switch in the profile. */
  adminSuspended?: boolean;
  /** Language chosen on the account (null: app or club default). */
  locale?: string | null;
  /**
   * The access came into being through a group link of a set-up team and waits for a coach (worker/domain/join-requests.ts):
   * signed in, but only the waiting screen and the own profile (worker/app.ts, WAITING_ALLOWED).
   */
  waiting?: boolean;
}

export type ViewMode = "player" | "parent" | "trainer" | "referee";

export const ALL_PERMISSIONS: ChildPermissions = {
  may_accept: true,
  may_decline: true,
  may_read_chat: true,
  may_write_chat: true,
  may_answer_help: true,
};

export interface ActorRow {
  account_id: number;
  person_id: number;
  first_name: string;
  last_name: string | null;
  is_admin: number;
}

interface PermRow {
  guardians: number;
  birth_year: number | null;
  may_accept: number | null;
  may_decline: number | null;
  may_read_chat: number | null;
  may_write_chat: number | null;
  may_answer_help: number | null;
}

export async function loadActor(db: D1Database, session: SessionRow): Promise<Actor | null> {
  const row = await db
    .prepare(
      `SELECT a.id AS account_id, p.id AS person_id, p.first_name, p.last_name, p.is_admin, a.locale,
              -- coach mode only while the person coaches somewhere or is a parent: otherwise the switch back is missing
              a.coach_mode AND (EXISTS (SELECT 1 FROM team_memberships tm WHERE tm.person_id = p.id AND tm.role = 'coach')
                OR EXISTS (SELECT 1 FROM guardianships g WHERE g.guardian_id = p.id)) AS coach_mode,
              p.is_admin = 0 AND EXISTS (SELECT 1 FROM join_requests jr WHERE jr.person_id = p.id AND jr.new_access = 1) AS waiting
         FROM accounts a JOIN persons p ON p.id = a.person_id
        WHERE a.id = ? AND a.disabled_at IS NULL AND p.is_former = 0`,
    )
    .bind(session.account_id)
    .first<ActorRow & { coach_mode: number; locale: string | null; waiting: number }>();
  if (!row) return null;
  // Waiting for a coach: nothing of any team, not even the roles the person already has in the roster
  if (row.waiting === 1) {
    const actor = await buildActor(db, session, row);
    return { ...actor, children: [], memberships: [], childMemberships: new Map(), coachTeamIds: [], locale: row.locale, waiting: true };
  }
  // Admin in coach mode: rights like a coach or parent, on the server too
  if (row.is_admin === 1 && row.coach_mode === 1) return { ...(await buildActor(db, session, { ...row, is_admin: 0 })), adminSuspended: true, locale: row.locale };
  return { ...(await buildActor(db, session, row)), locale: row.locale };
}

/** Actor for a person; the admin views use this with another person. */
export async function buildActor(db: D1Database, session: SessionRow, row: ActorRow): Promise<Actor> {
  const [children, perms, memberships, versionRows] = await db.batch([
    db
      .prepare(
        `SELECT p.id, p.first_name, p.last_name, p.birth_year FROM guardianships g JOIN persons p ON p.id = g.child_id
          WHERE g.guardian_id = ? AND p.is_former = 0 ORDER BY p.first_name, p.id`,
      )
      .bind(row.person_id),
    db
      .prepare(
        `SELECT (SELECT count(*) FROM guardianships WHERE child_id = ?1) AS guardians, (SELECT birth_year FROM persons WHERE id = ?1) AS birth_year,
                cp.may_accept, cp.may_decline, cp.may_read_chat, cp.may_write_chat, cp.may_answer_help
           FROM (SELECT 1) LEFT JOIN child_permissions cp ON cp.child_id = ?1`,
      )
      .bind(row.person_id),
    db
      .prepare(
        `SELECT tm.person_id, tm.team_id, tm.role, tm.helper_trainings, t.parents_enabled
           FROM team_memberships tm JOIN teams t ON t.id = tm.team_id
          WHERE tm.person_id = ?1
             OR tm.person_id IN (SELECT g.child_id FROM guardianships g JOIN persons p ON p.id = g.child_id
                                  WHERE g.guardian_id = ?1 AND p.is_former = 0)`,
      )
      .bind(row.person_id),
    // The limits of age groups rarely change: from the cache (worker/lib/cache.ts), the versions come in the same batch
    db.prepare(CACHE_VERSIONS_SQL),
  ]);
  const versions = toVersions(versionRows!.results as { name: string; version: number }[]);
  const limits = await fromCache(versions, "ref", "team-limits", () => all<LimitRow & { team_id: number }>(db, LIMITED_TEAMS_SQL));

  const p = (perms!.results[0] as PermRow | undefined) ?? null;
  const hasGuardians = (p?.guardians ?? 0) > 0;
  const permissions: ChildPermissions = hasGuardians
    ? {
        may_accept: (p?.may_accept ?? 1) === 1,
        may_decline: (p?.may_decline ?? 1) === 1,
        may_read_chat: (p?.may_read_chat ?? 1) === 1,
        may_write_chat: (p?.may_write_chat ?? 1) === 1,
        may_answer_help: (p?.may_answer_help ?? 1) === 1,
      }
    : { ...ALL_PERMISSIONS };

  const ms: Membership[] = [];
  const childMemberships = new Map<number, Membership[]>();
  for (const m of memberships!.results as { person_id: number; team_id: number; role: Role; helper_trainings: number; parents_enabled: number }[]) {
    const membership = { teamId: m.team_id, role: m.role, helperTrainings: m.helper_trainings === 1, parentsEnabled: m.parents_enabled === 1 };
    if (m.person_id === row.person_id) ms.push(membership);
    else childMemberships.set(m.person_id, [...(childMemberships.get(m.person_id) ?? []), membership]);
  }

  const childRows = children!.results as { id: number; first_name: string; last_name: string | null; birth_year: number | null }[];
  return {
    session,
    accountId: row.account_id,
    personId: row.person_id,
    firstName: row.first_name,
    lastName: row.last_name,
    isAdmin: row.is_admin === 1,
    children: childRows.map((c) => ({
      id: c.id,
      firstName: c.first_name,
      lastName: c.last_name,
    })),
    birthYear: p?.birth_year ?? null,
    childBirthYears: new Map(childRows.map((c) => [c.id, c.birth_year])),
    hasGuardians,
    permissions,
    memberships: ms,
    childMemberships,
    teamLimits: new Map(limits.map((r) => [r.team_id, toLimits(r)])),
    coachTeamIds: ms.filter((m) => m.role === "coach").map((m) => m.teamId),
    versions,
  };
}

/** Own person and all children. */
export function scopePersonIds(actor: Actor): number[] {
  return [actor.personId, ...actor.children.map((c) => c.id)];
}

/** Teams of the own person or of a linked child. */
export function membershipsOf(actor: Actor, personId: number): Membership[] {
  return personId === actor.personId ? actor.memberships : (actor.childMemberships.get(personId) ?? []);
}

/**
 * Are parents in charge for this person? For an event, the event's teams in
 * which the person is a member count. If the person is not a member there
 * (stand-in) or there is no team context, all their teams count: one team
 * with parents is enough.
 */
export function parentsInCharge(actor: Actor, personId: number, teamIds?: readonly number[]): boolean {
  const own = membershipsOf(actor, personId);
  const relevant = teamIds ? own.filter((m) => teamIds.includes(m.teamId)) : [];
  return (relevant.length ? relevant : own).some((m) => m.parentsEnabled);
}

/**
 * The same rule as an SQL expression. person is an expression for the person ID,
 * teamSet a subquery with the teams of the context (empty: all teams of the
 * person count).
 */
export function parentsInChargeSql(person: string, teamSet: string): string {
  return `(CASE
    WHEN EXISTS (SELECT 1 FROM team_memberships pic_m WHERE pic_m.person_id = ${person} AND pic_m.team_id IN (${teamSet}))
    THEN EXISTS (SELECT 1 FROM team_memberships pic_m JOIN teams pic_t ON pic_t.id = pic_m.team_id
                  WHERE pic_m.person_id = ${person} AND pic_m.team_id IN (${teamSet}) AND pic_t.parents_enabled = 1)
    ELSE EXISTS (SELECT 1 FROM team_memberships pic_m JOIN teams pic_t ON pic_t.id = pic_m.team_id
                  WHERE pic_m.person_id = ${person} AND pic_t.parents_enabled = 1)
  END)`;
}

/** Does the account act for this person (themselves or as a parent in charge)? */
export function actsFor(actor: Actor, personId: number, teamIds?: readonly number[]): boolean {
  if (personId === actor.personId) return true;
  return actor.children.some((c) => c.id === personId) && parentsInCharge(actor, personId, teamIds);
}

export function isCoachOf(actor: Actor, teamId: number): boolean {
  return actor.isAdmin || actor.coachTeamIds.includes(teamId);
}

/** Staff (physio, manager) of one of these teams: sees everything of the team, takes no part. */
export function isStaffOfAny(actor: Actor, teamIds: readonly number[]): boolean {
  return actor.memberships.some((m) => m.role === "staff" && teamIds.includes(m.teamId));
}

export function isCoachOfAny(actor: Actor, teamIds: readonly number[]): boolean {
  return actor.isAdmin || teamIds.some((t) => actor.coachTeamIds.includes(t));
}

export function requireCoach(actor: Actor, teamId: number): void {
  if (!isCoachOf(actor, teamId)) throw forbidden(t`Only coaches of this team may do this.`);
}

export function requireAdmin(actor: Actor): void {
  if (!actor.isAdmin) throw forbidden(t`Only admins may do this.`);
}

export const PARENTS_HANDLE_IT = () => t`Your parents take care of this.`;

export const PARENTS_NOT_INVOLVED = () => t`Parents are not involved in this team.`;

/**
 * Do the limits of age class and team allow this when a player acts for themselves? The context teams the
 * person plays in count; if they play in none (stand-in), the context teams themselves. One that allows is
 * enough. Coaches of these teams and admins are not limited.
 */
export function childLimitAllows(actor: Actor, kind: "respond" | "help", teamIds?: readonly number[]): boolean {
  if (!actor.teamLimits.size || actor.isAdmin) return true;
  // An event of the whole club has no teams: the teams the person plays in count (as parentsInCharge does)
  if (!teamIds?.length) teamIds = actor.memberships.filter((m) => m.role === "player" || m.role === "helper").map((m) => m.teamId);
  if (!teamIds.length) return true;
  if (teamIds.some((t) => actor.coachTeamIds.includes(t))) return true;
  const own = actor.memberships.filter((m) => m.role !== "coach" && teamIds.includes(m.teamId)).map((m) => m.teamId);
  return (own.length ? own : teamIds).some((t) => actor.teamLimits.get(t)?.[kind] ?? true);
}

const limitKind = (permission?: ChildPermission): "respond" | "help" | null =>
  permission === "may_accept" || permission === "may_decline" ? "respond" : permission === "may_answer_help" ? "help" : null;

/** Do the parents' permissions currently apply to the own person? */
function restrictedBy(actor: Actor, permission: ChildPermission | undefined, teamIds?: readonly number[]): boolean {
  return !!permission && actor.hasGuardians && !actor.permissions[permission] && parentsInCharge(actor, actor.personId, teamIds);
}

/**
 * May the account act for this person? Parents only in teams where parents
 * are involved. When a child acts for themselves, the limits of age class and
 * team and the parents' permissions apply there as well.
 */
export function mayActFor(actor: Actor, personId: number, permission?: ChildPermission, teamIds?: readonly number[]): boolean {
  if (!actsFor(actor, personId, teamIds)) return false;
  if (personId !== actor.personId) return true;
  const kind = limitKind(permission);
  if (kind && !childLimitAllows(actor, kind, teamIds)) return false;
  return !restrictedBy(actor, permission, teamIds);
}

export function requireActFor(actor: Actor, personId: number, permission?: ChildPermission, teamIds?: readonly number[]): void {
  if (personId !== actor.personId && actor.children.some((c) => c.id === personId) && !parentsInCharge(actor, personId, teamIds)) {
    throw forbidden(PARENTS_NOT_INVOLVED());
  }
  if (!actsFor(actor, personId, teamIds)) throw forbidden(t`You can only act for yourself or your children.`);
  const kind = limitKind(permission);
  if (personId === actor.personId && kind && !childLimitAllows(actor, kind, teamIds)) throw forbidden(CHILD_LIMITED(), "child_limited");
  if (personId === actor.personId && restrictedBy(actor, permission, teamIds)) throw forbidden(PARENTS_HANDLE_IT());
}

export function nowIso(): string {
  return utcIso();
}
