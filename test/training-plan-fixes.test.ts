// Trainings of a plan: cancelled and then going ahead after all, a training follows its plan again; a team made
// optional by hand for one training stays so when the rule's teams change. Invented names.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { generateTrainings } from "../worker/domain/generate";
import { addDays, isoWeekday, todayLocal } from "../worker/lib/time";
import { api, exec, freshDb, hall, loginAs, member, one, person, rows, season, team } from "./helpers";

let wd: number;
let wc: number;
let hallA: number;
let cookie: string;
const day = addDays(todayLocal(), 3);

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  wc = await team("wC", "wC");
  hallA = await hall("Halle A");
  const coach = await person("Tina");
  await member(coach, wd, "coach");
  await member(coach, wc, "coach");
  await member(await person("Kira"), wd);
  cookie = await loginAs(coach);
  await exec("INSERT INTO training_plans (id, team_id, name, kind, valid_from, valid_to) VALUES (1, ?, 'Plan', 'regular', ?, ?)", wd, addDays(todayLocal(), -7), addDays(todayLocal(), 60));
  await exec("INSERT INTO training_rules (id, plan_id, weekday, starts_at, ends_at, location_id) VALUES (1, 1, ?, '17:00', '18:30', ?)", isoWeekday(day), hallA);
  await exec("INSERT INTO rule_teams (rule_id, team_id) VALUES (1, ?)", wd);
  await generateTrainings(env.DB);
});

const training = () => one<{ id: number; starts_at: string; is_detached: number }>("SELECT id, starts_at, is_detached FROM events WHERE rule_date = ?", day);

describe("Cancelled, then going ahead after all", () => {
  it("the training follows its plan again", async () => {
    const { id } = await training();
    expect((await api(`/events/${id}/cancel`, { cookie, body: { reason: "Halle belegt" } })).status).toBe(200);
    expect((await training()).is_detached).toBe(1);
    expect((await api(`/events/${id}/uncancel`, { cookie, body: {} })).status).toBe(200);
    expect((await training()).is_detached).toBe(0);

    await exec("UPDATE training_rules SET starts_at = '17:30', ends_at = '19:00' WHERE id = 1");
    await generateTrainings(env.DB);
    expect(await training()).toMatchObject({ id, starts_at: `${day}T17:30` });
  });

  it("a training moved by hand stays as it is", async () => {
    const { id } = await training();
    expect((await api(`/events/${id}`, { method: "PATCH", cookie, body: { startsAt: `${day}T18:00`, endsAt: `${day}T19:30` } })).status).toBe(200);
    await api(`/events/${id}/cancel`, { cookie, body: { reason: "Halle belegt" } });
    await api(`/events/${id}/uncancel`, { cookie, body: {} });
    expect(await training()).toMatchObject({ starts_at: `${day}T18:00`, is_detached: 1 });
  });
});

describe("Optional by hand for one training", () => {
  it("stays when the rule's teams change", async () => {
    await exec("INSERT INTO rule_teams (rule_id, team_id) VALUES (1, ?)", wc);
    await generateTrainings(env.DB);
    const { id } = await training();
    expect((await api(`/events/${id}/teams/${wd}/optional`, { method: "PUT", cookie, body: { optional: true } })).status).toBe(200);

    const we = await team("wE", "wE");
    await exec("INSERT INTO rule_teams (rule_id, team_id) VALUES (1, ?)", we);
    await generateTrainings(env.DB);
    expect(await rows("SELECT team_id, optional, optional_manual FROM event_teams WHERE event_id = ? ORDER BY team_id", id)).toEqual([
      { team_id: wd, optional: 1, optional_manual: 1 },
      { team_id: wc, optional: 0, optional_manual: 0 },
      { team_id: we, optional: 0, optional_manual: 0 },
    ]);

    await exec("DELETE FROM rule_teams WHERE rule_id = 1 AND team_id = ?", wc);
    await generateTrainings(env.DB);
    expect(await rows("SELECT team_id, optional FROM event_teams WHERE event_id = ? ORDER BY team_id", id)).toEqual([
      { team_id: wd, optional: 1 },
      { team_id: we, optional: 0 },
    ]);
  });
});
