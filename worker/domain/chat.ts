// Bridge from the worker to the chat Durable Objects (one per team).
import type { NamedPerson } from "../../shared/names";
import { all, list } from "../lib/db";
import { utcIso } from "../lib/time";
import { loadClub } from "./club";

/**
 * Chat rooms live in the EU (messages from minors, GDPR).
 * Locally (workerd/Miniflare) there are no jurisdictions, so it works
 * without one there. This error does not occur in production.
 */
export function chatStub(env: Env, teamId: number) {
  const name = `team:${teamId}`;
  try {
    const eu = env.CHAT.jurisdiction("eu");
    return eu.get(eu.idFromName(name));
  } catch (err) {
    if (!(err instanceof Error && /not implemented in workerd/i.test(err.message))) throw err;
    return env.CHAT.get(env.CHAT.idFromName(name));
  }
}

/** Resolves to whether the room did it; a failure is logged, never thrown. */
async function callRoom(env: Env, teamId: number, path: string, body: unknown): Promise<boolean> {
  try {
    const res = await chatStub(env, teamId).fetch(`https://chat.internal${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-team-id": String(teamId) },
      body: JSON.stringify(body),
    });
    if (!res.ok) console.warn(`Chat ${path} for team ${teamId}: ${res.status}`);
    return res.ok;
  } catch (err) {
    console.warn(`Chat ${path} for team ${teamId} failed`, err);
    return false;
  }
}

/** System message in the team chat, e.g. when an event is cancelled. */
export async function postSystemMessage(env: Env, teamIds: number[], text: string, link?: string): Promise<void> {
  await Promise.all(teamIds.map((teamId) => callRoom(env, teamId, "/system", { text, link })));
}

/** A message of a person in one chat; only the public demo fills its chats this way. */
export async function postChatMessage(env: Env, teamId: number, author: { personId: number; name: string }, text: string): Promise<void> {
  await callRoom(env, teamId, "/post", { ...author, text });
}

export async function markFormerInChats(env: Env, teamIds: number[], personId: number): Promise<void> {
  await Promise.all(teamIds.map((teamId) => callRoom(env, teamId, "/former", { personId })));
}

/** Anonymise deleted persons in the chats (messages stay, reactions go). */
export async function forgetInChats(env: Env, teamIds: number[], personIds: number[]): Promise<void> {
  await Promise.all(teamIds.map((teamId) => callRoom(env, teamId, "/forget", { personIds })));
}

export async function setMuteInChat(env: Env, teamId: number, personId: number, muted: boolean): Promise<void> {
  await callRoom(env, teamId, "/mute", { personId, muted });
}

/** Disconnects parents who are only in the chat through their child (team without parents). */
export async function closeParentConnections(env: Env, teamId: number): Promise<void> {
  await callRoom(env, teamId, "/parents-off", {});
}

/** Disconnects these players from a team chat, so they reconnect with the limits of age class and team. */
export async function closeChildConnections(env: Env, teamId: number, personIds: number[]): Promise<void> {
  if (personIds.length) await callRoom(env, teamId, "/children-off", { personIds });
}

/** Members of a team's chat and the parents of its players where parents take part, to tell equal first names apart. */
export async function chatPeople(db: D1Database, teamId: number): Promise<NamedPerson[]> {
  const rows = await all<{ id: number; first_name: string; last_name: string | null }>(
    db,
    `SELECT p.id, p.first_name, p.last_name FROM team_memberships tm JOIN persons p ON p.id = tm.person_id AND p.is_former = 0 WHERE tm.team_id = ?1
     UNION
     SELECT gp.id, gp.first_name, gp.last_name FROM team_memberships tm JOIN teams t ON t.id = tm.team_id AND t.parents_enabled = 1
       JOIN guardianships g ON g.child_id = tm.person_id JOIN persons gp ON gp.id = g.guardian_id AND gp.is_former = 0
      WHERE tm.team_id = ?1 AND tm.role IN ('player', 'helper')`,
    teamId,
  );
  return rows.map((r) => ({ id: r.id, firstName: r.first_name, lastName: r.last_name }));
}

/** Rooms asked at the same time by the nightly clean-up. */
const EXPIRE_BATCH = 10;

/**
 * Nightly: messages older than the days the club chose leave the chats, with their reactions and mentions. 0 keeps
 * them until the season change. A room that does not answer is asked again the next night.
 */
export async function expireChats(env: Env, now: number): Promise<void> {
  const { chatDays } = await loadClub(env.DB);
  if (!chatDays) return;
  const before = utcIso(now - chatDays * 86_400_000);
  const teams = await all<{ team_id: number }>(env.DB, "SELECT team_id FROM chat_state WHERE last_message_id > cleared_to");
  for (let i = 0; i < teams.length; i += EXPIRE_BATCH) {
    await Promise.all(teams.slice(i, i + EXPIRE_BATCH).map((t) => callRoom(env, t.team_id, "/expire", { before })));
  }
}

export async function clearChats(env: Env, teamIds: number[]): Promise<void> {
  await Promise.all(teamIds.map((teamId) => callRoom(env, teamId, "/clear", {})));
}

/**
 * The chat of a team or group that is deleted: history gone, everyone disconnected. The next team created may get the
 * same number and with it this room. False when the room did not answer.
 */
export async function endChat(env: Env, teamId: number): Promise<boolean> {
  const cleared = await callRoom(env, teamId, "/clear", {});
  await callRoom(env, teamId, "/kick", { all: true });
  return cleared;
}

/**
 * Rights are checked when a chat connects. After a change of them (removed from a team, left the club, chat
 * permission of a child, guardianship, account, signed-out device, admin rights) the open sockets of these
 * people are closed with 4004; the app reconnects and gets the current rights or none. teamIds: only these
 * rooms, else all. withGuardians: also the parents, who read along through their child.
 */
export async function revalidateChatAccess(env: Env, input: { personIds: number[]; teamIds?: number[]; withGuardians?: boolean }): Promise<void> {
  try {
    await kickPersons(env, input);
  } catch (err) {
    // Runs after the response (waitUntil): a failure must not surface anywhere, the next connect checks anyway
    console.warn("Chat revalidation failed", err instanceof Error ? err.message : err);
  }
}

async function kickPersons(env: Env, input: { personIds: number[]; teamIds?: number[]; withGuardians?: boolean }): Promise<void> {
  if (!input.personIds.length) return;
  const ids = new Set(input.personIds);
  if (input.withGuardians) {
    const guardians = await all<{ guardian_id: number }>(env.DB, "SELECT guardian_id FROM guardianships WHERE child_id IN (SELECT value FROM json_each(?))", list(input.personIds));
    for (const g of guardians) ids.add(g.guardian_id);
  }
  const teamIds = input.teamIds ?? (await all<{ id: number }>(env.DB, "SELECT id FROM teams")).map((r) => r.id);
  await Promise.all(teamIds.map((teamId) => callRoom(env, teamId, "/kick", { personIds: [...ids] })));
}

/** Everyone in these rooms reconnects, e.g. after the season change or new child limits of the age classes. */
export async function reconnectChats(env: Env, teamIds?: number[]): Promise<void> {
  let ids = teamIds;
  try {
    ids ??= (await all<{ id: number }>(env.DB, "SELECT id FROM teams")).map((r) => r.id);
  } catch (err) {
    console.warn("Chat reconnect failed", err instanceof Error ? err.message : err);
    return;
  }
  await Promise.all(ids.map((teamId) => callRoom(env, teamId, "/kick", { all: true })));
}
