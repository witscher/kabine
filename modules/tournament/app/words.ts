// Words of the tournament module: formats, stages, places, numbers.
import { plural, t } from "@lingui/core/macro";
import { scoringOf } from "../../../shared/sports";
import { time } from "../../../src/format";
import { FORMAT, type FormatId, groupCode, groupLetter, type Slot } from "../shared/plan";
import type { Game, Rules } from "../shared/rules";
import type { TeamSize } from "../shared/sports";
import type { Variant } from "../shared/suggest";
import type { TeamPlan } from "../types";

export function formatName(format: FormatId): string {
  switch (format) {
    case "league":
      return t`Everyone against everyone`;
    case "double":
      return t`Everyone against everyone, twice`;
    case "leagueFinal":
      return t`Everyone against everyone, then a final`;
    case "groupsFinal":
      return t`Two groups and a final`;
    case "groupsPlaces":
      return t`Two groups and games for every place`;
    case "groupsSemis":
      return t`Two groups, semi-finals and final`;
    case "fourGroups":
      return t`Four groups, semi-finals and final`;
  }
}

export function formatHint(format: FormatId): string {
  switch (format) {
    case "league":
    case "double":
      return t`The first in the table wins.`;
    case "leagueFinal":
      return t`The first two in the table play for first place.`;
    case "groupsFinal":
      return t`The two group winners play for first place.`;
    case "groupsPlaces":
      return t`First against first, second against second and so on.`;
    case "groupsSemis":
      return t`The first two of each group play the semi-finals.`;
    case "fourGroups":
      return t`The four group winners play the semi-finals.`;
  }
}

const people = (n: number) => plural(n, { one: "# person", other: "# people" });

/** "6 teams of 6 to 7 people · 9 games of 14 min."; with other clubs without the teams, whose number is given. */
export function variantLine(v: Variant, named = false): string {
  const [min, max] = v.size;
  const teams = v.teams;
  const size = min === max ? people(max) : t`${min} to ${max} people`;
  const minutes = v.minutes;
  const games = plural(v.games, { one: `# game of ${minutes} min`, other: `# games of ${minutes} min` });
  return named ? games : `${t`${teams} teams of ${size}`} · ${games}`;
}

export const groupName = (group: number): string => {
  const letter = groupLetter(group);
  return t`Group ${letter}`;
};

/** A team named on its own: "Team A1", where the bare "A1" would say little. */
export function teamTitle(plan: TeamPlan, team: number): string {
  const no = plan.names[team]!;
  return groupCode(plan.format, team) === no ? t`Team ${no}` : no;
}

/** "Ideally 8 to 9, at most 11" */
export function sizeLine({ from, to, max }: TeamSize): string {
  return from === to ? t`Ideally ${to}, at most ${max}` : t`Ideally ${from} to ${to}, at most ${max}`;
}

/** Heading of the stage a game belongs to; group games of a single group have none. */
export function stageName(g: Game, format: FormatId): string {
  if (g.stage === "group") return FORMAT[format].groups > 1 ? groupName(g.group ?? 0) : "";
  if (g.stage === "semi") return t`Semi-final`;
  if (g.stage === "final") return t`Final`;
  const place = g.place ?? 3;
  return t`For place ${place}`;
}

/** Who will play there, while it is not certain: "1st of group A", "Winner of semi-final 1". */
export function slotName(slot: Slot, games: readonly Game[], format: FormatId): string {
  if ("team" in slot) return "";
  if ("group" in slot) {
    const rank = slot.rank;
    const letter = groupLetter(slot.group);
    return FORMAT[format].groups > 1 ? t`Place ${rank}, group ${letter}` : t`Place ${rank} in the table`;
  }
  const no = "winner" in slot ? slot.winner : slot.loser;
  const semi = games.filter((g) => g.stage === "semi").findIndex((g) => g.no === no) + 1;
  return "winner" in slot ? t`Winner of semi-final ${semi}` : t`Loser of semi-final ${semi}`;
}

/** "Goal difference" or, in sports counted in points, "Point difference". */
export const differenceWord = (sport: string) => (scoringOf(sport).unit === "goals" ? t`Goal difference` : t`Point difference`);

export function rulesLine(rules: Rules, sport: string): string {
  const { win, draw, loss, cap } = rules;
  const difference = differenceWord(sport);
  const equal = rules.tiebreak === "direct" ? t`Equal points: the game between the two decides first.` : t`Equal points: ${difference} decides first.`;
  const capped = cap ? ` ${t`At most ${cap} per game count for it.`}` : "";
  return `${t`Win ${win}, draw ${draw}, loss ${loss} points.`} ${equal}${capped}`;
}

export const until = (local: string) => time(local);
