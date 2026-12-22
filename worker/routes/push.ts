import { t } from "@lingui/core/macro";
import { Hono } from "hono";
import { z } from "zod";
import { type AppEnv, requireActor } from "../app";
import { deviceLabel } from "../auth/session";
import { badgeCount } from "../domain/badge";
import { enqueuePush, pushConfigured } from "../domain/notify";
import { run, stmt } from "../lib/db";
import { isPushService } from "../lib/webpush";
import { conflict, parse, readJson } from "../lib/http";

export const pushRoutes = new Hono<AppEnv>();

/** Count for the app icon: unread mentions and open requests. */
pushRoutes.get("/badge", async (c) => {
  const actor = requireActor(c);
  return c.json(await badgeCount(c.env.DB, actor.accountId));
});

pushRoutes.get("/push/config", (c) => {
  requireActor(c);
  return c.json({ publicKey: c.env.VAPID_PUBLIC_KEY || null, enabled: pushConfigured(c.env) });
});

/** Devices with push per access: a new one replaces the oldest */
export const MAX_PUSH_DEVICES = 5;
/** Test notifications per access within TEST_WINDOW seconds */
const TESTS_PER_WINDOW = 5;
const TEST_WINDOW = 600;

const subscriptionSchema = z.object({
  endpoint: z
    .string()
    .max(1000)
    .refine((u) => /^https:\/\/[^\s]+$/.test(u), { error: () => t`Invalid push endpoint` })
    // Only the browsers' push services (lib/webpush.ts, PUSH_SERVICES)
    .refine(isPushService, { error: () => t`Notifications through this browser's push service are not supported. Please use another browser for them.` }),
  keys: z.object({
    p256dh: z.string().regex(/^[A-Za-z0-9_-]{80,100}={0,2}$/, { error: () => t`Invalid key` }),
    auth: z.string().regex(/^[A-Za-z0-9_-]{16,32}={0,2}$/, { error: () => t`Invalid key` }),
  }),
});

pushRoutes.post("/push/subscriptions", async (c) => {
  const actor = requireActor(c);
  const input = parse(subscriptionSchema, await readJson(c.req.raw));
  const db = c.env.DB;
  // The endpoint alone is no proof: another account takes over a subscription only with the same keys, i.e. from the
  // same browser (a shared device where someone else signs in). Otherwise the device would silently lose its pushes.
  const [saved] = await db.batch<{ account_id: number }>([
    stmt(
      db,
      `INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth, device_label, session_id) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET account_id = excluded.account_id, p256dh = excluded.p256dh,
         auth = excluded.auth, device_label = excluded.device_label, session_id = excluded.session_id
        WHERE push_subscriptions.account_id = excluded.account_id
           OR (push_subscriptions.p256dh = excluded.p256dh AND push_subscriptions.auth = excluded.auth)
       RETURNING account_id`,
      actor.accountId,
      input.endpoint,
      input.keys.p256dh.replace(/=+$/, ""),
      input.keys.auth.replace(/=+$/, ""),
      deviceLabel(c.req.header("user-agent") ?? null),
      // Signing this device out ends its notifications (auth/session.ts, DELETE /me/sessions/:id)
      actor.session.id,
    ),
    // The app's address as contact for the push services while ORIGIN is empty (workers.dev)
    stmt(
      db,
      "INSERT INTO app_meta (key, value) VALUES ('app_origin', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      new URL(c.req.url).origin,
    ),
  ]);
  if (!saved?.results.length) throw conflict(t`This device is registered for another account. Please turn notifications off and on again.`, "endpoint_taken");
  // At most MAX_PUSH_DEVICES per access: this device and the newest others stay
  await run(
    db,
    `DELETE FROM push_subscriptions WHERE account_id = ?1 AND endpoint <> ?2
        AND id NOT IN (SELECT id FROM push_subscriptions WHERE account_id = ?1 AND endpoint <> ?2 ORDER BY id DESC LIMIT ?3)`,
    actor.accountId,
    input.endpoint,
    MAX_PUSH_DEVICES - 1,
  );
  return c.json({ ok: true }, 201);
});

pushRoutes.delete("/push/subscriptions", async (c) => {
  const actor = requireActor(c);
  const { endpoint } = parse(z.object({ endpoint: z.string().max(1000) }), await readJson(c.req.raw));
  await run(c.env.DB, "DELETE FROM push_subscriptions WHERE endpoint = ? AND account_id = ?", endpoint, actor.accountId);
  return c.json({ ok: true });
});

pushRoutes.post("/push/test", async (c) => {
  const actor = requireActor(c);
  if (!pushConfigured(c.env)) throw conflict(t`Push is not set up on the server yet (VAPID keys missing).`);
  // Each test is a push to every device of the access: a handful per ten minutes is plenty
  const key = `push-test:${actor.accountId}`;
  const count = Number((await c.env.KV.get(key)) ?? 0);
  if (count >= TESTS_PER_WINDOW) throw conflict(t`Several test notifications have just been sent. Please wait a few minutes.`, "rate_limited");
  await c.env.KV.put(key, String(count + 1), { expirationTtl: TEST_WINDOW });
  const sent = await enqueuePush(c.env, [actor.accountId], () => ({
    title: t`Test notification`,
    body: t`Push works. This is how you hear about new events and cancellations.`,
    url: "/profil",
    tag: "test",
  }));
  if (!sent) throw conflict(t`No device is registered for push on this account yet.`);
  return c.json({ ok: true });
});
