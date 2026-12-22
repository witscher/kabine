// SAMS: what is special about this source. The general checks run for every connector in
// test/fixtures-contract.test.ts with the files in ../samples/. Invented names only.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MODULES } from "../../../shared/modules";
import { saveClub } from "../../../worker/domain/club";
import { addDays, todayLocal } from "../../../worker/lib/time";
import { api, exec, freshDb, loginAs, member, person, rows, season, team } from "../../../test/helpers";
import schedule from "../samples/schedule.json";
import { connector, parseCalendar, parseTeamLink } from "../worker/connector";

const compact = (date: string) => date.replaceAll("-", "");

/** A team calendar of SAMS with the given games (no calendar name, like the real one). */
function calendar(games: { id: string; date: string; time: string; summary: string; location?: string }[]) {
  const events = games.map((g) =>
    [
      "BEGIN:VEVENT",
      `DTSTART;TZID=Europe/Berlin:${compact(g.date)}T${g.time.replace(":", "")}00`,
      `SUMMARY:${g.summary}`,
      ...(g.location ? [`LOCATION:${g.location}`] : []),
      `UID:0a1b2c3d-0000-4000-8000-0000000000${g.id}`,
      "END:VEVENT",
    ].join("\r\n"),
  );
  return ["BEGIN:VCALENDAR", "PRODID:-//SAMS//iCal4j 4.3.0//EN", "VERSION:2.0", ...events, "END:VCALENDAR", ""].join("\r\n");
}

describe("SAMS", () => {
  it("reads calendar and team page links of any portal, fetches only from sams-server.de", () => {
    expect(parseTeamLink("https://www.vlw-online.de/iCal/team/matches.ical?teamId=116009828&calenderType=ics")).toEqual({ teamId: "116009828" });
    expect(parseTeamLink("https://shvv.sams-server.de/iCal/team/matches.ical?teamId=116009828&calenderType=ical")).toEqual({ teamId: "116009828", host: "shvv.sams-server.de" });
    expect(parseTeamLink("https://www.volley-saar.de/cms/home/ligen.xhtml?LeaguePresenter.teamListView.teamId=4711&LeaguePresenter.view=teamOverview")).toEqual({ teamId: "4711" });
    // Not a team: a league page, another export, no number
    expect(parseTeamLink("https://www.vlw-online.de/cms/home/spielbetrieb/aktive/frauen.xhtml?LeaguePresenter.matchSeriesId=116009746")).toBeNull();
    expect(parseTeamLink("https://www.vlw-online.de/servlet/league/PlayingScheduleCsvExport?teamId=116009828")).toBeNull();
    expect(parseTeamLink("https://www.vlw-online.de/iCal/team/matches.ical?teamId=abc")).toBeNull();
    expect(parseTeamLink("javascript:alert(1)//iCal/team/matches.ical?teamId=1")).toBeNull();
    // The pasted host is never fetched, only an association host of sams-server.de
    expect(connector.request({ teamId: "116009828" }).url).toBe("https://dvv.sams-server.de/iCal/team/matches.ical?teamId=116009828&calenderType=ics");
    expect(connector.request({ teamId: "1", host: "vlw.sams-server.de" }).url).toBe("https://vlw.sams-server.de/iCal/team/matches.ical?teamId=1&calenderType=ics");
    expect(connector.request({ teamId: "1", host: "evil.example.org" }).url).toBe("https://dvv.sams-server.de/iCal/team/matches.ical?teamId=1&calenderType=ics");
  });

  it("reads the calendar: folded lines, local times, hall and address, the team all games share; no results", () => {
    const parsed = parseCalendar(schedule);
    expect(parsed.name).toBe("VfB Heimverein");
    // The game at 00:00 has no time yet
    expect(parsed.skipped).toBe(1);
    expect(parsed.games).toEqual([
      {
        externalId: "0a1b2c3d-0000-4000-8000-000000000001",
        number: null,
        date: "2026-10-04",
        time: "16:00",
        home: "TSV Beispielstadt",
        guest: "VfB Heimverein",
        venue: { externalId: expect.any(String), name: "Schulsporthalle", address: "Am Sportplatz 3, 70001 Beispielstadt (Nord)" },
        homeGoals: null,
        guestGoals: null,
      },
      {
        externalId: "0a1b2c3d-0000-4000-8000-000000000002",
        number: null,
        date: "2026-10-10",
        time: "19:00",
        home: "VfB Heimverein",
        guest: "SV Nachbarort 2",
        venue: { externalId: expect.any(String), name: "Sporthalle Ost", address: "Hallenweg 1, 70000 Musterstadt" },
        homeGoals: null,
        guestGoals: null,
      },
    ]);
    expect(connector.parse(schedule, { teamId: "1" }).ownTeamHint).toBe("VfB Heimverein");
  });

  it("rejects what is not a team calendar", () => {
    expect(() => connector.parse({ games: [] }, { teamId: "1" })).toThrow();
    expect(() => connector.parse("<html></html>", { teamId: "1" })).toThrow();
    const mixed = calendar([
      { id: "01", date: "2026-11-07", time: "14:00", summary: "VfB Heimverein vs. SV Andere\\, 07.11.26\\, BZL F" },
      { id: "02", date: "2026-11-08", time: "14:00", summary: "SV Fremd vs. TSV Dritte\\, 08.11.26\\, BZL F" },
    ]);
    expect(() => connector.parse(mixed, { teamId: "1" })).toThrow();
    // Without a language SAMS writes the date the American way ("10/3/26"): still one team in every game
    const english = calendar([
      { id: "03", date: "2026-10-03", time: "19:00", summary: "TV Gast vs. VfB Heimverein\\, 10/3/26\\, BZL F" },
      { id: "04", date: "2026-10-31", time: "16:00", summary: "VfB Heimverein vs. SG Nord/Süd\\, 10/31/26\\, BZL F" },
    ]);
    const parsed = connector.parse(english, { teamId: "1" });
    expect(parsed.ownTeamHint).toBe("VfB Heimverein");
    expect(parsed.games.map((g) => [g.home, g.guest])).toEqual([
      ["TV Gast", "VfB Heimverein"],
      ["VfB Heimverein", "SG Nord/Süd"],
    ]);
    // One game only: both teams are in every game, so the own one is not guessed
    const single = connector.parse(calendar([{ id: "05", date: "2026-10-03", time: "19:00", summary: "TV Gast vs. VfB Heimverein\\, 03.10.26\\, BZL F" }]), { teamId: "1" });
    expect(single.games).toHaveLength(1);
    expect(single.ownTeamHint).toBeNull();
    // A calendar without games is fine (new season, nothing scheduled yet)
    expect(connector.parse(calendar([]), { teamId: "1" }).games).toEqual([]);
  });

  describe("sync", () => {
    let team1: number;
    beforeEach(async () => {
      await freshDb();
      await season();
      await saveClub(env.DB, { sport: "volleyball", modules: { ...DEFAULT_MODULES, sams: true } });
      team1 = await team("Damen 1", "Adults");
      await exec("UPDATE teams SET fixture_connector = 'sams', fixture_source = ? WHERE id = ?", JSON.stringify({ teamId: "4711" }), team1);
    });
    afterEach(() => vi.restoreAllMocks());

    it("the server fetches the calendar from sams-server.de at the coach's press of a button", async () => {
      const coach = await person("Coach");
      await member(coach, team1, "coach");
      const cookie = await loginAs(coach);
      const d = (n: number) => addDays(todayLocal(), n);
      const data = calendar([
        { id: "11", date: d(5), time: "19:00", summary: "VfB Heimverein vs. SV Andere\\, 01.01.27\\, BZL F", location: "Sporthalle Ost\\, Hallenweg 1\\, 70000 Musterstadt" },
        { id: "12", date: d(12), time: "16:00", summary: "TSV Gast vs. VfB Heimverein\\, 01.01.27\\, BZL F" },
      ]);
      const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(data, { headers: { "content-type": "text/calendar" } }));
      const claim = await api(`/teams/${team1}/games/claim`, { cookie, body: { manual: true } });
      expect(claim.status, JSON.stringify(claim.body)).toBe(200);
      expect(claim.body).toMatchObject({ claimed: true, summary: { created: 2 } });
      expect(String(fetched.mock.calls[0]![0])).toBe("https://dvv.sams-server.de/iCal/team/matches.ical?teamId=4711&calenderType=ics");
      expect(await rows("SELECT external_ref, is_home FROM events ORDER BY external_ref")).toEqual([
        { external_ref: "sams:0a1b2c3d-0000-4000-8000-000000000011", is_home: 1 },
        { external_ref: "sams:0a1b2c3d-0000-4000-8000-000000000012", is_home: 0 },
      ]);
    });

    it("a failed fetch stays as the team's error", async () => {
      const coach = await person("Coach");
      await member(coach, team1, "coach");
      const cookie = await loginAs(coach);
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("blocked", { status: 403 }));
      const claim = await api(`/teams/${team1}/games/claim`, { cookie, body: { manual: true } });
      expect(claim.status).toBe(503);
      expect(await rows("SELECT fixture_error IS NOT NULL AS failed, fixture_claimed_at FROM teams WHERE id = ?", team1)).toEqual([{ failed: 1, fixture_claimed_at: null }]);
    });
  });
});
