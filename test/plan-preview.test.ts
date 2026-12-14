// The preview of a training plan counts what the generator creates: no trainings on public holidays. Invented names.
import { describe, expect, it } from "vitest";
import { addDays, isoWeekday, todayLocal } from "../worker/lib/time";
import { api, exec, freshDb, loginAs, member, person, season, team } from "./helpers";

describe("Plan preview", () => {
  it("leaves out public holidays", async () => {
    await freshDb();
    await season();
    const wd = await team("wD", "wD");
    const coach = await person("Tina");
    await member(coach, wd, "coach");
    const cookie = await loginAs(coach);
    const day = addDays(todayLocal(), 8);
    const body = { kind: "regular", validFrom: todayLocal(), validTo: addDays(todayLocal(), 20), rules: [{ weekday: isoWeekday(day), startsAt: "17:00", endsAt: "18:30" }] };
    const before = (await api(`/teams/${wd}/plans/preview`, { cookie, body })).body.occurrences as number;
    expect(before).toBeGreaterThan(1);
    await exec("INSERT INTO public_holidays (day, name) VALUES (?, 'Feiertag')", day);
    expect((await api(`/teams/${wd}/plans/preview`, { cookie, body })).body.occurrences).toBe(before - 1);
  });
});
