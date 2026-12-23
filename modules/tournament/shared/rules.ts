// How a tournament is scored: tables, who has reached a later game, places at the end. Pure functions (see plan.ts).
import { FORMAT, type FormatId, type PlannedGame, type Slot, teamsOfGroup } from "./plan";

/** Set per tournament; the defaults come from the sport (sports.ts). */
export interface Rules {
  win: number;
  draw: number;
  loss: number;
  /** Equal points: first the goal difference, or first the games between those teams */
  tiebreak: "difference" | "direct";
  /** A game counts with this goal difference at most; null: as it is */
  cap: number | null;
}

export type Score = [number, number];

export interface Game extends PlannedGame {
  /** Local date and time */
  startsAt: string;
  score: Score | null;
}

export interface TableRow {
  team: number;
  rank: number;
  games: number;
  won: number;
  drawn: number;
  lost: number;
  scored: number;
  conceded: number;
  /** With the cap applied per game */
  difference: number;
  points: number;
  /** Only the lot put it before or after another team */
  byLot: boolean;
}

interface Sum {
  team: number;
  games: number;
  won: number;
  drawn: number;
  lost: number;
  scored: number;
  conceded: number;
  difference: number;
  points: number;
}

const teamOf = (s: Slot): number | null => ("team" in s ? s.team : null);

function sums(teams: readonly number[], games: readonly Game[], rules: Rules): Map<number, Sum> {
  const out = new Map(teams.map((team): [number, Sum] => [team, { team, games: 0, won: 0, drawn: 0, lost: 0, scored: 0, conceded: 0, difference: 0, points: 0 }]));
  const cap = rules.cap ?? Infinity;
  for (const g of games) {
    const home = out.get(teamOf(g.home) ?? -1);
    const guest = out.get(teamOf(g.guest) ?? -1);
    if (!g.score || !home || !guest) continue;
    for (const [s, own, other] of [
      [home, g.score[0], g.score[1]],
      [guest, g.score[1], g.score[0]],
    ] as const) {
      s.games++;
      s.scored += own;
      s.conceded += other;
      s.difference += Math.max(-cap, Math.min(cap, own - other));
      if (own > other) s.won++;
      else if (own === other) s.drawn++;
      else s.lost++;
      s.points += own > other ? rules.win : own === other ? rules.draw : rules.loss;
    }
  }
  return out;
}

/** Splits equal teams further by one figure (the higher first). */
function split(groups: number[][], value: (team: number, among: number[]) => number): number[][] {
  return groups.flatMap((among) => {
    if (among.length < 2) return [among];
    const by = new Map<number, number[]>();
    for (const team of among) {
      const v = value(team, among);
      by.set(v, [...(by.get(v) ?? []), team]);
    }
    return [...by].sort((a, b) => b[0] - a[0]).map(([, list]) => list);
  });
}

/**
 * Table of one group. Equal points: goal difference, goals, then the games between the teams still equal, or those games
 * first (rules.tiebreak); at last the lot, drawn once with the teams (`lots`: team numbers in the order of the lot).
 */
export function groupTable(teams: readonly number[], games: readonly Game[], rules: Rules, lots: readonly number[]): TableRow[] {
  const played = games.filter((g) => g.stage === "group");
  const all = sums(teams, played, rules);
  const direct = (groups: number[][]) => {
    const mini = (figure: "points" | "difference") => {
      const cache = new Map<number[], Map<number, Sum>>();
      return (team: number, among: number[]) => {
        let s = cache.get(among);
        if (!s) {
          s = sums(among, played.filter((g) => among.includes(teamOf(g.home) ?? -1) && among.includes(teamOf(g.guest) ?? -1)), rules);
          cache.set(among, s);
        }
        return s.get(team)![figure];
      };
    };
    return split(split(groups, mini("points")), mini("difference"));
  };
  const goals = (groups: number[][]) => split(split(groups, (team) => all.get(team)!.difference), (team) => all.get(team)!.scored);
  let order = split([[...teams]], (team) => all.get(team)!.points);
  order = rules.tiebreak === "direct" ? goals(direct(order)) : direct(goals(order));
  const rows: TableRow[] = [];
  for (const equal of order) {
    for (const team of [...equal].sort((a, b) => lots.indexOf(a) - lots.indexOf(b))) {
      rows.push({ ...all.get(team)!, rank: rows.length + 1, byLot: equal.length > 1 && all.get(team)!.games > 0 });
    }
  }
  return rows;
}

export function allTables(format: FormatId, teams: number, games: readonly Game[], rules: Rules, lots: readonly number[]): TableRow[][] {
  return Array.from({ length: FORMAT[format].groups }, (_, group) => groupTable(teamsOfGroup(format, teams, group), games, rules, lots));
}

/** Teams of a game; null while they are not certain. */
export interface Resolved {
  home: number | null;
  guest: number | null;
}

/** Who plays in every game: places of a group count once all its games have a result. */
export function resolveGames(games: readonly Game[], tables: readonly TableRow[][]): Map<number, Resolved> {
  const out = new Map<number, Resolved>();
  const complete = tables.map((_, group) => games.filter((g) => g.group === group).every((g) => g.score));
  const resolve = (s: Slot): number | null => {
    if ("team" in s) return s.team;
    if ("group" in s) return complete[s.group] ? (tables[s.group]?.[s.rank - 1]?.team ?? null) : null;
    const no = "winner" in s ? s.winner : s.loser;
    const game = games.find((g) => g.no === no);
    const who = out.get(no);
    if (!game?.score || !who) return null;
    const homeWon = game.score[0] > game.score[1];
    return "winner" in s === homeWon ? who.home : who.guest;
  };
  // Games only refer to earlier ones
  for (const g of [...games].sort((a, b) => a.no - b.no)) out.set(g.no, { home: resolve(g.home), guest: resolve(g.guest) });
  return out;
}

/** The first places once they are certain: winner, second, third (as far as the format plays them out). */
export function podium(format: FormatId, games: readonly Game[], tables: readonly TableRow[][]): number[] {
  const who = resolveGames(games, tables);
  const final = games.find((g) => g.stage === "final");
  if (!final) return games.length && games.every((g) => g.score) ? tables[0]!.slice(0, 3).map((r) => r.team) : [];
  const places = (g: Game | undefined): number[] => {
    const r = g && who.get(g.no);
    if (!g?.score || r?.home == null || r.guest == null) return [];
    return g.score[0] > g.score[1] ? [r.home, r.guest] : [r.guest, r.home];
  };
  const top = places(final);
  if (!top.length) return [];
  const third = games.find((g) => g.stage === "place" && g.place === 3);
  if (third) return [...top, ...places(third).slice(0, 1)];
  return format === "leagueFinal" ? [...top, ...tables[0]!.filter((r) => !top.includes(r.team)).slice(0, 1).map((r) => r.team)] : top;
}

/** A changed result must not put other teams into a later game that already has one. */
export function laterGameChanged(before: readonly Game[], after: readonly Game[], tablesBefore: readonly TableRow[][], tablesAfter: readonly TableRow[][]): Game | null {
  const a = resolveGames(before, tablesBefore);
  const b = resolveGames(after, tablesAfter);
  return after.find((g) => g.stage !== "group" && g.score && (a.get(g.no)!.home !== b.get(g.no)!.home || a.get(g.no)!.guest !== b.get(g.no)!.guest)) ?? null;
}
