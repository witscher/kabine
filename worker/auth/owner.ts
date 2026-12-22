import { t } from "@lingui/core/macro";
// Protected owner: even a compromised admin account cannot take away the access of the person
// who set up the installation (admin rights, account, person, leaving, personal link). What the
// owner does to themselves stays allowed. The owner is recorded at setup; only the owner can hand
// the role to another admin (PUT /api/admin/club/owner).
import { loadClub } from "../domain/club";
import { first } from "../lib/db";
import { ApiError } from "../lib/http";
import { type Actor, requireAdmin } from "./actor";

const message = () => t`This access is protected and can only be changed by its owner.`;

/** IDs among personIds that belong to the owner. */
export async function protectedAmong(db: D1Database, personIds: number[]): Promise<number[]> {
  if (!personIds.length) return [];
  const { ownerPersonId } = await loadClub(db);
  return ownerPersonId !== null && personIds.includes(ownerPersonId) ? [ownerPersonId] : [];
}

export async function isProtectedPerson(db: D1Database, personId: number): Promise<boolean> {
  return (await protectedAmong(db, [personId])).length > 0;
}

/** Throws 403 when someone other than the owner tries to touch the owner's access. */
export async function assertNotProtected(db: D1Database, actor: Actor, personIds: number | number[]): Promise<void> {
  const ids = (Array.isArray(personIds) ? personIds : [personIds]).filter((id) => id !== actor.personId);
  if ((await protectedAmong(db, ids)).length) throw new ApiError(403, "owner_protected", message());
}

/**
 * Checked when a personal link is opened and used, because things may have changed since it was created: the owner's
 * works only if the owner created it; one for someone who is a coach or admin by now only if an admin created it (rule
 * 4); and a link for a first access does not replace an access that came into being another way. created_by is empty
 * for a link from the command line (scripts/admin-link.mjs).
 */
export async function assertInviteAllowed(db: D1Database, inviteId: number, personId: number): Promise<void> {
  const invite = await first<{ created_by: number | null; staff: number; by_admin: number; newer_access: number }>(
    db,
    `SELECT i.created_by,
            (SELECT is_admin = 1 OR EXISTS (SELECT 1 FROM team_memberships WHERE person_id = ?2 AND role = 'coach') FROM persons WHERE id = ?2) AS staff,
            EXISTS (SELECT 1 FROM persons cp WHERE cp.id = i.created_by AND cp.is_admin = 1 AND cp.is_former = 0) AS by_admin,
            EXISTS (SELECT 1 FROM accounts a WHERE a.person_id = ?2 AND a.created_at > i.created_at) AS newer_access
       FROM invites i WHERE i.id = ?1`,
    inviteId,
    personId,
  );
  if (await isProtectedPerson(db, personId)) {
    if (invite?.created_by !== personId) throw new ApiError(403, "owner_protected", message());
    return;
  }
  if (!invite || invite.created_by == null) return;
  if (invite.staff === 1 && invite.by_admin !== 1) throw new ApiError(403, "forbidden", t`Access of coaches and admins is managed by an admin.`);
  if (invite.newer_access === 1) throw new ApiError(410, "invite_expired", t`There is now an access for this person. Please ask for a new link.`);
}

/**
 * Access of coaches and admins (leaving, removing the account, personal link) is managed by admins only. Otherwise a
 * coach could remove a parent of their team who coaches another team, and with it that coaching role.
 */
export async function assertNotStaffUnlessAdmin(db: D1Database, actor: Actor, personId: number): Promise<void> {
  if (actor.isAdmin) return;
  const target = await first<{ staff: number }>(
    db,
    "SELECT is_admin = 1 OR EXISTS (SELECT 1 FROM team_memberships WHERE person_id = persons.id AND role = 'coach') AS staff FROM persons WHERE id = ?",
    personId,
  );
  if (target?.staff) throw new ApiError(403, "forbidden", t`Access of coaches and admins is managed by an admin.`);
}

/** Is the actor the owner? Before an owner is recorded (setup), every admin counts. */
export async function isOwner(db: D1Database, actor: Actor): Promise<boolean> {
  if (!actor.isAdmin) return false;
  const { ownerPersonId } = await loadClub(db);
  return ownerPersonId === null || ownerPersonId === actor.personId;
}

/**
 * Settings that decide where sign-in codes go (mail server, SMS provider) are changed by the owner only: another
 * admin could otherwise send the owner's code to a server of their own and sign in as the owner.
 */
export async function requireOwner(db: D1Database, actor: Actor): Promise<void> {
  requireAdmin(actor);
  if (!(await isOwner(db, actor))) throw new ApiError(403, "owner_only", t`Only the owner of the installation changes this.`);
}
