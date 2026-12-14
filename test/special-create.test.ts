// Creating a special event is all or nothing: a rejected time block leaves no event (and no special duty) behind.
// Invented names.
import { beforeEach, describe, expect, it } from "vitest";
import { addDays, todayLocal } from "../worker/lib/time";
import { api, freshDb, loginAs, member, one, person, season, team } from "./helpers";

let wd: number;
let coachCookie: string;
const day = addDays(todayLocal(), 10);

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  const coach = await person("Theo");
  await member(coach, wd, "coach");
  coachCookie = await loginAs(coach);
});

const counts = () => one<{ events: number; types: number; blocks: number }>(
  "SELECT (SELECT count(*) FROM events) AS events, (SELECT count(*) FROM duty_types WHERE event_id IS NOT NULL) AS types, (SELECT count(*) FROM event_duties) AS blocks",
);

describe("Creating a special event", () => {
  it.each([
    ["a block ending before it starts", { newTypeName: "Grill", startsAt: `${day}T12:00`, endsAt: `${day}T11:00`, slots: 1 }],
    ["an unknown duty", { dutyTypeId: 9999, startsAt: `${day}T10:00`, endsAt: `${day}T11:00`, slots: 1 }],
    ["an unknown team under helpers from", { newTypeName: "Kasse", startsAt: `${day}T10:00`, endsAt: `${day}T11:00`, slots: 1, helperTeams: [9999] }],
    ["a block without a duty", { startsAt: `${day}T10:00`, endsAt: `${day}T11:00`, slots: 1 }],
  ])("leaves nothing behind with %s", async (_, bad) => {
    const before = await counts();
    const res = await api("/events", {
      cookie: coachCookie,
      body: {
        title: "Sommerfest",
        startsAt: `${day}T10:00`,
        endsAt: `${day}T16:00`,
        teamIds: [wd],
        duties: [{ newTypeName: "Grill", startsAt: `${day}T10:00`, endsAt: `${day}T12:00`, slots: 2 }, bad],
      },
    });
    expect(res.status).toBe(400);
    expect(await counts()).toEqual(before);
  });

  it("creates event, special duty and blocks when all is fine", async () => {
    const res = await api("/events", {
      cookie: coachCookie,
      body: {
        title: "Sommerfest",
        startsAt: `${day}T10:00`,
        teamIds: [wd],
        duties: [
          { newTypeName: "Grill", startsAt: `${day}T10:00`, endsAt: `${day}T12:00`, slots: 2 },
          { newTypeName: "grill", startsAt: `${day}T12:00`, endsAt: `${day}T14:00`, slots: 2 },
        ],
      },
    });
    expect(res.status).toBe(201);
    expect(await counts()).toEqual({ events: 1, types: 1, blocks: 2 });
  });
});
