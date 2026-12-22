// Access found in the review of December 2026: ways around the rules for personal links, notifications of a device
// that signed out, and confirming a new address. Each case recreates the misuse; the everyday use keeps working.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveClub } from "../worker/domain/club";
import { type MailMessage, mailer } from "../worker/domain/email-login";
import { declineJoin } from "../worker/domain/join-requests";
import { api, exec, freshDb, guardian, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "./helpers";

let wd: number;
let wc: number;
let doris: number;
let dorisCookie: string;
let mails: MailMessage[];

async function setUp() {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  wc = await team("wC", "wC");
  doris = await person("Doris");
  const carla = await person("Carla");
  await member(doris, wd, "coach");
  await member(carla, wc, "coach");
  dorisCookie = await loginAs(doris);
  mails = [];
  vi.spyOn(mailer, "send").mockImplementation(async (_env, msg) => void mails.push(msg));
}
beforeEach(setUp);
afterEach(() => vi.restoreAllMocks());

const tokenOf = (url: string) => url.split("#")[1]!;
const link = async (personId: number, cookie: string) => api(`/persons/${personId}/personal-link`, { cookie, body: {} });

describe("Replacing an access", () => {
  it("removing the access first does not get around the rule for children in several teams", async () => {
    const lina = await person("Lina");
    await member(lina, wc);
    await member(lina, wd);
    await loginAs(lina);
    const res = await api(`/persons/${lina}/account`, { method: "DELETE", cookie: dorisCookie });
    expect([res.status, res.body.error?.code]).toEqual([403, "admin_creates_link"]);
    // Only in the coach's own team: as before
    const mara = await person("Mara");
    await member(mara, wd);
    await loginAs(mara);
    expect((await api(`/persons/${mara}/account`, { method: "DELETE", cookie: dorisCookie })).status).toBe(200);
  });

  it("nor does linking oneself as a parent; a parent linked for longer replaces it", async () => {
    const lina = await person("Lina");
    await member(lina, wd);
    await member(lina, wc);
    await loginAs(lina);
    const pia = await person("Pia");
    await guardian(pia, lina);
    const pias = await loginAs(pia);
    expect((await link(lina, pias)).body.error?.code).toBe("admin_creates_link");
    await exec("UPDATE guardianships SET created_at = '2026-01-01T00:00:00.000Z' WHERE guardian_id = ?", pia);
    expect((await link(lina, pias)).status).toBe(201);
  });

  it("a link from before someone became a coach, or before they had an access, no longer works", async () => {
    const nora = await person("Nora");
    await member(nora, wd);
    const url = (await link(nora, dorisCookie)).body.url as string;
    expect((await api("/join/info", { body: { token: tokenOf(url) } })).status).toBe(200);
    await member(nora, wc, "coach");
    expect((await api("/join/info", { body: { token: tokenOf(url) } })).status).toBe(403);

    const mila = await person("Mila");
    await member(mila, wd);
    const first = (await link(mila, dorisCookie)).body.url as string;
    await exec("UPDATE invites SET created_at = '2026-01-01T00:00:00.000Z' WHERE person_id = ?", mila);
    await loginAs(mila);
    const res = await api("/join/info", { body: { token: tokenOf(first) } });
    expect([res.status, res.body.error.code]).toEqual([410, "invite_expired"]);
  });

  it("declining a join request keeps the access of someone who became an admin meanwhile", async () => {
    const ute = await person("Ute");
    await member(ute, wd);
    await loginAs(ute);
    await exec("INSERT INTO join_requests (person_id, team_id, new_access, created_at) VALUES (?, ?, 1, '2026-12-01T10:00:00.000Z')", ute, wd);
    await exec("UPDATE persons SET is_admin = 1 WHERE id = ?", ute);
    await declineJoin(env.DB, wd, ute);
    expect(await rows("SELECT person_id FROM accounts WHERE person_id = ?", ute)).toHaveLength(1);
  });
});

describe("Notifications end with the sign-out", () => {
  const subscribe = (cookie: string, n: number) =>
    api("/push/subscriptions", { cookie, body: { endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: { p256dh: `B${"a".repeat(86)}`, auth: "c".repeat(22) } } });

  it("on this device and on one signed out from the profile, not on the others", async () => {
    const devices = [await loginAs(doris), await loginAs(doris), await loginAs(doris)];
    for (const [i, cookie] of devices.entries()) expect((await subscribe(cookie, i)).status).toBeLessThan(300);
    const left = async () => (await rows<{ endpoint: string }>("SELECT endpoint FROM push_subscriptions ORDER BY endpoint")).map((r) => r.endpoint.at(-1));
    expect((await api("/auth/logout", { method: "POST", cookie: devices[0]!, body: {} })).status).toBe(200);
    expect(await left()).toEqual(["1", "2"]);
    const session = await one<{ session_id: string }>("SELECT session_id FROM push_subscriptions WHERE endpoint LIKE '%/1'");
    expect((await api(`/me/sessions/${session.session_id}`, { method: "DELETE", cookie: devices[2]! })).status).toBe(200);
    expect(await left()).toEqual(["2"]);
  });

  it("Upgrade: existing subscriptions stay", async () => {
    await upgradeFrom("202612220100_core_push-session.sql");
    const p = await person("Pia");
    await exec("INSERT INTO accounts (id, person_id, webauthn_user_id) VALUES (900, ?, 'u900')", p);
    await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) VALUES (900, 'https://fcm.googleapis.com/x', 'k', 'a')");
    await migrateRest();
    expect(await rows("SELECT account_id, session_id FROM push_subscriptions")).toEqual([{ account_id: 900, session_id: null }]);
  });
});

describe("Changing the e-mail address", () => {
  it("the confirmed one signs in until the new one is confirmed", async () => {
    const pia = await person("Pia");
    const cookie = await loginAs(pia);
    await exec("UPDATE accounts SET email = 'alt@example.org', email_verified_at = '2026-01-01T00:00:00.000Z' WHERE person_id = ?", pia);
    const set = await api("/me/email", { method: "PUT", cookie, body: { email: "neu@example.org" } });
    expect(set.status).toBe(200);
    const email = async () => (await one<{ email: string }>("SELECT email FROM accounts WHERE person_id = ? AND email_verified_at IS NOT NULL", pia)).email;
    expect(await email()).toBe("alt@example.org");
    const code = /\b(\d{6})\b/.exec(mails.find((m) => m.to === "neu@example.org")!.text)![1]!;
    expect((await api("/auth/email/verify", { body: { requestId: set.body.requestId, code } })).status).toBe(200);
    expect(await email()).toBe("neu@example.org");
  });
});

describe("Club-wide events", () => {
  it("children whose age class leaves responding to the parents do not respond there either", async () => {
    await exec("UPDATE age_classes SET child_respond = 0 WHERE code = 'wD'");
    const kid = await person("Kira", { birthYear: 2015 });
    await member(kid, wd);
    const teen = await person("Tabea", { birthYear: 2012 });
    await member(teen, wc);
    const mum = await person("Mona");
    await guardian(mum, kid);
    const admin = await loginAs(await person("Ada", { admin: true }));
    const created = await api("/events", { cookie: admin, body: { title: "Sommerfest", startsAt: "2030-07-01T15:00", teamIds: [], clubWide: true, duties: [] } });
    expect(created.status).toBe(201);
    const yes = (personId: number, cookie: string) => api(`/events/${created.body.id}/responses`, { cookie, body: { personId, status: "yes" } });
    expect((await yes(kid, await loginAs(kid))).status).toBe(403);
    expect((await yes(kid, await loginAs(mum))).status).toBe(200);
    expect((await yes(teen, await loginAs(teen))).status).toBe(200);
  });
});

describe("Restoring the club profile", () => {
  it("leaves out values the settings would refuse", async () => {
    const admin = await loginAs(await person("Ada", { admin: true }));
    await saveClub(env.DB, { name: "SV Musterstadt", abbr: "SVM", timeZone: "Europe/Berlin" });
    const value = JSON.stringify({ name: null, abbr: null, timeZone: "Mars/Base", shortName: "Muster", privacyUrl: "javascript:alert(1)", modules: { polls: true, nonsense: 5 } });
    expect((await api("/admin/restore/club", { cookie: admin, body: { value, persons: {} } })).status).toBe(200);
    const club = (await api("/club")).body;
    expect(club).toMatchObject({ name: "SV Musterstadt", abbr: "SVM", timeZone: "Europe/Berlin", shortName: "Muster" });
    expect(club.privacyUrl ?? null).toBeNull();
    expect(club.modules.polls).toBe(true);
    expect((await api("/admin/restore/club", { cookie: admin, body: { value: "null", persons: {} } })).status).toBe(400);
  });
});
