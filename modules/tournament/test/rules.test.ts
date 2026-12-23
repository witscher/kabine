// Tournament: formats, suggestions, draw, tables. Pure functions, no database.
import { describe, expect, it } from "vitest";
import { drawTeams, type Entrant, swapPartner, teamForLatecomer } from "../shared/draw";
import { FORMAT, FORMATS, type FormatId, groupCode, groupOf, MAX_FIELDS, MAX_TEAMS, minutesBetween, planGames, plusMinutes, teamsOfGroup } from "../shared/plan";
import { allTables, type Game, groupTable, laterGameChanged, podium, resolveGames, type Rules, type Score } from "../shared/rules";
import { tournamentSport } from "../shared/sports";
import { PAUSE_MINUTES, suggest, variant, variantsFor } from "../shared/suggest";

/** Repeatable chance */
function chance(seed: number) {
  let x = seed;
  return () => {
    x = (x * 16807) % 2147483647;
    return x / 2147483647;
  };
}

const every: [FormatId, number, number][] = FORMATS.flatMap((f) =>
  Array.from({ length: MAX_TEAMS - 1 }, (_, i) => i + 2)
    .filter((n) => FORMAT[f].fits(n))
    .flatMap((n) => Array.from({ length: MAX_FIELDS }, (_, k): [FormatId, number, number] => [f, n, k + 1])),
);

describe("Plan of the games", () => {
  it("every format, number of teams and fields: all pairs of a group meet, nobody plays twice at once, the final is last and alone", () => {
    for (const [format, teams, fields] of every) {
      const { games, slots } = planGames(format, teams, fields);
      const name = `${format} ${teams} teams ${fields} fields`;
      expect(games.map((g) => g.no), name).toEqual(games.map((_, i) => i + 1));
      const met = new Map<string, number>();
      for (const g of games) {
        expect(g.field, name).toBeLessThanOrEqual(fields);
        if (g.stage !== "group") continue;
        const [a, b] = [(g.home as { team: number }).team, (g.guest as { team: number }).team].sort((x, y) => x - y);
        met.set(`${a}-${b}`, (met.get(`${a}-${b}`) ?? 0) + 1);
      }
      const pairs = Array.from({ length: FORMAT[format].groups }, (_, g) => teamsOfGroup(format, teams, g).length).reduce((n, size) => n + (size * (size - 1)) / 2, 0);
      expect(met.size, name).toBe(pairs);
      expect([...met.values()].every((n) => n === FORMAT[format].rounds), name).toBe(true);
      for (let slot = 0; slot < slots; slot++) {
        const now = games.filter((g) => g.slot === slot);
        expect(now.length, name).toBeGreaterThan(0);
        expect(new Set(now.map((g) => g.field)).size, name).toBe(now.length);
        const teamsNow = now.flatMap((g) => [g.home, g.guest]).flatMap((s) => ("team" in s ? [s.team] : []));
        expect(new Set(teamsNow).size, name).toBe(teamsNow.length);
        // Later games never run beside group games, whose tables decide them
        expect(new Set(now.map((g) => g.stage === "group")).size, name).toBe(1);
      }
      const final = games.filter((g) => g.stage === "final");
      if (final.length) expect(games.filter((g) => g.slot === slots - 1), name).toEqual(final);
    }
  });

  it("uses the fields: never more than one round above the least possible", () => {
    for (const [format, teams, fields] of every) {
      const games = planGames(format, teams, fields).games.filter((g) => g.stage === "group");
      const rounds = new Set(games.map((g) => g.slot)).size;
      const perTeam = Math.max(...Array.from({ length: teams }, (_, i) => games.filter((g) => [g.home, g.guest].some((s) => "team" in s && s.team === i)).length));
      const least = Math.max(Math.ceil(games.length / Math.min(fields, Math.floor(teams / 2))), perTeam);
      expect(rounds - least, `${format} ${teams} teams ${fields} fields`).toBeLessThanOrEqual(teams % 2 || teams > 8 ? 2 : 1);
    }
  });

  it("one field, two groups of four: hardly anyone plays twice in a row", () => {
    const games = planGames("groupsFinal", 8, 1).games.filter((g) => g.stage === "group");
    const teams = games.map((g) => [(g.home as { team: number }).team, (g.guest as { team: number }).team]);
    const inARow = teams.filter((t, i) => i > 0 && t.some((x) => teams[i - 1]!.includes(x))).length;
    expect(inARow).toBe(0);
  });
});

describe("Names by group", () => {
  it("A1, B1, A2 …: the letter is the group, the number counts in it; a single group has plain numbers", () => {
    expect(Array.from({ length: 7 }, (_, i) => groupCode("groupsFinal", i))).toEqual(["A1", "B1", "A2", "B2", "A3", "B3", "A4"]);
    expect(Array.from({ length: 6 }, (_, i) => groupCode("fourGroups", i))).toEqual(["A1", "B1", "C1", "D1", "A2", "B2"]);
    expect(groupCode("leagueFinal", 0)).toBeNull();
    for (let i = 0; i < 16; i++) expect(groupCode("fourGroups", i)![0]).toBe("ABCD"[groupOf("fourGroups", i)]);
  });
});

describe("Suggestions", () => {
  const handball = tournamentSport("handball");
  const start = "2026-12-22T15:00";

  it("40 children, one field, two and a half hours: different tournaments, all done in time", () => {
    const list = suggest({ people: 40, fields: 1, start, finishBy: "2026-12-22T17:30" }, handball);
    expect(list).toHaveLength(3);
    expect(new Set(list.map((v) => v.format)).size).toBe(3);
    for (const v of list) {
      expect(v.endsAt <= "2026-12-22T17:30").toBe(true);
      expect(v.minutes).toBeGreaterThanOrEqual(handball.minutes.min);
      expect(v.size[0]).toBeGreaterThanOrEqual(5);
    }
  });

  it("handball: teams of 8 to 9 with enough time, up to 11 if it is short, never more", () => {
    const best = (people: number, finishBy: string | null, fields = 2) => suggest({ people, fields, start, finishBy }, handball)[0]!;
    for (const people of [32, 50, 68, 72, 96, 100]) {
      const { size } = best(people, null);
      expect(size[0], `${people}`).toBeGreaterThanOrEqual(8);
      expect(size[1], `${people}`).toBeLessThanOrEqual(9);
    }
    // 96 people on two fields in two and a half hours: twelve teams would play very short games
    const short = best(96, "2026-12-22T17:30");
    expect(short.size[1]).toBeGreaterThan(9);
    expect(short.size[1]).toBeLessThanOrEqual(11);
    expect(short.minutes).toBeGreaterThan(variant({ people: 96, fields: 2, start, finishBy: "2026-12-22T17:30" }, handball, short.format, 12).minutes);
    for (let people = 12; people <= 170; people++) for (const v of suggest({ people, fields: 1, start, finishBy: "2026-12-22T17:30" }, handball)) expect(v.size[1], `${people}`).toBeLessThanOrEqual(11);
  });

  it("the organiser's own size counts", () => {
    const small = tournamentSport("handball", { from: 5, to: 6, max: 6 });
    for (const v of suggest({ people: 60, fields: 3, start, finishBy: null }, small)) expect(v.size[1]).toBeLessThanOrEqual(6);
    expect(suggest({ people: 60, fields: 3, start, finishBy: null }, small)[0]!.size[0]).toBeGreaterThanOrEqual(5);
    expect(tournamentSport("handball").size).toEqual({ from: 8, to: 9, max: 11 });
  });

  it("more fields mean longer games in the same time", () => {
    const one = variant({ people: 48, fields: 1, start, finishBy: "2026-12-22T18:00" }, handball, "groupsFinal", 6);
    const two = variant({ people: 48, fields: 2, start, finishBy: "2026-12-22T18:00" }, handball, "groupsFinal", 6);
    expect(two.slots).toBeLessThan(one.slots);
    expect(two.minutes).toBeGreaterThan(one.minutes);
  });

  it("without an end the usual length counts; too little time is said, not hidden", () => {
    expect(variant({ people: 30, fields: 1, start, finishBy: null }, handball, "leagueFinal", 4).minutes).toBe(handball.minutes.ideal);
    const list = suggest({ people: 60, fields: 1, start, finishBy: "2026-12-22T15:20" }, handball);
    expect(list.length).toBeGreaterThan(0);
    expect(list[0]!.tooLong).toBe(true);
  });

  it("always has something to offer, also for four people or two hundred", () => {
    for (const people of [2, 3, 4, 7, 11, 200]) expect(suggest({ people, fields: 2, start, finishBy: null }, tournamentSport("volleyball")).length, `${people}`).toBeGreaterThan(0);
    expect(suggest({ people: 1, fields: 1, start, finishBy: null }, handball)).toEqual([]);
    for (let teams = 2; teams <= MAX_TEAMS; teams++) expect(variantsFor({ people: 90, fields: 2, start, finishBy: null }, handball, teams).length, `${teams}`).toBeGreaterThan(0);
  });

  it("the end is the end of the last game", () => {
    const v = variant({ people: 20, fields: 1, start, finishBy: null }, handball, "league", 3, 10);
    expect(v.slots).toBe(3);
    expect(v.endsAt).toBe(plusMinutes(start, 3 * 10 + 2 * PAUSE_MINUTES));
    expect(minutesBetween("2026-12-22T23:50", "2026-12-23T00:10")).toBe(20);
  });
});

describe("Draw", () => {
  const people: Entrant[] = Array.from({ length: 43 }, (_, i) => ({ id: i + 1, age: i % 7 === 0 ? null : i % 4, sex: i % 3 === 0 ? "f" : i % 3 === 1 ? "m" : null }));

  it("teams, age classes and girls differ by little, over many draws", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const teams = 2 + (seed % 7);
      const drawn = drawTeams(people, teams, chance(seed));
      const counts = (fits: (p: Entrant) => boolean) => Array.from({ length: teams }, (_, t) => people.filter((p) => fits(p) && drawn.get(p.id) === t).length);
      const spread = (list: number[]) => Math.max(...list) - Math.min(...list);
      expect(drawn.size).toBe(people.length);
      expect(spread(counts(() => true))).toBeLessThanOrEqual(1);
      for (const age of [null, 0, 1, 2, 3]) expect(spread(counts((p) => p.age === age))).toBeLessThanOrEqual(1);
      expect(spread(counts((p) => p.sex === "f"))).toBeLessThanOrEqual(2);
    }
  });

  it("is different every time", () => {
    const text = (seed: number) => JSON.stringify([...drawTeams(people, 4, chance(seed))]);
    expect(text(5)).not.toBe(text(6));
    expect(text(5)).toBe(text(5));
  });

  it("a latecomer joins a smallest team, there where their age class is fewest", () => {
    const team = [
      { id: 1, age: 1, sex: null, team: 0 },
      { id: 2, age: 2, sex: null, team: 1 },
      { id: 3, age: 1, sex: null, team: 2 },
      { id: 4, age: 1, sex: null, team: 2 },
    ];
    for (let seed = 1; seed < 20; seed++) expect(teamForLatecomer({ id: 9, age: 1, sex: "f" }, team, 3, chance(seed))).toBe(1);
  });

  it("a swap partner comes from another team and the same age class", () => {
    const list = [
      { id: 1, age: 1, sex: null, team: 0 },
      { id: 2, age: 1, sex: null, team: 0 },
      { id: 3, age: 1, sex: null, team: 1 },
      { id: 4, age: 3, sex: null, team: 1 },
    ];
    for (let seed = 1; seed < 20; seed++) expect(swapPartner(list[0]!, list, chance(seed))!.id).toBe(3);
    expect(swapPartner(list[0]!, list.slice(0, 2), chance(1))).toBeNull();
  });
});

describe("Tables", () => {
  const rules: Rules = { win: 2, draw: 1, loss: 0, tiebreak: "difference", cap: null };
  const play = (format: FormatId, teams: number, scores: (home: number, guest: number) => Score | null): Game[] =>
    planGames(format, teams, 1).games.map((g) => ({
      ...g,
      startsAt: "2026-12-22T15:00",
      score: g.stage === "group" ? scores((g.home as { team: number }).team, (g.guest as { team: number }).team) : null,
    }));
  /** Result by the two teams, whoever is named first */
  const between = (results: Record<string, Score>) => (home: number, guest: number): Score | null => {
    const known = results[`${home}-${guest}`];
    if (known) return known;
    const turned = results[`${guest}-${home}`];
    return turned ? [turned[1], turned[0]] : null;
  };
  const order = (rows: { team: number }[]) => rows.map((r) => r.team);

  it("points, then goal difference, then goals", () => {
    const games = play("league", 3, between({ "0-1": [5, 3], "1-2": [6, 1], "2-0": [4, 3] }));
    const rows = groupTable([0, 1, 2], games, rules, [0, 1, 2]);
    expect(rows.map((r) => r.points)).toEqual([2, 2, 2]);
    expect(order(rows)).toEqual([1, 0, 2]);
    expect(rows[0]).toMatchObject({ rank: 1, games: 2, won: 1, lost: 1, scored: 9, conceded: 6, difference: 3, byLot: false });
  });

  it("with the direct comparison first the game between the two decides", () => {
    // 0 beats 1 narrowly, 1 wins the rest higher; both have four points
    const results = between({ "0-1": [3, 2], "0-2": [1, 0], "0-3": [0, 1], "1-2": [9, 0], "1-3": [9, 0], "2-3": [2, 1] });
    const games = play("league", 4, results);
    expect(order(groupTable([0, 1, 2, 3], games, rules, [0, 1, 2, 3])).slice(0, 2)).toEqual([1, 0]);
    expect(order(groupTable([0, 1, 2, 3], games, { ...rules, tiebreak: "direct" }, [0, 1, 2, 3])).slice(0, 2)).toEqual([0, 1]);
  });

  it("points per tournament and a highest goal difference per game", () => {
    const games = play("league", 3, between({ "0-1": [20, 1], "1-2": [4, 0], "2-0": [2, 1] }));
    const rows = groupTable([0, 1, 2], games, { ...rules, win: 3, loss: 1, cap: 5 }, [0, 1, 2]);
    expect(rows.map((r) => r.points)).toEqual([4, 4, 4]);
    expect(rows.find((r) => r.team === 0)).toMatchObject({ difference: 4, scored: 21 });
    expect(rows.find((r) => r.team === 1)).toMatchObject({ difference: -1 });
  });

  it("completely equal: the lot, and it says so", () => {
    const games = play("league", 3, () => [1, 1]);
    const rows = groupTable([0, 1, 2], games, rules, [2, 0, 1]);
    expect(order(rows)).toEqual([2, 0, 1]);
    expect(rows.every((r) => r.byLot)).toBe(true);
  });

  it("the finalists are certain once every game of the group has a result; then the winner", () => {
    const games = play("groupsFinal", 6, (home, guest) => (home < guest ? [2, 0] : [0, 2]));
    const lots = [0, 1, 2, 3, 4, 5];
    const final = games.at(-1)!;
    const tables = (g: Game[]) => allTables("groupsFinal", 6, g, rules, lots);
    expect(resolveGames(games, tables(games)).get(final.no)).toEqual({ home: 0, guest: 1 });
    const open = games.map((g) => (g.no === 1 ? { ...g, score: null } : g));
    const r = resolveGames(open, tables(open)).get(final.no)!;
    expect([r.home, r.guest].filter((x) => x == null)).toHaveLength(1);
    expect(podium("groupsFinal", games, tables(games))).toEqual([]);
    const done = games.map((g) => (g === final ? { ...g, score: [1, 3] as Score } : g));
    expect(podium("groupsFinal", done, tables(done))).toEqual([1, 0]);
  });

  it("semi-finals: winners into the final, losers play for third place", () => {
    let games = play("groupsSemis", 8, (home, guest) => (home < guest ? [2, 0] : [0, 2]));
    const lots = [0, 1, 2, 3, 4, 5, 6, 7];
    const tables = (g: Game[]) => allTables("groupsSemis", 8, g, rules, lots);
    const set = (stage: string, nth: number, score: Score) => {
      const no = games.filter((g) => g.stage === stage)[nth]!.no;
      games = games.map((g) => (g.no === no ? { ...g, score } : g));
    };
    // Group winners 0 and 1, second 2 and 3: 0 against 3, 1 against 2
    set("semi", 0, [1, 0]);
    set("semi", 1, [0, 1]);
    const who = resolveGames(games, tables(games));
    expect(who.get(games.find((g) => g.stage === "final")!.no)).toEqual({ home: 0, guest: 2 });
    expect(who.get(games.find((g) => g.stage === "place")!.no)).toEqual({ home: 3, guest: 1 });
    set("place", 0, [0, 4]);
    set("final", 0, [2, 5]);
    expect(podium("groupsSemis", games, tables(games))).toEqual([2, 0, 1]);
    // Another winner of a semi-final would put other teams into games already played
    const semi = games.find((g) => g.stage === "semi")!.no;
    const changed = games.map((g) => (g.no === semi ? { ...g, score: [0, 1] as Score } : g));
    expect(laterGameChanged(games, changed, tables(games), tables(changed))?.stage).toBe("place");
    const higher = games.map((g) => (g.no === semi ? { ...g, score: [7, 0] as Score } : g));
    expect(laterGameChanged(games, higher, tables(games), tables(higher))).toBeNull();
  });
});
