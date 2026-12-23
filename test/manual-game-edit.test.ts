// Games created by hand: edit, cancel and delete from the event page (worker/routes/events.ts). Games from a schedule
// follow their source. Names invented.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushJob } from "../worker/domain/notify";
import { addDays, todayLocal } from "../worker/lib/time";
import { api, exec, freshDb, guardian, loginAs, member, one, person, rows, season, team } from "./helpers";

let wd: number;
let game: number;
let hall: number;
let coachCookie: string;
let otherCoachCookie: string;
let playerCookie: string;
let parentCookie: string;
let adminCookie: string;
let playerAccount: number;
let pushes: PushJob["payload"][];
const date = addDays(todayLocal(), 5);

const patch = (cookie: string, body: unknown, id = game) => api(`/events/${id}`, { method: "PATCH", cookie, body });
const row = (id = game) =>
  one("SELECT starts_at, ends_at, location_id, home_team, guest_team, is_home, cancelled_at FROM events WHERE id = ?", id) as Promise<Record<string, unknown>>;
const blocks = () => rows<{ code: string; at: string }>("SELECT dt.code, substr(ed.starts_at, 1, 16) AS at FROM event_duties ed JOIN duty_types dt ON dt.id = ed.duty_type_id WHERE ed.event_id = ? ORDER BY ed.sort, ed.id", game);
const fromSchedule = () => exec("UPDATE events SET external_ref = 'handball4all:77' WHERE id = ?", game);

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  const mb = await team("mB", "mB");
  const coach = await person("Tara");
  const other = await person("Uwe");
  const lina = await person("Lina");
  const maren = await person("Maren");
  await member(coach, wd, "coach");
  await member(other, mb, "coach");
  await member(lina, wd);
  await guardian(maren, lina);
  coachCookie = await loginAs(coach);
  otherCoachCookie = await loginAs(other);
  playerCookie = await loginAs(lina);
  parentCookie = await loginAs(maren);
  adminCookie = await loginAs(await person("Ada", { admin: true }));
  playerAccount = (await one<{ id: number }>("SELECT id FROM accounts WHERE person_id = ?", lina)).id;
  await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) VALUES (?, 'https://push.example/1', 'x', 'y')", playerAccount);
  hall = (await one<{ id: number }>("INSERT INTO locations (name, kind) VALUES ('Halle West', 'hall') RETURNING id")).id;
  const created = await api<{ id: number }>(`/duties/teams/${wd}/games`, { cookie: coachCookie, body: { opponent: "TuS Fernstadt", isHome: true, date, time: "11:00" } });
  game = created.body.id;
  pushes = [];
  vi.spyOn(env.PUSH_QUEUE, "sendBatch").mockImplementation(async (jobs) => {
    pushes.push(...[...jobs].map((j) => j.body as PushJob).filter((p) => p.accountIds.includes(playerAccount)).map((p) => p.payload));
    return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } } as unknown as QueueSendBatchResponse;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("game created by hand", () => {
  it("the coach moves it: day, time and venue change, the length stays, the team is told", async () => {
    const day = addDays(date, 1);
    const res = await patch(coachCookie, { startsAt: `${day}T15:00`, locationId: hall });
    expect(res.status).toBe(200);
    expect(res.body.game.manual).toBe(true);
    expect(await row()).toMatchObject({ starts_at: `${day}T15:00`, ends_at: `${day}T16:30`, location_id: hall });
    await vi.waitFor(() => expect(pushes.some((p) => p.url === `/termine/${game}` && p.body.includes("Halle West"))).toBe(true));
  });

  it("the opponent and home or away change, the own side keeps its name", async () => {
    const own = (await row()).home_team;
    expect((await patch(coachCookie, { opponent: "SG Neustadt", isHome: false })).status).toBe(200);
    expect(await row()).toMatchObject({ home_team: "SG Neustadt", guest_team: own, is_home: 0, starts_at: `${date}T11:00` });
    await vi.waitFor(() => expect(pushes.some((p) => p.title.includes("SG Neustadt") && p.body.includes("TuS Fernstadt"))).toBe(true));
  });

  it("nothing changed: nobody is told", async () => {
    expect((await patch(coachCookie, { opponent: "TuS Fernstadt", isHome: true, startsAt: `${date}T11:00`, locationId: null })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(pushes.filter((p) => /^(Changed|Geändert)/.test(p.title))).toEqual([]);
  });

  it("helper duties move along once", async () => {
    await exec("UPDATE teams SET helper_plan = 1 WHERE id = ?", wd);
    await api(`/duties?teamId=${wd}`, { cookie: coachCookie });
    const before = await blocks();
    expect(before.length).toBeGreaterThan(0);
    expect((await patch(coachCookie, { startsAt: `${date}T13:00` })).status).toBe(200);
    // Two hours later; the list in the Helpers tab does not move them a second time
    await api(`/duties?teamId=${wd}`, { cookie: coachCookie });
    const later = (at: string) => `${at.slice(0, 11)}${String(Number(at.slice(11, 13)) + 2).padStart(2, "0")}${at.slice(13)}`;
    expect(await blocks()).toEqual(before.map((b) => ({ ...b, at: later(b.at) })));
  });

  it("home becomes away: other duties while nobody signed up, else they stay", async () => {
    await exec("UPDATE teams SET helper_plan = 1 WHERE id = ?", wd);
    await api(`/duties?teamId=${wd}`, { cookie: coachCookie });
    const home = await blocks();
    await patch(coachCookie, { isHome: false });
    const away = await blocks();
    expect(away).not.toEqual(home);
    expect(away.length).toBeGreaterThan(0);
    const block = await one<{ id: number; duty_type_id: number }>("SELECT id, duty_type_id FROM event_duties WHERE event_id = ? LIMIT 1", game);
    await exec("INSERT INTO duties (event_id, event_duty_id, duty_type_id, manual_name) VALUES (?, ?, ?, 'Oma Ilse')", game, block.id, block.duty_type_id);
    await patch(coachCookie, { isHome: true });
    expect((await blocks()).filter((b) => away.some((a) => a.code === b.code && a.at === b.at))).toEqual(away);
  });

  it("is cancelled, comes back and is deleted, also without a helper plan", async () => {
    expect((await api(`/events/${game}/cancel`, { cookie: coachCookie, body: { reason: "Halle gesperrt" } })).status).toBe(200);
    expect((await row()).cancelled_at).not.toBeNull();
    expect((await api(`/events/${game}/uncancel`, { method: "POST", cookie: coachCookie })).status).toBe(200);
    expect((await api(`/events/${game}`, { method: "DELETE", cookie: coachCookie })).status).toBe(200);
    expect(await rows("SELECT id FROM events WHERE id = ?", game)).toEqual([]);
    expect(await rows("SELECT action FROM audit_log WHERE action = 'event_deleted'")).toHaveLength(1);
  });

  it("not into the past, no unknown venue, no empty opponent", async () => {
    expect((await patch(coachCookie, { startsAt: `${addDays(todayLocal(), -1)}T10:00` })).status).toBe(400);
    expect((await patch(coachCookie, { locationId: 9999 })).status).toBe(400);
    expect((await patch(coachCookie, { opponent: "  " })).status).toBe(400);
  });

  it("other teams' coaches, players and parents may not; admins may", async () => {
    const before = await row();
    for (const cookie of [otherCoachCookie, playerCookie, parentCookie]) {
      expect((await patch(cookie, { opponent: "SG Neustadt" })).status).toBe(403);
      expect((await patch(cookie, { startsAt: `${date}T15:00` })).status).toBe(403);
      expect((await api(`/events/${game}/cancel`, { cookie, body: { reason: "x" } })).status).toBe(403);
      expect((await api(`/events/${game}`, { method: "DELETE", cookie })).status).toBe(403);
    }
    expect(await row()).toEqual(before);
    expect((await patch(adminCookie, { opponent: "SG Neustadt" })).status).toBe(200);
  });
});

describe("game from a schedule", () => {
  beforeEach(fromSchedule);

  it("opponent, time and venue cannot be changed and it cannot be deleted", async () => {
    const before = await row();
    for (const body of [{ opponent: "SG Neustadt" }, { isHome: false }, { startsAt: `${date}T15:00` }, { endsAt: `${date}T19:00` }, { locationId: hall }]) {
      const res = await patch(coachCookie, body);
      expect([res.status, res.body.error.code]).toEqual([400, "schedule_game"]);
    }
    expect((await api(`/events/${game}`, { method: "DELETE", cookie: coachCookie })).status).toBe(400);
    expect(await row()).toEqual(before);
    expect((await api(`/events/${game}`, { cookie: coachCookie })).body.game.manual).toBe(false);
  });

  it("the meeting point stays editable", async () => {
    expect((await patch(coachCookie, { meetingPoint: "Parkplatz", meetingTime: "10:15" })).status).toBe(200);
  });
});

it("trainings have no opponent and cannot be deleted", async () => {
  const training = (await one<{ id: number }>("INSERT INTO events (kind, starts_at, ends_at) VALUES ('training', ?, ?) RETURNING id", `${date}T18:00`, `${date}T19:30`)).id;
  await exec("INSERT INTO event_teams (event_id, team_id) VALUES (?, ?)", training, wd);
  expect((await patch(coachCookie, { opponent: "SG Neustadt" }, training)).status).toBe(400);
  expect((await api(`/events/${training}`, { method: "DELETE", cookie: coachCookie })).status).toBe(400);
});
