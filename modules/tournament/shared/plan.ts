// Tournament formats: which games there are, when and on which field, and who plays in them. Pure functions without
// database and without chance (teams are drawn at random before), so app and worker work out the same plan.

/** Stored with a tournament, never rename. */
export const FORMATS = ["league", "double", "leagueFinal", "groupsFinal", "groupsPlaces", "groupsSemis", "fourGroups"] as const;
export type FormatId = (typeof FORMATS)[number];

export const MAX_TEAMS = 16;
export const MAX_FIELDS = 6;

interface Format {
  groups: 1 | 2 | 4;
  /** How often two teams of a group meet */
  rounds: 1 | 2;
  /** Fits this number of teams */
  fits(teams: number): boolean;
}

export const FORMAT: Record<FormatId, Format> = {
  league: { groups: 1, rounds: 1, fits: (n) => n >= 3 && n <= 9 },
  double: { groups: 1, rounds: 2, fits: (n) => n >= 2 && n <= 5 },
  leagueFinal: { groups: 1, rounds: 1, fits: (n) => n >= 3 && n <= 8 },
  groupsFinal: { groups: 2, rounds: 1, fits: (n) => n >= 6 },
  groupsPlaces: { groups: 2, rounds: 1, fits: (n) => n >= 6 && n % 2 === 0 },
  groupsSemis: { groups: 2, rounds: 1, fits: (n) => n >= 6 },
  fourGroups: { groups: 4, rounds: 1, fits: (n) => n >= 12 },
};

/** Who plays: a team, a place in a group's table, or the winner or loser of an earlier game. */
export type Slot = { team: number } | { group: number; rank: number } | { winner: number } | { loser: number };

export interface PlannedGame {
  /** 1, 2, 3 … in playing order; stays the same for good */
  no: number;
  stage: "group" | "semi" | "place" | "final";
  /** Group games: the group, from 0 */
  group: number | null;
  /** Games for a place: 3 for third place, 5 for fifth …; the final: 1 */
  place: number | null;
  home: Slot;
  guest: Slot;
  /** Field, from 1 */
  field: number;
  /** Round of games played at the same time, from 0 */
  slot: number;
}

export interface Plan {
  games: PlannedGame[];
  slots: number;
}

/** Group of a team: dealt in turn, so the sizes differ by one at most. */
export const groupOf = (format: FormatId, team: number): number => team % FORMAT[format].groups;

export const teamsOfGroup = (format: FormatId, teams: number, group: number): number[] =>
  Array.from({ length: teams }, (_, i) => i).filter((i) => groupOf(format, i) === group);

/** 0 → "A" */
export const groupLetter = (group: number): string => String.fromCharCode(65 + group);

/** "A1", "B2": group and number in it, so the name says where a team plays. null: a single group, plain numbers. */
export const groupCode = (format: FormatId, team: number): string | null =>
  FORMAT[format].groups > 1 ? `${groupLetter(groupOf(format, team))}${Math.floor(team / FORMAT[format].groups) + 1}` : null;

/** Small repeatable generator (mulberry32): the plan for the same numbers is always the same. */
function repeatable(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

interface Pair {
  home: number;
  guest: number;
  group: number;
}

const TRIES = 16;

/**
 * Order of the group games: every field busy, and as few teams as possible in two rounds in a row. Fills round after
 * round with the pairs whose teams rested longest and have most games left; of several tries the best one counts.
 */
function orderGroupGames(pairs: Pair[], teams: number, fields: number): Pair[][] {
  let best: { rounds: Pair[][]; cost: number } | null = null;
  const random = repeatable(teams * 100 + fields);
  for (let i = 0; i < TRIES; i++) {
    const open = [...pairs];
    const last = new Array<number>(teams).fill(-3);
    const left = new Array<number>(teams).fill(0);
    for (const p of pairs) {
      left[p.home]!++;
      left[p.guest]!++;
    }
    const rounds: Pair[][] = [];
    let inARow = 0;
    while (open.length) {
      const slot = rounds.length;
      const round: Pair[] = [];
      const busy = new Set<number>();
      while (round.length < fields) {
        let pick = -1;
        let value = -Infinity;
        for (let k = 0; k < open.length; k++) {
          const p = open[k]!;
          if (busy.has(p.home) || busy.has(p.guest)) continue;
          const rest = Math.min(slot - last[p.home]!, slot - last[p.guest]!, 4);
          const v = rest * 3 + Math.max(left[p.home]!, left[p.guest]!) * 2 + left[p.home]! + left[p.guest]! + random() * 2;
          if (v > value) {
            value = v;
            pick = k;
          }
        }
        if (pick < 0) break;
        const [p] = open.splice(pick, 1);
        round.push(p!);
        for (const team of [p!.home, p!.guest]) {
          if (last[team] === slot - 1) inARow++;
          last[team] = slot;
          left[team]!--;
          busy.add(team);
        }
      }
      rounds.push(round);
    }
    const cost = rounds.length * 1000 + inARow;
    if (!best || cost < best.cost) best = { rounds, cost };
  }
  return best?.rounds ?? [];
}

const plans = new Map<string, Plan>();

/** All games of a format, in order. */
export function planGames(format: FormatId, teams: number, fields: number): Plan {
  const key = `${format}:${teams}:${fields}`;
  const known = plans.get(key);
  if (known) return known;
  const { groups, rounds } = FORMAT[format];
  const pairs: Pair[] = [];
  for (let round = 0; round < rounds; round++) {
    for (let group = 0; group < groups; group++) {
      const members = teamsOfGroup(format, teams, group);
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) {
          // Home and guest in turn, only for the order on the board
          const swap = (i + j + round) % 2 === 1;
          pairs.push({ home: members[swap ? j : i]!, guest: members[swap ? i : j]!, group });
        }
      }
    }
  }
  const games: PlannedGame[] = [];
  let slot = 0;
  const add = (g: Omit<PlannedGame, "no" | "field" | "slot">, field: number) => games.push({ ...g, no: games.length + 1, field, slot });
  for (const round of orderGroupGames(pairs, teams, fields)) {
    round.forEach((p, i) => add({ stage: "group", group: p.group, place: null, home: { team: p.home }, guest: { team: p.guest } }, i + 1));
    slot++;
  }
  /** Games side by side as far as there are fields */
  const together = (list: Omit<PlannedGame, "no" | "field" | "slot">[]) => {
    for (let i = 0; i < list.length; i += fields) {
      list.slice(i, i + fields).forEach((g, k) => add(g, k + 1));
      slot++;
    }
  };
  const rank = (group: number, place: number): Slot => ({ group, rank: place });
  if (format === "leagueFinal") together([{ stage: "final", group: null, place: 1, home: rank(0, 1), guest: rank(0, 2) }]);
  if (format === "groupsFinal") together([{ stage: "final", group: null, place: 1, home: rank(0, 1), guest: rank(1, 1) }]);
  if (format === "groupsPlaces") {
    // From the last places up, the final on its own at the end
    const places = Array.from({ length: teams / 2 - 1 }, (_, i) => teams / 2 - i);
    together(places.map((p) => ({ stage: "place" as const, group: null, place: p * 2 - 1, home: rank(0, p), guest: rank(1, p) })));
    together([{ stage: "final", group: null, place: 1, home: rank(0, 1), guest: rank(1, 1) }]);
  }
  if (format === "groupsSemis" || format === "fourGroups") {
    const first = games.length + 1;
    together(
      format === "groupsSemis"
        ? [
            { stage: "semi", group: null, place: null, home: rank(0, 1), guest: rank(1, 2) },
            { stage: "semi", group: null, place: null, home: rank(1, 1), guest: rank(0, 2) },
          ]
        : [
            { stage: "semi", group: null, place: null, home: rank(0, 1), guest: rank(1, 1) },
            { stage: "semi", group: null, place: null, home: rank(2, 1), guest: rank(3, 1) },
          ],
    );
    together([{ stage: "place", group: null, place: 3, home: { loser: first }, guest: { loser: first + 1 } }]);
    together([{ stage: "final", group: null, place: 1, home: { winner: first }, guest: { winner: first + 1 } }]);
  }
  const plan = { games, slots: slot };
  plans.set(key, plan);
  return plan;
}

/** Local time plus minutes, within the day of a tournament and the night after it. */
export function plusMinutes(local: string, minutes: number): string {
  const ms = Date.UTC(+local.slice(0, 4), +local.slice(5, 7) - 1, +local.slice(8, 10), +local.slice(11, 13), +local.slice(14, 16) + minutes);
  return new Date(ms).toISOString().slice(0, 16);
}

export function minutesBetween(from: string, to: string): number {
  const ms = (l: string) => Date.parse(`${l}:00Z`);
  return Math.round((ms(to) - ms(from)) / 60_000);
}
