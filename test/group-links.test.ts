// Group links (a team's shared player and parent link): open while the team starts, coach approval once it is set up,
// an admin switch, and people a group link never offers. Security rule 21 (docs/dev/security.md). Names are invented.
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { teamSetUp } from "../shared/invites";
import { type MailMessage, mailer } from "../worker/domain/email-login";
import { expireJoinRequests, JOIN_REQUEST_DAYS } from "../worker/domain/join-requests";
import type { PushJob } from "../worker/domain/notify";
import { utcIso } from "../worker/lib/time";
import { finishJoin } from "../worker/routes/join";
import { api, exec, freshDb, guardian, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "./helpers";

let wd: number;
let wc: number;
let coachD: string;
let coachAccount: number;
let kids: number[];
let mails: MailMessage[];
let pushes: PushJob[];
let address = 0;

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  wc = await team("wC", "wC");
  const doris = await person("Doris", { lastName: "Dach" });
  await member(doris, wd, "coach");
  coachD = await loginAs(doris);
  coachAccount = (await one<{ id: number }>("SELECT id FROM accounts WHERE person_id = ?", doris)).id;
  await exec("UPDATE accounts SET locale = 'en' WHERE id = ?", coachAccount);
  await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) VALUES (?, 'https://push.example/d', 'k', 'a')", coachAccount);
  kids = [];
  for (const [first, last] of [["Ida", "Igel"], ["Jana", "Jung"], ["Kim", "Klee"], ["Lina", "Lauf"], ["Mia", "Moor"]] as const) {
    const id = await person(first, { lastName: last, birthYear: 2014 });
    await member(id, wd);
    kids.push(id);
  }
  mails = [];
  pushes = [];
  vi.spyOn(mailer, "send").mockImplementation(async (_env, msg) => void mails.push(msg));
  vi.spyOn(env.PUSH_QUEUE, "sendBatch").mockImplementation(async (jobs) => {
    pushes.push(...[...jobs].map((j) => j.body as PushJob));
    return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } } as unknown as QueueSendBatchResponse;
  });
});
afterEach(() => vi.restoreAllMocks());

const tokenOf = (body: { url: string }) => String(body.url).split("#")[1]!;
const codeOf = () => mails.at(-1)!.subject.match(/\d{6}/)![0];
const kid = (i: number) => () => kids[i]!;
const [ida, jana, kim, lina, mia] = [kid(0), kid(1), kid(2), kid(3), kid(4)];

async function link(kind: "player" | "parent", cookie = coachD, teamId = wd): Promise<string> {
  const res = await api(`/teams/${teamId}/invites`, { cookie, body: { kind } });
  expect(res.status).toBe(201);
  return tokenOf(res.body);
}

/** Joins through a link with an e-mail code, as the join page does without a passkey; returns the new session. */
async function join(body: Record<string, unknown>): Promise<{ status: number; code?: string; cookie: string }> {
  const start = await api("/join/email", { body: { ...body, email: `person${++address}@example.org` } });
  if (start.status !== 200) return { status: start.status, code: start.body.error?.code, cookie: "" };
  const res = await exports.default.fetch(
    new Request("http://localhost:5173/api/auth/email/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestId: start.body.requestId, code: codeOf() }),
    }),
  );
  const out = (await res.json()) as { error?: { code?: string } };
  return { status: res.status, code: out.error?.code, cookie: (res.headers.get("set-cookie") ?? "").split(";")[0]! };
}

const joinPlayer = (token: string, personId: number) => join({ token, personId });
const joinParent = (token: string, firstName: string, childIds: number[]) => join({ token, firstName, lastName: "Lauf", childIds });

/** Gives these players an access of their own, so the team counts as set up for the player link. */
async function withAccess(ids: number[]) {
  for (const id of ids) await loginAs(id);
}

const coachPushes = () => pushes.filter((p) => p.accountIds.includes(coachAccount)).map((p) => p.payload.body);
const requests = () => rows<{ person_id: number; child_id: number | null; new_access: number }>("SELECT person_id, child_id, new_access FROM join_requests ORDER BY id");
const teamView = async () => (await api(`/teams/${wd}`, { cookie: coachD })).body;

describe("thresholds", () => {
  it("player link set up from 80 % of the active players with an access, parent link from 50 % with a parent", () => {
    expect(teamSetUp("player", 3, 5)).toBe(false);
    expect(teamSetUp("player", 4, 5)).toBe(true);
    expect(teamSetUp("player", 16, 20)).toBe(true);
    expect(teamSetUp("parent", 2, 5)).toBe(false);
    expect(teamSetUp("parent", 3, 5)).toBe(true);
    // An empty team is never set up
    expect(teamSetUp("player", 0, 0)).toBe(false);
  });

  it("the team view counts active players with an access and players with a parent who has one", async () => {
    await withAccess([ida(), jana(), kim()]);
    // Inactive players count neither way; a disabled access does not count
    await exec("UPDATE persons SET is_active = 0 WHERE id = ?", mia());
    await exec("UPDATE accounts SET disabled_at = '2026-01-01T00:00:00Z' WHERE person_id = ?", kim());
    const mara = await person("Mara");
    await guardian(mara, ida());
    await guardian(mara, jana());
    await loginAs(mara);
    await guardian(await person("Paul"), lina());
    const view = await teamView();
    expect(view.groupLinks).toEqual({ on: true, players: 4, player: 2, parent: 2, setUp: { player: false, parent: true } });
  });
});

describe("start phase", () => {
  it("a player joins at once and the coaches get a push", async () => {
    const token = await link("player");
    expect((await api("/join/info", { body: { token } })).body.approval).toBe(false);
    const res = await joinPlayer(token, ida());
    expect(res.status).toBe(200);
    expect(await requests()).toEqual([]);
    expect((await api("/events", { cookie: res.cookie })).status).toBe(200);
    expect(coachPushes()).toEqual(["New via the team link: Ida I. (player)"]);
  });

  it("a parent is linked at once and the coaches get a push", async () => {
    const token = await link("parent");
    const res = await joinParent(token, "Anna", [lina(), mia()]);
    expect(res.status).toBe(200);
    expect(await rows("SELECT child_id FROM guardianships ORDER BY child_id")).toEqual([{ child_id: lina() }, { child_id: mia() }]);
    expect(coachPushes()).toEqual(["Anna L. linked as parent of Lina and Mia"]);
  });
});

describe("set-up team", () => {
  it("a player's new access waits: signed in, but nothing of the team, until a coach approves", async () => {
    await withAccess([ida(), jana(), kim(), lina()]);
    const token = await link("player");
    expect((await api("/join/info", { body: { token } })).body.approval).toBe(true);
    const res = await joinPlayer(token, mia());
    expect(res.status).toBe(200);
    expect(coachPushes()).toEqual(["Waiting for your approval: Mia M. (player) via the team link"]);

    const session = (await api("/session", { cookie: res.cookie })).body;
    expect(session.me.waiting).toEqual({ teams: ["wD"] });
    expect(session.me.memberships).toEqual([]);
    // The server keeps everything else closed: events, the team, chat, push, calendar feed
    for (const path of ["/events", `/teams/${wd}`, `/chat/${wd}/messages`, "/profile/calendar"]) {
      expect((await api(path, { cookie: res.cookie })).body.error?.code, path).toBe("waiting_approval");
    }
    const sub = await api("/push/subscriptions", { cookie: res.cookie, body: { endpoint: "https://push.example/m", keys: { p256dh: "k", auth: "a" } } });
    expect(sub.body.error?.code).toBe("waiting_approval");
    // The profile works
    expect((await api("/me/security", { cookie: res.cookie })).status).toBe(200);
    expect((await api("/me/locale", { method: "PUT", cookie: res.cookie, body: { locale: "en" } })).status).toBe(200);

    // The coach sees the request; the player does not count as having an access yet
    const view = await teamView();
    expect(view.joinRequests).toMatchObject([{ person: { id: mia(), firstName: "Mia" }, kind: "player", children: [] }]);
    expect(view.players.find((p: { person: { id: number } }) => p.person.id === mia()).hasAccount).toBe(false);
    // A team push does not reach the waiting access
    pushes = [];
    await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) SELECT id, 'https://push.example/m', 'k2', 'a2' FROM accounts WHERE person_id = ?", mia());
    const { notifyPersons } = await import("../worker/domain/notify");
    await notifyPersons(env, [mia()], "events", { title: "x", body: "y", url: "/" }, { teamIds: [wd] });
    expect(pushes).toEqual([]);

    expect((await api(`/teams/${wd}/join-requests/${mia()}/approve`, { cookie: coachD, body: {} })).status).toBe(200);
    expect(await requests()).toEqual([]);
    expect((await api("/events", { cookie: res.cookie })).status).toBe(200);
    expect((await api("/session", { cookie: res.cookie })).body.me.waiting).toBeNull();
    expect(await one("SELECT action FROM audit_log ORDER BY id DESC LIMIT 1")).toEqual({ action: "join_approved" });
    // Decided: a second decision finds nothing
    expect((await api(`/teams/${wd}/join-requests/${mia()}/decline`, { cookie: coachD, body: {} })).status).toBe(404);
  });

  it("declining removes the player's new access; the player stays in the team and can get a personal link", async () => {
    await withAccess([ida(), jana(), kim(), lina()]);
    const res = await joinPlayer(await link("player"), mia());
    expect((await api(`/teams/${wd}/join-requests/${mia()}/decline`, { cookie: coachD, body: {} })).status).toBe(200);
    expect(await rows("SELECT id FROM accounts WHERE person_id = ?", mia())).toEqual([]);
    expect(await requests()).toEqual([]);
    expect((await api("/session", { cookie: res.cookie })).body.authenticated).toBe(false);
    expect(await one("SELECT count(*) AS n FROM team_memberships WHERE person_id = ? AND team_id = ?", mia(), wd)).toEqual({ n: 1 });
  });

  it("a personal link for the waiting player stands for the coach's approval", async () => {
    await withAccess([ida(), jana(), kim(), lina()]);
    await joinPlayer(await link("player"), mia());
    const personal = await api(`/persons/${mia()}/personal-link`, { cookie: coachD, body: {} });
    expect(personal.status).toBe(201);
    // On an existing access a personal link sets up a passkey (rule 3): finished here as /join/verify does
    const invite = await one<{ id: number }>("SELECT id FROM invites WHERE kind = 'personal' AND person_id = ?", mia());
    const account = await one<{ id: number; webauthn_user_id: string }>("SELECT id, webauthn_user_id FROM accounts WHERE person_id = ?", mia());
    await finishJoin(
      env,
      new Request("http://localhost:5173/api/join/verify"),
      { kind: "personal", inviteId: invite.id, personId: mia(), accountId: account.id, userId: account.webauthn_user_id, revokeExisting: true, email: null },
      null,
    );
    expect(await requests()).toEqual([]);
  });

  it("a new parent's access and link wait; approving links the children, declining removes the new parent", async () => {
    for (const [name, child] of [["Mara", ida()], ["Nora", jana()], ["Olga", kim()]] as const) {
      const p = await person(name);
      await guardian(p, child);
      await loginAs(p);
    }
    const token = await link("parent");
    expect((await api("/join/info", { body: { token } })).body.approval).toBe(true);
    const anna = await joinParent(token, "Anna", [lina(), mia()]);
    expect(anna.status).toBe(200);
    const annaId = (await one<{ id: number }>("SELECT id FROM persons WHERE first_name = 'Anna'")).id;
    expect(await rows("SELECT 1 FROM guardianships WHERE guardian_id = ?", annaId)).toEqual([]);
    expect((await api("/session", { cookie: anna.cookie })).body.me.waiting).toEqual({ teams: ["wD"] });
    expect((await api("/events", { cookie: anna.cookie })).status).toBe(403);
    expect(coachPushes()).toEqual(["Waiting for your approval: Anna L. as parent of Lina and Mia"]);
    expect((await teamView()).joinRequests).toMatchObject([{ person: { firstName: "Anna" }, kind: "parent", children: [{ id: lina() }, { id: mia() }] }]);

    expect((await api(`/teams/${wd}/join-requests/${annaId}/approve`, { cookie: coachD, body: {} })).status).toBe(200);
    expect(await rows("SELECT child_id FROM guardianships WHERE guardian_id = ? ORDER BY child_id", annaId)).toEqual([{ child_id: lina() }, { child_id: mia() }]);
    expect((await api("/events", { cookie: anna.cookie })).status).toBe(200);

    // Another one, declined: the new parent is gone as a whole
    const ben = await joinParent(await link("parent"), "Ben", [lina()]);
    const benId = (await one<{ id: number }>("SELECT id FROM persons WHERE first_name = 'Ben'")).id;
    expect((await api(`/teams/${wd}/join-requests/${benId}/decline`, { cookie: coachD, body: {} })).status).toBe(200);
    expect(await rows("SELECT id FROM persons WHERE id = ?", benId)).toEqual([]);
    expect((await api("/session", { cookie: ben.cookie })).body.authenticated).toBe(false);
  });

  it("a signed-in parent's link to another child waits; the parent's access stays as it is", async () => {
    const olga = await person("Olga");
    await guardian(olga, kim());
    await member(await person("Wanda"), wc);
    for (const [name, child] of [["Mara", ida()], ["Nora", jana()]] as const) {
      const p = await person(name);
      await guardian(p, child);
      await loginAs(p);
    }
    const olgaCookie = await loginAs(olga);
    const res = await api("/join/link-children", { cookie: olgaCookie, body: { token: await link("parent"), childIds: [lina()] } });
    expect(res.body).toEqual({ ok: true, waiting: true });
    expect(await rows("SELECT child_id FROM guardianships WHERE guardian_id = ?", olga)).toEqual([{ child_id: kim() }]);
    expect(await requests()).toEqual([{ person_id: olga, child_id: lina(), new_access: 0 }]);
    expect((await api("/events", { cookie: olgaCookie })).status).toBe(200);
    expect((await api("/session", { cookie: olgaCookie })).body.me.waiting).toBeNull();
    await api(`/teams/${wd}/join-requests/${olga}/decline`, { cookie: coachD, body: {} });
    // Declined: Olga keeps her access and her first child
    expect(await rows("SELECT child_id FROM guardianships WHERE guardian_id = ?", olga)).toEqual([{ child_id: kim() }]);
    expect((await api("/events", { cookie: olgaCookie })).status).toBe(200);
  });

  it("coaches of the team and admins decide; others do not", async () => {
    await withAccess([ida(), jana(), kim(), lina()]);
    await joinPlayer(await link("player"), mia());
    const carla = await person("Carla");
    await member(carla, wc, "coach");
    const decide = (cookie: string) => api(`/teams/${wd}/join-requests/${mia()}/approve`, { cookie, body: {} });
    expect((await decide(await loginAs(carla))).status).toBe(403);
    expect((await decide(await loginAs(ida()))).status).toBe(403);
    expect((await decide(await loginAs(await person("Ada", { admin: true })))).status).toBe(200);
  });

  it("requests nobody decided are declined after 30 days, with an entry in the protocol", async () => {
    await withAccess([ida(), jana(), kim(), lina()]);
    await joinPlayer(await link("player"), mia());
    expect(await expireJoinRequests(env.DB)).toBe(0);
    await exec("UPDATE join_requests SET created_at = ?", utcIso(Date.now() - (JOIN_REQUEST_DAYS + 1) * 86_400_000));
    expect(await expireJoinRequests(env.DB)).toBe(1);
    expect(await requests()).toEqual([]);
    expect(await rows("SELECT id FROM accounts WHERE person_id = ?", mia())).toEqual([]);
    expect(await one("SELECT action, detail FROM audit_log ORDER BY id DESC LIMIT 1")).toEqual({ action: "join_declined", detail: '{"expired":true}' });
  });
});

describe("narrower rules", () => {
  it("admins and people with a coach or staff role are never offered or linked through a group link", async () => {
    await member(kim(), wc, "coach");
    await exec("UPDATE persons SET is_admin = 1 WHERE id = ?", lina());
    const token = await link("player");
    const names = (await api("/join/info", { body: { token } })).body.persons.map((p: { name: string }) => p.name);
    expect(names).toEqual(["Ida I.", "Jana J.", "Mia M."]);
    expect((await joinPlayer(token, kim())).code).toBe("personal_link_needed");
    expect((await joinPlayer(token, lina())).code).toBe("personal_link_needed");
    // Nor as a child on the team's parent link
    const parentToken = await link("parent");
    expect((await api("/join/info", { body: { token: parentToken } })).body.persons.map((p: { name: string }) => p.name)).toEqual(["Ida I.", "Jana J.", "Mia M."]);
    expect((await joinParent(parentToken, "Anna", [kim()])).status).toBe(400);
    // The parent link for one child stays possible for them
    const forKim = await api(`/teams/${wd}/invites`, { cookie: coachD, body: { kind: "parent", personId: kim() } });
    expect((await api("/join/info", { body: { token: tokenOf(forKim.body) } })).status).toBe(200);
  });

  it("a group link with nobody left says so", async () => {
    await withAccess(kids);
    const res = await api("/join/info", { body: { token: await link("player") } });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: "nobody_left", message: "In dieser Mannschaft haben schon alle einen Zugang. Frag deinen Trainer nach einem persönlichen Link." });
  });
});

describe("admin switch", () => {
  it("off: no group links, old ones stop working; personal links and the parent link for one child stay", async () => {
    const admin = await loginAs(await person("Ada", { admin: true }));
    const token = await link("player");
    expect((await api("/club")).body.groupLinks).toBe(true);
    expect((await api("/admin/club", { method: "PUT", cookie: coachD, body: { groupLinks: false } })).status).toBe(403);
    expect((await api("/admin/club", { method: "PUT", cookie: admin, body: { groupLinks: false } })).status).toBe(200);

    const info = await api("/join/info", { body: { token } });
    expect(info.body.error).toMatchObject({ code: "group_links_off", message: "Dieser Link gilt nicht mehr. Bitte frag deinen Trainer nach einem persönlichen Link." });
    expect((await joinPlayer(token, ida())).code).toBe("group_links_off");
    expect((await api(`/teams/${wd}/invites`, { cookie: coachD, body: { kind: "player" } })).body.error.code).toBe("group_links_off");
    expect((await api(`/teams/${wd}/invites`, { cookie: coachD, body: { kind: "parent" } })).body.error.code).toBe("group_links_off");
    expect((await teamView()).groupLinks.on).toBe(false);

    const forLina = await api(`/teams/${wd}/invites`, { cookie: coachD, body: { kind: "parent", personId: lina() } });
    expect(forLina.status).toBe(201);
    expect((await joinParent(tokenOf(forLina.body), "Anna", [lina()])).status).toBe(200);
    const personal = await api(`/persons/${ida()}/personal-link`, { cookie: coachD, body: {} });
    expect((await join({ token: tokenOf(personal.body) })).status).toBe(200);

    // On again: the old link stays withdrawn, a new one works
    await api("/admin/club", { method: "PUT", cookie: admin, body: { groupLinks: true } });
    expect((await api("/join/info", { body: { token } })).body.error.code).toBe("invite_revoked");
    expect((await joinPlayer(await link("player"), jana())).status).toBe(200);
    expect((await rows<{ action: string }>("SELECT action FROM audit_log WHERE action LIKE 'group_links%' ORDER BY id")).map((r) => r.action)).toEqual([
      "group_links_off",
      "group_links_on",
    ]);
  });
});

describe("migration 202612140100_core_join-requests.sql", () => {
  it("adds the table for waiting joins; one request per team, person and child", async () => {
    await upgradeFrom("202612140100_core_join-requests.sql");
    await exec("INSERT INTO teams (id, name, age_class_code) VALUES (1, 'wD', 'wD')");
    await exec("INSERT INTO persons (id, first_name) VALUES (1, 'Ida'), (2, 'Anna')");
    await migrateRest();
    await exec("INSERT INTO join_requests (team_id, person_id, child_id, new_access, created_at) VALUES (1, 1, NULL, 1, '2026-12-14T10:00:00Z')");
    await exec("INSERT INTO join_requests (team_id, person_id, child_id, created_at) VALUES (1, 2, 1, '2026-12-14T10:00:00Z')");
    await expect(exec("INSERT INTO join_requests (team_id, person_id, child_id, created_at) VALUES (1, 1, NULL, '2026-12-14T11:00:00Z')")).rejects.toThrow(/UNIQUE/);
    // Deleting the person removes the request
    await exec("DELETE FROM persons WHERE id = 2");
    expect(await rows("SELECT person_id FROM join_requests")).toEqual([{ person_id: 1 }]);
  });
});
