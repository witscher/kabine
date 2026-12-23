import { t } from "@lingui/core/macro";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../app";
import { requireActor } from "../app";
import { assertInviteAllowed } from "../auth/owner";
import { createSession, sessionCookie } from "../auth/session";
import { finishRegistration, newWebauthnUserId, relyingParty, startRegistration } from "../auth/webauthn";
import { loadClub, rememberOrigin, saveClub } from "../domain/club";
import { emailSchema, expireVerifyCodes, issueEmailCode, mailer, mailErrorText } from "../domain/email-login";
import { assertGroupLinkAllowed, assertGuardianCapacity, MAX_GUARDIANS, findValidInvite, type InviteRow, isGroupLink } from "../domain/invites";
import { needsApproval, notifyGroupJoin, parentRequestStmts, personalLinkApproves, playerRequestStmt, privilegedSql } from "../domain/join-requests";
import { NO_CHILD_ACCOUNT, teamLimits } from "../domain/child-limits";
import { safeEqual } from "../lib/crypto";
import { all, first, list, run, stmt } from "../lib/db";
import { ApiError, badRequest, conflict, forbidden, gone, lineText, parse, readJson } from "../lib/http";
import { utcIso } from "../lib/time";
import { linkNames } from "../../shared/names";
import { ownNameStyle } from "../domain/club";
import { insertPasskey } from "./auth";
import { currentLocale, withLocale } from "../i18n";
import { revalidateChatAccess } from "../domain/chat";
import { audit } from "../domain/audit";

/** email: address for sign-in. Required as soon as a new access is created. */
export type JoinContext =
  | { kind: "player"; inviteId: number; personId: number; userId: string; email: string | null }
  | { kind: "parent"; inviteId: number; firstName: string; lastName: string; childIds: number[]; userId: string; email: string | null }
  | {
      kind: "personal";
      inviteId: number;
      personId: number;
      accountId: number | null;
      userId: string;
      revokeExisting: boolean;
      email: string | null;
    }
  /** personId null: a fresh installation; the first admin is created from newPerson once the passkey exists. */
  | { kind: "bootstrap"; personId: number | null; newPerson: { firstName: string; lastName: string } | null; userId: string; email: string | null };

function fullName(first: string, last: string | null): string {
  return last ? `${first} ${last}` : first;
}

async function teamName(db: D1Database, teamId: number): Promise<string> {
  return (await first<{ name: string }>(db, "SELECT name FROM teams WHERE id = ?", teamId))?.name ?? "";
}

/**
 * The team's players a link may offer. A group link (the team's player or parent link) never offers admins and people
 * with a coach or staff role: they need a personal link (docs/dev/security.md, rule 30).
 */
async function teamPlayers(db: D1Database, invite: Pick<InviteRow, "kind" | "person_id" | "team_id">) {
  return all<{ id: number; first_name: string; last_name: string | null; birth_year: number | null; has_account: number; guardians: number }>(
    db,
    `SELECT p.id, p.first_name, p.last_name, p.birth_year, EXISTS (SELECT 1 FROM accounts a WHERE a.person_id = p.id) AS has_account,
            (SELECT count(*) FROM guardianships g WHERE g.child_id = p.id) AS guardians
       FROM team_memberships tm JOIN persons p ON p.id = tm.person_id
      WHERE tm.team_id = ? AND tm.role = 'player' AND p.is_former = 0${isGroupLink(invite) ? ` AND NOT ${privilegedSql("p.id")}` : ""}
      ORDER BY p.first_name, p.last_name, p.id`,
    invite.team_id,
  );
}

const PERSONAL_LINK_NEEDED = () => t`This person sets up their access with a personal link. Please ask your coach.`;

const nameSchema = lineText().min(1, { error: () => t`Please enter a name.` }).max(50, { error: () => t`The name is too long.` });
const tokenSchema = z.object({ token: z.string().min(1) });
const verifySchema = z.object({ challengeId: z.string().min(1), response: z.record(z.string(), z.unknown()) });

export const joinRoutes = new Hono<AppEnv>();

joinRoutes.post("/join/info", async (c) => {
  const { token } = parse(tokenSchema, await readJson(c.req.raw));
  const invite = await findValidInvite(c.env, token);
  const actor = c.get("actor");
  const loggedInAs = actor ? fullName(actor.firstName, actor.lastName) : null;

  if (invite.kind === "player" || invite.kind === "parent") {
    // Older player links of a team without children's own access no longer work
    if (invite.kind === "player" && !(await teamLimits(c.env.DB, invite.team_id!)).account) throw conflict(NO_CHILD_ACCOUNT(), "no_child_account");
    const players = await teamPlayers(c.env.DB, invite);
    const linked = actor
      ? new Set(
          (
            await all<{ child_id: number }>(c.env.DB, "SELECT child_id FROM guardianships WHERE guardian_id = ?", actor.personId)
          ).map((g) => g.child_id),
        )
      : new Set<number>();
    // Anyone holding the link sees this list, also without login: at most the initial
    const names = linkNames(players, ownNameStyle());
    const persons = players.map((p, i) => ({
      id: p.id,
      name: names[i]!,
      taken: invite.kind === "player" ? p.has_account === 1 : false,
      linkedToMe: linked.has(p.id),
    }));
    // A parent link for one child shows only that child, and says early when two parents are already linked
    const child = forOneChild(invite);
    if (child != null) {
      if (!persons.some((p) => p.id === child)) throw gone(CHILD_GONE(), "child_gone");
      await assertGuardianCapacity(c.env.DB, [child], actor?.personId ?? null);
    }
    // A group link with nobody left to pick says so, instead of an empty choice
    if (child == null) {
      const open = players.filter((p) => (invite.kind === "player" ? p.has_account !== 1 : p.guardians < MAX_GUARDIANS || linked.has(p.id)));
      if (!open.length) {
        throw conflict(
          invite.kind === "player"
            ? t`Everyone in this team already has an access. Ask your coach for a personal link.`
            : t`Every child in this team already has two parents in the app. Please contact the coaches.`,
          "nobody_left",
        );
      }
    }
    return c.json({
      kind: invite.kind,
      team: { id: invite.team_id, name: await teamName(c.env.DB, invite.team_id!) },
      expiresAt: invite.expires_at,
      loggedInAs,
      forChild: child != null,
      // Once the team is set up, a join through its group link waits for a coach
      approval: child == null && (await needsApproval(c.env.DB, invite.team_id!, invite.kind)),
      persons: child != null ? persons.filter((p) => p.id === child) : persons,
    });
  }

  await assertInviteAllowed(c.env.DB, invite.id, invite.person_id!);
  const person = await first<{ first_name: string; last_name: string | null; has_account: number; is_admin: number; admin_email: string | null }>(
    c.env.DB,
    "SELECT first_name, last_name, is_admin, admin_email, EXISTS (SELECT 1 FROM accounts WHERE person_id = persons.id) AS has_account FROM persons WHERE id = ?",
    invite.person_id,
  );
  return c.json({
    kind: "personal",
    expiresAt: invite.expires_at,
    loggedInAs,
    person: {
      name: fullName(person!.first_name, person!.last_name),
      hasAccount: person!.has_account === 1,
      isAdmin: person!.is_admin === 1,
      // The admin's own address, entered when the admin role was given: only the holder of the link sees it
      email: person!.has_account === 1 ? null : person!.admin_email,
    },
    revokeExisting: person!.has_account === 1,
    // The admin had the link remove the e-mail address too: the page offers to enter a new one
    clearEmail: person!.has_account === 1 && invite.clear_email === 1,
  });
});

const optionsSchema = z.object({
  token: z.string().min(1),
  personId: z.number().int().positive().optional(),
  firstName: nameSchema.optional(),
  lastName: nameSchema.optional(),
  childIds: z.array(z.number().int().positive()).max(10).optional(),
  email: z.union([emailSchema, z.literal("")]).optional(),
});

type JoinInput = z.infer<typeof optionsSchema>;
/** Required only for access by e-mail code and for admins; otherwise the passkey is enough (replacement via the coach's personal link). */
const emailRequired = () => t`Please enter your e-mail address. We will send the code there.`;
const adminEmailRequired = () => t`Please enter your e-mail address. It is required for admins.`;

/**
 * A player link is for setting up one's own access. Whoever is signed in on this device already has one: picking a
 * teammate's free name would create that teammate's access here and sign the child out.
 */
export const PLAYER_JOIN_SIGNED_IN = () =>
  t`You are already signed in on this device. Open the app; if someone else wants to set up their access here, sign out in the profile first.`;

/**
 * Checks an invitation link including the selection and describes the access
 * to be created. Shared by passkey and e-mail code.
 */
async function buildJoinContext(
  env: Env,
  input: JoinInput,
  signedIn: boolean,
): Promise<{ context: JoinContext; name: string; exclude: { id: string }[] }> {
  const invite = await findValidInvite(env, input.token);
  let email = input.email || null;

  if (invite.kind === "player") {
    if (signedIn) throw conflict(PLAYER_JOIN_SIGNED_IN(), "signed_in");
    if (!(await teamLimits(env.DB, invite.team_id!)).account) throw conflict(NO_CHILD_ACCOUNT(), "no_child_account");
    if (!input.personId) throw badRequest(t`Please select who you are.`);
    const players = await teamPlayers(env.DB, invite);
    const person = players.find((p) => p.id === input.personId);
    if (!person) {
      // Only for a player of this team: the answer must not tell link holders who in the club has which role
      const ownPlayer = await first(env.DB, "SELECT 1 AS yes FROM team_memberships WHERE team_id = ? AND person_id = ? AND role = 'player'", invite.team_id, input.personId);
      if (ownPlayer && (await isPrivileged(env.DB, input.personId))) throw badRequest(PERSONAL_LINK_NEEDED(), "personal_link_needed");
      throw badRequest(t`This person does not belong to this team.`);
    }
    if (person.has_account) throw conflict(t`There is already an access for this person. Contact your coach.`, "person_taken");
    const context: JoinContext = { kind: "player", inviteId: invite.id, personId: person.id, userId: newWebauthnUserId(), email };
    return { context, name: fullName(person.first_name, person.last_name), exclude: [] };
  }

  if (invite.kind === "parent") {
    if (!input.firstName || !input.lastName) throw badRequest(t`Please enter your first and last name.`);
    // A parent link for one child links that child and no other (rule 20)
    const childIds = oneChildSelection(invite, input.childIds) ?? [...new Set(input.childIds ?? [])];
    if (!childIds.length) throw badRequest(t`Please select at least one child.`);
    const players = await teamPlayers(env.DB, invite);
    if (!childIds.every((id) => players.some((p) => p.id === id))) throw badRequest(t`Invalid selection.`);
    await assertGuardianCapacity(env.DB, childIds, null);
    const context: JoinContext = {
      kind: "parent",
      inviteId: invite.id,
      firstName: input.firstName,
      lastName: input.lastName,
      childIds,
      userId: newWebauthnUserId(),
      email,
    };
    return { context, name: `${input.firstName} ${input.lastName}`, exclude: [] };
  }

  // Personal link: new passkey (or e-mail) for an existing person.
  const person = await first<{ id: number; first_name: string; last_name: string | null; is_admin: number; admin_email: string | null }>(
    env.DB,
    "SELECT id, first_name, last_name, is_admin, admin_email FROM persons WHERE id = ? AND is_former = 0",
    invite.person_id,
  );
  if (!person) throw gone(t`This person no longer exists.`);
  // Only a link created by the owner restores the owner's access
  await assertInviteAllowed(env.DB, invite.id, person.id);
  const account = await first<{ id: number; webauthn_user_id: string; email: string | null; email_verified_at: string | null }>(
    env.DB,
    "SELECT id, webauthn_user_id, email, email_verified_at FROM accounts WHERE person_id = ?",
    person.id,
  );
  // An admin whose address was entered with the admin role need not type it again
  if (!account && !email && person.is_admin && person.admin_email) email = person.admin_email.toLowerCase();
  if (!account && !email && person.is_admin) throw badRequest(adminEmailRequired(), "email_required");
  // On an existing access a link never sets or replaces the address: whoever holds it could otherwise keep an e-mail
  // login of their own. The exception is a link an admin created to remove the address (clear_email); then the
  // person enters a new one. Signing in with the confirmed address the access already has stays possible.
  if (account && email && invite.clear_email !== 1 && !(account.email_verified_at && email === account.email)) {
    throw badRequest(
      account.email_verified_at
        ? t`A confirmed e-mail address is already stored for this access. Use this address or set up a passkey.`
        : t`This link sets up a new passkey for an existing access. You can add an e-mail address in the profile afterwards.`,
      "email_locked",
    );
  }
  // Taking over an existing account always signs out its previous devices, so the owner notices
  const context: JoinContext = {
    kind: "personal",
    inviteId: invite.id,
    personId: person.id,
    accountId: account?.id ?? null,
    userId: account?.webauthn_user_id ?? newWebauthnUserId(),
    revokeExisting: !!account,
    email,
  };
  return { context, name: fullName(person.first_name, person.last_name), exclude: [] };
}

joinRoutes.post("/join/options", async (c) => {
  const input = parse(optionsSchema, await readJson(c.req.raw));
  const { context, name, exclude } = await buildJoinContext(c.env, input, !!c.get("actor"));
  return c.json(
    await startRegistration(c.env, c.req.raw, {
      webauthnUserId: context.userId,
      userName: name,
      displayName: name,
      excludeCredentialIds: exclude,
      context,
    }),
  );
});

/** Access without passkey: code to the given address, redeemed via /auth/email/verify. */
joinRoutes.post("/join/email", async (c) => {
  const input = parse(optionsSchema, await readJson(c.req.raw));
  if (!input.email) throw badRequest(emailRequired(), "email_required");
  const { context } = await buildJoinContext(c.env, input, !!c.get("actor"));
  const requestId = await issueEmailCode(c.env, {
    purpose: "join",
    email: input.email,
    context,
    origin: relyingParty(c.env, c.req.raw).origin,
    ip: c.req.header("cf-connecting-ip") ?? null,
  });
  return c.json({ requestId });
});

/** The child of a parent link for one child, null for the team's parent link. */
function forOneChild(invite: InviteRow): number | null {
  return invite.kind === "parent" && invite.person_id != null ? invite.person_id : null;
}

/** The selection a parent link for one child allows: that child, whatever was sent (null for the team's parent link). */
function oneChildSelection(invite: InviteRow, childIds: number[] | undefined): number[] | null {
  const child = forOneChild(invite);
  if (child == null) return null;
  if (childIds?.some((id) => id !== child)) throw badRequest(t`Invalid selection.`);
  return [child];
}

async function anyPrivileged(db: D1Database, personIds: number[]): Promise<boolean> {
  return !!(await first(db, `SELECT 1 AS yes FROM json_each(?) WHERE ${privilegedSql("value")}`, list(personIds)));
}

const CHILD_GONE = () => t`This child no longer belongs to the team. Please ask the coach for a new link.`;

async function stillValid(env: Env, inviteId: number): Promise<InviteRow> {
  const invite = await first<InviteRow>(env.DB, "SELECT * FROM invites WHERE id = ?", inviteId);
  if (invite) await assertGroupLinkAllowed(env.DB, invite);
  if (!invite || invite.revoked_at || invite.used_at || Date.parse(invite.expires_at) <= Date.now()) {
    throw gone(t`This invitation link is no longer valid. Please ask for a new link.`, "invite_expired");
  }
  return invite;
}

/** Admin, or coach or staff in any team: never picked through a group link. */
async function isPrivileged(db: D1Database, personId: number): Promise<boolean> {
  return !!(await first(db, `SELECT 1 AS yes WHERE ${privilegedSql("?1")}`, personId));
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed/i.test(err.message);
}

type Credential = Parameters<typeof insertPasskey>[2];

/**
 * Creates or completes the access: with a passkey (credential) or without,
 * if the sign-in was confirmed with an e-mail code (emailVerified).
 */
export async function finishJoin(
  env: Env,
  request: Request,
  context: JoinContext,
  credential: Credential | null,
  emailVerified = false,
): Promise<number> {
  // A personal link on an existing access: what it did to the sign-in goes into the protocol
  const replaced = context.kind === "personal" && context.accountId != null ? context : null;
  const before = replaced ? await first<{ email: string | null }>(env.DB, "SELECT email FROM accounts WHERE id = ?", replaced.accountId) : null;
  const accountId = await createJoinAccount(env, request, context, credential);
  // A personal link from the coach stands for approving one's own access through a group link
  if (context.kind === "personal") await env.DB.batch(personalLinkApproves(env.DB, context.personId));
  if (context.email) {
    await run(
      env.DB,
      `UPDATE accounts SET email = ?1, email_verified_at = CASE WHEN ?2 IS NOT NULL THEN ?2
         WHEN email = ?1 THEN email_verified_at ELSE NULL END
        WHERE id = ?3 AND (email_verified_at IS NULL OR email = ?1)`,
      context.email,
      emailVerified ? utcIso() : null,
      accountId,
    );
  }
  if (replaced) {
    const after = await first<{ email: string | null }>(env.DB, "SELECT email FROM accounts WHERE id = ?", accountId);
    await audit(env.DB, null, "personal_link_used", {
      personId: replaced.personId,
      detail: {
        ...(before?.email && before.email !== after?.email ? { emailCleared: true } : {}),
        ...(after?.email && after.email !== before?.email ? { email: maskEmail(after.email) } : {}),
      },
    });
  }
  return accountId;
}

/** "pa…@example.org": enough for an admin to ask "is this yours?", without the protocol collecting addresses. */
function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  return `${email.slice(0, Math.min(2, Math.max(at, 0)))}…${email.slice(at)}`;
}

/** After a passkey access, have the given address confirmed (sending errors block nothing). */
export async function requestEmailConfirmation(env: Env, request: Request, accountId: number): Promise<void> {
  const account = await first<{ email: string | null; email_verified_at: string | null }>(
    env.DB,
    "SELECT email, email_verified_at FROM accounts WHERE id = ?",
    accountId,
  );
  if (!account?.email || account.email_verified_at) return;
  try {
    await issueEmailCode(env, {
      purpose: "verify",
      email: account.email,
      accountId,
      origin: relyingParty(env, request).origin,
      ip: request.headers.get("cf-connecting-ip"),
    });
  } catch (err) {
    console.warn("Confirmation e-mail not sent", mailErrorText(err));
  }
}

/** Tells the owner of an account by e-mail that a personal link signed in a new device and signed out the old ones. */
async function notifyNewDevice(env: Env, accountId: number): Promise<void> {
  const account = await first<{ email: string | null; email_verified_at: string | null; locale: string | null }>(
    env.DB,
    "SELECT email, email_verified_at, locale FROM accounts WHERE id = ?",
    accountId,
  );
  if (!account?.email || !account.email_verified_at) return;
  const club = await loadClub(env.DB);
  const app = club.shortName;
  // In the language of the account's owner
  const { subject, text } = withLocale(account.locale, () => ({
    subject: t`New device for your access to ${app}`,
    text: `${t`Hello,`}\n\n${t`a new device has just been set up for your access via a personal link. Your previous devices have been signed out.`}\n\n${t`If this was not you, please contact your coach or an admin immediately.`}\n`,
  }));
  try {
    await mailer.send(env, { to: account.email, subject, text, locale: account.locale });
  } catch (err) {
    console.warn("New device notice not sent", mailErrorText(err));
  }
}

async function createJoinAccount(env: Env, request: Request, context: JoinContext, credential: Credential | null): Promise<number> {
  const db = env.DB;
  const ua = request.headers.get("user-agent");
  const addPasskey = async (accountId: number) => {
    if (credential) await insertPasskey(db, accountId, credential, ua);
  };

  if (context.kind === "player") {
    const invite = await stillValid(env, context.inviteId);
    const isPlayer = await first(
      db,
      "SELECT 1 AS ok FROM team_memberships WHERE person_id = ? AND team_id = ? AND role = 'player'",
      context.personId,
      invite.team_id,
    );
    if (!isPlayer) throw badRequest(t`This person does not (or no longer) belong to this team.`);
    if (await isPrivileged(db, context.personId)) throw badRequest(PERSONAL_LINK_NEEDED(), "personal_link_needed");
    // Decided now: once the team is set up, the new access waits for a coach
    const waiting = await needsApproval(db, invite.team_id!, "player");
    let accountId: number;
    try {
      accountId = (await first<{ id: number }>(
        db,
        "INSERT INTO accounts (person_id, webauthn_user_id) VALUES (?, ?) RETURNING id",
        context.personId,
        context.userId,
      ))!.id;
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(t`An access has just been created for this person.`, "person_taken");
      throw err;
    }
    if (waiting) await playerRequestStmt(db, invite.team_id!, context.personId).run();
    await addPasskey(accountId);
    await notifyGroupJoin(env, { teamId: invite.team_id!, personId: context.personId, childIds: [], waiting });
    return accountId;
  }

  if (context.kind === "parent") {
    const invite = await stillValid(env, context.inviteId);
    const valid = await all<{ person_id: number }>(
      db,
      `SELECT person_id FROM team_memberships WHERE team_id = ? AND role = 'player'
         AND person_id IN (SELECT value FROM json_each(?))`,
      invite.team_id,
      list(context.childIds),
    );
    if (valid.length !== context.childIds.length) throw badRequest(t`The selection of children is no longer valid.`);
    if (forOneChild(invite) != null && !context.childIds.every((id) => id === invite.person_id)) throw badRequest(t`Invalid selection.`);
    await assertGuardianCapacity(db, context.childIds, null);
    const group = forOneChild(invite) == null;
    if (group && (await anyPrivileged(db, context.childIds))) throw badRequest(t`Invalid selection.`);
    // Through the team's parent link of a set-up team, the new access and its children wait for a coach
    const waiting = group && (await needsApproval(db, invite.team_id!, "parent"));
    const person = await first<{ id: number }>(
      db,
      "INSERT INTO persons (first_name, last_name) VALUES (?, ?) RETURNING id",
      context.firstName,
      context.lastName,
    );
    try {
      const account = await first<{ id: number }>(
        db,
        "INSERT INTO accounts (person_id, webauthn_user_id) VALUES (?, ?) RETURNING id",
        person!.id,
        context.userId,
      );
      await db.batch(
        waiting
          ? parentRequestStmts(db, invite.team_id!, person!.id, context.childIds, true)
          : context.childIds.map((childId) =>
              stmt(db, "INSERT OR IGNORE INTO guardianships (guardian_id, child_id) VALUES (?, ?)", person!.id, childId),
            ),
      );
      await addPasskey(account!.id);
      if (group) await notifyGroupJoin(env, { teamId: invite.team_id!, personId: person!.id, childIds: context.childIds, waiting });
      return account!.id;
    } catch (err) {
      await run(db, "DELETE FROM persons WHERE id = ?", person!.id);
      throw err;
    }
  }

  if (context.kind === "personal") {
    const invite = await stillValid(env, context.inviteId);
    // Taken first, in one statement: two redemptions at the same moment would otherwise both pass stillValid
    const usedAt = utcIso();
    const taken = await run(db, "UPDATE invites SET used_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL", usedAt, context.inviteId);
    if (!taken.meta.changes) throw gone(t`This invitation link is no longer valid. Please ask for a new link.`, "invite_expired");
    try {
      return await redeemPersonal(env, context, invite, addPasskey);
    } catch (err) {
      // Failed on the way: the link stays usable for another try
      await run(db, "UPDATE invites SET used_at = NULL WHERE id = ? AND used_at = ?", context.inviteId, usedAt).catch(() => undefined);
      throw err;
    }
  }

  // Admin bootstrap
  const used = await first(db, "SELECT 1 AS used FROM app_meta WHERE key = 'bootstrap_used_at'");
  if (used) throw gone(t`The setup link has already been used.`);
  let personId = context.personId;
  if (personId == null) {
    // Fresh installation: the first admin only comes into being with the passkey, so a cancelled dialog leaves nothing behind
    if (await first(db, "SELECT 1 AS found FROM persons WHERE is_admin = 1 AND is_former = 0")) throw gone(t`The admin access is already set up.`);
    personId = (await first<{ id: number }>(
      db,
      "INSERT INTO persons (first_name, last_name, is_admin, admin_email) VALUES (?, ?, 1, ?) RETURNING id",
      context.newPerson!.firstName,
      context.newPerson!.lastName,
      context.email,
    ))!.id;
  }
  let accountId: number;
  try {
    accountId = (await first<{ id: number }>(
      db,
      "INSERT INTO accounts (person_id, webauthn_user_id) VALUES (?, ?) RETURNING id",
      personId,
      context.userId,
    ))!.id;
  } catch (err) {
    if (isUniqueViolation(err)) throw gone(t`The admin access is already set up.`);
    throw err;
  }
  await addPasskey(accountId);
  await run(db, "INSERT INTO app_meta (key, value) VALUES ('bootstrap_used_at', ?)", utcIso());
  return accountId;
}

/** A personal link, already marked as used (createJoinAccount): a new access, or a new device for the existing one. */
async function redeemPersonal(
  env: Env,
  context: Extract<JoinContext, { kind: "personal" }>,
  invite: InviteRow,
  addPasskey: (accountId: number) => Promise<void>,
): Promise<number> {
  const db = env.DB;
  // Again, as in buildJoinContext: the link may be opened now and used later
  await assertInviteAllowed(db, invite.id, context.personId);
  let accountId = context.accountId;
  if (accountId == null) {
    try {
      accountId = (await first<{ id: number }>(
        db,
        "INSERT INTO accounts (person_id, webauthn_user_id) VALUES (?, ?) RETURNING id",
        context.personId,
        context.userId,
      ))!.id;
    } catch (err) {
      if (isUniqueViolation(err)) throw conflict(t`There is now an access for this person. Please ask for a new link.`);
      throw err;
    }
  } else {
    await notifyNewDevice(env, accountId);
    await db.batch([
      stmt(db, "DELETE FROM passkeys WHERE account_id = ?", accountId),
      stmt(db, "DELETE FROM sessions WHERE account_id = ?", accountId),
      stmt(db, "DELETE FROM push_subscriptions WHERE account_id = ?", accountId),
      // The calendar address is a way in too: it is subscribed again from the new device
      stmt(db, "DELETE FROM calendar_tokens WHERE account_id = ?", accountId),
      // Nor does a code still on its way to an address someone entered on the old devices confirm it now
      expireVerifyCodes(db, accountId),
      // The admin had the link remove the address too (after the notice above went to it), and with it the mobile
      // number, which also receives sign-in codes
      ...(invite.clear_email === 1
        ? [
            stmt(db, "UPDATE accounts SET email = NULL, email_verified_at = NULL, phone = NULL, phone_verified_at = NULL WHERE id = ?", accountId),
            stmt(db, "UPDATE notification_channels SET sms = 0 WHERE account_id = ?", accountId),
          ]
        : []),
    ]);
    // Chats still open on the old devices close
    await revalidateChatAccess(env, { personIds: [context.personId] });
  }
  await addPasskey(accountId);
  return accountId;
}

joinRoutes.post("/join/verify", async (c) => {
  const { challengeId, response } = parse(verifySchema, await readJson(c.req.raw));
  const { context, credential } = await finishRegistration<JoinContext>(
    c.env,
    c.req.raw,
    challengeId,
    response as unknown as RegistrationResponseJSON,
  );
  if (context.kind === "bootstrap") throw badRequest(t`Invalid request.`);
  // Signed in meanwhile, e.g. in another tab
  if (context.kind === "player" && c.get("actor")) throw conflict(PLAYER_JOIN_SIGNED_IN(), "signed_in");
  const accountId = await finishJoin(c.env, c.req.raw, context, credential);
  c.executionCtx.waitUntil(requestEmailConfirmation(c.env, c.req.raw, accountId));
  const session = await createSession(c.env.DB, accountId, c.req.header("user-agent") ?? null);
  c.header("Set-Cookie", sessionCookie(session.token, session.expiresAt), { append: true });
  return c.json({ ok: true, kind: context.kind });
});

const linkSchema = z.object({ token: z.string().min(1), childIds: z.array(z.number().int().positive()).min(1).max(10) });

/** Signed-in parents link another child via a parent link. */
joinRoutes.post("/join/link-children", async (c) => {
  const actor = requireActor(c);
  const { token, childIds } = parse(linkSchema, await readJson(c.req.raw));
  const invite = await findValidInvite(c.env, token);
  if (invite.kind !== "parent") throw badRequest(t`This is not a parent link.`);
  if (childIds.includes(actor.personId)) throw badRequest(t`You cannot link yourself as a child.`);
  // A parent link for one child links that child and no other (rule 20)
  oneChildSelection(invite, childIds);
  const players = await teamPlayers(c.env.DB, invite);
  if (!childIds.every((id) => players.some((p) => p.id === id))) throw badRequest(t`Invalid selection.`);
  await assertGuardianCapacity(c.env.DB, childIds, actor.personId);
  const group = isGroupLink(invite);
  // Through the team's parent link of a set-up team, the link to the children waits for a coach; the access stays as it is
  const known = new Set(actor.children.map((ch) => ch.id));
  const fresh = childIds.filter((id) => !known.has(id));
  const waiting = group && fresh.length > 0 && (await needsApproval(c.env.DB, invite.team_id!, "parent"));
  await c.env.DB.batch(
    waiting
      ? parentRequestStmts(c.env.DB, invite.team_id!, actor.personId, fresh, false)
      : childIds.map((childId) =>
          stmt(c.env.DB, "INSERT OR IGNORE INTO guardianships (guardian_id, child_id) VALUES (?, ?)", actor.personId, childId),
        ),
  );
  if (group && fresh.length) c.executionCtx.waitUntil(notifyGroupJoin(c.env, { teamId: invite.team_id!, personId: actor.personId, childIds: fresh, waiting }));
  return c.json({ ok: true, waiting });
});

// Admin bootstrap -----------------------------------------------------------

/**
 * A setup password without what copying tends to add around it: spaces, a line break, or the backticks and
 * quotes of a chat or Markdown note ("`K7mQ…`" counts as "K7mQ…").
 */
function bareSetupPassword(value: string): string {
  let v = value.trim();
  while (v.length >= 2 && /^[`'"]/.test(v) && v.endsWith(v[0]!)) v = v.slice(1, -1).trim();
  return v;
}

/** The setup password chosen when deploying; shorter than 16 characters means setup is off. */
function setupPassword(env: Env): string | null {
  const value = bareSetupPassword(env.ADMIN_BOOTSTRAP_TOKEN ?? "");
  return value.length >= 16 ? value : null;
}

/** First admin of the installation; null on a fresh installation (the setup creates it). */
async function bootstrapPerson(env: Env, token: string) {
  const expected = setupPassword(env);
  if (!expected) throw new ApiError(404, "bootstrap_disabled", t`Setup is not enabled.`);
  if (!safeEqual(bareSetupPassword(token), expected)) {
    throw forbidden(
      t`This setup password is not correct. If nobody knows it any more, set ADMIN_BOOTSTRAP_TOKEN anew in the Cloudflare dashboard under Workers & Pages → this Worker → Settings → Variables and Secrets.`,
      "bootstrap_wrong",
    );
  }
  const used = await first(env.DB, "SELECT 1 AS used FROM app_meta WHERE key = 'bootstrap_used_at'");
  if (used) throw gone(t`The setup link has already been used. Sign in with your passkey.`, "bootstrap_used");
  return first<{ id: number; first_name: string; last_name: string | null; admin_email: string | null }>(
    env.DB,
    "SELECT id, first_name, last_name, admin_email FROM persons WHERE is_admin = 1 AND is_former = 0 ORDER BY id LIMIT 1",
  );
}

/** A fresh installation waits for its first admin: the app then opens the setup instead of the sign-in. */
export async function setupPending(env: Env): Promise<boolean> {
  if (!setupPassword(env)) return false;
  const row = await first<{ used: number; admin: number }>(
    env.DB,
    `SELECT EXISTS (SELECT 1 FROM app_meta WHERE key = 'bootstrap_used_at') AS used,
            EXISTS (SELECT 1 FROM persons p JOIN accounts a ON a.person_id = p.id
                     WHERE p.is_admin = 1 AND p.is_former = 0 AND a.disabled_at IS NULL) AS admin`,
  );
  return !row?.used && !row?.admin;
}

joinRoutes.post("/bootstrap/info", async (c) => {
  const { token } = parse(tokenSchema, await readJson(c.req.raw));
  const person = await bootstrapPerson(c.env, token);
  // Without a person, the setup asks for name and e-mail of the first admin
  return c.json(person ? { name: fullName(person.first_name, person.last_name), email: person.admin_email, needsPerson: false } : { name: null, email: null, needsPerson: true });
});

const bootstrapOptionsSchema = tokenSchema.extend({
  firstName: lineText().min(1).max(60).optional(),
  lastName: lineText().min(1).max(60).optional(),
  email: emailSchema.optional(),
});

joinRoutes.post("/bootstrap/options", async (c) => {
  const input = parse(bootstrapOptionsSchema, await readJson(c.req.raw));
  const person = await bootstrapPerson(c.env, input.token);
  let context: JoinContext;
  let name: string;
  if (person) {
    name = fullName(person.first_name, person.last_name);
    context = { kind: "bootstrap", personId: person.id, newPerson: null, userId: newWebauthnUserId(), email: person.admin_email?.toLowerCase() ?? null };
  } else {
    if (!input.firstName || !input.lastName || !input.email) throw badRequest(t`Please enter first name, last name and e-mail address.`);
    name = fullName(input.firstName, input.lastName);
    context = {
      kind: "bootstrap",
      personId: null,
      newPerson: { firstName: input.firstName, lastName: input.lastName },
      userId: newWebauthnUserId(),
      email: input.email.toLowerCase(),
    };
  }
  return c.json(
    await startRegistration(c.env, c.req.raw, {
      webauthnUserId: context.userId,
      userName: context.email ?? name,
      displayName: name,
      context,
    }),
  );
});

joinRoutes.post("/bootstrap/verify", async (c) => {
  const { challengeId, response } = parse(verifySchema, await readJson(c.req.raw));
  const { context, credential } = await finishRegistration<JoinContext>(
    c.env,
    c.req.raw,
    challengeId,
    response as unknown as RegistrationResponseJSON,
  );
  if (context.kind !== "bootstrap") throw badRequest(t`Invalid request.`);
  const accountId = await finishJoin(c.env, c.req.raw, context, credential);
  // The person who sets up the installation is its protected owner
  const owner = await first<{ person_id: number }>(c.env.DB, "SELECT person_id FROM accounts WHERE id = ?", accountId);
  const club = await loadClub(c.env.DB);
  if (club.ownerPersonId === null) await saveClub(c.env.DB, { ownerPersonId: owner!.person_id });
  // Until the wizard has run, the club speaks the language the first admin uses (age groups, duties, mails)
  if (!club.setupDone) await saveClub(c.env.DB, { defaultLocale: currentLocale() });
  await rememberOrigin(c.env.DB, new URL(c.req.url).origin);
  c.executionCtx.waitUntil(requestEmailConfirmation(c.env, c.req.raw, accountId));
  const session = await createSession(c.env.DB, accountId, c.req.header("user-agent") ?? null);
  c.header("Set-Cookie", sessionCookie(session.token, session.expiresAt), { append: true });
  return c.json({ ok: true });
});
