// Special events: admins change the teams afterwards (docs/dev/decisions.md, "Special events: changing the teams").
// Names invented.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushJob } from "../worker/domain/notify";
import { addDays, todayLocal } from "../worker/lib/time";
import { api, exec, freshDb, guardian, loginAs, member, one, person, rows, season, team } from "./helpers";

let pushes: PushJob[];
let wd: number;
let we: number;
let md: number;
let lea: number;
let ben: number;
let adminCookie: string;
let coachCookie: string;
let leaCookie: string;
let benCookie: string;

const accountOf = async (personId: number) => (await one<{ id: number }>("SELECT id FROM accounts WHERE person_id = ?", personId)).id;
const sees = async (cookie: string, id: number) => ((await api("/events", { cookie })).body.events as { id: number }[]).some((e) => e.id === id);
const putTeams = (id: number, teamIds: number[], cookie = adminCookie) => api(`/events/${id}/teams`, { method: "PUT", cookie, body: { teamIds } });

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  we = await team("wE", "wE");
  md = await team("mD", "mD");
  lea = await person("Lea", { birthYear: 2014 });
  ben = await person("Ben", { birthYear: 2016 });
  await member(lea, wd);
  await member(ben, we);
  const coach = await person("Tara");
  await member(coach, wd, "coach");
  adminCookie = await loginAs(await person("Ada", { admin: true }));
  coachCookie = await loginAs(coach);
  leaCookie = await loginAs(lea);
  benCookie = await loginAs(ben);
  await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) SELECT id, 'https://push.example/' || id, 'k', 'a' FROM accounts");
  pushes = [];
  vi.spyOn(env.PUSH_QUEUE, "sendBatch").mockImplementation(async (jobs) => {
    pushes.push(...[...jobs].map((j) => j.body as PushJob));
    return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } } as unknown as QueueSendBatchResponse;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function special(teamIds: number[], extra: Record<string, unknown> = {}) {
  const date = addDays(todayLocal(), 3);
  const res = await api("/events", { cookie: adminCookie, body: { title: "Packaktion", startsAt: `${date}T09:00`, teamIds, ...extra } });
  expect(res.status).toBe(201);
  pushes.length = 0;
  return res.body.id as number;
}

describe("special events: changing the teams", () => {
  it("an admin adds a team: it sees the event, without a push; audit entry", async () => {
    const id = await special([wd]);
    expect(await sees(benCookie, id)).toBe(false);
    const res = await putTeams(id, [wd, we]);
    expect(res.status).toBe(200);
    expect(res.body.teams.map((tm: { id: number }) => tm.id).sort()).toEqual([wd, we].sort());
    expect(await sees(benCookie, id)).toBe(true);
    expect(await sees(leaCookie, id)).toBe(true);
    expect(pushes).toEqual([]);
    expect(await rows("SELECT action, event_id FROM audit_log WHERE action = 'event_teams_changed'")).toEqual([{ action: "event_teams_changed", event_id: id }]);
    // The same teams again: nothing changes
    expect((await putTeams(id, [we, wd])).status).toBe(200);
    expect(await rows("SELECT 1 FROM audit_log WHERE action = 'event_teams_changed'")).toHaveLength(1);
  });

  it("removing: whoever counts as attending is told, whoever declined is not; responses stay stored", async () => {
    const id = await special([wd, we]);
    // Lea without a response counts as attending, Ben declines
    expect((await api(`/events/${id}/responses`, { cookie: benCookie, body: { personId: ben, status: "no", reason: "Krank" } })).status).toBe(200);
    // wD and wE removed, mD new
    const res = await putTeams(id, [md]);
    expect(res.status).toBe(200);
    expect(await sees(leaCookie, id)).toBe(false);
    expect(await sees(benCookie, id)).toBe(false);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]!.accountIds).toEqual([await accountOf(lea)]);
    expect(pushes[0]!.payload).toMatchObject({ title: "Nicht mehr eingeladen: Packaktion", url: "/" });
    expect(await rows("SELECT person_id, status FROM responses WHERE event_id = ?", id)).toEqual([{ person_id: ben, status: "no" }]);
    // Ben's stored decline no longer counts: back with wE it is there again
    await putTeams(id, [md, we]);
    const detail = (await api(`/events/${id}`, { cookie: adminCookie })).body;
    expect(detail.participants.find((p: { person: { id: number } }) => p.person.id === ben)).toMatchObject({ status: "no" });
  });

  it("still invited through another team: no push", async () => {
    await member(lea, we);
    const id = await special([wd, we]);
    expect((await putTeams(id, [we])).status).toBe(200);
    expect(await sees(leaCookie, id)).toBe(true);
    expect(pushes).toEqual([]);
  });

  it("optional attendance: only whoever said yes; a parent gets it for the child", async () => {
    const mia = await person("Mia");
    await guardian(mia, ben);
    const id = await special([wd, we], { optionalAttendance: true });
    expect((await api(`/events/${id}/responses`, { cookie: benCookie, body: { personId: ben, status: "yes" } })).status).toBe(200);
    expect((await putTeams(id, [md])).status).toBe(200);
    const accounts = pushes.flatMap((p) => p.accountIds);
    expect(accounts).toContain(await accountOf(ben));
    expect(accounts).not.toContain(await accountOf(lea));
  });

  it("without attendance: the active members of a removed team are told", async () => {
    const id = await special([wd, we], { noAttendance: true });
    expect((await putTeams(id, [wd])).status).toBe(200);
    expect(pushes.flatMap((p) => p.accountIds)).toEqual([await accountOf(ben)]);
  });

  it("registration per family: only a registered family", async () => {
    const id = await special([wd, we], { familyAttendance: true });
    expect((await api(`/events/${id}/family`, { method: "PUT", cookie: benCookie, body: { count: 2 } })).status).toBe(200);
    expect((await putTeams(id, [md])).status).toBe(200);
    expect(pushes.flatMap((p) => p.accountIds)).toEqual([await accountOf(ben)]);
  });

  it("admins only, special events before the start only, not empty, known teams, not club-wide or cancelled", async () => {
    const id = await special([wd]);
    expect((await putTeams(id, [wd, we], coachCookie)).status).toBe(403);
    expect((await putTeams(id, [])).status).toBe(400);
    expect((await putTeams(id, [9999])).status).toBe(400);
    const club = await special([], { clubWide: true });
    expect((await putTeams(club, [wd])).status).toBe(400);
    const training = await one<{ id: number }>(
      "INSERT INTO events (kind, starts_at, ends_at) VALUES ('training', ?, ?) RETURNING id",
      `${addDays(todayLocal(), 2)}T18:00`,
      `${addDays(todayLocal(), 2)}T19:30`,
    );
    await exec("INSERT INTO event_teams (event_id, team_id) VALUES (?, ?)", training.id, wd);
    expect((await putTeams(training.id, [wd, we])).status).toBe(400);
    const cancelled = await special([wd]);
    expect((await api(`/events/${cancelled}/cancel`, { cookie: adminCookie, body: { reason: "Regen" } })).status).toBe(200);
    expect((await putTeams(cancelled, [wd, we])).status).toBe(409);
    await exec("UPDATE events SET starts_at = ? WHERE id = ?", `${addDays(todayLocal(), -1)}T09:00`, id);
    expect((await putTeams(id, [wd, we])).status).toBe(409);
  });
});
