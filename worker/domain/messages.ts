// One-way messages (docs/dev/design.md, "Messages"): admins write to the whole club or to teams and groups, a module
// to accounts it chooses (the creator of a poll to everyone who voted, through worker/module-api.ts). No replies and
// no conversations. Recipients are fixed when the message is sent; the sender is not among them and sees only how
// many have read it. Push to every recipient, the unread ones count on the app icon. Deleted after 90 days
// (worker/cron.ts, cleanup), not in the export.
import { t } from "@lingui/core/macro";
import { all, batch, first, list, run, SHORT_NAME_SQL, stmt } from "../lib/db";
import { badRequest } from "../lib/http";
import { utcIso } from "../lib/time";
import type { Actor } from "../auth/actor";
import { enqueuePush } from "./notify";

export const MESSAGE_MAX_LENGTH = 1000;
/** Kept this long, then the nightly cleanup deletes them (privacy page). */
export const MESSAGE_DAYS = 90;
/** Recipients per INSERT (one JSON parameter each). */
const RECIPIENT_CHUNK = 500;

/** A message as its recipient sees it (Profile → Messages). */
export interface ReceivedMessage {
  id: number;
  kind: string;
  /** "First L." of the sender; null once the person is deleted. */
  senderName: string | null;
  /** What it is about: team names, a poll's title, "Whole club". */
  context: string;
  text: string;
  createdAt: string;
  read: boolean;
}

/** A sent message with counts only, never names (the admin page, a poll's page). */
export interface SentMessage {
  id: number;
  senderName: string | null;
  context: string;
  text: string;
  createdAt: string;
  recipients: number;
  read: number;
}

export interface NewMessage {
  /** 'club', 'teams', or what a module sends ('poll'). */
  kind: string;
  sender: { accountId: number; personId: number; name: string };
  /** Shown after the sender's name, e.g. the poll's title; null: the whole club. */
  context: string | null;
  text: string;
  /** Who gets it. The sender, disabled or former accounts and accesses still waiting for approval are left out. */
  accountIds: readonly number[];
}

/** The sender of a message, as NewMessage needs it: "First L." as in the chat. */
export function messageSender(actor: Actor): NewMessage["sender"] {
  return { accountId: actor.accountId, personId: actor.personId, name: actor.lastName ? `${actor.firstName} ${actor.lastName.charAt(0)}.` : actor.firstName };
}

function contextLabel(context: string | null): string {
  return context ?? t`Whole club`;
}

/** Checks the text: trimmed, not empty, at most MESSAGE_MAX_LENGTH characters. */
export function messageText(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) throw badRequest(t`Please write a message.`, "empty");
  const max = MESSAGE_MAX_LENGTH;
  if (trimmed.length > max) throw badRequest(t`The message is too long (at most ${max} characters).`, "too_long");
  return trimmed;
}

/**
 * Sends a message: stores it with its recipients and pushes it to them. Fails with `no_recipients` when nobody is left
 * to get it (e.g. a poll nobody voted in yet).
 */
export async function sendMessage(env: Env, input: NewMessage): Promise<{ id: number; recipients: number }> {
  const db = env.DB;
  const text = messageText(input.text);
  const recipients = (
    await all<{ id: number }>(
      db,
      `SELECT a.id FROM accounts a JOIN persons p ON p.id = a.person_id
        WHERE a.id IN (SELECT value FROM json_each(?1)) AND a.id <> ?2 AND a.disabled_at IS NULL AND p.is_former = 0
          -- An access waiting for a coach's approval sees nothing yet (worker/domain/join-requests.ts)
          AND NOT EXISTS (SELECT 1 FROM join_requests jr WHERE jr.person_id = a.person_id AND jr.new_access = 1)`,
      list([...new Set(input.accountIds)]),
      input.sender.accountId,
    )
  ).map((r) => r.id);
  if (!recipients.length) throw badRequest(t`Nobody would get this message yet.`, "no_recipients");
  const row = await first<{ id: number }>(
    db,
    "INSERT INTO messages (kind, sender_id, context, body) VALUES (?, ?, ?, ?) RETURNING id",
    input.kind,
    input.sender.personId,
    input.context,
    text,
  );
  const id = row!.id;
  const chunks: number[][] = [];
  for (let i = 0; i < recipients.length; i += RECIPIENT_CHUNK) chunks.push(recipients.slice(i, i + RECIPIENT_CHUNK));
  try {
    await batch(
      db,
      chunks.map((chunk) => stmt(db, "INSERT OR IGNORE INTO message_recipients (account_id, message_id) SELECT value, ? FROM json_each(?)", id, list(chunk))),
    );
  } catch (err) {
    // Not half sent: without its recipients the message goes again
    await run(db, "DELETE FROM messages WHERE id = ?", id);
    throw err;
  }
  const sender = input.sender.name;
  await enqueuePush(env, recipients, () => {
    const about = contextLabel(input.context);
    return { title: `${sender} · ${about}`, body: text.slice(0, 200), url: "/mitteilungen", tag: `message-${id}` };
  });
  return { id, recipients: recipients.length };
}

/** The latest messages of an account, newest first. */
export async function receivedMessages(db: D1Database, accountId: number, limit = 100): Promise<ReceivedMessage[]> {
  const rows = await all<{ id: number; kind: string; sender: string | null; context: string | null; body: string; created_at: string; read_at: string | null }>(
    db,
    `SELECT m.id, m.kind, ${SHORT_NAME_SQL("p")} AS sender, m.context, m.body, m.created_at, r.read_at
       FROM message_recipients r JOIN messages m ON m.id = r.message_id LEFT JOIN persons p ON p.id = m.sender_id
      WHERE r.account_id = ? ORDER BY r.message_id DESC LIMIT ?`,
    accountId,
    limit,
  );
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    senderName: r.sender,
    context: contextLabel(r.context),
    text: r.body,
    createdAt: r.created_at,
    read: r.read_at != null,
  }));
}

export async function unreadMessages(db: D1Database, accountId: number): Promise<number> {
  return (await first<{ n: number }>(db, "SELECT COUNT(*) AS n FROM message_recipients WHERE account_id = ? AND read_at IS NULL", accountId))?.n ?? 0;
}

/** Marks the account's messages up to this id as read (what the list showed). */
export async function markMessagesRead(db: D1Database, accountId: number, upToId: number): Promise<void> {
  await run(db, "UPDATE message_recipients SET read_at = ? WHERE account_id = ? AND message_id <= ? AND read_at IS NULL", utcIso(), accountId, upToId);
}

const SENT_SQL = (where: string) =>
  `SELECT m.id, ${SHORT_NAME_SQL("p")} AS sender, m.context, m.body, m.created_at,
          (SELECT COUNT(*) FROM message_recipients r WHERE r.message_id = m.id) AS recipients,
          (SELECT COUNT(*) FROM message_recipients r WHERE r.message_id = m.id AND r.read_at IS NOT NULL) AS read
     FROM messages m LEFT JOIN persons p ON p.id = m.sender_id
    WHERE ${where} ORDER BY m.id DESC LIMIT 50`;

type SentRow = { id: number; sender: string | null; context: string | null; body: string; created_at: string; recipients: number; read: number };

function toSent(r: SentRow): SentMessage {
  return { id: r.id, senderName: r.sender, context: contextLabel(r.context), text: r.body, createdAt: r.created_at, recipients: r.recipients, read: r.read };
}

/** Sent messages with read counts: these ids (a module's own, e.g. those of a poll), newest first. */
export async function sentMessages(db: D1Database, ids: readonly number[]): Promise<SentMessage[]> {
  if (!ids.length) return [];
  return (await all<SentRow>(db, SENT_SQL("m.id IN (SELECT value FROM json_each(?))"), list(ids))).map(toSent);
}

/** The admins' messages (whole club, teams), newest first. */
export async function adminMessages(db: D1Database): Promise<SentMessage[]> {
  return (await all<SentRow>(db, SENT_SQL("m.kind IN ('club', 'teams')"))).map(toSent);
}

/** Every active account of the club; sendMessage leaves out who may not get it. */
export async function clubAccounts(db: D1Database): Promise<number[]> {
  return (await all<{ id: number }>(db, "SELECT id FROM accounts")).map((r) => r.id);
}

/** Members of these teams and groups, plus the parents of their members where parents are involved. */
export async function teamAccounts(db: D1Database, teamIds: readonly number[]): Promise<number[]> {
  const rows = await all<{ id: number }>(
    db,
    `WITH members(person_id, parents) AS (
        SELECT tm.person_id, t.parents_enabled FROM team_memberships tm JOIN teams t ON t.id = tm.team_id
         WHERE tm.team_id IN (SELECT value FROM json_each(?))
      )
      SELECT a.id FROM members m JOIN accounts a ON a.person_id = m.person_id
      UNION
      SELECT a.id FROM members m JOIN guardianships g ON g.child_id = m.person_id JOIN accounts a ON a.person_id = g.guardian_id
       WHERE m.parents = 1`,
    list(teamIds),
  );
  return rows.map((r) => r.id);
}

/** Nightly cleanup: messages older than MESSAGE_DAYS, with their recipients (ON DELETE CASCADE). */
export function expiredMessages(db: D1Database, now: number): D1PreparedStatement {
  return stmt(db, "DELETE FROM messages WHERE created_at < ?", utcIso(now - MESSAGE_DAYS * 86_400_000));
}
