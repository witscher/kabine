// Responses: re-saving an on-time decline after the deadline, and a coach who is also a parent responding for
// the own child when parents are not involved. Invented names.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushJob } from "../worker/domain/notify";
import { addMinutesLocal, nowLocal } from "../worker/lib/time";
import { api, eventIn, exec, freshDb, guardian, loginAs, member, one, person, season, team } from "./helpers";

let wd: number;
let coach: number;
let lea: number;
let coachCookie: string;
let leaCookie: string;
let pushes: PushJob[] = [];

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  coach = await person("Theo");
  lea = await person("Lea", { birthYear: 2014 });
  await member(coach, wd, "coach");
  await member(lea, wd);
  coachCookie = await loginAs(coach);
  leaCookie = await loginAs(lea);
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

const response = (eventId: number) => one<{ reason: string; is_late: number; responded_at: string }>("SELECT reason, is_late, responded_at FROM responses WHERE event_id = ? AND person_id = ?", eventId, lea);

describe("Decline re-saved after the deadline", () => {
  it("stays on time and does not tell the coaches again", async () => {
    const training = await eventIn(wd, 2);
    expect((await api(`/events/${training}/responses`, { cookie: leaCookie, body: { personId: lea, status: "no", reason: "Schule" } })).status).toBe(200);
    const before = await response(training);
    expect(before.is_late).toBe(0);
    await exec("UPDATE responses SET responded_at = '2026-01-01T10:00:00.000Z' WHERE event_id = ?", training);

    // Now within the deadline: the reason changes, the decline stays on time
    await exec("UPDATE events SET starts_at = ?, ends_at = ? WHERE id = ?", addMinutesLocal(nowLocal(), 120), addMinutesLocal(nowLocal(), 240), training);
    pushes = [];
    expect((await api(`/events/${training}/responses`, { cookie: leaCookie, body: { personId: lea, status: "no", reason: "Klassenarbeit" } })).status).toBe(200);
    expect(await response(training)).toEqual({ reason: "Klassenarbeit", is_late: 0, responded_at: "2026-01-01T10:00:00.000Z" });
    expect(pushes.filter((p) => /kurzfristig/i.test(p.payload.title))).toEqual([]);
  });

  it("a new decline after the deadline is still late", async () => {
    const training = await eventIn(wd, 2);
    await exec("UPDATE events SET starts_at = ?, ends_at = ? WHERE id = ?", addMinutesLocal(nowLocal(), 120), addMinutesLocal(nowLocal(), 240), training);
    expect((await api(`/events/${training}/responses`, { cookie: leaCookie, body: { personId: lea, status: "no", reason: "Schule" } })).status).toBe(200);
    expect((await response(training)).is_late).toBe(1);
    expect(pushes.filter((p) => /kurzfristig/i.test(p.payload.title))).toHaveLength(1);
  });
});

describe("Coach and parent, parents not involved", () => {
  it("responds for the own child in the own team", async () => {
    await exec("UPDATE teams SET parents_enabled = 0 WHERE id = ?", wd);
    await guardian(coach, lea);
    const training = await eventIn(wd, 2);
    const res = await api(`/events/${training}/responses`, { cookie: await loginAs(coach), body: { personId: lea, status: "no", reason: "Krank" } });
    expect(res.status).toBe(200);
    expect((await response(training)).reason).toBe("Krank");
  });

  it("a parent who is not a coach of the team still cannot", async () => {
    await exec("UPDATE teams SET parents_enabled = 0 WHERE id = ?", wd);
    const mona = await person("Mona");
    await guardian(mona, lea);
    const training = await eventIn(wd, 2);
    const res = await api(`/events/${training}/responses`, { cookie: await loginAs(mona), body: { personId: lea, status: "no", reason: "Krank" } });
    // The event is not even visible to her
    expect([403, 404]).toContain(res.status);
  });
});
