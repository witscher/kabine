// Marks of one-time notifications (duty_notifications): an event that gets the id of a deleted one is reminded
// again, the season change empties them, the daily cleanup prunes old marks and old qualification links.
// A failed send releases its mark. Also: the season change of a club with more than 2000 players.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, sendMeetingReminders } from "../worker/cron";
import { addDays, localToInstant, todayLocal, utcIso } from "../worker/lib/time";
import { api, eventIn, exec, freshDb, loginAs, member, one, person, rows, season, team } from "./helpers";

let wd: number;
let coach: number;

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  coach = await person("Theo");
  await member(coach, wd, "coach");
  await loginAs(coach);
  await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) SELECT id, 'https://push.example/' || id, 'k', 'a' FROM accounts");
  vi.spyOn(env.PUSH_QUEUE, "sendBatch").mockResolvedValue({ metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } } as unknown as QueueSendBatchResponse);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Marks of one-time notifications", () => {
  it("do not hold back the reminder for a new event with the id of a deleted one", async () => {
    const now = localToInstant(`${todayLocal()}T09:00`);
    const game = await eventIn(wd, 2, { kind: "game" });
    expect(await sendMeetingReminders(env, now)).toBe(1);
    expect(await sendMeetingReminders(env, now)).toBe(0);

    // The game is deleted; a new one gets the same id later
    await exec("UPDATE duty_notifications SET sent_at = '2026-01-01T08:00:00.000Z'");
    await exec("DELETE FROM events WHERE id = ?", game);
    await exec("INSERT INTO events (id, kind, starts_at, ends_at) VALUES (?, 'game', ?, ?)", game, `${addDays(todayLocal(), 2)}T15:00`, `${addDays(todayLocal(), 2)}T17:00`);
    await exec("INSERT INTO event_teams (event_id, team_id) VALUES (?, ?)", game, wd);
    expect(await sendMeetingReminders(env, now)).toBe(1);
    expect(await sendMeetingReminders(env, now)).toBe(0);
  });

  it("are released when sending fails, so the next run sends", async () => {
    const now = localToInstant(`${todayLocal()}T09:00`);
    await eventIn(wd, 2, { kind: "game" });
    vi.spyOn(env.PUSH_QUEUE, "sendBatch").mockRejectedValueOnce(new Error("queue unavailable"));
    await expect(sendMeetingReminders(env, now)).rejects.toThrow("queue unavailable");
    expect(await rows("SELECT kind FROM duty_notifications")).toEqual([]);
    expect(await sendMeetingReminders(env, now)).toBe(1);
    expect(await sendMeetingReminders(env, now)).toBe(0);
  });

  it("are emptied by the season change, except the daily stats reminder", async () => {
    await exec("INSERT INTO duty_notifications (kind, ref) VALUES ('meeting', '1:1'), ('remind3', '5'), ('carpool-chat-1', '1:1'), ('stats_remind', '1:2026-12-14')");
    await exec("INSERT INTO seasons (id, name, starts_on, ends_on, is_current) VALUES (2, '2027/28', '2027-07-01', '2028-06-30', 0)");
    const admin = await person("Ada", { admin: true });
    const res = await api("/season-change/execute", { cookie: await loginAs(admin), body: { seasonId: 2, confirmName: "2027/28", assignments: [] } });
    expect(res.status).toBe(200);
    expect(await rows("SELECT kind FROM duty_notifications")).toEqual([{ kind: "stats_remind" }]);
  });

  it("season change: takes all players of a big club, not only the first 2000", async () => {
    await exec("INSERT INTO seasons (id, name, starts_on, ends_on, is_current) VALUES (2, '2027/28', '2027-07-01', '2028-06-30', 0)");
    await exec(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2500)
       INSERT INTO persons (id, first_name, last_name) SELECT 10000 + i, 'Spielerin', 'Nr' || i FROM n`,
    );
    const assignments = Array.from({ length: 2500 }, (_, i) => ({ personId: 10001 + i, teamIds: [wd], former: i >= 2400 }));
    const admin = await person("Ada", { admin: true });
    const res = await api("/season-change/execute", { cookie: await loginAs(admin), body: { seasonId: 2, confirmName: "2027/28", assignments } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ assigned: 2400, deletedPersons: 100 });
    expect(await one("SELECT count(*) AS n FROM team_memberships WHERE team_id = ? AND role = 'player'", wd)).toEqual({ n: 2400 });
    expect(await one("SELECT count(*) AS n FROM persons WHERE id > 10000")).toEqual({ n: 2400 });
  });

  it("and old qualification links are pruned by the daily cleanup", async () => {
    const now = Date.now();
    const daysAgo = (d: number) => utcIso(now - d * 86_400_000);
    await exec("INSERT INTO duty_notifications (kind, ref, sent_at) VALUES ('meeting', 'old', ?), ('meeting', 'recent', ?)", daysAgo(120), daysAgo(10));
    const ref = (await one<{ id: number }>("SELECT id FROM duty_types WHERE who_referees = 1")).id;
    await exec(
      `INSERT INTO skill_grant_links (duty_type_id, token_hash, expires_at, revoked_at) VALUES
         (?1, 'valid', ?2, NULL), (?1, 'expired-lately', ?3, NULL), (?1, 'expired-long-ago', ?4, NULL),
         (?1, 'revoked-lately', ?2, ?3), (?1, 'revoked-long-ago', ?2, ?4)`,
      ref,
      daysAgo(-20),
      daysAgo(5),
      daysAgo(40),
    );
    await cleanup(env.DB, now);
    expect(await rows("SELECT ref FROM duty_notifications")).toEqual([{ ref: "recent" }]);
    expect((await rows<{ token_hash: string }>("SELECT token_hash FROM skill_grant_links ORDER BY id")).map((r) => r.token_hash)).toEqual([
      "valid",
      "expired-lately",
      "revoked-lately",
    ]);
  });
});
