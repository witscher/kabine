// Security rules 21 and later (docs/dev/security.md): each case recreates the misuse and checks that it fails, and
// that the everyday use next to it keeps working. Invented names.
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODULES } from "../shared/modules";
import { saveClub } from "../worker/domain/club";
import { type MailMessage, mailer } from "../worker/domain/email-login";
import type { MailSettings } from "../worker/domain/mail";
import { addDays, todayLocal } from "../worker/lib/time";
import { handleQueue } from "../worker/queue";
import { escapeText } from "../worker/domain/calendar";
import { api, eventIn, exec, freshDb, guardian, loginAs, member, one, person, rows, season, team } from "./helpers";

let wd: number;
let wc: number;
let coachD: number;
let coachC: number;
let coachDCookie: string;
let mails: MailMessage[];
let mailVia: (MailSettings | undefined)[];

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  wc = await team("wC", "wC");
  coachD = await person("Doris", { lastName: "Dach" });
  coachC = await person("Carla", { lastName: "Cord" });
  await member(coachD, wd, "coach");
  await member(coachC, wc, "coach");
  coachDCookie = await loginAs(coachD);
  mails = [];
  mailVia = [];
  vi.spyOn(mailer, "send").mockImplementation(async (_env, msg, via) => {
    mails.push(msg);
    mailVia.push(via);
  });
});
afterEach(() => vi.restoreAllMocks());

describe("21: personal links for an existing access", () => {
  it("only from the coaches of the main team, otherwise from an admin", async () => {
    // Lina plays in wC and was taken into wD as well; she and her mother have an access
    const lina = await person("Lina", { lastName: "Lauf" });
    const pia = await person("Pia", { lastName: "Lauf" });
    await member(lina, wc);
    await member(lina, wd);
    await guardian(pia, lina);
    await loginAs(lina);
    await loginAs(pia);

    for (const id of [lina, pia]) {
      const res = await api(`/persons/${id}/personal-link`, { cookie: coachDCookie, body: {} });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("admin_creates_link");
      expect(res.body.error.message).toContain("wC");
    }
    expect(await rows("SELECT id FROM invites WHERE kind = 'personal'")).toEqual([]);

    // The coach's view shows the hint where the button would be
    const detail = await api(`/teams/${wd}`, { cookie: coachDCookie });
    const row = detail.body.players.find((p: any) => p.person.id === lina);
    expect(row.adminCreatesLink).toBe(
      "Die Stammmannschaft von Lina ist wC. Um den Zugang kümmern sich deren Trainer oder ein Admin.",
    );
    expect(row.guardians[0].adminCreatesLink).toContain("Pia ist auch in wC.");

    // An admin creates it
    const admin = await person("Anke", { admin: true });
    expect((await api(`/persons/${lina}/personal-link`, { cookie: await loginAs(admin), body: {} })).status).toBe(201);
    // The main team's coach too, although Lina also plays in wD
    expect((await api(`/persons/${lina}/personal-link`, { cookie: await loginAs(coachC), body: {} })).status).toBe(201);
    // And a coach of both teams
    await member(coachD, wc, "coach");
    expect((await api(`/persons/${lina}/personal-link`, { cookie: await loginAs(coachD), body: {} })).status).toBe(201);
  });

  it("everyday links stay as they are", async () => {
    // Only in the coach's team, with an access: a new passkey after losing a device
    const mara = await person("Mara", { lastName: "Moor" });
    await member(mara, wd);
    await loginAs(mara);
    expect((await api(`/persons/${mara}/personal-link`, { cookie: coachDCookie, body: {} })).status).toBe(201);
    // In two teams, this one is the main team
    const nele = await person("Nele", { lastName: "Nord" });
    await member(nele, wd);
    await member(nele, wc);
    expect((await api(`/persons/${nele}/personal-link`, { cookie: coachDCookie, body: {} })).status).toBe(201);
    const detail = await api(`/teams/${wd}`, { cookie: coachDCookie });
    expect(detail.body.players.map((p: any) => p.adminCreatesLink)).toEqual([null, null]);
  });
});

describe("22: mail and SMS settings", () => {
  const smtp = { host: "smtp.example.org", port: 587, security: "starttls", user: "verein@example.org", password: "geheim" };

  it("are changed by the owner only, with a protocol entry and a notice the previous way", async () => {
    const owner = await person("Olga", { lastName: "Ober", admin: true });
    const other = await person("Anke", { lastName: "Arm", admin: true });
    await saveClub(env.DB, { ownerPersonId: owner, setupDone: true, modules: { ...DEFAULT_MODULES, sms: true } });
    const ownerCookie = await loginAs(owner);
    const otherCookie = await loginAs(other);
    expect((await api("/admin/mail", { method: "PUT", cookie: ownerCookie, body: { mode: "smtp", from: "app@example.org", smtp } })).status).toBe(200);
    await vi.waitFor(() => expect(mails).toHaveLength(1));

    // Another admin sees the settings read-only and cannot send the codes elsewhere
    expect((await api("/admin/mail", { cookie: otherCookie })).body.canEdit).toBe(false);
    const mail = await api("/admin/mail", { method: "PUT", cookie: otherCookie, body: { mode: "smtp", from: "x@example.net", smtp: { ...smtp, host: "smtp.example.net" } } });
    expect(mail.status).toBe(403);
    expect(mail.body.error.code).toBe("owner_only");
    expect((await api("/admin/sms", { cookie: otherCookie })).body.canEdit).toBe(false);
    expect((await api("/admin/sms", { method: "PUT", cookie: otherCookie, body: { sender: "Fremd", apiKey: "sk-x" } })).status).toBe(403);
    expect((await one<{ value: string }>("SELECT value FROM app_meta WHERE key = 'mail'")).value).toContain("smtp.example.org");
    // The owner sees them editable
    expect((await api("/admin/mail", { cookie: ownerCookie })).body.canEdit).toBe(true);

    // The owner's change: in the protocol and as a notice sent with the settings from before the change
    await exec("UPDATE accounts SET email = 'olga@example.org', email_verified_at = '2026-01-01T00:00:00Z' WHERE person_id = ?", owner);
    mails = [];
    mailVia = [];
    expect((await api("/admin/mail", { method: "PUT", cookie: ownerCookie, body: { mode: "smtp", from: "app@example.org", smtp: { ...smtp, host: "mail.example.org" } } })).status).toBe(200);
    await vi.waitFor(() => expect(mails).toHaveLength(1));
    expect(mails[0]!.to).toBe("olga@example.org");
    expect(mails[0]!.subject).toContain("E-Mail-Einstellungen geändert");
    expect(mailVia[0]?.smtp?.host).toBe("smtp.example.org");
    expect((await api("/admin/sms", { method: "PUT", cookie: ownerCookie, body: { sender: "SVMuster", apiKey: "sk-123" } })).status).toBe(200);
    await vi.waitFor(() => expect(mails).toHaveLength(2));
    expect(mails[1]!.subject).toContain("SMS-Einstellungen geändert");
    const log = await rows<{ action: string; detail: string }>("SELECT action, detail FROM audit_log ORDER BY id");
    expect(log.map((r) => r.action)).toEqual(["mail_settings", "mail_settings", "sms.settings"]);
    expect(log.map((r) => r.detail).join()).not.toContain("geheim");
    expect(log.map((r) => r.detail).join()).not.toContain("sk-123");
  });
});

describe("3 (extended): a personal link on an existing access", () => {
  const redeem = async (token: string, email: string) => {
    const start = await api("/join/email", { body: { token, email } });
    expect(start.status).toBe(200);
    const res = await exports.default.fetch(
      new Request("http://localhost:5173/api/auth/email/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requestId: start.body.requestId, code: mails.at(-1)!.subject.match(/\d{6}/)![0] }),
      }),
    );
    expect(res.status).toBe(200);
  };

  it("ends the calendar subscription; with the address it also removes the mobile number", async () => {
    const lina = await person("Lina", { lastName: "Lauf" });
    await member(lina, wd);
    await loginAs(lina);
    const account = (await one<{ id: number }>("SELECT id FROM accounts WHERE person_id = ?", lina)).id;
    const setUp = async () => {
      await exec(
        "UPDATE accounts SET email = 'lina@example.org', email_verified_at = '2026-01-01T00:00:00Z', phone = '+4915123456789', phone_verified_at = '2026-01-01T00:00:00Z' WHERE id = ?",
        account,
      );
      await exec("INSERT OR REPLACE INTO calendar_tokens (account_id, token_hash) VALUES (?, ?)", account, `hash-${Math.random()}`);
      await exec("INSERT OR REPLACE INTO notification_channels (account_id, topic, push, mail, sms) VALUES (?, 'duty_remind_1d', 1, 0, 1)", account);
    };
    const state = () =>
      one(
        `SELECT a.phone, a.phone_verified_at IS NOT NULL AS verified, (SELECT count(*) FROM calendar_tokens c WHERE c.account_id = a.id) AS calendars,
                (SELECT max(sms) FROM notification_channels n WHERE n.account_id = a.id) AS sms
           FROM accounts a WHERE a.id = ?`,
        account,
      );

    // The coach's link for a new passkey: the calendar address stops working, the number stays
    await setUp();
    const link = await api(`/persons/${lina}/personal-link`, { cookie: coachDCookie, body: {} });
    await redeem(String(link.body.url).split("#")[1]!, "lina@example.org");
    expect(await state()).toEqual({ phone: "+4915123456789", verified: 1, calendars: 0, sms: 1 });

    // An admin's link that removes the address: the number and the SMS channel go as well
    await setUp();
    const admin = await loginAs(await person("Ada", { admin: true }));
    const cleared = await api(`/persons/${lina}/personal-link`, { cookie: admin, body: { clearEmail: true } });
    await redeem(String(cleared.body.url).split("#")[1]!, "lina.neu@example.org");
    expect(await state()).toEqual({ phone: null, verified: 0, calendars: 0, sms: 0 });
  });
});

describe("24: creator rights end with the role", () => {
  const day = addDays(todayLocal(), 30);
  const special = (teamIds: number[]) => ({
    title: "Saisonabschluss",
    startsAt: `${day}T15:00`,
    endsAt: `${day}T19:00`,
    teamIds,
    duties: [{ newTypeName: "Grill", startsAt: `${day}T15:00`, endsAt: `${day}T17:00`, slots: 2 }],
  });

  it("special events: the former coach no longer manages duties or organisers", async () => {
    const created = await api("/events", { cookie: coachDCookie, body: special([wd]) });
    expect(created.status).toBe(201);
    const eventId = created.body.id;
    const before = await api(`/events/${eventId}`, { cookie: coachDCookie });
    expect(before.body).toMatchObject({ dutyManage: true, organizing: true });
    expect(before.body.organizers.editable).toBe(true);

    // Doris hands the team over and stays in the club as a mother of a player
    const kid = await person("Kira", { lastName: "Dach" });
    await member(kid, wd);
    await guardian(coachD, kid);
    await exec("DELETE FROM team_memberships WHERE person_id = ? AND role = 'coach'", coachD);
    const cookie = await loginAs(coachD);
    const after = await api(`/events/${eventId}`, { cookie });
    expect(after.status).toBe(200);
    expect(after.body).toMatchObject({ dutyManage: false, organizing: false, canManage: false });
    expect(after.body.organizers).toMatchObject({ creator: { id: coachD, name: "Doris D." }, editable: false });
    expect(after.body.creatorInCharge).toBeUndefined();
    const blockId = (await one<{ id: number }>("SELECT id FROM event_duties WHERE event_id = ?", eventId)).id;
    expect((await api(`/duties/blocks/${blockId}`, { method: "PATCH", cookie, body: { slots: 3 } })).status).toBe(403);
    expect((await api("/duties", { cookie, body: { blockId, manualName: "Opa Otto" } })).status).toBe(403);
    expect((await api(`/events/${eventId}/organizers`, { cookie, body: { personId: coachC } })).status).toBe(403);
    expect((await api("/duties/team-options", { cookie })).status).toBe(403);
  });

  it("polls: the former coach no longer manages or edits them", async () => {
    await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, polls: true } });
    const body = { teamId: wd, kind: "choice", title: "Wohin?", whoPlayers: true, endsAt: `${day}T20:00`, options: [{ label: "A" }, { label: "B" }] };
    const id = (await api("/polls", { cookie: coachDCookie, body })).body.id;
    expect((await api(`/polls/${id}`, { cookie: coachDCookie })).body).toMatchObject({ canManage: true, canEdit: true });
    await exec("DELETE FROM team_memberships WHERE person_id = ? AND role = 'coach'", coachD);
    const cookie = await loginAs(coachD);
    expect((await api(`/polls/${id}`, { cookie })).status).toBe(404);
    expect((await api(`/polls/${id}`, { method: "PATCH", cookie, body })).status).not.toBe(200);
    expect((await api(`/polls/${id}/close`, { cookie, body: {} })).status).not.toBe(200);
    expect((await api("/polls", { cookie })).body.polls).toEqual([]);
  });
});

describe("25: organisers of a special event see that event, not the team's helper plan", () => {
  it("only the events they organise, no game duties, no top helpers", async () => {
    await exec("UPDATE teams SET helper_plan = 1 WHERE id = ?", wd);
    const day = addDays(todayLocal(), 30);
    const special = (title: string) => ({
      title,
      startsAt: `${day}T15:00`,
      teamIds: [wd],
      duties: [{ newTypeName: "Grill", startsAt: `${day}T15:00`, endsAt: `${day}T17:00`, slots: 2 }],
    });
    const party = (await api("/events", { cookie: coachDCookie, body: special("Sommerfest") })).body.id;
    const other = (await api("/events", { cookie: coachDCookie, body: special("Weihnachtsfeier") })).body.id;
    const game = await eventIn(wd, 5, { kind: "game", time: "14:00" });
    await exec("UPDATE events SET external_ref = 'h4a:g1', is_home = 1, home_team = 'SV Musterstadt', guest_team = 'SG Gegner' WHERE id = ?", game);

    // Olga is a full member from another team and organises the summer party
    const olga = await person("Olga", { lastName: "Orga" });
    await member(olga, wc);
    await exec("INSERT INTO club_members (person_id) VALUES (?)", olga);
    const olgaCookie = await loginAs(olga);
    expect((await api(`/events/${party}/organizers`, { cookie: coachDCookie, body: { personId: olga } })).status).toBe(201);

    const list = await api(`/duties?teamId=${wd}`, { cookie: olgaCookie });
    expect(list.status).toBe(200);
    expect(list.body.games.map((g: any) => g.id)).toEqual([party]);
    expect((await api(`/duties/teams/${wd}/top`, { cookie: olgaCookie })).status).toBe(403);
    // The coach sees the whole plan as before
    const coachList = await api(`/duties?teamId=${wd}`, { cookie: coachDCookie });
    expect(coachList.body.games.map((g: any) => g.id).sort()).toEqual([party, other, game].sort());
  });
});

describe("28: push subscriptions", () => {
  const keys = (n: number) => ({ p256dh: String.fromCharCode(65 + n).repeat(87), auth: "a".repeat(22) });

  it("only the browsers' push services, at most five devices per access, few test pushes", async () => {
    for (const endpoint of ["https://push.example.org/abc", "https://fcm.googleapis.com.example.org/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x"]) {
      expect((await api("/push/subscriptions", { cookie: coachDCookie, body: { endpoint, keys: keys(0) } })).status).toBe(400);
    }
    const endpoints = [
      "https://fcm.googleapis.com/fcm/send/d1",
      "https://updates.push.services.mozilla.com/wpush/v2/d2",
      "https://web.push.apple.com/d3",
      "https://wns2-am3p.notify.windows.com/w/?token=d4",
      "https://fcm.googleapis.com/fcm/send/d5",
      "https://fcm.googleapis.com/fcm/send/d6",
    ];
    for (const [i, endpoint] of endpoints.entries()) {
      expect((await api("/push/subscriptions", { cookie: coachDCookie, body: { endpoint, keys: keys(i) } })).status).toBe(201);
    }
    // The sixth device replaced the oldest
    const kept = await rows<{ endpoint: string }>("SELECT endpoint FROM push_subscriptions ORDER BY id");
    expect(kept.map((r) => r.endpoint)).toEqual(endpoints.slice(1));
    // Signing up a known device again changes nothing
    expect((await api("/push/subscriptions", { cookie: coachDCookie, body: { endpoint: endpoints[1], keys: keys(1) } })).status).toBe(201);
    expect((await rows("SELECT id FROM push_subscriptions")).length).toBe(5);

    // A subscription stored before the check is dropped when sending, nothing goes to its address
    const account = (await one<{ id: number }>("SELECT id FROM accounts WHERE person_id = ?", coachD)).id;
    await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) VALUES (?, 'https://push.example.org/old', 'k', 'a')", account);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 201 }));
    const message = { body: { accountIds: [account], payload: { title: "T", body: "B" } }, attempts: 1, ack: vi.fn(), retry: vi.fn() };
    await handleQueue({ messages: [message] } as never, env);
    expect(fetchSpy.mock.calls.map((call) => String(call[0])).some((u) => u.includes("push.example.org"))).toBe(false);
    expect(await rows("SELECT id FROM push_subscriptions WHERE endpoint LIKE '%push.example.org%'")).toEqual([]);
    fetchSpy.mockRestore();

    for (let i = 0; i < 5; i++) expect((await api("/push/test", { cookie: coachDCookie, body: {} })).status).toBe(200);
    const sixth = await api("/push/test", { cookie: coachDCookie, body: {} });
    expect(sixth.status).toBe(409);
    expect(sixth.body.error.code).toBe("rate_limited");
  });
});

describe("29: names and titles are one line", () => {
  it("control characters become a space, the calendar escapes every line break", async () => {
    const res = await api(`/teams/${wd}/players`, { cookie: coachDCookie, body: { firstName: "Lina\r\nBcc: x@example.org", lastName: "Lauf\u0000" } });
    expect(res.status).toBe(201);
    expect(await one("SELECT first_name, last_name FROM persons WHERE id = ?", res.body.id)).toEqual({ first_name: "Lina Bcc: x@example.org", last_name: "Lauf" });
    // Nothing but control characters is no name
    expect((await api(`/teams/${wd}/players`, { cookie: coachDCookie, body: { firstName: "\r\n" } })).status).toBe(400);
    const day = addDays(todayLocal(), 30);
    const event = await api("/events", { cookie: coachDCookie, body: { title: "Sommer\rfest", startsAt: `${day}T15:00`, teamIds: [wd] } });
    expect(event.status).toBe(201);
    expect(await one("SELECT title FROM events WHERE id = ?", event.body.id)).toEqual({ title: "Sommer fest" });
    expect(escapeText("a\rb\r\nc\nd\u0007e")).toBe("a\\nb\\nc\\nde");
  });
});
