// What a tournament for fun looks like in a sport: small teams, games on time (also volleyball, which then counts points).
import type { Rules } from "./rules";

export interface TournamentSport {
  /** People per team, substitutes included */
  size: { min: number; ideal: number; max: number };
  /** Length of a game */
  minutes: { min: number; ideal: number; max: number };
  rules: Rules;
}

const rules = (win: number): Rules => ({ win, draw: 1, loss: 0, tiebreak: "difference", cap: null });

const SPORTS: Record<string, TournamentSport> = {
  handball: { size: { min: 5, ideal: 7, max: 10 }, minutes: { min: 6, ideal: 12, max: 25 }, rules: rules(2) },
  football: { size: { min: 4, ideal: 6, max: 10 }, minutes: { min: 6, ideal: 12, max: 25 }, rules: rules(3) },
  volleyball: { size: { min: 3, ideal: 6, max: 9 }, minutes: { min: 8, ideal: 15, max: 30 }, rules: rules(2) },
};
const OTHER: TournamentSport = { size: { min: 2, ideal: 5, max: 12 }, minutes: { min: 5, ideal: 12, max: 30 }, rules: rules(3) };

export const tournamentSport = (sport: string): TournamentSport => SPORTS[sport] ?? OTHER;
