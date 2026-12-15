// Messages (worker/domain/messages.ts): the own list under Profile → Messages, and admins writing to the whole club
// or to teams and groups. One-way: there is no route to answer.
import { t } from "@lingui/core/macro";
import { Hono } from "hono";
import { z } from "zod";
import { type AppEnv, requireActor } from "../app";
import { requireAdmin } from "../auth/actor";
import { adminMessages, clubAccounts, MESSAGE_MAX_LENGTH, markMessagesRead, messageSender, receivedMessages, sendMessage, teamAccounts, unreadMessages } from "../domain/messages";
import { all, list } from "../lib/db";
import { badRequest, parse, readJson } from "../lib/http";

export const messageRoutes = new Hono<AppEnv>();

messageRoutes.get("/messages", async (c) => {
  const actor = requireActor(c);
  return c.json({ messages: await receivedMessages(c.env.DB, actor.accountId) });
});

messageRoutes.get("/messages/unread", async (c) => {
  const actor = requireActor(c);
  return c.json({ unread: await unreadMessages(c.env.DB, actor.accountId) });
});

/** The list was shown: everything up to its newest message is read. */
messageRoutes.post("/messages/read", async (c) => {
  const actor = requireActor(c);
  const { upToId } = parse(z.object({ upToId: z.number().int().nonnegative() }), await readJson(c.req.raw));
  await markMessagesRead(c.env.DB, actor.accountId, upToId);
  return c.json({ unread: await unreadMessages(c.env.DB, actor.accountId) });
});

messageRoutes.get("/admin/messages", async (c) => {
  requireAdmin(requireActor(c));
  return c.json({ messages: await adminMessages(c.env.DB) });
});

const adminMessageSchema = z.object({
  text: z.string().max(MESSAGE_MAX_LENGTH + 100),
  /** Teams and groups; empty: the whole club. */
  teamIds: z.array(z.number().int().positive()).max(200),
});

/** A message from an admin to the whole club, or to the members of teams and groups and their parents. */
messageRoutes.post("/admin/messages", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const input = parse(adminMessageSchema, await readJson(c.req.raw));
  const db = c.env.DB;
  const ids = [...new Set(input.teamIds)];
  let context: string | null = null;
  let accountIds: number[];
  if (ids.length) {
    const teams = await all<{ name: string }>(db, "SELECT name FROM teams WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name", list(ids));
    if (teams.length !== ids.length) throw badRequest(t`At least one of the teams does not exist.`);
    context = teams.map((x) => x.name).join(", ");
    accountIds = await teamAccounts(db, ids);
  } else {
    accountIds = await clubAccounts(db);
  }
  const sent = await sendMessage(c.env, { kind: ids.length ? "teams" : "club", sender: messageSender(actor), context, text: input.text, accountIds });
  return c.json(sent, 201);
});
