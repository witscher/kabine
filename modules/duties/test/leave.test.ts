// Leaving the club frees future helper duties, takes back approvals and removes the mobile number (SMS module).
// Invented names.
import { beforeEach, describe, expect, it } from "vitest";
import { api, eventIn, exec, freshDb, loginAs, member, one, person, rows, season, team } from "../../../test/helpers";

let wd: number;
let admin: number;
let mona: number;

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  await exec("UPDATE teams SET helper_plan = 1 WHERE id = ?", wd);
  admin = await person("Ada", { admin: true });
  mona = await person("Mona", { birthYear: 1985 });
  await member(mona, wd, "helper");
});

async function dutyFor(eventId: number, personId: number) {
  const block = await one<{ id: number }>(
    "INSERT INTO event_duties (event_id, duty_type_id, starts_at, ends_at, slots) SELECT id, 1, starts_at, ends_at, 1 FROM events WHERE id = ? RETURNING id",
    eventId,
  );
  await exec("UPDATE events SET duties_generated = 3, duties_anchor = starts_at WHERE id = ?", eventId);
  await exec("INSERT INTO duties (event_id, event_duty_id, duty_type_id, person_id) VALUES (?, ?, 1, ?)", eventId, block.id, personId);
}

describe("Leaving the club", () => {
  it("deletes future duties, approvals and the phone number, and keeps past duties", async () => {
    const past = await eventIn(wd, -3, { kind: "game" });
    const future = await eventIn(wd, 3, { kind: "game" });
    await dutyFor(past, mona);
    await dutyFor(future, mona);
    await exec("INSERT INTO skill_grants (person_id, duty_type_id) VALUES (?, 1)", mona);
    await loginAs(mona);
    await exec("UPDATE accounts SET phone = '+4915100000000', phone_verified_at = '2026-01-01T00:00:00Z' WHERE person_id = ?", mona);
    await exec("INSERT INTO skill_consents (account_id, duty_type_id) SELECT id, 1 FROM accounts WHERE person_id = ?", mona);

    expect((await api(`/persons/${mona}/leave`, { cookie: await loginAs(admin), body: {} })).status).toBe(200);

    expect(await rows("SELECT event_id FROM duties WHERE person_id = ?", mona)).toEqual([{ event_id: past }]);
    expect(await rows("SELECT * FROM skill_grants WHERE person_id = ?", mona)).toEqual([]);
    expect(await rows("SELECT * FROM skill_consents")).toEqual([]);
    expect(await one("SELECT phone, phone_verified_at FROM accounts WHERE person_id = ?", mona)).toEqual({ phone: null, phone_verified_at: null });
  });
});
