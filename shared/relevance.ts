// Which events someone sees in the event overview (and in the personal calendar).
import type { EventSummary } from "./types";

/**
 * An event of one's own (or a child's) for the big card on the start page: optional trainings only once accepted,
 * special events that ask for a response also while the answer is missing.
 */
export function isOwnEvent(e: Pick<EventSummary, "mine" | "cancelled" | "optionalAttendance" | "familyAttendance">): boolean {
  const asked = e.optionalAttendance || e.familyAttendance;
  return !e.cancelled && e.mine.some((m) => (m.participant && (!m.optional || m.status === "yes" || (asked && m.status === "open"))) || m.helpRequest?.status === "open");
}

export function isRelevantEvent(
  e: Pick<EventSummary, "kind" | "mine" | "canManage" | "myDuties"> & { organizing?: boolean; staff?: boolean; noAttendance?: boolean },
): boolean {
  // Games of one's own team even without nomination: to watch and cheer
  if (e.kind === "game" && e.mine.length > 0) return true;
  // Special event without attendance: nobody takes part, the members of its teams still see it
  if (e.kind === "special" && e.noAttendance && e.mine.length > 0) return true;
  // Also games of other teams where one (or the child) has a duty, e.g. youth referee
  return e.mine.some((m) => m.participant || m.helpRequest) || e.canManage || e.myDuties.length > 0 || !!e.organizing || !!e.staff;
}
