// What the API of the tournament module sends to the app.
import type { FormatId } from "./shared/plan";
import type { Game, Rules } from "./shared/rules";
import type { TeamSize } from "./shared/sports";

/** A team entered by hand, for a tournament with other clubs. No people. */
export interface NamedTeam {
  name: string;
  /** It is this team of the club: its people see when they play next */
  team?: number;
}

/** What the organiser sets: two or three questions and the scoring. */
export interface Setup {
  fields: number;
  /** HH:MM on the day of the event */
  start: string;
  /** HH:MM, the field must be free by then; null: open end */
  finishBy: string | null;
  /**
   * With other clubs: these teams play, and there is no check-in and no draw of people. Missing: an in-house tournament.
   * The schedule can be made days before, because the guests only have the printout.
   */
  named?: NamedTeam[];
  /** Every team gets a coach: coaches of the club who check in are given a team instead of playing. Missing: no */
  coaches?: boolean;
  /** Invited teams of the club that do not play: the whole club is there, but only the youth plays. Missing: all play */
  out?: number[];
  /** Players per team; missing: as usual in the sport */
  size?: TeamSize;
  rules: Rules;
}

/** An invited team of the club, or a group. */
export interface ClubTeam {
  id: number;
  name: string;
  youth: boolean;
}

export interface TeamPlan {
  format: FormatId;
  /** Length of a game */
  minutes: number;
  /** Names of the teams; the number of teams is their count */
  names: string[];
  /** Team numbers in the order of the lot, for complete equality in a table */
  lots: number[];
  /** With other clubs: which of `setup.named` each team is */
  from?: number[];
}

/** checkin: running, teams may be drawn but are not confirmed; games: schedule and results. */
export type Phase = "setup" | "checkin" | "games" | "ended";

export interface Entry {
  id: number;
  name: string;
  /** Team in the club ("wD"), for guests the age class */
  from: string | null;
  guest: boolean;
  /** The person themselves or a child of theirs */
  mine: boolean;
  /** Coaches a team, does not play */
  coach: boolean;
  /** A coach of the club who is no player: cannot be made one */
  onlyCoach: boolean;
  /** Number of the tournament team; null: none yet (before the confirmation only organisers see it) */
  team: number | null;
}

export interface TournamentView {
  eventId: number;
  title: string;
  startsAt: string;
  endsAt: string | null;
  /** Of the club's sport: usual sizes and lengths (shared/sports.ts) */
  sport: string;
  /** null: no tournament set up yet (only organisers get this) */
  phase: Phase | null;
  /** Only the organisers' try before the event: nobody else gets any of it, and it is thrown away */
  rehearsal: boolean;
  /** The event is today: it can be started or taken up again */
  today: boolean;
  canManage: boolean;
  setup: Setup;
  /** Drafts only for organisers */
  plan: TeamPlan | null;
  games: Game[] | null;
  entries: Entry[];
  /** With other clubs: the own teams, or those of a child */
  own: number[];
  /** Oneself and the children who may play, checked in or not */
  mine: { personId: number; name: string; self: boolean; coach: boolean; entryId: number | null }[];
  /** Organisers: the invited teams, to choose who plays */
  teams: ClubTeam[] | null;
  /** Organisers: who could still be checked in */
  missing: { personId: number; name: string; from: string | null; coach: boolean; declined: boolean }[] | null;
  /** Organisers: age classes for guests */
  ageClasses: { code: string; name: string }[] | null;
}

/** Data on home while a tournament runs that concerns the person (hooks eventPage, homeTakeover). */
export interface RunningTournament {
  eventId: number;
  title: string;
}

/** Data on the event page (hook eventDetail). */
export interface TournamentAtEvent {
  /** With other clubs, teams entered by hand */
  named: boolean;
  /** During a rehearsal "setup", also for organisers */
  phase: Phase | null;
  canManage: boolean;
  /** Organisers before the event: they can try it out, or are doing so */
  rehearsal: "possible" | "running" | null;
  today: boolean;
  winner: string | null;
}
