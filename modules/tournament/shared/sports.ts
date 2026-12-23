// What a tournament for fun looks like in a sport: small teams, games on time (also volleyball, which then counts points).
import type { Rules } from "./rules";

/** Players per team, substitutes included: from–to is what one wants, up to max if time or fields are short. */
export interface TeamSize {
  from: number;
  to: number;
  max: number;
}

export const MAX_TEAM_SIZE = 30;

export interface TournamentSport {
  size: TeamSize;
  /** Length of a game */
  minutes: { min: number; ideal: number; max: number };
  rules: Rules;
}

const rules = (win: number): Rules => ({ win, draw: 1, loss: 0, tiebreak: "difference", cap: null });

const SPORTS: Record<string, TournamentSport> = {
  handball: { size: { from: 8, to: 9, max: 11 }, minutes: { min: 6, ideal: 12, max: 25 }, rules: rules(2) },
  football: { size: { from: 6, to: 8, max: 10 }, minutes: { min: 6, ideal: 12, max: 25 }, rules: rules(3) },
  volleyball: { size: { from: 6, to: 7, max: 9 }, minutes: { min: 8, ideal: 15, max: 30 }, rules: rules(2) },
};
const OTHER: TournamentSport = { size: { from: 5, to: 7, max: 10 }, minutes: { min: 5, ideal: 12, max: 30 }, rules: rules(3) };

/** `size`: what the organiser set instead of the usual */
export const tournamentSport = (sport: string, size?: TeamSize): TournamentSport => {
  const usual = SPORTS[sport] ?? OTHER;
  return size ? { ...usual, size } : usual;
};
