// Tournament: API, permissions, hooks, clean-up. Invented names only.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODULES } from "../../../shared/modules";
import { api, exec, freshDb, guardian, loginAs, member, migrateRest, one, person, rows, season, team, upgradeFrom } from "../../../test/helpers";
import { saveClub } from "../../../worker/domain/club";
import type { PushJob } from "../../../worker/domain/notify";
import { addDays, localToInstant, todayLocal } from "../../../worker/lib/time";
import type { TournamentView } from "../types";
import { deleteOldNames, runningFor } from "../worker/domain";

const rules = { win: 2, draw: 1, loss: 0, tiebreak: "difference" as const, cap: null };
const setup = { fields: 1, start: "00:05", finishBy: null, rules };

let wd: number;
let coachCookie: string;
let kids: number[];
let mona: number;
let monaCookie: string;
let pushes: PushJob[];
let id: number;

async function special(days = 0, extra: Record<string, unknown> = {}) {
  const date = addDays(todayLocal(), days);
  // Created for tomorrow (events in the past cannot be created), then moved to the day the test needs
  const res = await api("/events", { cookie: coachCookie, body: { title: "Weihnachtsturnier", startsAt: `${addDays(todayLocal(), 1)}T16:00`, endsAt: `${addDays(todayLocal(), 1)}T19:00`, teamIds: [wd], ...extra } });
  expect(res.status).toBe(201);
  await exec("UPDATE events SET starts_at = ?, ends_at = ? WHERE id = ?", `${date}T00:00`, `${date}T23:59`, res.body.id);
  return res.body.id as number;
}

const call = (path: string, body?: unknown, cookie = coachCookie, method = body === undefined ? "GET" : "POST") => api<TournamentView & { error?: { code: string } }>(`/tournament/${id}${path}`, { cookie, method, body });
const start = async () => {
  expect((await call("/setup", setup, coachCookie, "PUT")).status).toBe(200);
  expect((await call("/start", {})).status).toBe(200);
};
const checkInAll = async () => {
  for (const personId of kids) expect((await call("/entries", { personId })).status).toBe(200);
};

beforeEach(async () => {
  await freshDb();
  await season();
  await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, tournament: true } });
  wd = await team("wD", "wD");
  const coach = await person("Tara", { lastName: "Lind" });
  await member(coach, wd, "coach");
  coachCookie = await loginAs(coach);
  kids = [];
  for (const name of ["Kim", "Ida", "Lea", "Nele", "Pia", "Romy", "Svea", "Tilda"]) {
    const kid = await person(name, { lastName: `Muster${name}`, birthYear: 2014 });
    await member(kid, wd);
    kids.push(kid);
  }
  mona = await person("Mona", { lastName: "Kraus" });
  await guardian(mona, kids[0]!);
  monaCookie = await loginAs(mona);
  await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) SELECT id, 'https://push.example/' || id, 'k', 'a' FROM accounts");
  pushes = [];
  vi.spyOn(env.PUSH_QUEUE, "sendBatch").mockImplementation(async (jobs) => {
    pushes.push(...[...jobs].map((j) => j.body as PushJob));
    return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } } as unknown as QueueSendBatchResponse;
  });
  id = await special();
  pushes = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Trial run", () => {
  beforeEach(async () => {
    id = await special(3);
    pushes = [];
    await call("/setup", setup, coachCookie, "PUT");
  });

  it("organisers play it through before the event; nobody else sees or hears anything", async () => {
    await exec("INSERT INTO responses (event_id, person_id, status, responded_at) VALUES (?, ?, 'no', '2026-01-01')", id, kids[1]);
    expect((await call("/rehearse", {}, monaCookie)).status).toBe(403);
    expect((await call("/rehearse", {})).body).toMatchObject({ phase: "checkin", rehearsal: true, entries: [] });
    expect((await call("/entries/all", {}, monaCookie)).status).toBe(403);
    // Everyone but Ida, who declined
    const all = (await call("/entries/all", {})).body;
    expect(all.entries).toHaveLength(7);
    expect(all.missing).toMatchObject([{ personId: kids[1], declined: true }]);
    await call("/draw", { format: "league", teams: 3, minutes: 10 });
    expect((await call("/entries/all", {})).body.error?.code).toBe("teams_drawn");
    const view = (await call("/confirm", {})).body;
    expect(view).toMatchObject({ phase: "games", rehearsal: true });
    expect(view.games![0]!.startsAt).toBe(`${addDays(todayLocal(), 3)}T00:05`);
    expect((await call(`/games/${view.games![0]!.no}`, { score: [3, 1] }, coachCookie, "PUT")).body.games![0]!.score).toEqual([3, 1]);

    // A mother: not started, as before
    expect((await call("", undefined, monaCookie)).body).toMatchObject({ phase: "setup", rehearsal: false, plan: null, games: null, entries: [], missing: null, mine: [{ entryId: null }] });
    expect((await call("/entries", { personId: kids[0] }, monaCookie)).body.error?.code).toBe("not_running");
    const kim = view.entries.find((e) => e.name.startsWith("Kim"))!;
    expect((await call(`/entries/${kim.id}`, undefined, monaCookie, "DELETE")).body.error?.code).toBe("not_running");
    const card = async (cookie: string) => (await api<{ modules: Record<string, unknown> }>(`/events/${id}`, { cookie })).body.modules.tournament;
    expect(await card(monaCookie)).toMatchObject({ phase: "setup", rehearsal: null, winner: null });
    expect(await card(coachCookie)).toMatchObject({ phase: "setup", rehearsal: "running", winner: null });
    expect(pushes).toHaveLength(0);

    // The end: only the settings stay, and it can begin anew
    expect((await call("/end", {})).body).toMatchObject({ phase: "setup", rehearsal: false, setup, plan: null, games: null, entries: [] });
    expect(await rows("SELECT * FROM tournament_entries")).toHaveLength(0);
    expect(await card(coachCookie)).toMatchObject({ rehearsal: "possible" });
  });

  it("on the day the real start begins empty and tells everyone; home never shows a trial run", async () => {
    await call("/rehearse", {});
    await call("/entries/all", {});
    await call("/draw", { format: "league", teams: 3, minutes: 10 });
    await call("/confirm", {});
    expect((await call("/start", {})).body.error?.code).toBe("not_today");
    await exec("UPDATE events SET starts_at = ?, ends_at = NULL WHERE id = ?", `${todayLocal()}T23:59`, id);
    const home = async (cookie: string) => (await api<{ modules: Record<string, unknown> }>("/events?limit=10&teams=all", { cookie })).body.modules?.tournament ?? null;
    expect(await home(coachCookie)).toBeNull();
    expect((await call("/start", {})).body).toMatchObject({ phase: "checkin", rehearsal: false, plan: null, games: null, entries: [] });
    await vi.waitFor(() => expect(pushes).toHaveLength(1));
    expect(await home(monaCookie)).toMatchObject({ eventId: id });
    // Now it is real
    expect((await call("/entries/all", {})).body.error?.code).toBe("no_rehearsal");
    expect((await call("/rehearse", {})).body.error?.code).toBe("started");
  });

  it("is over when the event begins: as if there had been none", async () => {
    await call("/rehearse", {});
    await call("/entries/all", {});
    await call("/draw", { format: "league", teams: 3, minutes: 10 });
    await call("/confirm", {});
    await exec("UPDATE events SET starts_at = ? WHERE id = ?", `${todayLocal()}T00:00`, id);
    expect((await call("")).body).toMatchObject({ phase: "setup", rehearsal: false, plan: null, games: null, entries: [] });
    expect((await call("/entries", { personId: kids[0] })).body.error?.code).toBe("not_running");
    // Fields can be set again, although the trial run had a schedule
    expect((await call("/setup", { ...setup, fields: 3 }, coachCookie, "PUT")).body).toMatchObject({ phase: "setup", setup: { fields: 3 } });
    expect((await call("/rehearse", {})).body.error?.code).toBe("too_late");
    expect((await call("/start", {})).body).toMatchObject({ phase: "checkin", rehearsal: false, entries: [] });
  });

  it("an organiser without a team does not learn from it who declined", async () => {
    const orga = await person("Olga", { lastName: "Orga" });
    await member(orga, await team("mC", "mC", { gender: "m" }));
    await exec("INSERT INTO event_organizers (event_id, person_id) VALUES (?, ?)", id, orga);
    await exec("INSERT INTO responses (event_id, person_id, status, responded_at) VALUES (?, ?, 'no', '2026-01-01')", id, kids[1]);
    const cookie = await loginAs(orga);
    await call("/rehearse", {}, cookie);
    expect((await call("/entries/all", {}, cookie)).body.entries).toHaveLength(8);
  });
});

describe("Coaches", () => {
  const withCoaches = { ...setup, coaches: true };
  let tara: number;
  let jo: number;
  let joCookie: string;

  beforeEach(async () => {
    tara = (await one<{ id: number }>("SELECT id FROM persons WHERE first_name = 'Tara'")).id;
    jo = await person("Jo", { lastName: "Pfeif" });
    await member(jo, wd, "coach");
    joCookie = await loginAs(jo);
    pushes = [];
  });

  it("off: coaches of the club are not part of it", async () => {
    await start();
    expect((await call("/entries", { personId: jo }, joCookie)).status).toBe(404);
    expect((await call("/guests", { firstName: "Gast", coach: true })).body.error?.code).toBe("no_coaches");
    expect((await call("")).body.missing!.some((m) => m.coach)).toBe(false);
  });

  it("on: they check in as coaches, get a team by lot and never play; they hear whom they coach", async () => {
    await call("/setup", withCoaches, coachCookie, "PUT");
    await call("/start", {});
    await checkInAll();
    expect((await call("", undefined, joCookie)).body.mine).toMatchObject([{ self: true, coach: true, entryId: null }]);
    const view = (await call("/entries", { personId: jo }, joCookie)).body;
    const entry = view.entries.find((e) => e.name.startsWith("Jo"))!;
    expect(entry).toMatchObject({ coach: true, onlyCoach: true, mine: true });
    expect((await call(`/entries/${entry.id}`, { coach: false }, coachCookie, "PUT")).body.error?.code).toBe("only_coach");
    await call("/guests", { firstName: "Papa", coach: true });
    // Eight players in two teams of four, a coach each
    const drawn = (await call("/draw", { format: "double", teams: 2, minutes: 10 })).body;
    const of = (team: number, coach: boolean) => drawn.entries.filter((e) => e.team === team && e.coach === coach);
    expect([of(0, false).length, of(1, false).length, of(0, true).length, of(1, true).length]).toEqual([4, 4, 1, 1]);
    // A swap of players leaves the coaches alone
    const after = (await call("/swap", { entryId: of(0, false)[0]!.id })).body;
    expect(after.entries.filter((e) => e.coach).map((e) => e.team)).toEqual(drawn.entries.filter((e) => e.coach).map((e) => e.team));
    // The coaches change places
    const team = after.entries.find((e) => e.id === entry.id)!.team!;
    const swapped = (await call("/coach", { team: 1 - team, entryId: entry.id })).body;
    expect(swapped.entries.filter((e) => e.coach).map((e) => e.team).sort()).toEqual([0, 1]);
    expect(swapped.entries.find((e) => e.id === entry.id)!.team).toBe(1 - team);
    const player = swapped.entries.find((e) => !e.coach && e.team === 0)!;
    expect((await call("/coach", { team: 0, entryId: player.id })).body.error?.code).toBe("has_coach");
    expect((await call("/coach", { team: 0, entryId: player.id }, monaCookie)).status).toBe(403);
    pushes = [];
    await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) SELECT id, 'https://push.example/jo', 'k', 'a' FROM accounts WHERE person_id = ?", jo);
    await call("/confirm", {});
    await vi.waitFor(() => expect(pushes.length).toBeGreaterThan(1));
    expect(pushes.map((p) => p.payload.body).find((b) => b.startsWith("Du coachst"))).toMatch(new RegExp(`^Du coachst Team ${2 - team}\\. Erstes Spiel um`));
  });

  it("too few: a team without one takes one of its players or the next coach who comes", async () => {
    await call("/setup", withCoaches, coachCookie, "PUT");
    await call("/start", {});
    await checkInAll();
    const { entries } = (await call("/draw", { format: "double", teams: 2, minutes: 10 })).body;
    const player = entries.find((e) => e.team === 1)!;
    expect((await call("/coach", { team: 0, entryId: player.id })).body.error?.code).toBe("has_coach");
    const taken = (await call("/coach", { team: 1, entryId: player.id })).body.entries.find((e) => e.id === player.id)!;
    expect(taken).toMatchObject({ team: 1, coach: true, onlyCoach: false });
    // Jo comes late: to the team that has none
    expect((await call("/entries", { personId: jo })).body.entries.find((e) => e.name.startsWith("Jo"))).toMatchObject({ team: 0, coach: true });
  });

  it("who plays in one team and coaches another coaches, unless an organiser says otherwise; switched off everyone plays", async () => {
    const other = await team("wE", "wE");
    await member(kids[0]!, other, "coach");
    await exec("INSERT INTO event_teams (event_id, team_id) VALUES (?, ?)", id, other);
    await call("/setup", withCoaches, coachCookie, "PUT");
    await call("/start", {});
    const kim = (await call("/entries", { personId: kids[0] })).body.entries[0]!;
    expect(kim).toMatchObject({ coach: true, onlyCoach: false });
    expect((await call(`/entries/${kim.id}`, { coach: false }, coachCookie, "PUT")).body.entries[0]).toMatchObject({ coach: false });
    await call(`/entries/${kim.id}`, { coach: true }, coachCookie, "PUT");
    expect((await call(`/entries/${kim.id}`, { coach: false }, monaCookie, "PUT")).status).toBe(403);
    await call("/entries", { personId: tara });
    for (const personId of kids.slice(1)) await call("/entries", { personId });
    await call("/draw", { format: "double", teams: 2, minutes: 10 });
    const off = (await call("/setup", setup, coachCookie, "PUT")).body;
    expect(off.plan).toBeNull();
    expect(off.entries).toHaveLength(8);
    expect(off.entries.every((e) => !e.coach && e.team == null)).toBe(true);
    // And on again: whoever coaches in the club coaches here
    expect((await call("/setup", withCoaches, coachCookie, "PUT")).body.entries.filter((e) => e.coach).map((e) => e.id)).toEqual([kim.id]);
  });

  it("a trial run with everyone at once has the coaches too", async () => {
    id = await special(3);
    await call("/setup", withCoaches, coachCookie, "PUT");
    await call("/rehearse", {});
    const { entries } = (await call("/entries/all", {})).body;
    expect(entries.filter((e) => e.coach)).toHaveLength(2);
    expect(entries).toHaveLength(10);
  });
});

describe("Set up and start", () => {
  it("off: nothing answers; on: organisers set it up, others see nothing before", async () => {
    await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, tournament: false } });
    expect((await call("")).status).toBe(404);
    await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, tournament: true } });
    expect((await call("")).body).toMatchObject({ phase: null, canManage: true, today: true });
    expect((await call("", undefined, monaCookie)).status).toBe(404);
    expect((await call("/setup", setup, monaCookie, "PUT")).status).toBe(403);
    expect((await call("/setup", { ...setup, finishBy: "00:01" }, coachCookie, "PUT")).status).toBe(400);
    expect((await call("/setup", { ...setup, rules: { ...rules, win: 0 } }, coachCookie, "PUT")).status).toBe(400);
    expect((await call("/setup", setup, coachCookie, "PUT")).body).toMatchObject({ phase: "setup", setup });
    expect((await call("", undefined, monaCookie)).body).toMatchObject({ phase: "setup", missing: null, ageClasses: null });
  });

  it("an organiser named at the event runs it, other people of the club do not see it", async () => {
    const other = await team("mC", "mC", { gender: "m" });
    const orga = await person("Olga", { lastName: "Orga" });
    await member(orga, other);
    const cookie = await loginAs(orga);
    await call("/setup", setup, coachCookie, "PUT");
    expect((await call("", undefined, cookie)).status).toBe(404);
    await exec("INSERT INTO event_organizers (event_id, person_id) VALUES (?, ?)", id, orga);
    await exec("INSERT INTO responses (event_id, person_id, status, responded_at) VALUES (?, ?, 'no', '2026-01-01')", id, kids[0]);
    const view = (await call("/start", {}, cookie)).body;
    expect(view).toMatchObject({ phase: "checkin", canManage: true });
    // Who said no is not for them, only for coaches and admins
    expect(view.missing).toHaveLength(8);
    expect(view.missing!.some((m) => m.declined)).toBe(false);
  });

  it("starts only on the day, tells everyone who has not declined, once", async () => {
    await call("/setup", setup, coachCookie, "PUT");
    expect((await call("/entries", { personId: kids[0] })).body.error?.code).toBe("not_running");
    expect((await call("/start", {}, monaCookie)).status).toBe(403);
    await call("/start", {});
    await vi.waitFor(() => expect(pushes).toHaveLength(1));
    expect(pushes[0]!.payload).toMatchObject({ title: "Weihnachtsturnier: Check-in ist offen", url: "/" });
    await call("/end", {});
    expect((await call("/start", {})).body.phase).toBe("checkin");
    expect(pushes).toHaveLength(1);

    id = await special(1);
    await call("/setup", setup, coachCookie, "PUT");
    expect((await call("/start", {})).body.error?.code).toBe("not_today");
    id = await special();
    await exec("UPDATE events SET cancelled_at = '2026-01-01' WHERE id = ?", id);
    expect((await call("/setup", setup, coachCookie, "PUT")).body.error?.code).toBe("cancelled");
  });

  it("nobody hears about it who has declined", async () => {
    await call("/setup", setup, coachCookie, "PUT");
    await exec("INSERT INTO responses (event_id, person_id, status, responded_at) VALUES (?, ?, 'no', '2026-01-01')", id, kids[0]);
    const res = await call("/start", {});
    expect(res.body.missing!.find((m) => m.personId === kids[0])).toMatchObject({ declined: true });
    expect(pushes).toEqual([]);
  });
});

describe("Check-in", () => {
  beforeEach(start);

  it("oneself, parents for their child, organisers for everyone; nobody for others", async () => {
    expect((await call("/entries", { personId: kids[1] }, monaCookie)).status).toBe(403);
    const res = await call("/entries", { personId: kids[0] }, monaCookie);
    expect(res.body.entries).toEqual([expect.objectContaining({ mine: true, from: "wD", guest: false, team: null })]);
    expect(res.body.mine).toEqual([expect.objectContaining({ personId: kids[0], self: false, entryId: res.body.entries[0]!.id })]);
    // Twice is once
    expect((await call("/entries", { personId: kids[0] }, monaCookie)).body.entries).toHaveLength(1);
    expect((await call("/entries", { personId: kids[1] })).body.missing).toHaveLength(6);
    // A person outside the invited teams
    expect((await call("/entries", { personId: mona })).status).toBe(404);
    const [own, other] = (await call("", undefined, monaCookie)).body.entries;
    expect((await call(`/entries/${other!.id}`, undefined, monaCookie, "DELETE")).status).toBe(403);
    expect((await call(`/entries/${own!.id}`, undefined, monaCookie, "DELETE")).body.entries).toHaveLength(1);
  });

  it("guests only by organisers, with an age class of the club", async () => {
    expect((await call("/guests", { firstName: "Gast" }, monaCookie)).status).toBe(403);
    expect((await call("/guests", { firstName: "Gast", ageClass: "zz" })).status).toBe(400);
    const res = await call("/guests", { firstName: "Bo", lastName: "", ageClass: "wD" });
    expect(res.body.entries).toEqual([expect.objectContaining({ name: "Bo", guest: true, mine: false })]);
    expect((await call(`/entries/${res.body.entries[0]!.id}`, undefined, monaCookie, "DELETE")).status).toBe(403);
  });

  it("stands on home of those it concerns, not of those who declined, until it ends or the night is over", async () => {
    const home = async (cookie: string) => (await api("/events?limit=10&teams=all", { cookie })).body.modules?.tournament ?? null;
    expect(await home(monaCookie)).toEqual({ eventId: id, title: "Weihnachtsturnier" });
    await exec("INSERT INTO responses (event_id, person_id, status, responded_at) VALUES (?, ?, 'no', '2026-01-01')", id, kids[0]);
    expect(await home(monaCookie)).toBeNull();
    expect(await home(coachCookie)).not.toBeNull();
    await call("/entries", { personId: kids[0] }, monaCookie);
    expect(await home(monaCookie)).not.toBeNull();
    const stranger = await person("Zoe");
    await member(stranger, await team("wA", "wA"));
    expect(await home(await loginAs(stranger))).toBeNull();
    // Two nights later nobody is stuck with it, though nobody ended it
    await exec("UPDATE events SET starts_at = ? WHERE id = ?", `${addDays(todayLocal(), -2)}T16:00`, id);
    expect(await home(coachCookie)).toBeNull();
    expect((await call("")).body).toMatchObject({ phase: "ended", today: false });
    expect((await call("/entries", { personId: kids[1] })).body.error?.code).toBe("not_running");
  });
});

describe("Teams, games, results", () => {
  beforeEach(async () => {
    await start();
    await checkInAll();
  });

  it("draws, only organisers see the draft; swaps, names, confirms; the schedule has times", async () => {
    expect((await call("/draw", { format: "groupsFinal", teams: 4, minutes: 10 })).status).toBe(400);
    expect((await call("/draw", { format: "league", teams: 9, minutes: 10 })).body.error?.code).toBe("too_few");
    const draft = (await call("/draw", { format: "leagueFinal", teams: 4, minutes: 10 })).body;
    expect(draft.plan).toMatchObject({ format: "leagueFinal", minutes: 10, names: ["Team 1", "Team 2", "Team 3", "Team 4"] });
    const sizes = [0, 1, 2, 3].map((n) => draft.entries.filter((e) => e.team === n).length);
    expect(sizes).toEqual([2, 2, 2, 2]);
    const seen = (await call("", undefined, monaCookie)).body;
    expect(seen.plan).toBeNull();
    expect(seen.entries.every((e) => e.team === null)).toBe(true);
    // Whoever is in a drawn team no longer just leaves
    const mine = seen.entries.find((e) => e.mine)!;
    expect((await call(`/entries/${mine.id}`, undefined, monaCookie, "DELETE")).body.error?.code).toBe("teams_drawn");

    const who = draft.entries[0]!;
    const swapped = (await call("/swap", { entryId: who.id })).body.entries;
    expect(swapped.find((e) => e.id === who.id)!.team).not.toBe(who.team);
    expect([0, 1, 2, 3].map((n) => swapped.filter((e) => e.team === n).length)).toEqual([2, 2, 2, 2]);
    expect((await call("/teams/1", { name: " Die Wölfe " }, coachCookie, "PUT")).body.plan!.names[0]).toBe("Die Wölfe");
    // Drawing again keeps the names
    expect((await call("/draw", { format: "leagueFinal", teams: 4, minutes: 12 })).body.plan!.names[0]).toBe("Die Wölfe");

    // A latecomer joins a team at once
    const late = (await call("/guests", { firstName: "Late" })).body.entries.at(-1)!;
    expect(late.team).not.toBeNull();
    const confirmed = (await call("/confirm", {})).body;
    expect(confirmed.phase).toBe("games");
    expect(confirmed.games).toHaveLength(7);
    expect(new Set(confirmed.games!.map((g) => g.startsAt)).size).toBe(7);
    expect((await call("/draw", { format: "league", teams: 3, minutes: 10 })).body.error?.code).toBe("confirmed");
    const all = (await call("", undefined, monaCookie)).body;
    expect(all.plan!.names).toHaveLength(4);
    expect(all.entries.every((e) => e.team !== null)).toBe(true);
    expect(all.missing).toBeNull();
  });

  it("tells everyone who checked in their team and first game, once; two children in one push", async () => {
    await guardian(mona, kids[1]!);
    // Checked out again: hears nothing
    const rolf = await person("Rolf", { lastName: "Rand" });
    await guardian(rolf, kids[2]!);
    await loginAs(rolf);
    await exec("INSERT INTO push_subscriptions (account_id, endpoint, p256dh, auth) SELECT id, 'https://push.example/rolf', 'k', 'a' FROM accounts WHERE person_id = ?", rolf);
    const lea = (await call("")).body.entries.find((e) => e.name.startsWith("Lea"))!;
    await call(`/entries/${lea.id}`, undefined, coachCookie, "DELETE");
    await call("/draw", { format: "league", teams: 3, minutes: 10 });
    pushes = [];
    const { entries, plan } = (await call("/confirm", {})).body;
    await vi.waitFor(() => expect(pushes).toHaveLength(1));
    const team = (name: string) => plan!.names[entries.find((e) => e.name.startsWith(name))!.team!]!;
    const account = await one<{ id: number }>("SELECT id FROM accounts WHERE person_id = ?", mona);
    expect(pushes[0]!.accountIds).toEqual([account.id]);
    expect(pushes[0]!.payload.title).toBe("Weihnachtsturnier: Die Teams stehen fest");
    const [ida, kim] = pushes[0]!.payload.body.split("\n");
    expect(ida).toMatch(new RegExp(`^Ida spielt in ${team("Ida")}\\. Erstes Spiel um \\d{1,2}:\\d\\d Uhr gegen Team \\d\\.$`));
    expect(kim).toContain(`Kim spielt in ${team("Kim")}.`);
    await call("/confirm", {});
    expect(pushes).toHaveLength(1);
  });

  it("results, the final and the winner", async () => {
    await call("/draw", { format: "leagueFinal", teams: 3, minutes: 10 });
    const { games } = (await call("/confirm", {})).body;
    expect(games).toHaveLength(4);
    expect((await call("/games/1", { score: [3, 1] }, monaCookie, "PUT")).status).toBe(403);
    expect((await call("/games/4", { score: [3, 1] }, coachCookie, "PUT")).body.error?.code).toBe("not_certain");
    expect((await call("/games/9", { score: [3, 1] }, coachCookie, "PUT")).status).toBe(404);
    // The lower team number wins: 0, 1, 2
    for (const g of games!.slice(0, 3)) {
      const home = (g.home as { team: number }).team < (g.guest as { team: number }).team;
      expect((await call(`/games/${g.no}`, { score: home ? [2, 0] : [0, 2] }, coachCookie, "PUT")).status).toBe(200);
    }
    expect((await call("/games/4", { score: [1, 1] }, coachCookie, "PUT")).body.error?.code).toBe("needs_winner");
    await call("/games/4", { score: [1, 4] }, coachCookie, "PUT");
    // Another finalist now would be wrong
    const first = games!.find((g) => [g.home, g.guest].every((s) => (s as { team: number }).team !== 0))!;
    const turned = (first.home as { team: number }).team === 1 ? [0, 9] : [9, 0];
    expect((await call(`/games/${first.no}`, { score: turned }, coachCookie, "PUT")).body.error?.code).toBe("later_game");
    await call("/teams/2", { name: "Füchse" }, coachCookie, "PUT");
    await call("/end", {});
    const detail = (await api(`/events/${id}`, { cookie: monaCookie })).body.modules.tournament;
    expect(detail).toMatchObject({ phase: "ended", canManage: false, winner: "Füchse" });
  });

  it("two results at the same moment both count", async () => {
    await call("/draw", { format: "league", teams: 4, minutes: 10 });
    await call("/confirm", {});
    const all = await Promise.all([1, 2, 3, 4].map((no) => call(`/games/${no}`, { score: [no, 0] }, coachCookie, "PUT")));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect((await call("")).body.games!.map((g) => g.score?.[0] ?? null)).toEqual([1, 2, 3, 4, null, null]);
  });

  it("a delay moves only games without a result; scoring still changes, fields do not; back step by step", async () => {
    await call("/draw", { format: "league", teams: 3, minutes: 10 });
    const before = (await call("/confirm", {})).body.games!;
    await call("/games/1", { score: [1, 0] }, coachCookie, "PUT");
    const after = (await call("/shift", { minutes: 15 })).body.games!;
    expect(after[0]!.startsAt).toBe(before[0]!.startsAt);
    expect(after[1]!.startsAt > before[1]!.startsAt).toBe(true);
    const changed = (await call("/setup", { ...setup, fields: 3, rules: { ...rules, win: 3 } }, coachCookie, "PUT")).body.setup;
    expect(changed).toMatchObject({ fields: 1, rules: { win: 3 } });
    expect((await call("/reset", { what: "results" })).body.games!.every((g) => g.score === null)).toBe(true);
    expect((await call("/reset", { what: "teams" })).body).toMatchObject({ phase: "checkin", plan: null, games: null });
    expect((await call("")).body.entries).toHaveLength(8);
    expect((await call("/reset", { what: "all" })).body).toMatchObject({ phase: null, entries: [] });
    expect(await rows("SELECT * FROM tournament_entries")).toEqual([]);
  });
});

describe("Clean-up", () => {
  it("names go a week after the event, the results stay; whoever leaves the club is gone at once", async () => {
    await start();
    await checkInAll();
    await deleteOldNames(env.DB, localToInstant(`${addDays(todayLocal(), 7)}T12:00`));
    expect(await rows("SELECT id FROM tournament_entries")).toHaveLength(8);
    await exec("DELETE FROM persons WHERE id = ?", kids[0]);
    expect(await rows("SELECT id FROM tournament_entries")).toHaveLength(7);
    await deleteOldNames(env.DB, localToInstant(`${addDays(todayLocal(), 8)}T12:00`));
    expect(await rows("SELECT id FROM tournament_entries")).toEqual([]);
    expect(await rows("SELECT event_id FROM tournaments")).toEqual([{ event_id: id }]);
    await exec("DELETE FROM events WHERE id = ?", id);
    expect(await rows("SELECT event_id FROM tournaments")).toEqual([]);
  });

  it("without a running tournament home costs one read of an empty index", async () => {
    const plan = await rows<{ detail: string }>(
      "EXPLAIN QUERY PLAN SELECT t.event_id FROM tournaments t CROSS JOIN events e ON e.id = t.event_id WHERE t.phase IN ('checkin', 'games') AND e.starts_at >= '2026-01-01'",
    );
    expect(plan[0]!.detail).toContain("tournaments_running");
    expect(await runningFor(env.DB, {} as never)).toBeNull();
  });
});

describe("Upgrade", () => {
  it("adds the tables next to existing events", async () => {
    await upgradeFrom("202612261000_tournament_tables.sql");
    await exec("INSERT INTO events (kind, title, starts_at) VALUES ('special', 'Sommerfest', '2026-07-01T15:00')");
    await migrateRest();
    const event = await one<{ id: number }>("SELECT id FROM events");
    await exec("INSERT INTO tournaments (event_id, setup) VALUES (?, '{}')", event.id);
    expect(await one("SELECT phase, version FROM tournaments")).toEqual({ phase: "setup", version: 1 });
    await expect(exec("INSERT INTO tournament_entries (event_id) VALUES (?)", event.id)).rejects.toThrow();
  });

  it("a tournament from before the trial run is none", async () => {
    await upgradeFrom("202612261100_tournament_rehearsal.sql");
    await exec("INSERT INTO events (kind, title, starts_at) VALUES ('special', 'Sommerfest', '2026-07-01T15:00')");
    await exec("INSERT INTO tournaments (event_id, phase, setup) SELECT id, 'games', '{}' FROM events");
    await migrateRest();
    expect(await one("SELECT phase, rehearsal FROM tournaments")).toEqual({ phase: "games", rehearsal: 0 });
  });

  it("whoever was there before the coaches plays", async () => {
    await upgradeFrom("202612261200_tournament_coaches.sql");
    await exec("INSERT INTO events (kind, title, starts_at) VALUES ('special', 'Sommerfest', '2026-07-01T15:00')");
    await exec("INSERT INTO tournaments (event_id, phase, setup) SELECT id, 'games', '{}' FROM events");
    await exec("INSERT INTO tournament_entries (event_id, guest_first, team) SELECT id, 'Gustav', 1 FROM events");
    await migrateRest();
    expect(await one("SELECT guest_first, team, coach FROM tournament_entries")).toEqual({ guest_first: "Gustav", team: 1, coach: 0 });
  });
});
