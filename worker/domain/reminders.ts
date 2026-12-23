// When the reminders before an event go out, and which go again after the event moved.
import { RESPONSE_REMINDER_DAYS } from "../../shared/attendance";
import { stmt } from "../lib/db";
import { localToInstant } from "../lib/time";
import { asksForResponse, deadlineInstant, type EventRow, type TeamInfo } from "./events";

/** Reminder to everyone without a response: this long before the decline deadline. */
export const REMIND_BEFORE_DEADLINE_MS = 24 * 3_600_000;
/** This many days before a game the nominees are reminded. */
export const GAME_REMINDER_DAYS = 3;

/**
 * For an event moved to its current start (`e` as read after the update): while the new start is ahead, an
 * attendance record of the old date goes, and a reminder sent before the reminder window of the new start opened
 * goes again in that window. One sent within that window (a small move) is not repeated.
 */
export function afterMoveStatements(db: D1Database, e: EventRow, teams: TeamInfo[], now = Date.now()): D1PreparedStatement[] {
  const start = localToInstant(e.starts_at);
  if (start <= now) return [];
  // "Excused" and "unexcused" of the old date do not count for the new one
  const out: D1PreparedStatement[] = [stmt(db, "DELETE FROM attendance_marks WHERE event_id = ?", e.id)];
  if (e.attendance_recorded_at) {
    out.push(
      stmt(db, "DELETE FROM attendance WHERE event_id = ?", e.id),
      stmt(db, "UPDATE events SET attendance_recorded_at = NULL WHERE id = ?", e.id),
    );
  }
  const asked = asksForResponse(e);
  const last = asked ? start - RESPONSE_REMINDER_DAYS.last * 86_400_000 : deadlineInstant(e, teams) - REMIND_BEFORE_DEADLINE_MS;
  const first = start - (asked ? RESPONSE_REMINDER_DAYS.first : GAME_REMINDER_DAYS) * 86_400_000;
  if (e.reminder_sent_at && Date.parse(e.reminder_sent_at) < last) {
    out.push(stmt(db, "UPDATE events SET reminder_sent_at = NULL WHERE id = ?", e.id));
  }
  if (e.game_reminder_sent_at && Date.parse(e.game_reminder_sent_at) < first) {
    out.push(stmt(db, "UPDATE events SET game_reminder_sent_at = NULL WHERE id = ?", e.id));
  }
  return out;
}
