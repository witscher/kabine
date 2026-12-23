// Attendance after an event: coaches record per participant "present", "delayed" (there, but late), "excused" or "unexcused". Without an
// entry the response decides (defaultMark); an entry equal to that default is not stored. The player's own
// yes/no stays as it was, the coach's entry wins.
import type { ParticipationStatus } from "./types";

export const ATTENDANCE_MARKS = ["present", "delayed", "excused", "unexcused"] as const;
export type AttendanceMark = (typeof ATTENDANCE_MARKS)[number];

/** Late is there too: everything that counts who came asks this. In the database it is "present" with `delayed` = 1. */
export const wasThere = (mark: AttendanceMark | null): boolean => mark === "present" || mark === "delayed";

/**
 * Without an entry: accepted counts as present; declined, away long-term and inactive as excused. No answer
 * stays open (null) until the coach records it; for optional participants it means not there (excused).
 */
export function defaultMark(status: ParticipationStatus, optional: boolean): AttendanceMark | null {
  if (status === "yes") return "present";
  if (status === "open") return optional ? "excused" : null;
  return "excused";
}

/** "Unexcused" only for someone who did not decline, never for an optional participant. */
export function unexcusedAllowed(status: ParticipationStatus, optional: boolean): boolean {
  return !optional && (status === "yes" || status === "open");
}

/**
 * Special events with "response required": this many days before the last day to answer (without one: the start)
 * whoever has not answered is reminded, and once more. The marks are the columns of the other two reminders (game_reminder_sent_at, reminder_sent_at).
 */
export const RESPONSE_REMINDER_DAYS = { first: 7, last: 2 };

/**
 * The last day to answer moves along with the event, by as many days. It stays between today and the event, so an event
 * moved forward still leaves a day to answer.
 */
export function movedRespondBy(respondBy: string, from: string, to: string, today: string): string {
  const day = (s: string) => Date.parse(`${s.slice(0, 10)}T00:00:00Z`);
  const moved = day(respondBy) + day(to) - day(from);
  if (!Number.isFinite(moved) || day(from) === day(to)) return respondBy;
  const date = new Date(moved).toISOString().slice(0, 10);
  const last = to.slice(0, 10);
  return date < today ? (today < last ? today : last) : date;
}
