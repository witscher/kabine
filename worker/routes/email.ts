import { t } from "@lingui/core/macro";
// Sign-in and address confirmation by e-mail code or link.
import { type Context, Hono } from "hono";
import { z } from "zod";
import { type AppEnv, requireActor } from "../app";
import { createSession, sessionCookie } from "../auth/session";
import { relyingParty } from "../auth/webauthn";
import { bookUnknownAddress, checkEmailCode, type EmailCodeRow, emailSchema, expireVerifyCodes, issueEmailCode, mailErrorText, markEmailCodeUsed } from "../domain/email-login";
import { all, batch, first, run, stmt } from "../lib/db";
import { badRequest, conflict, gone, parse, readJson } from "../lib/http";
import { recordServerError } from "../lib/server-errors";
import { MailNotConfigured } from "../domain/mail";
import { utcIso } from "../lib/time";
import { finishJoin, type JoinContext, PLAYER_JOIN_SIGNED_IN } from "./join";

export const emailRoutes = new Hono<AppEnv>();

function ipOf(request: Request): string | null {
  return request.headers.get("cf-connecting-ip");
}

/** Request a code. The response does not reveal whether the address is known. */
emailRoutes.post("/auth/email/start", async (c) => {
  const { email } = parse(z.object({ email: emailSchema }), await readJson(c.req.raw));
  const known = await first<{ n: number }>(
    c.env.DB,
    `SELECT count(*) AS n FROM accounts a JOIN persons p ON p.id = a.person_id
      WHERE a.email = ? AND a.email_verified_at IS NOT NULL AND a.disabled_at IS NULL AND p.is_former = 0`,
    email,
  );
  // Counts against the same limits as a known address, so "too many" does not tell who is in the club
  if (!known?.n) return c.json({ requestId: await bookUnknownAddress(c.env, { address: email, ip: ipOf(c.req.raw) }) });
  const requestId = await issueEmailCode(c.env, {
    purpose: "login",
    email,
    origin: relyingParty(c.env, c.req.raw).origin,
    ip: ipOf(c.req.raw),
    // A failed e-mail does not show in the answer either
    background: (sending) =>
      c.executionCtx.waitUntil(
        sending.catch(async (err: unknown) => {
          console.error("Sign-in e-mail not sent", mailErrorText(err));
          // Sending that is not set up is a setting of the club, not a server error
          if (!(err instanceof MailNotConfigured)) await recordServerError(c.env, "Sign-in e-mail", new Error(mailErrorText(err)));
        }),
      ),
  });
  return c.json({ requestId });
});

const verifySchema = z.union([
  z.object({ requestId: z.string().min(10).max(64), code: z.string().trim().min(4).max(12), accountId: z.number().int().positive().optional() }),
  z.object({ token: z.string().min(10).max(100), accountId: z.number().int().positive().optional() }),
]);

async function startSession(c: Context<AppEnv>, accountId: number) {
  const session = await createSession(c.env.DB, accountId, c.req.header("user-agent") ?? null);
  c.header("Set-Cookie", sessionCookie(session.token, session.expiresAt), { append: true });
}

/** Redeem a code or link: sign in, create access or confirm the address. */
emailRoutes.post("/auth/email/verify", async (c) => {
  const input = parse(verifySchema, await readJson(c.req.raw));
  const row: EmailCodeRow = await checkEmailCode(c.env, "token" in input ? { token: input.token } : { requestId: input.requestId, code: input.code });

  const sms = row.channel === "sms";
  if (row.purpose === "login") {
    const accounts = await all<{ id: number; first_name: string; last_name: string | null }>(
      c.env.DB,
      sms
        ? `SELECT a.id, p.first_name, p.last_name FROM accounts a JOIN persons p ON p.id = a.person_id
            WHERE a.phone = ? AND a.phone_verified_at IS NOT NULL AND a.disabled_at IS NULL AND p.is_former = 0
            ORDER BY p.first_name, a.id`
        : `SELECT a.id, p.first_name, p.last_name FROM accounts a JOIN persons p ON p.id = a.person_id
            WHERE a.email = ? AND a.email_verified_at IS NOT NULL AND a.disabled_at IS NULL AND p.is_former = 0
            ORDER BY p.first_name, a.id`,
      row.email,
    );
    if (!accounts.length) throw gone(t`There is no longer any access for this address.`, "code_invalid");
    // Several accesses with the same address (e.g. a family): let them choose first
    if (accounts.length > 1 && !input.accountId) {
      return c.json({ choose: accounts.map((a) => ({ accountId: a.id, firstName: a.first_name, lastName: a.last_name })) });
    }
    const account = accounts.find((a) => a.id === (input.accountId ?? accounts[0]!.id));
    if (!account) throw badRequest(t`Invalid selection.`);
    await markEmailCodeUsed(c.env.DB, row.id);
    await startSession(c, account.id);
    return c.json({ ok: true, kind: "login" });
  }

  if (row.purpose === "join") {
    const context = JSON.parse(row.context!) as JoinContext;
    // Code requested while signed out, redeemed after signing in: the player link is not for a signed-in device
    if (context.kind === "player" && c.get("actor")) throw conflict(PLAYER_JOIN_SIGNED_IN(), "signed_in");
    await markEmailCodeUsed(c.env.DB, row.id);
    const accountId = await finishJoin(c.env, c.req.raw, context, null, true);
    await startSession(c, accountId);
    return c.json({ ok: true, kind: "join" });
  }

  // Confirm the address or phone number: only now does it replace the one confirmed before. Codes for an address
  // changed or removed since then are expired (expireVerifyCodes).
  await markEmailCodeUsed(c.env.DB, row.id);
  const res = await run(
    c.env.DB,
    sms ? "UPDATE accounts SET phone = ?1, phone_verified_at = ?2 WHERE id = ?3" : "UPDATE accounts SET email = ?1, email_verified_at = ?2 WHERE id = ?3",
    row.email,
    utcIso(),
    row.account_id,
  );
  if (!res.meta.changes) throw gone(t`The address has been changed in the meantime. Please confirm the new address.`, "code_invalid");
  return c.json({ ok: true, kind: "verify" });
});

/**
 * Set or change the own address. It applies to sign-in only after confirmation; until then a confirmed one stays, so a
 * typo or a mail that does not arrive locks nobody out.
 */
emailRoutes.put("/me/email", async (c) => {
  const actor = requireActor(c);
  const { email } = parse(z.object({ email: emailSchema }), await readJson(c.req.raw));
  const current = await first<{ email: string | null; email_verified_at: string | null }>(
    c.env.DB,
    "SELECT email, email_verified_at FROM accounts WHERE id = ?",
    actor.accountId,
  );
  if (current?.email === email && current.email_verified_at) return c.json({ ok: true, verified: true });
  await batch(c.env.DB, [
    stmt(c.env.DB, "UPDATE accounts SET email = ? WHERE id = ? AND email_verified_at IS NULL", email, actor.accountId),
    expireVerifyCodes(c.env.DB, actor.accountId, { channel: "email", except: email }),
  ]);
  const requestId = await issueEmailCode(c.env, {
    purpose: "verify",
    email,
    accountId: actor.accountId,
    origin: relyingParty(c.env, c.req.raw).origin,
    ip: ipOf(c.req.raw),
  });
  return c.json({ ok: true, verified: false, requestId });
});

emailRoutes.delete("/me/email", async (c) => {
  const actor = requireActor(c);
  const passkeys = await first<{ n: number }>(c.env.DB, "SELECT count(*) AS n FROM passkeys WHERE account_id = ?", actor.accountId);
  if (!passkeys?.n) throw conflict(t`Without a passkey, the e-mail address is your only way into the app. Set up a passkey first.`);
  await batch(c.env.DB, [
    stmt(c.env.DB, "UPDATE accounts SET email = NULL, email_verified_at = NULL WHERE id = ?", actor.accountId),
    expireVerifyCodes(c.env.DB, actor.accountId, { channel: "email" }),
  ]);
  return c.json({ ok: true });
});
