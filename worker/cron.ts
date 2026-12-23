import { select, t } from "@lingui/core/macro";
import { appOrigin, enterClubContext, updateInProgress } from "./domain/club";
import { gameOpponent, MEETING_REMINDER_DAYS } from "./domain/coach-hints";
import { ensureInstanceSecrets } from "./lib/instance-secrets";
import { recordAttendance } from "./domain/attendance";
import { GAME_REMINDER_DAYS, REMIND_BEFORE_DEADLINE_MS } from "./domain/reminders";
import { RESPONSE_REMINDER_DAYS } from "../shared/attendance";
import { syncAutoSquads } from "./domain/auto-squad";
import { asksForResponse, deadlineInstant, type EventRow, EVENT_SELECT, eventTeams, eventTitle, loadEventContext, responseDue, waitsForResponse } from "./domain/events";
import { ensureGenerated } from "./domain/generate";
import { syncAutoGroups } from "./domain/groups";
import { areYouComing, ifYouCannot, notifyCoaches, notifyPersons, pleaseRespond, pushForm, sendOnce, shortDate, shortTime, whoNames } from "./domain/notify";
import { all, run } from "./lib/db";
import { recordServerError } from "./lib/server-errors";
import { maintenanceState } from "./lib/maintenance";
import { checkForUpdates } from "./domain/releases";
import { activeWorkerModules } from "./modules";
import { expireChats } from "./domain/chat";
import { expireJoinRequests } from "./domain/join-requests";
import { expiredMessages } from "./domain/messages";
import { addDays, addMinutesLocal, localToInstant, nowLocal, todayLocal, toLocal, utcIso } from "./lib/time";

/** Reasons for declines are deleted 60 days after the event. */
export const REASON_RETENTION_DAYS = 60;
export { GAME_REMINDER_DAYS } from "./domain/reminders";

/** Hourly run. What is due depends on the Berlin time. */
export async function handleScheduled(baseEnv: Env, scheduledTime: number): Promise<void> {
  // Links in e-mails and push messages need the app address; without ORIGIN the one the app was last opened at
  const env = { ...baseEnv, ORIGIN: await appOrigin(baseEnv) } as Env;
  await ensureInstanceSecrets(env);
  await enterClubContext(env.DB);
  // Maintenance: generate or send nothing; the next run afterwards catches up
  if (updateInProgress()) {
    console.log("Update in progress, cron run skipped");
    return;
  }
  if (await maintenanceState(env.KV)) {
    console.log("Maintenance mode active, cron run skipped");
    return;
  }
  const tasks: [string, () => Promise<unknown>][] = [
    ["Generate events", () => ensureGenerated(env.DB, scheduledTime)],
    ["Automatic squads", () => syncAutoSquads(env.DB, null, scheduledTime)],
    ["Reminders", () => sendDeadlineReminders(env, scheduledTime)],
    ["Response reminders", () => sendResponseReminders(env, scheduledTime)],
    ["Game reminders", () => sendGameReminders(env, scheduledTime)],
    ["Attendance", () => recordAttendance(env.DB, scheduledTime)],
    ["Meeting point", () => sendMeetingReminders(env, scheduledTime)],
    // Once a day: is there a newer Kabine release? (kabine.dev/releases.json, unless an admin switched it off)
    ["Update check", () => checkForUpdates(env, scheduledTime)],
  ];
  // Modules decide themselves what is due
  for (const m of activeWorkerModules()) if (m.cron) tasks.push([m.manifest.id, () => m.cron!(env, scheduledTime)]);
  const hour = Number(toLocal(scheduledTime).slice(11, 13));
  if (hour === 3) tasks.push(["Cleanup", () => cleanup(env.DB, scheduledTime)]);
  // Joins through a team link that no coach decided within 30 days are declined
  if (hour === 3) tasks.push(["Join requests", () => expireJoinRequests(env.DB, scheduledTime)]);
  if (hour === 3) tasks.push(["Chats", () => expireChats(env, scheduledTime)]);
  // Safety net: the youth referee group follows role and admins (otherwise synced on every change)
  if (hour === 3) tasks.push(["Groups", () => syncAutoGroups(env.DB)]);
  for (const [name, task] of tasks) {
    try {
      await task();
    } catch (err) {
      console.error(`Cron: ${name} failed`, err);
      await recordServerError(env, `Cron: ${name}`, err);
    }
  }
}

/** Reminder 24 hours before the decline deadline to everyone without a response. */
export async function sendDeadlineReminders(env: Env, now = Date.now()): Promise<number> {
  const nowL = nowLocal(now);
  const rows = await all<EventRow>(
    env.DB,
    `${EVENT_SELECT} WHERE e.cancelled_at IS NULL AND e.reminder_sent_at IS NULL AND e.starts_at > ? AND e.starts_at < ?
       AND (e.kind <> 'game' OR e.squad_published_at IS NOT NULL)`,
    nowL,
    addMinutesLocal(nowL, 9 * 24 * 60),
  );
  // Special events that ask for a response have their own, earlier reminders (sendResponseReminders)
  const events = rows.filter((e) => !asksForResponse(e));
  if (!events.length) return 0;
  const ctx = await loadEventContext(env.DB, events);
  let sent = 0;
  for (const e of events) {
    const deadline = deadlineInstant(e, eventTeams(e, ctx));
    if (deadline <= now || deadline - now > REMIND_BEFORE_DEADLINE_MS) continue;
    // Optional participants decide themselves and get no reminder
    const open = (ctx.participants.get(e.id) ?? []).filter(waitsForResponse).map((p) => p.person.id);
    const teams = eventTeams(e, ctx).map((tm) => ({ id: tm.id, name: tm.name }));
    if (open.length) {
      const deadlineLocal = toLocal(deadline);
      sent += await notifyPersons(
        env,
        open,
        "reminders",
        (who) => {
          const label = e.kind === "training" ? t`Training` : eventTitle(e, teams);
          const date = shortDate(e.starts_at);
          const time = shortTime(e.starts_at);
          const untilDate = shortDate(deadlineLocal);
          const untilTime = deadlineLocal.slice(11);
          return {
            title: areYouComing(who),
            body: t`${label} on ${date}, ${time}. You can still decline until ${untilDate}, ${untilTime}.`,
            url: `/termine/${e.id}`,
            tag: `remind-${e.id}`,
          };
        },
        { teamIds: teams.map((tm) => tm.id) },
      );
    }
    await run(env.DB, "UPDATE events SET reminder_sent_at = ? WHERE id = ?", utcIso(now), e.id);
  }
  return sent;
}

/**
 * Special events with "response required": whoever has not said yes or no (or whose family has not registered) is
 * reminded a week and two days before the last day to answer, or before the event without one. The invitation was a push itself, so a new event waits a day before
 * the last reminder and two before the first, and a first one that would come right before the last is left out.
 */
export async function sendResponseReminders(env: Env, now = Date.now()): Promise<number> {
  const nowL = nowLocal(now);
  const DAY = 86_400_000;
  const rows = await all<EventRow>(
    env.DB,
    `${EVENT_SELECT} WHERE e.kind = 'special' AND e.cancelled_at IS NULL AND e.reminder_sent_at IS NULL
       AND (e.optional_attendance = 1 OR e.family_attendance = 1) AND e.starts_at > ?
       AND (e.starts_at <= ? OR e.respond_by IS NOT NULL)`,
    nowL,
    addMinutesLocal(nowL, RESPONSE_REMINDER_DAYS.first * 24 * 60),
  );
  const due = rows.filter(asksForResponse).flatMap((e) => {
    const left = responseDue(e) - now;
    const age = now - Date.parse(e.created_at);
    // After the last day to answer coaches remind by hand
    if (left <= 0 || left > RESPONSE_REMINDER_DAYS.first * DAY) return [];
    if (left <= RESPONSE_REMINDER_DAYS.last * DAY) return age >= DAY ? [{ e, mark: "reminder_sent_at" }] : [];
    return !e.game_reminder_sent_at && age >= 2 * DAY && left > (RESPONSE_REMINDER_DAYS.last + 1) * DAY ? [{ e, mark: "game_reminder_sent_at" }] : [];
  });
  if (!due.length) return 0;
  const ctx = await loadEventContext(env.DB, due.map((d) => d.e));
  let sent = 0;
  for (const { e, mark } of due) {
    const teams = eventTeams(e, ctx).map((tm) => ({ id: tm.id, name: tm.name }));
    const waiting = (ctx.participants.get(e.id) ?? []).filter(waitsForResponse).map((p) => p.person.id);
    if (waiting.length) {
      sent += await notifyPersons(
        env,
        waiting,
        "reminders",
        (who) => {
          const label = eventTitle(e, teams);
          const when = `${shortDate(e.starts_at)}, ${shortTime(e.starts_at)}`;
          const ask = pleaseRespond(who, ctx.families.has(e.id), e.respond_by);
          return { title: t`Please let us know`, body: t`${label} on ${when}. ${ask}`, url: `/termine/${e.id}`, tag: `remind-${e.id}` };
        },
        { teamIds: teams.map((tm) => tm.id) },
      );
    }
    await run(env.DB, `UPDATE events SET ${mark} = ? WHERE id = ?`, utcIso(now), e.id);
  }
  return sent;
}

/**
 * Reminder to all nominees who have not declined, a few days before the
 * game. For automatic squads it replaces the nomination push. If a squad was
 * only just published by hand (push already sent), the reminder waits 24 hours.
 */
export async function sendGameReminders(env: Env, now = Date.now()): Promise<number> {
  const nowL = nowLocal(now);
  const events = await all<EventRow>(
    env.DB,
    `${EVENT_SELECT} WHERE e.kind = 'game' AND e.cancelled_at IS NULL AND e.game_reminder_sent_at IS NULL
       AND e.squad_published_at IS NOT NULL AND e.starts_at > ? AND e.starts_at <= ?
       AND (e.squad_manual = 0 OR e.squad_published_at < ?)`,
    nowL,
    addMinutesLocal(nowL, GAME_REMINDER_DAYS * 24 * 60),
    utcIso(now - 24 * 3_600_000),
  );
  if (!events.length) return 0;
  const ctx = await loadEventContext(env.DB, events);
  events.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  // Whoever is in the squad of two teams at the same time (±3 hours) gets only one reminder
  const remindedAt = new Map<number, string[]>();
  const overlaps = (a: string, b: string) => Math.abs(localToInstant(a) - localToInstant(b)) < 3 * 3_600_000;
  let sent = 0;
  for (const e of events) {
    const teams = eventTeams(e, ctx).map((tm) => ({ id: tm.id, name: tm.name }));
    // Nominated only: with "whole team at games" the others get no push (notification fatigue)
    const persons = (ctx.participants.get(e.id) ?? [])
      .filter((p) => p.nominated && (p.status === "yes" || p.status === "open"))
      .map((p) => p.person.id)
      .filter((id) => !(remindedAt.get(id) ?? []).some((at) => overlaps(at, e.starts_at)));
    for (const id of persons) remindedAt.set(id, [...(remindedAt.get(id) ?? []), e.starts_at]);
    if (persons.length) {
      sent += await notifyPersons(
        env,
        persons,
        "squad",
        (who) => {
          const title = eventTitle(e, teams);
          const date = shortDate(e.starts_at);
          const time = shortTime(e.starts_at);
          const form = pushForm(who);
          const names = whoNames(who, true);
          const ifNot = ifYouCannot(who);
          return {
            title: select(form, {
              you: "You are in the squad",
              one: `${names} is in the squad`,
              youAnd: `${names} are in the squad`,
              other: `${names} are in the squad`,
            }),
            body: t`${title} on ${date}, ${time}. ${ifNot}`,
            url: `/termine/${e.id}`,
            tag: `game-${e.id}`,
          };
        },
        { teamIds: teams.map((tm) => tm.id) },
      );
    }
    await run(env.DB, "UPDATE events SET game_reminder_sent_at = ? WHERE id = ?", utcIso(now), e.id);
  }
  return sent;
}

const NOTIFICATION_MARK_DAYS = 90;

export async function cleanup(db: D1Database, now = Date.now()): Promise<void> {
  const cutoff = `${addDays(todayLocal(now), -REASON_RETENTION_DAYS)}T00:00`;
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(utcIso(now)),
    db.prepare("DELETE FROM invites WHERE expires_at < ?").bind(utcIso(now - 30 * 86_400_000)),
    db.prepare("DELETE FROM email_codes WHERE expires_at < ?").bind(utcIso(now - 86_400_000)),
    // The sender's hash is needed for the limit of one hour only
    db.prepare("UPDATE email_codes SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at < ?").bind(utcIso(now - 3_600_000)),
    db.prepare("DELETE FROM webauthn_used_challenges WHERE expires_at < ?").bind(utcIso(now)),
    db.prepare("UPDATE responses SET reason = NULL WHERE reason IS NOT NULL AND event_id IN (SELECT id FROM events WHERE starts_at < ?)").bind(cutoff),
    // The note of an "I'm not there" goes like a decline reason
    db.prepare("UPDATE leader_absences SET note = NULL WHERE note IS NOT NULL AND event_id IN (SELECT id FROM events WHERE starts_at < ?)").bind(cutoff),
    db.prepare("DELETE FROM standing_absences WHERE valid_to IS NOT NULL AND valid_to < ?").bind(addDays(todayLocal(now), -1)),
    // Marks of one-time notifications: none looks further ahead than a few days
    db.prepare("DELETE FROM duty_notifications WHERE sent_at < ?").bind(utcIso(now - NOTIFICATION_MARK_DAYS * 86_400_000)),
    // Qualification links a month after they expired or were withdrawn (until then they still say so when opened)
    db.prepare("DELETE FROM skill_grant_links WHERE expires_at < ?1 OR revoked_at < ?1").bind(utcIso(now - 30 * 86_400_000)),
    // Messages (Profile → Messages) after 90 days, with their recipients
    expiredMessages(db, now),
  ]);
}

const MEETING_REMINDER_HOUR = 8;

/**
 * Reminds coaches to enter meeting point and time before the game while the time is missing.
 * Once per game and team, from 8 am, for games in the next 3 days.
 */
export async function sendMeetingReminders(env: Env, now = Date.now()): Promise<number> {
  if (Number(toLocal(now).slice(11, 13)) < MEETING_REMINDER_HOUR) return 0;
  const today = todayLocal(now);
  const games = await all<{ id: number; starts_at: string; is_home: number | null; home_team: string | null; guest_team: string | null; title: string | null; team_id: number; team_name: string }>(
    env.DB,
    `SELECT e.id, e.starts_at, e.is_home, e.home_team, e.guest_team, e.title, t.id AS team_id, t.name AS team_name
       FROM events e JOIN event_teams et ON et.event_id = e.id JOIN teams t ON t.id = et.team_id
      WHERE e.kind = 'game' AND e.cancelled_at IS NULL AND e.meeting_time IS NULL
        AND e.starts_at > ? AND substr(e.starts_at, 1, 10) <= ?`,
    nowLocal(now),
    addDays(today, MEETING_REMINDER_DAYS),
  );
  let sent = 0;
  for (const g of games) {
    const opponent = gameOpponent(g);
    const teamName = g.team_name;
    sent += (await sendOnce(env.DB, "meeting", `${g.id}:${g.team_id}`, { table: "events", id: g.id }, () => notifyCoaches(env, [g.team_id], () => {
      const date = shortDate(g.starts_at);
      const time = shortTime(g.starts_at);
      return {
        title: t`Enter meeting point · ${teamName}`,
        body: opponent
          ? t`Game against ${opponent} on ${date}, ${time}: please enter meeting point and time.`
          : t`Game on ${date}, ${time}: please enter meeting point and time.`,
        url: `/termine/${g.id}`,
        tag: `meeting-${g.id}`,
      };
    }))) ?? 0;
  }
  return sent;
}

