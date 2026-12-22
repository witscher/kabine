import { badgeCount } from "./domain/badge";
import { enterClubContext } from "./domain/club";
import { ensureInstanceSecrets } from "./lib/instance-secrets";
import { type PushJob, pushConfigured } from "./domain/notify";
import { all, first, list, run } from "./lib/db";
import { recordServerError } from "./lib/server-errors";
import { isPushService, loadVapid, type PushSubscriptionRow, sendWebPush } from "./lib/webpush";
import { utcIso } from "./lib/time";

/**
 * Sender contact for the push services (VAPID "sub"): the app's address, not a
 * personal e-mail. Without ORIGIN, the address under which a device last
 * registered for push. Without a registration there is nothing to send.
 */
export async function vapidSubject(env: Env): Promise<string | null> {
  if (env.ORIGIN) return env.ORIGIN;
  return (await first<{ value: string }>(env.DB, "SELECT value FROM app_meta WHERE key = 'app_origin'"))?.value ?? null;
}

export async function handleQueue(batch: MessageBatch<PushJob>, env: Env): Promise<void> {
  await ensureInstanceSecrets(env);
  const subject = pushConfigured(env) ? await vapidSubject(env) : null;
  if (!subject) {
    batch.ackAll();
    return;
  }
  const vapid = await loadVapid(env.VAPID_PUBLIC_KEY!, env.VAPID_PRIVATE_KEY!, subject);
  // The badge counts need the club's time zone and switched-on modules (worker/module-api.ts, badgeCount)
  await enterClubContext(env.DB);

  for (const message of batch.messages) {
    const job = message.body;
    try {
      const rows = await all<PushSubscriptionRow & { account_id: number }>(
        env.DB,
        job.subscriptionIds
          ? "SELECT id, account_id, endpoint, p256dh, auth FROM push_subscriptions WHERE account_id IN (SELECT value FROM json_each(?1)) AND id IN (SELECT value FROM json_each(?2))"
          : "SELECT id, account_id, endpoint, p256dh, auth FROM push_subscriptions WHERE account_id IN (SELECT value FROM json_each(?1))",
        list(job.accountIds),
        ...(job.subscriptionIds ? [list(job.subscriptionIds)] : []),
      );
      // Subscriptions from before the check of the push service: nothing goes to other addresses, they are dropped
      const foreign = rows.filter((s) => !isPushService(s.endpoint)).map((s) => s.id);
      if (foreign.length) await run(env.DB, "DELETE FROM push_subscriptions WHERE id IN (SELECT value FROM json_each(?))", list(foreign));
      const subs = rows.filter((s) => isPushService(s.endpoint));
      // Every push carries the current count for the app icon (different per account)
      const payloads = new Map<number, string>();
      for (const accountId of new Set(subs.map((s) => s.account_id))) {
        const badge = await badgeCount(env.DB, accountId).catch(() => null);
        payloads.set(accountId, JSON.stringify(badge ? { ...job.payload, badge: badge.count } : job.payload));
      }
      const outcomes = await Promise.all(
        subs.map(async (s) => {
          try {
            return { id: s.id, outcome: await sendWebPush(s, payloads.get(s.account_id)!, vapid, { urgency: job.payload.tag?.startsWith("chat") ? "normal" : "high" }) };
          } catch (err) {
            console.warn("Push failed", err);
            return { id: s.id, outcome: "failed" as const };
          }
        }),
      );
      // The pushes are out: if the bookkeeping fails, the job must not run again and send them a second time
      try {
        const gone = outcomes.filter((o) => o.outcome === "gone").map((o) => o.id);
        if (gone.length) await run(env.DB, "DELETE FROM push_subscriptions WHERE id IN (SELECT value FROM json_each(?))", list(gone));
        const sent = outcomes.filter((o) => o.outcome === "sent").map((o) => o.id);
        if (sent.length) await run(env.DB, "UPDATE push_subscriptions SET last_used_at = ? WHERE id IN (SELECT value FROM json_each(?))", utcIso(), list(sent));
        // Try again only the devices whose push service asked for it: the others already have the push
        const retry = outcomes.filter((o) => o.outcome === "retry").map((o) => o.id);
        const attempt = job.attempt ?? 1;
        if (retry.length && attempt < 3) {
          await env.PUSH_QUEUE.send({ ...job, subscriptionIds: retry, attempt: attempt + 1 }, { delaySeconds: 30 * attempt });
        }
      } catch (err) {
        console.error("Push bookkeeping failed", err);
        await recordServerError(env, "Push queue", err).catch(() => undefined);
      }
      message.ack();
    } catch (err) {
      console.error("Push job failed", err);
      await recordServerError(env, "Push queue", err);
      message.retry({ delaySeconds: 60 });
    }
  }
}
