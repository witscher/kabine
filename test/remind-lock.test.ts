// Manual reminder of a coach: at most one per person and event in a quarter of an hour, whatever selection it is
// sent with. Invented names.
import { beforeEach, describe, expect, it } from "vitest";
import { api, eventIn, exec, freshDb, loginAs, member, person, season, team } from "./helpers";

let game: number;
let ida: number;
let lea: number;
let cookie: string;

beforeEach(async () => {
  await freshDb();
  await season();
  const wd = await team("wD", "wD");
  const coach = await person("Theo");
  ida = await person("Ida", { birthYear: 2014 });
  lea = await person("Lea", { birthYear: 2014 });
  await member(coach, wd, "coach");
  // Stand-ins answer themselves, so they are "open" until they do
  await member(ida, wd, "helper");
  await member(lea, wd, "helper");
  await exec("UPDATE team_memberships SET helper_trainings = 1 WHERE role = 'helper'");
  game = await eventIn(wd, 3);
  cookie = await loginAs(coach);
});

const remind = (personIds?: number[]) => api(`/events/${game}/remind`, { cookie, body: personIds ? { personIds } : {} });

describe("Reminder lock", () => {
  it("cannot be bypassed with another selection, but others can still be reminded", async () => {
    expect((await remind([ida])).body).toMatchObject({ persons: 1 });
    expect((await remind([ida])).status).toBe(409);
    // Another selection with Ida in it reminds only Lea
    expect((await remind([ida, lea])).body).toMatchObject({ persons: 1 });
    expect((await remind()).status).toBe(409);
    expect((await remind([lea, ida])).status).toBe(409);
  });
});
