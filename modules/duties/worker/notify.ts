// Notifications of the helper plan (daily from 8 am, each only once):
// - reminder to those signed up 3 days and 1 day before the event (game or special event)
// - "helpers wanted" 3 days before to everyone in the team who has not signed up yet
//   and could take a free duty (who helps per duty type)
// - "open places" 5 and 2 days before to coaches and admins
// - "<duty> wanted" 3 days before for duties taken by approved people from all teams (e.g. youth referee), to the
//   approved people (or their parents)
// - "You are assigned" at once when a coach assigns a duty only coaches give out
// - taking turns ("helpers from"): a week before, the team in charge gets a message in its chat
// Club events (no team) get reminders, but no "helpers wanted" and no "open places" (they would reach the whole club).
// Channel (push, mail) per account and topic, see notification_channels.
// Texts are built per recipient language: pushes once per language, mails per account (withLocale).
import { plural, t } from "@lingui/core/macro";
import {
  adultBirthYearMax,
  CREATOR_IN_CHARGE_SQL,
  type DutyType,
  ensureEventDuties,
  HELPER_COLUMNS,
  type HelperColumns,
  helperSource,
  helperTeamsOf,
  loadAllDutyTypes,
  opponentOf,
  REFEREE_CODE,
  typeAt,
  type Who,
  whoAt,
} from "../../../worker/domain/duties";
import { postSystemMessage } from "../../../worker/domain/chat";
import { mailer } from "../../../worker/domain/email-login";
import { enqueuePush, sendOnce, shortDate, shortTime } from "../../../worker/domain/notify";
import { all, first, list, run } from "../../../worker/lib/db";
import { isModuleOn, ownClubAbbr, ownClubShortName } from "../../../worker/domain/club";
import { withLocale } from "../../../worker/i18n";
import { sendText, textsOn } from "../../../worker/domain/texts";
import { addDays, todayLocal, toLocal } from "../../../worker/lib/time";

export type DutyTopic = "duty_remind_3d" | "duty_remind_1d" | "duty_open" | "duty_coach_open" | "duty_referee_open";

/** Without a setting: push on, mail off. */
const DEFAULT = { push: 1, mail: 0 };
/** Sending starts at this hour (Berlin). */
export const DUTY_NOTIFY_HOUR = 8;

interface GameRow {
  id: number;
  kind: "game" | "special";
  starts_at: string;
  is_home: number | null;
  home_team: string | null;
  guest_team: string | null;
  title: string | null;
  /** Info for helpers: the reminder says there is some */
  helper_notes: string | null;
  /** null for club events (no team) */
  team_id: number | null;
  team_name: string | null;
  parents_enabled: number | null;
}

/** Event with a team: "helpers wanted" and "open places" go only to events of teams. */
type TeamGameRow = GameRow & { team_id: number; team_name: string; parents_enabled: number };

interface FreeBlock {
  type: DutyType;
  free: number;
  /** Same duty with the same helpers */
  key: string;
  /** Certain teams whose people take these blocks */
  teamIds: number[];
  who: Who;
  /** At least one block by "who helps" of the duty type (without "helpers from") */
  viaWho: boolean;
}

interface Message {
  title: string;
  body: string;
  url: string;
  tag: string;
  mailSubject: string;
  mailText: string;
}

/**
 * Sends per account by the chosen channel. Mail only to confirmed addresses.
 * msg builds the texts; it runs in the language of each recipient.
 */
async function deliver(env: Env, accountIds: number[], topic: DutyTopic, msg: () => Message): Promise<number> {
  if (!accountIds.length) return 0;
  const rows = await all<{
    id: number;
    email: string | null;
    verified: number;
    phone: string | null;
    phone_verified: number;
    push: number | null;
    mail: number | null;
    sms: number | null;
    locale: string | null;
  }>(
    env.DB,
    `SELECT a.id, a.email, a.email_verified_at IS NOT NULL AS verified, a.phone, a.phone_verified_at IS NOT NULL AS phone_verified,
            nc.push, nc.mail, nc.sms, a.locale
       FROM accounts a LEFT JOIN notification_channels nc ON nc.account_id = a.id AND nc.topic = ?
      WHERE a.id IN (SELECT value FROM json_each(?)) AND a.disabled_at IS NULL
        -- An access waiting for a coach's approval gets nothing of the team (worker/domain/join-requests.ts)
        AND NOT EXISTS (SELECT 1 FROM join_requests jr WHERE jr.person_id = a.person_id AND jr.new_access = 1)`,
    topic,
    list([...new Set(accountIds)]),
  );
  const push = rows.filter((r) => (r.push ?? DEFAULT.push) === 1).map((r) => r.id);
  const mail = rows.filter((r) => (r.mail ?? DEFAULT.mail) === 1 && r.email && r.verified === 1);
  const sms = textsOn() ? rows.filter((r) => r.sms === 1 && r.phone && r.phone_verified === 1) : [];
  let sent = 0;
  if (push.length) {
    sent += await enqueuePush(env, push, () => {
      const m = msg();
      return { title: m.title, body: m.body, url: m.url, tag: m.tag };
    });
  }
  for (const r of mail) {
    try {
      const { subject, text, name } = withLocale(r.locale, () => {
        const m = msg();
        const club = ownClubShortName();
        return { subject: m.mailSubject, text: m.mailText, name: t`${club} helper plan` };
      });
      await mailer.send(env, { to: r.email!, subject, text, fromName: name, locale: r.locale });
      sent++;
    } catch (err) {
      console.warn("Helper plan mail failed", err instanceof Error ? err.message : err);
    }
  }
  for (const r of sms) {
    try {
      const text = withLocale(r.locale, () => {
        const m = msg();
        return `${m.title}: ${m.body}`;
      });
      await sendText(env, r.phone!, text);
      sent++;
    } catch (err) {
      console.warn("Helper plan SMS failed", err instanceof Error ? err.message : err);
    }
  }
  return sent;
}

function appLink(env: Env, path: string): string {
  // ORIGIN is filled with the remembered app address at the start of the cron run (worker/cron.ts)
  return `${env.ORIGIN ?? ""}${path}`;
}

/** Mail text from paragraphs: greeting, content, footer. */
function mailText(...paragraphs: string[]): string {
  return [t`Hello,`, ...paragraphs, t`You can choose which notifications you get by push or mail in the app under Profile → Notifications.`].join("\n\n");
}

const GAME_COLUMNS = `e.id, e.kind, e.starts_at, e.is_home, e.home_team, e.guest_team, e.title, e.helper_notes, t.id AS team_id, t.name AS team_name, t.parents_enabled`;
const FIRST_TEAM = `JOIN teams t ON t.id = (SELECT et.team_id FROM event_teams et WHERE et.event_id = e.id ORDER BY et.team_id LIMIT 1)`;

/** Events of teams with helper duties on a day: games with a helper plan (not hidden) and special events with blocks. */
async function gamesOn(db: D1Database, date: string): Promise<TeamGameRow[]> {
  return all<TeamGameRow>(
    db,
    `SELECT ${GAME_COLUMNS} FROM events e ${FIRST_TEAM}
      WHERE e.cancelled_at IS NULL AND substr(e.starts_at, 1, 10) = ?
        AND ((e.kind = 'game' AND e.duty_hidden = 0 AND t.helper_plan = 1) OR e.kind = 'special')
        AND EXISTS (SELECT 1 FROM event_duties ed JOIN duty_types dt ON dt.id = ed.duty_type_id AND dt.who_referees = 0 WHERE ed.event_id = e.id)`,
    date,
  );
}

/** Events with a block of a duty taken by approved people from all teams on a day, with that type. */
async function qualifiedGamesOn(db: D1Database, date: string): Promise<(TeamGameRow & { duty_type_id: number })[]> {
  return all<TeamGameRow & { duty_type_id: number }>(
    db,
    `SELECT DISTINCT ${GAME_COLUMNS}, ed.duty_type_id FROM events e ${FIRST_TEAM}
       JOIN event_duties ed ON ed.event_id = e.id JOIN duty_types dt ON dt.id = ed.duty_type_id AND dt.who_referees = 1 AND dt.archived = 0
      WHERE e.cancelled_at IS NULL AND substr(e.starts_at, 1, 10) = ?`,
    date,
  );
}

/** Events with entries on a day (for reminders); LEFT: club events have no team, those signed up are reminded too. */
async function gamesWithDutiesOn(db: D1Database, date: string): Promise<GameRow[]> {
  return all<GameRow>(
    db,
    `SELECT ${GAME_COLUMNS} FROM events e LEFT ${FIRST_TEAM}
      WHERE e.cancelled_at IS NULL AND substr(e.starts_at, 1, 10) = ? AND EXISTS (SELECT 1 FROM duties d WHERE d.event_id = e.id)`,
    date,
  );
}

/** Free places per block of an event (without duties taken from all teams, those go through qualifiedWanted). */
async function freeBlocks(db: D1Database, g: GameRow, types: Map<number, DutyType>): Promise<FreeBlock[]> {
  const rows = await all<{ duty_type_id: number; free: number } & HelperColumns>(
    db,
    `SELECT ed.duty_type_id, ${HELPER_COLUMNS}, ed.slots - (SELECT count(*) FROM duties d WHERE d.event_duty_id = ed.id) AS free
       FROM event_duties ed WHERE ed.event_id = ? ORDER BY ed.starts_at, ed.sort, ed.id`,
    g.id,
  );
  const out: FreeBlock[] = [];
  for (const r of rows) {
    const base = types.get(r.duty_type_id);
    if (!base || base.whoQualified || r.free <= 0) continue;
    const type = typeAt(base, r);
    const source = helperSource(r);
    const teams = helperTeamsOf(source);
    // Blocks of a duty count together only while the same people may take them
    const key = JSON.stringify([type.id, whoAt(base, r), type.assignOnly, source.mode === "default", [...teams].sort((a, b) => a - b)]);
    const same = out.find((x) => x.key === key);
    if (same) same.free += r.free;
    else out.push({ key, type, free: r.free, teamIds: teams, who: whoAt(base, r), viaWho: source.mode === "default" });
  }
  return out;
}

/**
 * "<duty> wanted" (e.g. youth referee) to everyone approved for the duty type (or the parents of an approved child)
 * who has not signed up yet.
 */
async function qualifiedWanted(env: Env, today: string, types: Map<number, DutyType>): Promise<number> {
  const games = await qualifiedGamesOn(env.DB, addDays(today, 3));
  let sent = 0;
  for (const g of games) {
    const type = types.get(g.duty_type_id);
    if (!type) continue;
    const blocks = await all<{ slots: number; taken: number }>(
      env.DB,
      `SELECT sum(ed.slots) AS slots, (SELECT count(*) FROM duties d WHERE d.event_id = ?1 AND d.duty_type_id = ?2) AS taken
         FROM event_duties ed WHERE ed.event_id = ?1 AND ed.duty_type_id = ?2`,
      g.id,
      type.id,
    );
    const slots = blocks[0]?.slots ?? 0;
    const takenCount = blocks[0]?.taken ?? 0;
    if (takenCount >= slots) continue;
    const taken = await all<{ person_id: number | null; child_id: number | null }>(
      env.DB,
      "SELECT person_id, child_id FROM duties WHERE event_id = ? AND duty_type_id = ?",
      g.id,
      type.id,
    );
    const busy = new Set(taken.flatMap((x) => [x.person_id, x.child_id]).filter((x): x is number => x != null));
    const candidates = await all<{ account_id: number; person_id: number }>(
      env.DB,
      `SELECT a.id AS account_id, g.person_id FROM skill_grants g JOIN accounts a ON a.person_id = g.person_id AND a.disabled_at IS NULL WHERE g.duty_type_id = ?1
       UNION
       SELECT a.id, g.person_id FROM skill_grants g JOIN guardianships gu ON gu.child_id = g.person_id
         JOIN accounts a ON a.person_id = gu.guardian_id AND a.disabled_at IS NULL WHERE g.duty_type_id = ?1`,
      type.id,
    );
    const free = slots - takenCount;
    const path = `/helfer?liste=${type.id}&spiel=${g.id}`;
    for (const c of candidates) {
      if (busy.has(c.person_id)) continue;
      const team = g.team_name;
      const duty = type.name;
      const link = appLink(env, path);
      // The youth referee type keeps its earlier key, so nobody gets the same hint twice after the update
      sent += (await sendOnce(env.DB, "refopen", type.code === REFEREE_CODE ? `${g.id}:${c.account_id}` : `${g.id}:${c.account_id}:${type.id}`, { table: "events", id: g.id }, () => deliver(env, [c.account_id], "duty_referee_open", () => {
        const game = gameText(g);
        const opponent = opponentOf(g);
        return {
          title: t`${duty} wanted · ${team}`,
          body: plural(free, { one: `${game}. # place still free.`, other: `${game}. # places still free.` }),
          url: path,
          tag: `duty-qualified-${g.id}-${type.id}`,
          mailSubject: t`${duty} wanted: ${team} ${opponent}`,
          mailText: mailText(t`${duty} is still needed for the game ${game}.`, t`Sign up: ${link}`),
        };
      }))) ?? 0;
    }
  }
  return sent;
}

/** "K wD vs X on Fri 2 Oct at 14:00", in the current language; for club events (no team) only the title. */
function gameText(g: GameRow): string {
  const club = ownClubAbbr();
  const team = g.team_name;
  const opponent = opponentOf(g);
  const date = shortDate(g.starts_at);
  const time = shortTime(g.starts_at);
  if (!team) return t`${opponent} on ${date} at ${time}`;
  return t`${club} ${team} ${opponent} on ${date} at ${time}`;
}

function freeText(free: FreeBlock[]): string {
  // The same duty once, also when its blocks have different helpers
  const byName = new Map<string, number>();
  for (const f of free) byName.set(f.type.name, (byName.get(f.type.name) ?? 0) + f.free);
  return [...byName].map(([name, n]) => (n > 1 ? `${name} (${n})` : name)).join(", ");
}

/** Reminder to those signed up. */
async function remind(env: Env, today: string, days: 3 | 1): Promise<number> {
  const games = await gamesWithDutiesOn(env.DB, addDays(today, days));
  let sent = 0;
  for (const g of games) {
    const entries = await all<{ id: number; label: string; child: string | null; account_id: number; via_parent: number }>(
      env.DB,
      // Children doing the duty themselves: reminder to the parents too (second part)
      `SELECT d.id, dt.name AS label, CASE WHEN d.child_id = d.person_id THEN NULL ELSE ch.first_name END AS child, a.id AS account_id, 0 AS via_parent
         FROM duties d JOIN duty_types dt ON dt.id = d.duty_type_id JOIN accounts a ON a.person_id = d.person_id LEFT JOIN persons ch ON ch.id = d.child_id
        WHERE d.event_id = ?1
       UNION
       SELECT d.id, dt.name, ch.first_name, a.id, 1
         -- The child does the duty itself (approved people from all teams, "helpers from"): the parents are reminded too
         FROM duties d JOIN duty_types dt ON dt.id = d.duty_type_id AND (dt.who_referees = 1 OR d.child_id = d.person_id)
         JOIN persons ch ON ch.id = d.person_id JOIN guardianships gu ON gu.child_id = d.person_id
         JOIN accounts a ON a.person_id = gu.guardian_id
        WHERE d.event_id = ?1`,
      g.id,
    );
    for (const e of entries) {
      const label = e.label;
      const child = e.child;
      const link = appLink(env, "/helfer");
      sent += (await sendOnce(env.DB, `remind${days}`, e.via_parent ? `${e.id}:${e.account_id}` : String(e.id), { table: "duties", id: e.id }, () => deliver(env, [e.account_id], days === 3 ? "duty_remind_3d" : "duty_remind_1d", () => {
        const game = gameText(g);
        const what = child ? t`${label} (for ${child})` : label;
        // Info for helpers: only the hint, the text itself is in the app
        const info = g.helper_notes ? t`There is info for helpers, check the app.` : null;
        return {
          title: days === 1 ? t`Your helper duty tomorrow` : t`Your helper duty in ${days} days`,
          body: info ? `${what}: ${game}. ${info}` : `${what}: ${game}`,
          url: "/helfer",
          tag: `duty-${e.id}`,
          mailSubject: days === 1 ? t`Reminder: ${label} tomorrow` : t`Reminder: ${label} in ${days} days`,
          mailText: mailText(
            days === 1 ? t`You are signed up tomorrow at ${game}: ${what}.` : t`You are signed up in ${days} days at ${game}: ${what}.`,
            ...(info ? [info] : []),
            t`You can sign off or change your entry in the app: ${link}`,
          ),
        };
      }))) ?? 0;
    }
  }
  return sent;
}

/**
 * "Helpers wanted" to everyone in the team who has not signed up yet and could take a free
 * duty: who helps per duty type, skills only with consent.
 */
async function helpWanted(env: Env, today: string, types: Map<number, DutyType>): Promise<number> {
  const games = await gamesOn(env.DB, addDays(today, 3));
  let sent = 0;
  for (const g of games) {
    const free = await freeBlocks(env.DB, g, types);
    if (!free.length) continue;
    // From all teams of the event (special events of several teams), each account once below.
    // parent: parent of a player (team with parents); player: the player; selfPlayer: a player of a team without
    // parents, who takes the parents' duties; coach: coach
    const candidates = await all<{ account_id: number; person_id: number; role: "parent" | "player" | "selfPlayer" | "coach" }>(
      env.DB,
      `SELECT DISTINCT a.id AS account_id, a.person_id, 'parent' AS role
         FROM event_teams et JOIN teams tt ON tt.id = et.team_id AND tt.parents_enabled = 1
         JOIN team_memberships tm ON tm.team_id = et.team_id AND tm.role IN ('player', 'helper')
         JOIN guardianships gu ON gu.child_id = tm.person_id
         JOIN accounts a ON a.person_id = gu.guardian_id AND a.disabled_at IS NULL
        WHERE et.event_id = ?1
       UNION
       SELECT DISTINCT a.id, a.person_id, CASE WHEN tm.role = 'coach' THEN 'coach' WHEN tt.parents_enabled = 0 THEN 'selfPlayer' ELSE 'player' END
         FROM event_teams et JOIN teams tt ON tt.id = et.team_id
         JOIN team_memberships tm ON tm.team_id = et.team_id
         JOIN accounts a ON a.person_id = tm.person_id AND a.disabled_at IS NULL
        WHERE et.event_id = ?1`,
      g.id,
    );
    const consents = await all<{ account_id: number; duty_type_id: number }>(
      env.DB,
      "SELECT account_id, duty_type_id FROM skill_consents WHERE account_id IN (SELECT value FROM json_each(?))",
      list(candidates.map((c) => c.account_id)),
    );
    // Approved by an admin: only people with the approval (they do the duty themselves)
    const grants = await all<{ person_id: number; duty_type_id: number }>(
      env.DB,
      "SELECT person_id, duty_type_id FROM skill_grants WHERE person_id IN (SELECT value FROM json_each(?))",
      list(candidates.map((c) => c.person_id)),
    );
    const helping = new Set((await all<{ person_id: number }>(env.DB, "SELECT person_id FROM duties WHERE event_id = ? AND person_id IS NOT NULL", g.id)).map((r) => r.person_id));
    // Duties "adults only": minors (by birth year) are out
    const minors = free.some((f) => f.type.adultsOnly)
      ? new Set(
          (
            await all<{ id: number }>(
              env.DB,
              "SELECT id FROM persons WHERE id IN (SELECT value FROM json_each(?)) AND birth_year IS NOT NULL AND birth_year > ?",
              list(candidates.map((c) => c.person_id)),
              adultBirthYearMax(today),
            )
          ).map((r) => r.id),
        )
      : new Set<number>();
    const members = new Set(
      (
        await all<{ person_id: number }>(
          env.DB,
          "SELECT person_id FROM club_members WHERE person_id IN (SELECT value FROM json_each(?))",
          list(candidates.map((c) => c.person_id)),
        )
      ).map((r) => r.person_id),
    );
    const byAccount = new Map<number, { person_id: number; roles: Set<string> }>();
    for (const c of candidates) {
      const x = byAccount.get(c.account_id) ?? { person_id: c.person_id, roles: new Set<string>() };
      x.roles.add(c.role);
      byAccount.set(c.account_id, x);
    }
    // Helpers from other teams: players of the block's teams (children through their involved parents)
    const viaTeams = await teamHelperAccounts(env.DB, free, helping, today);
    for (const accountId of viaTeams.keys()) if (!byAccount.has(accountId)) byAccount.set(accountId, { person_id: 0, roles: new Set() });
    for (const [accountId, c] of byAccount) {
      if (c.person_id && helping.has(c.person_id)) continue;
      const possible = free.filter(({ key, type, viaWho }) => {
        // Assigned by the coach: nobody signs up themselves, so no "helpers wanted"; nor when it is off for the duty
        if (type.assignOnly || !type.notifyOpen) return false;
        if (viaTeams.get(accountId)?.has(key)) return true;
        // Blocks with "helpers from" only to their teams
        if (!c.person_id || !viaWho) return false;
        if (type.adultsOnly && minors.has(c.person_id)) return false;
        if (type.needsSkill && type.skillGrant === "admin" && !grants.some((k) => k.person_id === c.person_id && k.duty_type_id === type.id)) return false;
        if (type.needsSkill && type.skillGrant === "self" && !consents.some((k) => k.account_id === accountId && k.duty_type_id === type.id)) return false;
        return (
          (type.whoParents && (c.roles.has("parent") || c.roles.has("selfPlayer"))) ||
          (type.whoPlayers && (c.roles.has("player") || c.roles.has("selfPlayer"))) ||
          (type.whoCoaches && c.roles.has("coach")) ||
          (type.whoMembers && members.has(c.person_id))
        );
      });
      if (!possible.length) continue;
      const team = g.team_name;
      const open = freeText(possible);
      const link = appLink(env, "/helfer");
      // When only one duty is wanted, it is in the title
      const names = new Set(possible.map((p) => p.type.name));
      const only = names.size === 1 ? possible[0]!.type.name : null;
      sent += (await sendOnce(env.DB, "open", `${g.id}:${accountId}`, { table: "events", id: g.id }, () => deliver(env, [accountId], "duty_open", () => {
        const game = gameText(g);
        const opponent = opponentOf(g);
        return {
          title: only ? t`${only} wanted · ${team}` : t`Helpers wanted · ${team}`,
          body: t`${game}. Still free: ${open}`,
          url: "/helfer",
          tag: `duty-open-${g.id}`,
          mailSubject: only ? t`${only} wanted: ${team} ${opponent}` : t`Helpers wanted: ${team} ${opponent}`,
          mailText: mailText(t`Helpers are still needed for ${game}. Still free: ${open}.`, t`Sign up: ${link}`),
        };
      }))) ?? 0;
    }
  }
  return sent;
}

/** "Open places" to the coaches of the team and admins. */
async function openSlotsToCoaches(env: Env, today: string, days: 5 | 2, types: Map<number, DutyType>): Promise<number> {
  const games = await gamesOn(env.DB, addDays(today, days));
  if (!games.length) return 0;
  // Admins with their own link to teams (coach or child there) only get those teams' games, even if
  // none of them uses the helper plan. Only admins without any team link get all.
  const admins = await all<{ account_id: number; teams: string | null }>(
    env.DB,
    `SELECT a.id AS account_id,
            (SELECT json_group_array(DISTINCT tm.team_id) FROM team_memberships tm
              WHERE tm.person_id = p.id AND tm.role = 'coach'
                 OR tm.person_id IN (SELECT child_id FROM guardianships WHERE guardian_id = p.id)) AS teams
       FROM persons p JOIN accounts a ON a.person_id = p.id AND a.disabled_at IS NULL
      WHERE p.is_admin = 1 AND p.is_former = 0`,
  );
  let sent = 0;
  for (const g of games) {
    const free = await freeBlocks(env.DB, g, types);
    if (!free.length) continue;
    const coaches = await all<{ account_id: number }>(
      env.DB,
      `SELECT a.id AS account_id FROM team_memberships tm JOIN accounts a ON a.person_id = tm.person_id AND a.disabled_at IS NULL
        WHERE tm.team_id = ? AND tm.role = 'coach'`,
      g.team_id,
    );
    // For special events also the creator (while in charge) and organisers
    const organizers = await all<{ account_id: number }>(
      env.DB,
      `SELECT a.id AS account_id FROM accounts a
        WHERE a.disabled_at IS NULL
          AND a.person_id IN (SELECT e.created_by FROM events e WHERE e.id = ?1 AND e.kind = 'special' AND ${CREATOR_IN_CHARGE_SQL("e")}
                              UNION SELECT person_id FROM event_organizers WHERE event_id = ?1)`,
      g.id,
    );
    const targets = new Set([...coaches, ...organizers].map((c) => c.account_id));
    for (const a of admins) {
      const teams = JSON.parse(a.teams ?? "[]") as number[];
      if (!teams.length || teams.includes(g.team_id)) targets.add(a.account_id);
    }
    for (const accountId of targets) {
      const team = g.team_name;
      const open = freeText(free);
      const link = appLink(env, "/helfer");
      sent += (await sendOnce(env.DB, `coach${days}`, `${g.id}:${accountId}`, { table: "events", id: g.id }, () => deliver(env, [accountId], "duty_coach_open", () => {
        const game = gameText(g);
        const opponent = opponentOf(g);
        return {
          title: t`Open helper places · ${team}`,
          body: `${game}: ${open}`,
          url: "/helfer",
          tag: `duty-coach-${g.id}`,
          mailSubject: t`Open helper places: ${team} ${opponent}`,
          mailText: mailText(t`There are still free places at ${game}: ${open}.`, t`Helper plan: ${link}`),
        };
      }))) ?? 0;
    }
  }
  return sent;
}

/** Called hourly, sends once a day from 8 am. */
export async function sendDutyNotifications(env: Env, now = Date.now()): Promise<number> {
  if (!isModuleOn("duties")) return 0;
  const hour = Number(toLocal(now).slice(11, 13));
  if (hour < DUTY_NOTIFY_HOUR) return 0;
  const today = todayLocal(now);
  // Create the blocks of upcoming games or move them along after a game was moved
  await ensureEventDuties(env.DB, null, today);
  const types = await loadAllDutyTypes(env.DB);
  let sent = 0;
  sent += await remind(env, today, 3);
  sent += await remind(env, today, 1);
  sent += await helpWanted(env, today, types);
  sent += await qualifiedWanted(env, today, types);
  sent += await openSlotsToCoaches(env, today, 5, types);
  sent += await openSlotsToCoaches(env, today, 2, types);
  await rotationNotices(env, today);
  return sent;
}

/**
 * "Helpers wanted" through "helpers from": per account the duty types it can take. Players of the block's teams
 * themselves, for children the parents when they are involved in that team. Whoever helps at this event already (the
 * child too) gets nothing. Without duties needing prior knowledge; for "adults only" no minors (the player does it).
 */
async function teamHelperAccounts(db: D1Database, free: FreeBlock[], helping: Set<number>, today: string): Promise<Map<number, Set<string>>> {
  const out = new Map<number, Set<string>>();
  for (const { key, type, teamIds, who } of free.filter((f) => f.teamIds.length && f.type.notifyOpen && !f.type.assignOnly && !f.type.needsSkill)) {
    // helper_id: whoever would do the duty (its age counts for "adults only", and it must not help here already)
    const parts: string[] = [];
    const inTeams = "tm.team_id IN (SELECT value FROM json_each(?1))";
    if (who.players)
      parts.push(
        `SELECT a.id AS account_id, tm.person_id AS helper_id FROM team_memberships tm JOIN accounts a ON a.person_id = tm.person_id AND a.disabled_at IS NULL
          WHERE tm.role = 'player' AND ${inTeams}`,
        `SELECT a.id, tm.person_id FROM team_memberships tm JOIN teams t ON t.id = tm.team_id AND t.parents_enabled = 1
           JOIN guardianships gu ON gu.child_id = tm.person_id JOIN accounts a ON a.person_id = gu.guardian_id AND a.disabled_at IS NULL
          WHERE tm.role = 'player' AND ${inTeams}`,
      );
    if (who.parents)
      parts.push(
        `SELECT a.id AS account_id, gu.guardian_id AS helper_id FROM team_memberships tm JOIN teams t ON t.id = tm.team_id AND t.parents_enabled = 1
           JOIN guardianships gu ON gu.child_id = tm.person_id JOIN accounts a ON a.person_id = gu.guardian_id AND a.disabled_at IS NULL
          WHERE tm.role = 'player' AND ${inTeams}`,
        `SELECT a.id, tm.person_id FROM team_memberships tm JOIN teams t ON t.id = tm.team_id AND t.parents_enabled = 0
           JOIN accounts a ON a.person_id = tm.person_id AND a.disabled_at IS NULL
          WHERE tm.role = 'player' AND ${inTeams}`,
      );
    if (who.coaches)
      parts.push(
        `SELECT a.id AS account_id, tm.person_id AS helper_id FROM team_memberships tm JOIN accounts a ON a.person_id = tm.person_id AND a.disabled_at IS NULL
          WHERE tm.role = 'coach' AND ${inTeams}`,
      );
    if (!parts.length) continue;
    const rows = await all<{ account_id: number; helper_id: number }>(
      db,
      `SELECT x.account_id, x.helper_id FROM (${parts.join(" UNION ")}) x JOIN persons p ON p.id = x.helper_id
        WHERE ?2 IS NULL OR p.birth_year IS NULL OR p.birth_year <= ?2`,
      JSON.stringify(teamIds),
      type.adultsOnly ? adultBirthYearMax(today) : null,
    );
    for (const r of rows) {
      if (helping.has(r.helper_id)) continue;
      out.set(r.account_id, (out.get(r.account_id) ?? new Set()).add(key));
    }
  }
  return out;
}

/** Days before the event when the team in charge (taking turns) is told in its chat. */
const ROTATION_NOTICE_DAYS = 7;

/**
 * "Helpers from: taking turns": the team in charge this time gets a message in its chat a week before, once per
 * assignment (after a change the new team). No push to all parents; if places stay open, coaches and admins get the
 * usual "open places" and assign people. In the club's language (one chat message for everyone).
 */
async function rotationNotices(env: Env, today: string): Promise<number> {
  const rows = await all<GameRow & { block_id: number; rotate_team_id: number; label: string; mode: "onsite" | "task"; block_start: string; block_end: string }>(
    env.DB,
    `SELECT ${GAME_COLUMNS}, ed.id AS block_id, ed.rotate_team_id, dt.name AS label, dt.mode, ed.starts_at AS block_start, ed.ends_at AS block_end
       FROM events e JOIN event_duties ed ON ed.event_id = e.id JOIN duty_types dt ON dt.id = ed.duty_type_id LEFT ${FIRST_TEAM}
      WHERE e.starts_at >= ?1 AND e.starts_at < ?2 AND e.cancelled_at IS NULL
        AND ed.helper_mode = 'rotate' AND ed.rotate_team_id IS NOT NULL AND ed.slots > 0
        AND (ed.rotate_notified IS NULL OR ed.rotate_notified <> ed.rotate_team_id)`,
    `${today}T00:00`,
    `${addDays(today, ROTATION_NOTICE_DAYS + 1)}T00:00`,
  );
  for (const r of rows) {
    const label = r.label;
    const game = gameText(r);
    const from = shortTime(r.block_start);
    const until = shortTime(r.block_end);
    const text = r.mode === "onsite" ? t`It's your turn for ${label}: ${game}, ${from}–${until}. Sign up in the Helpers tab under “Help out”.` : t`It's your turn for ${label}: ${game}. Sign up in the Helpers tab under “Help out”.`;
    await postSystemMessage(env, [r.rotate_team_id], text);
    await run(env.DB, "UPDATE event_duties SET rotate_notified = rotate_team_id WHERE id = ?", r.block_id);
  }
  return rows.length;
}

/**
 * Assigned (a duty the coach gives out): the person learns it at once, over the channel of the reminder three days
 * before. A child is told through its parents too (young children mostly have no account).
 */
export async function sendDutyAssigned(env: Env, input: { blockId: number; personId: number; byName: string }): Promise<number> {
  const row = await first<GameRow & { label: string; block_start: string; block_end: string; mode: "onsite" | "task" }>(
    env.DB,
    `SELECT ${GAME_COLUMNS}, dt.name AS label, dt.mode, ed.starts_at AS block_start, ed.ends_at AS block_end
       FROM event_duties ed JOIN duty_types dt ON dt.id = ed.duty_type_id JOIN events e ON e.id = ed.event_id LEFT ${FIRST_TEAM}
      WHERE ed.id = ?`,
    input.blockId,
  );
  if (!row) return 0;
  const accounts = await all<{ id: number }>(
    env.DB,
    `SELECT id FROM accounts WHERE disabled_at IS NULL
        AND (person_id = ?1 OR person_id IN (SELECT guardian_id FROM guardianships WHERE child_id = ?1))`,
    input.personId,
  );
  if (!accounts.length) return 0;
  // Club event without a team: the club list
  const path = row.team_id ? `/helfer?mannschaft=${row.team_id}&spiel=${row.id}` : `/helfer?verein&spiel=${row.id}`;
  const label = row.label;
  const by = input.byName;
  const link = appLink(env, path);
  return deliver(env, accounts.map((a) => a.id), "duty_remind_3d", () => {
    const game = gameText(row);
    const from = shortTime(row.block_start);
    const until = shortTime(row.block_end);
    const what = row.mode === "onsite" ? t`${game}, ${from}–${until}` : game;
    return {
      title: t`Assigned: ${label}`,
      body: t`${what}. Assigned by ${by}. If you can't make it, withdraw in the helper plan.`,
      url: path,
      tag: `duty-assigned-${input.blockId}-${input.personId}`,
      mailSubject: t`Assigned: ${label}`,
      mailText: mailText(t`${by} assigned you to ${label}: ${what}.`, t`If you can't make it, withdraw in the helper plan: ${link}`),
    };
  });
}

/**
 * A coach reminds the families without a helper duty (Statistics → Helpers). Channel as "helpers wanted" (push,
 * mail if chosen). helped/total: how many families helped already, as an incentive; without names.
 */
export async function sendHelperReminder(
  env: Env,
  accountIds: number[],
  opts: { teamId: number; teamName: string; helped: number; total: number; parents: boolean; origin: string },
): Promise<number> {
  const path = `/helfer?mannschaft=${opts.teamId}`;
  const link = `${opts.origin}${path}`;
  const team = opts.teamName;
  const helped = opts.helped;
  const total = opts.total;
  return deliver(env, accountIds, "duty_open", () => {
    const body =
      helped > 0
        ? opts.parents
          ? t`${helped} of ${total} families have helped already. If the others can do it, so can you! Give yourselves a nudge and sign up for a duty.`
          : t`${helped} of ${total} in the team have helped already. If the others can do it, so can you! Give yourselves a nudge and sign up for a duty.`
        : t`Helpers are still needed for the next events. Give yourselves a nudge and sign up for a duty!`;
    return {
      title: t`Helpers wanted · ${team}`,
      body,
      url: path,
      tag: `stats-remind-${opts.teamId}`,
      mailSubject: t`Helpers wanted: ${team}`,
      mailText: mailText(body, t`To the helper plan: ${link}`),
    };
  });
}
