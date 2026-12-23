// Suggestions: from the people who are there, the fields and the time, which tournaments are possible and which of them
// are good. The organiser answers two or three questions, the app works through all combinations.
import { FORMAT, FORMATS, type FormatId, MAX_TEAMS, minutesBetween, planGames, plusMinutes, teamsOfGroup } from "./plan";
import type { TournamentSport } from "./sports";

/** Between two games on a field: change of teams, whistle. */
export const PAUSE_MINUTES = 3;

export interface Frame {
  people: number;
  fields: number;
  /** Local date and time of the first game */
  start: string;
  /** The field must be free; null: open end */
  finishBy: string | null;
}

export interface Variant {
  format: FormatId;
  teams: number;
  /** Length of a game */
  minutes: number;
  games: number;
  slots: number;
  /** End of the last game */
  endsAt: string;
  /** Smallest and largest team */
  size: [number, number];
  /** Games every team has for certain */
  minGames: number;
  /** The end is after finishBy even with the shortest games */
  tooLong: boolean;
}

/** First game: as planned, but never in the past; then the next full five minutes. `now`: local date and time. */
export function firstGame(date: string, start: string, now: string): string {
  const planned = `${date}T${start}`;
  return planned >= now ? planned : plusMinutes(now, (5 - (Number(now.slice(14, 16)) % 5)) % 5);
}

export const endOf = (start: string, slots: number, minutes: number): string => plusMinutes(start, slots * (minutes + PAUSE_MINUTES) - PAUSE_MINUTES);

/** Longest game with which everything fits until finishBy; null without an end. */
export function longestGame(frame: Frame, slots: number): number | null {
  if (!frame.finishBy) return null;
  return Math.floor((minutesBetween(frame.start, frame.finishBy) + PAUSE_MINUTES) / slots) - PAUSE_MINUTES;
}

export function variant(frame: Frame, sport: TournamentSport, format: FormatId, teams: number, minutes?: number): Variant {
  const plan = planGames(format, teams, frame.fields);
  const longest = longestGame(frame, plan.slots);
  const { min, ideal, max } = sport.minutes;
  const length = minutes ?? (longest == null ? ideal : Math.max(min, Math.min(max, longest)));
  const { groups, rounds } = FORMAT[format];
  const smallest = Math.min(...Array.from({ length: groups }, (_, g) => teamsOfGroup(format, teams, g).length));
  return {
    format,
    teams,
    minutes: length,
    games: plan.games.length,
    slots: plan.slots,
    endsAt: endOf(frame.start, plan.slots, length),
    size: [Math.floor(frame.people / teams), Math.ceil(frame.people / teams)],
    minGames: (smallest - 1) * rounds + (format === "groupsPlaces" ? 1 : 0),
    tooLong: longest != null && longest < length,
  };
}

/** Lower is better. The weights only have to put sensible tournaments first; the organiser sees three and picks. */
function cost(v: Variant, sport: TournamentSport): number {
  const [smallest, largest] = v.size;
  const { from, to, max } = sport.size;
  const { ideal, min } = sport.minutes;
  return (
    (v.tooLong ? 1000 : 0) +
    // Larger teams cost less than very short games: often the time in the hall is the limit
    Math.max(0, from - smallest) * 8 +
    Math.max(0, largest - to) * 5 +
    Math.max(0, largest - max) * 15 +
    // Three to six games for everyone
    Math.max(0, 3 - v.minGames) * 16 +
    Math.max(0, v.minGames - 6) * 6 +
    Math.max(0, ideal - v.minutes) * (v.minutes <= min ? 4 : 3) +
    Math.max(0, v.minutes - ideal - 4) +
    // One against one is no team
    (smallest < 2 ? 40 : 0) +
    // A tournament lives from its final
    (v.format === "league" || v.format === "double" ? 10 : 0) +
    // Groups of different size: the others play one game more
    (FORMAT[v.format].groups > 1 && v.teams % FORMAT[v.format].groups ? 8 : 0)
  );
}

/**
 * Numbers of teams that make sense, in up to three steps: teams as wanted, a few people fewer allowed; then smaller ones,
 * still none above the maximum; then, only if there is no other way, everything (two hundred people).
 */
export function teamCounts(people: number, sport: TournamentSport): number[][] {
  const { from, max } = sport.size;
  const all = Array.from({ length: MAX_TEAMS - 1 }, (_, i) => i + 2).filter((n) => n <= people);
  const allowed = all.filter((n) => Math.ceil(people / n) <= max);
  const good = allowed.filter((n) => Math.floor(people / n) >= Math.ceil(from * 0.6));
  return [good, allowed.length ? allowed : all];
}

/** Every format for a number of teams, best first. */
export function variantsFor(frame: Frame, sport: TournamentSport, teams: number): Variant[] {
  return FORMATS.filter((f) => FORMAT[f].fits(teams))
    .map((f) => variant(frame, sport, f, teams))
    .sort((a, b) => cost(a, sport) - cost(b, sport));
}

/** Up to three suggestions, best first, each a different kind of tournament. */
export function suggest(frame: Frame, sport: TournamentSport): Variant[] {
  const out: Variant[] = [];
  // Where the wanted sizes give fewer than three (18 people: two teams), smaller teams fill up
  for (const counts of teamCounts(frame.people, sport)) {
    const all = counts.flatMap((n) => variantsFor(frame, sport, n)).sort((a, b) => cost(a, sport) - cost(b, sport));
    const fitting = all.some((v) => !v.tooLong) ? all.filter((v) => !v.tooLong) : all;
    for (const v of fitting) if (out.length < 3 && !out.some((o) => o.format === v.format)) out.push(v);
  }
  return out;
}
