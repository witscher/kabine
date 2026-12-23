// Drawing teams: random, but fair. Every function takes the random source, so tests can repeat a draw.

export interface Entrant {
  id: number;
  /** Rank of the age class (0 youngest); null: unknown, a class of its own */
  age: number | null;
  /** From the player's team in the club; null for mixed teams and guests, never asked for */
  sex: "f" | "m" | null;
}

export type Random = () => number;

export function shuffled<T>(list: readonly T[], random: Random): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const pick = <T>(list: readonly T[], random: Random): T => list[Math.floor(random() * list.length)]!;

/**
 * Teams by entrant. Dealt class by class around the table, so sizes and every age class differ by one at most; then girls
 * and boys are evened out by swapping two of the same class.
 */
export function drawTeams(people: readonly Entrant[], teams: number, random: Random): Map<number, number> {
  const classes = new Map<number | null, Entrant[]>();
  for (const p of people) classes.set(p.age, [...(classes.get(p.age) ?? []), p]);
  const out = new Map<number, number>();
  const seats = shuffled(Array.from({ length: teams }, (_, i) => i), random);
  let next = 0;
  for (const age of [...classes.keys()].sort((a, b) => (a ?? -1) - (b ?? -1))) {
    const group = classes.get(age)!;
    const bySex = (["f", "m", null] as const).flatMap((sex) => shuffled(group.filter((p) => p.sex === sex), random));
    for (const p of bySex) out.set(p.id, seats[next++ % teams]!);
  }
  const girls = new Array<number>(teams).fill(0);
  for (const p of people) if (p.sex === "f") girls[out.get(p.id)!]!++;
  for (;;) {
    let best: { a: Entrant; b: Entrant } | null = null;
    for (const a of people) {
      if (a.sex !== "f") continue;
      for (const b of people) {
        if (b.sex !== "m" || b.age !== a.age) continue;
        if (girls[out.get(a.id)!]! - girls[out.get(b.id)!]! >= 2 && (!best || random() < 0.2)) best = { a, b };
      }
    }
    if (!best) return out;
    const from = out.get(best.a.id)!;
    const to = out.get(best.b.id)!;
    out.set(best.a.id, to);
    out.set(best.b.id, from);
    girls[from]!--;
    girls[to]!++;
  }
}

/** Coaches by lot: one per team, further ones again in turn. With too few some teams have none. */
export function drawCoaches(ids: readonly number[], teams: number, random: Random): Map<number, number> {
  const seats = shuffled(Array.from({ length: teams }, (_, i) => i), random);
  return new Map(shuffled(ids, random).map((id, i) => [id, seats[i % teams]!]));
}

/** A coach who comes later: to a team with the fewest coaches. */
export function teamForCoach(taken: readonly number[], teams: number, random: Random): number {
  const counts = Array.from({ length: teams }, (_, i) => taken.filter((x) => x === i).length);
  const least = Math.min(...counts);
  return pick(counts.flatMap((n, i) => (n === least ? [i] : [])), random);
}

/** Someone who comes later: into a smallest team, of those where the age class, then girls or boys are fewest. Nobody else moves. */
export function teamForLatecomer(who: Entrant, people: readonly (Entrant & { team: number })[], teams: number, random: Random): number {
  const count = (team: number, fits: (p: Entrant) => boolean) => people.filter((p) => p.team === team && fits(p)).length;
  let best = Array.from({ length: teams }, (_, i) => i);
  const rules: ((p: Entrant) => boolean)[] = [() => true, (p) => p.age === who.age, ...(who.sex ? [(p: Entrant) => p.sex === who.sex] : [])];
  for (const fits of rules) {
    const least = Math.min(...best.map((team) => count(team, fits)));
    best = best.filter((team) => count(team, fits) === least);
  }
  return pick(best, random);
}

/** Random partner for a swap: another team, the same age class (else the nearest). It cannot be chosen, on purpose. */
export function swapPartner<T extends Entrant & { team: number }>(who: T, people: readonly T[], random: Random): T | null {
  const others = people.filter((p) => p.team !== who.team);
  if (!others.length) return null;
  const distance = (p: T) => (p.age === who.age ? 0 : p.age == null || who.age == null ? 50 : Math.abs(p.age - who.age));
  const nearest = Math.min(...others.map(distance));
  return pick(others.filter((p) => distance(p) === nearest), random);
}
