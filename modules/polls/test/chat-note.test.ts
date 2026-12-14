// The note "… started a poll" in the team chat: only for polls the team (players or parents) may vote in, not for
// a poll of the coaches. Invented names.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_MODULES } from "../../../shared/modules";
import { chatStub } from "../../../worker/domain/chat";
import { saveClub } from "../../../worker/domain/club";
import { addDays, todayLocal } from "../../../worker/lib/time";
import { api, freshDb, loginAs, member, person, season, team } from "../../../test/helpers";

let wd: number;
let coachCookie: string;

beforeEach(async () => {
  await freshDb();
  await season();
  await saveClub(env.DB, { modules: { ...DEFAULT_MODULES, polls: true } });
  wd = await team("wD", "wD");
  const coach = await person("Tina");
  await member(coach, wd, "coach");
  await member(await person("Kira"), wd);
  coachCookie = await loginAs(coach);
});

const poll = (title: string, who: Record<string, boolean>) => ({
  teamId: wd,
  kind: "choice",
  title,
  whoPlayers: false,
  whoParents: false,
  whoCoaches: false,
  ...who,
  endsAt: `${addDays(todayLocal(), 7)}T18:00`,
  options: [{ label: "Ja" }, { label: "Nein" }],
});

async function notes(): Promise<string[]> {
  const res = await chatStub(env, wd).fetch("https://chat.internal/export", { method: "POST", headers: { "content-type": "application/json", "x-team-id": String(wd) }, body: "{}" });
  return ((await res.json()) as { messages: { kind: string; text: string }[] }).messages.filter((m) => m.kind === "system").map((m) => m.text);
}

describe("Chat note of a new poll", () => {
  it("only when players or parents may vote", async () => {
    expect((await api("/polls", { cookie: coachCookie, body: poll("Trainerrunde", { whoCoaches: true }) })).status).toBe(201);
    expect((await api("/polls", { cookie: coachCookie, body: poll("Sommerfest", { whoPlayers: true }) })).status).toBe(201);
    // The notes are written after the response
    for (let i = 0; i < 50 && !(await notes()).length; i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 100));
    expect(await notes()).toEqual(["Tina hat eine Umfrage gestartet: Sommerfest"]);
  });
});
