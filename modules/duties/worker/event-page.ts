// The duties' part of the event page (hook eventDetail): the info for helpers, and from the start on who had which duty.
import type { Actor } from "../../../worker/auth/actor";
import { dutyManagers, helperTeams, loadDutyTypes, loadSkills, mayManageDuties } from "../../../worker/domain/duties";
import { type EventContext, eventPeople, type EventRow, isPast } from "../../../worker/domain/events";
import { first } from "../../../worker/lib/db";
import { blockView, loadBlocksAndEntries, visibleBlock } from "./routes";

export interface DutyEventDetail {
  /** Info for helpers (games and special events), only for whoever sees the helper plan of the event */
  helperNotes: string | null;
  /**
   * From the start on: every duty with the names, read-only and for good (the Helpers tab lists upcoming events only).
   * canManage: coaches of the team, admins and organisers add helpers afterwards.
   */
  past: { blocks: ReturnType<typeof blockView>[]; canManage: boolean } | null;
}

/**
 * Visible as in the helper plan: club events for everyone, otherwise whoever has the helper plan of one of the event's
 * teams, the managers, and whoever (or whose child) has an entry. Nothing to show: null (no section).
 */
export async function dutyEventDetail(db: D1Database, actor: Actor, event: EventRow, ctx: EventContext, now: number): Promise<DutyEventDetail | null> {
  if (event.kind === "training" || event.cancelled_at) return null;
  // e.* of the core's event row: the duty columns come along without a read
  const row = event as EventRow & { duty_hidden?: number; helper_notes?: string | null };
  const notes = row.helper_notes ?? null;
  const past = isPast(event, now);
  if (!past && !notes) return null;
  const teamIds = ctx.eventTeams.get(event.id) ?? [];
  const club = event.club_wide === 1;
  if (!teamIds.length && !club) return null;
  const [{ blocks, entries }, types, managers] = await Promise.all([loadBlocksAndEntries(db, [event.id], eventPeople(event, ctx)), loadDutyTypes(db, [event.id]), dutyManagers(db, [event.id])]);
  const canManage = mayManageDuties(actor, teamIds, managers.get(event.id));
  const childIds = new Set(actor.children.map((ch) => ch.id));
  const own = entries.some((x) => x.person_id === actor.personId || (x.child_id != null && childIds.has(x.child_id)));
  const visible =
    canManage ||
    own ||
    (row.duty_hidden !== 1 && (club || (await helperTeams(db, actor, types)).some((ht) => !ht.organizedOnly && teamIds.includes(ht.teamId))));
  if (!visible) return null;
  if (!past) return { helperNotes: notes, past: null };
  const skills = await loadSkills(db, actor);
  const shown = blocks
    .filter((b) => b.slots > 0 && types.has(b.duty_type_id))
    .filter((b) => visibleBlock(types.get(b.duty_type_id)!, b, entries, actor, skills, canManage))
    .map((b) => blockView(b, types.get(b.duty_type_id)!, entries, actor, { team: null, skills, past: true }));
  // Adding afterwards at games only for teams with a helper plan (or where duties were set up anyway)
  const addLater =
    canManage &&
    (event.kind === "special" ||
      blocks.length > 0 ||
      !!(await first(db, "SELECT 1 AS ok FROM teams WHERE id IN (SELECT value FROM json_each(?)) AND helper_plan = 1", JSON.stringify(teamIds))));
  if (!shown.length && !addLater && !notes) return null;
  return { helperNotes: notes, past: shown.length || addLater ? { blocks: shown, canManage: addLater } : null };
}
