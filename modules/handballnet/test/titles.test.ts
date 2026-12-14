// handball.net: team names with " - " in them and start times in UTC. Invented names only.
import { describe, expect, it } from "vitest";
import { setTimeZone } from "../../../worker/lib/time";
import { connector, parseCalendar } from "../worker/connector";

function calendar(name: string, events: { id: string; start: string; summary: string }[]) {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `X-WR-CALNAME:${name}`,
    ...events.flatMap((e) => ["BEGIN:VEVENT", `UID:spiel-${e.id}@mmcc-news`, `DTSTART:${e.start}`, `SUMMARY:${e.summary}`, "STATUS:CONFIRMED", "END:VEVENT"]),
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

describe("handball.net titles and times", () => {
  it("splits at the dash that matches the own team, also when a name contains one", () => {
    const own = "HSG Testtal - Weiß - 2";
    const parsed = parseCalendar(
      calendar(own, [
        { id: "1", start: "20261003T140000", summary: `${own} - SG Beispielstadt (21:19)` },
        { id: "2", start: "20261010T160000", summary: `TV Gast - Blau - ${own}` },
        { id: "3", start: "20261017T160000", summary: "SG Beispielstadt - TV Heimverein" },
      ]),
    );
    expect(parsed.skipped).toBe(0);
    expect(parsed.games.map((g) => [g.home, g.guest, g.homeGoals, g.guestGoals])).toEqual([
      [own, "SG Beispielstadt", 21, 19],
      ["TV Gast - Blau", own, null, null],
      ["SG Beispielstadt", "TV Heimverein", null, null],
    ]);
    // Games of another team are still refused
    expect(() => connector.parse(calendar(own, [{ id: "3", start: "20261017T160000", summary: "SG Beispielstadt - TV Heimverein" }]), { teamId: "1" })).toThrow();
  });

  it("converts start times in UTC to the club's time", () => {
    setTimeZone("Europe/Berlin");
    const parsed = parseCalendar(
      calendar("TV Heimverein", [
        { id: "1", start: "20261003T120000Z", summary: "TV Heimverein - SG Beispielstadt" },
        { id: "2", start: "20261107T150000Z", summary: "SG Beispielstadt - TV Heimverein" },
      ]),
    );
    expect(parsed.games.map((g) => [g.date, g.time])).toEqual([
      ["2026-10-03", "14:00"],
      ["2026-11-07", "16:00"],
    ]);
  });
});
