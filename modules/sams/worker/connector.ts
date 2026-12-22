// Game schedule from SAMS, the system most German volleyball associations run their leagues in (not Bavaria).
//
// Access: the public calendar export SAMS offers on every team's page of an association's portal ("ics export",
// …/iCal/team/matches.ical?teamId=<id>&calenderType=ics), meant for calendar apps. It sends no CORS header, so
// browsers may not read it and the club's server fetches it, at the press of a button by a coach or admin and
// by itself once a week when a coach opens the app, at most every 10 minutes per team. All association portals
// (vlw-online.de, <association>.sams-server.de, …) serve the same calendar for a team id; the server only ever
// fetches from sams-server.de, never from the host of a pasted link.
//
// The calendar has no results, no referee teams and no league table; those stay empty or by hand.
import { t } from "@lingui/core/macro";
import { toLocal } from "../../../worker/lib/time";
import { type FixtureConnector, FixtureFormatError, type FixtureGame, type FixtureSource } from "../../../worker/module-api";

const vendor = "SAMS";
const MAX_TEXT = 500_000;
/** Fetched when a link names no association host of sams-server.de (portals with their own domain). */
const DEFAULT_HOST = "dvv.sams-server.de";

const hostOf = (source: FixtureSource) => (typeof source.host === "string" && SAMS_HOST.test(source.host) ? source.host : DEFAULT_HOST);
const SAMS_HOST = /^[a-z0-9-]{2,30}\.sams-server\.de$/;

export const calendarUrl = (teamId: string, host = DEFAULT_HOST) => `https://${host}/iCal/team/matches.ical?teamId=${teamId}&calenderType=ics`;

/**
 * The team id from a link of an association's SAMS portal: the calendar export (…/iCal/team/matches.ical?teamId=…,
 * also webcal://) or the team's page (…?LeaguePresenter.teamListView.teamId=…). Any portal domain is accepted,
 * since only the id is kept; an association host of sams-server.de is kept as the host to fetch from.
 */
export function parseTeamLink(input: string): { teamId: string; host?: string } | null {
  let url: URL;
  try {
    url = new URL(input.trim().replace(/^webcals?:\/\//i, "https://"));
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const id = /\/iCal\/team\/matches\.ical$/i.test(url.pathname)
    ? url.searchParams.get("teamId")
    : url.searchParams.get("LeaguePresenter.teamListView.teamId") ?? url.searchParams.get("TeamPresenter.teamId");
  if (!id || !/^\d{1,12}$/.test(id)) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  return SAMS_HOST.test(host) ? { teamId: id, host } : { teamId: id };
}

/** Content lines of an iCal text: folded lines joined (RFC 5545, 3.1). */
function contentLines(text: string): string[] {
  return text.replace(/\r\n|\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

/** Text value with the iCal escapes resolved. */
const unescape = (v: string) => v.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));

interface Property {
  name: string;
  params: Record<string, string>;
  value: string;
}

function property(line: string): Property | null {
  const colon = line.indexOf(":");
  if (colon < 1) return null;
  const [name, ...params] = line.slice(0, colon).split(";");
  return {
    name: name!.toUpperCase(),
    params: Object.fromEntries(params.map((p) => [p.split("=")[0]!.toUpperCase(), p.slice(p.indexOf("=") + 1)])),
    value: line.slice(colon + 1),
  };
}

/** "20261004T160000" with TZID=Europe/Berlin (or floating) as local date and time; a time in UTC ("…Z") in the club's time. */
function localStart(p: Property | undefined): { date: string; time: string | null } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})\d{2}(Z?))?$/.exec(p?.value.trim() ?? "");
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return null;
  if (!m[4] || p?.params.VALUE === "DATE") return { date, time: null };
  if (Number(m[4]) > 23 || Number(m[5]) > 59) return null;
  if (m[6] === "Z") {
    const local = toLocal(Date.parse(`${date}T${m[4]}:${m[5]}:00Z`));
    return { date: local.slice(0, 10), time: local.slice(11) };
  }
  return { date, time: `${m[4]}:${m[5]}` };
}

/** Hall and address from LOCATION, e.g. "Sporthalle Ost, Bebenhäuserstr. 29, 71368 Ludwigsburg": name, street, "postcode town". */
function venueOf(value: string): { name: string; address: string | null } | null {
  const parts = value.split(",").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const postal = parts.findIndex((p) => /^\d{4,5}\s/.test(p));
  if (postal < 2) return { name: parts.join(", "), address: null };
  return { name: parts.slice(0, postal - 1).join(", "), address: parts.slice(postal - 1).join(", ") };
}

/** Short id of a hall from its text, so that games in the same hall share one location. */
function venueId(text: string): string {
  let h = 0x811c9dc5;
  for (const ch of text.toLowerCase().replace(/\s+/g, " ")) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `h${h.toString(36)}`;
}

/**
 * "Heim vs. Gast, 04.10.26, DLS F": the two teams; the date and the league's short name follow. SAMS writes the date
 * in the language of the request: "04.10.26" in German, "10/4/26" without one (as a server asks).
 */
function teamsOf(summary: string): { home: string; guest: string } | null {
  const m = /^(.+?) vs\. (.+?)(?:, \d{1,2}[./-]\d{1,2}[./-]\d{2,4}(?:, .*)?)?$/s.exec(summary.trim());
  const home = m?.[1]?.trim();
  const guest = m?.[2]?.trim();
  return home && guest ? { home, guest } : null;
}

/** The games in a team calendar of SAMS, with the team they all share, if it is clear (the calendar has no name of its own). */
export function parseCalendar(data: unknown): { name: string | null; games: FixtureGame[]; skipped: number } {
  if (typeof data !== "string" || data.length > MAX_TEXT) throw new FixtureFormatError(t`Response is not a calendar`);
  const lines = contentLines(data);
  if (!lines.some((l) => l.trim().toUpperCase() === "BEGIN:VCALENDAR")) throw new FixtureFormatError(t`Response is not a calendar`);

  let event: Property[] | null = null;
  const events: Property[][] = [];
  for (const line of lines) {
    const p = property(line.trim());
    if (!p) continue;
    if (p.name === "BEGIN" && p.value.toUpperCase() === "VEVENT") event = [];
    else if (p.name === "END" && p.value.toUpperCase() === "VEVENT") {
      if (event) events.push(event);
      event = null;
    } else if (event) event.push(p);
  }

  const games: FixtureGame[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const props of events) {
    const get = (n: string) => props.find((p) => p.name === n);
    // UID is the game's id in SAMS (a UUID, also in the score sheet's address)
    const id = get("UID")?.value.trim().toLowerCase() ?? "";
    // Cancelled games are left out; the core then cancels them in Kabine
    if (get("STATUS")?.value.trim().toUpperCase() === "CANCELLED") continue;
    const start = localStart(get("DTSTART"));
    const teams = teamsOf(unescape(get("SUMMARY")?.value ?? ""));
    // Games without a time (00:00 or a whole day) are not scheduled yet
    if (!/^[0-9a-f-]{8,40}$/.test(id) || !start || !start.time || start.time === "00:00" || !teams) {
      skipped++;
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    const location = unescape(get("LOCATION")?.value ?? "");
    const venue = venueOf(location);
    games.push({
      externalId: id,
      number: null,
      date: start.date,
      time: start.time,
      home: teams.home.slice(0, 80),
      guest: teams.guest.slice(0, 80),
      venue: venue ? { externalId: venueId(location), name: venue.name.slice(0, 120), address: venue.address?.slice(0, 200) ?? null } : null,
      homeGoals: null,
      guestGoals: null,
    });
  }

  // The team of the calendar: the one name in every game. With a single game (or only games against the same opponent)
  // both teams are in every game: then it stays open until the calendar has more
  const counts = new Map<string, number>();
  for (const g of games) for (const n of new Set([g.home, g.guest])) counts.set(n, (counts.get(n) ?? 0) + 1);
  const inAll = [...counts].filter(([, n]) => n === games.length).map(([n]) => n);
  if (games.length && !inAll.length) throw new FixtureFormatError(t`The calendar contains games of another team`);
  return { name: inAll.length === 1 ? inAll[0]! : null, games, skipped };
}

const teamId = (source: FixtureSource) => String(source.teamId);

export const connector: FixtureConnector = {
  name: vendor,
  // No CORS header: browsers may not read the calendar, so the club's server fetches it
  fetchFrom: "worker",
  format: "text",
  // Fair use: at the push of a button, at most every 10 minutes per team, and by itself once a week when a coach opens
  // the app. No autoSyncResults: the calendar has no results.
  minIntervalMs: 10 * 60_000,
  autoSyncDays: 7,
  linkField: () => ({
    label: t`Link to the team's calendar at ${vendor}`,
    hint: t`Open the team on your association's website, go to its games and paste the link of "ics export" (or the address of the team's page).`,
    placeholder: "https://…/iCal/team/matches.ical?teamId=…",
    about: t`The games come from SAMS, the game schedule system most German volleyball associations use (not Bavaria). Your association's website shows the team's games from it.`,
    site: { name: "sams-server.de", url: "https://www.sams-server.de" },
  }),
  parseLink: (input) => parseTeamLink(input),
  describe: (source) => {
    const id = teamId(source);
    return t`Team ${id}`;
  },
  request: (source) => ({ url: calendarUrl(teamId(source), hostOf(source)), headers: { accept: "text/calendar", "accept-language": "de" } }),
  parse: (data) => {
    const calendar = parseCalendar(data);
    return { games: calendar.games, ownTeamHint: calendar.name, skipped: calendar.skipped };
  },
};
