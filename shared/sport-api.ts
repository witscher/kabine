// What a sport profile is (sports/<id>.ts): age classes, playing times and default helper duties as
// data. The setup wizard creates the age classes of the season and the duty types from the chosen
// profile; admins adjust them afterwards. Age classes carry no gender: a team is age class + gender +
// level. Guide: docs/dev/sports.md.
import type { Locale } from "./i18n";
import type { ChildLimits } from "./types";

export interface AgeClassTemplate {
  code: string;
  name: Record<Locale, string>;
  /** Ascending from young to old; adults highest. */
  rank: number;
  youth: boolean;
  /**
   * Ages reached in the calendar year in which the season starts. null: open. Example handball D youth,
   * season 2026/27: 11–12, i.e. born 2014–2015.
   */
  ageFrom: number | null;
  ageTo: number | null;
  /** How long a game blocks the hall, in minutes (helper duty blocks, "live" window). */
  gameMinutes: number;
  /** Duty codes (of `dutyTypes`) every home game of the class gets, e.g. `["referee"]` for a youth referee. */
  requiredDuties?: string[];
  /**
   * What players of this youth class may do in the app themselves (children in the app); missing: everything.
   * Without an own account they can do nothing themselves, the parents respond and chat.
   */
  child?: Partial<ChildLimits>;
}

/** Youngest classes: no own account, the parents respond and chat for their child. */
export const CHILD_VIA_PARENTS: Partial<ChildLimits> = { account: false };

export interface DutyTypeTemplate {
  code: string;
  name: Record<Locale, string>;
  mode: "onsite" | "task";
  whoParents: boolean;
  /** Players of the game's team take it themselves (e.g. volleyball: the team provides its own referees). */
  whoPlayers?: boolean;
  /** Coaches of the game's team take it. */
  whoCoaches?: boolean;
  /** Taken by the people an admin approved for it, from all teams (e.g. youth referees); implies an admin approval. */
  whoQualified?: boolean;
  noteAllowed?: boolean;
  needsSkill?: boolean;
  /** Who approves the prior knowledge: the person in the profile (default) or an admin. */
  skillGrant?: "self" | "admin";
}

export interface SportProfile {
  /** Stored in the club profile, lowercase. Never rename it: clubs have it stored. */
  id: string;
  name: Record<Locale, string>;
  /** Default first day of a season (month, day). */
  seasonStart: { month: number; day: number };
  ageClasses: AgeClassTemplate[];
  dutyTypes: DutyTypeTemplate[];
  /** Duty templates for home and away games: duty code, slots, minutes before kick-off/after the end. */
  homeTemplate: TemplateItem[];
  awayTemplate: TemplateItem[];
  /**
   * Further templates, e.g. a smaller home game template for adults. The setup gives them to the teams of
   * `ageClasses` (codes) as home template; coaches choose another one in the team settings. With no age classes
   * the template is only offered, e.g. volleyball's "Referee team", which a coach applies to a game.
   */
  extraHomeTemplates?: { name: Record<Locale, string>; ageClasses: string[]; items: TemplateItem[] }[];
  /** How a game is scored: what the numbers count and up to which margin a loss counts as close. */
  scoring: Scoring;
  /**
   * Where the sport is played: the app says "hall" (handball, basketball, volleyball), "pitch" (football,
   * hockey on grass) or, for "venue", a neutral word. Texts pick their wording with ICU select (venueOf).
   */
  venue: VenueKind;
  /**
   * Short codes for team names in small labels (the ball of a game row in the event list): words at the start of a
   * team name and their short form, e.g. "Men 1" → "M1". Team names are the club's own text, so list the words of
   * every language. Without a match teamShort() falls back to initials.
   */
  teamShorts?: TeamShortWord[];
}

/**
 * How a game is scored. unit: what the result counts (handball and football goals, volleyball sets, basketball points):
 * the league table names its difference column after it. closeMargin: a loss by at most this many is close (the word and
 * the mascot's face next to the result, shared/result.ts).
 */
export interface Scoring {
  unit: "goals" | "sets" | "points";
  closeMargin: number;
}

/** A word at the start of a team name and its short form (at most 3 characters). */
export interface TeamShortWord {
  word: string;
  short: string;
}

/** Adult teams in English and German, shared by most sports. */
export const ADULT_TEAM_SHORTS: TeamShortWord[] = [
  { word: "Men", short: "M" },
  { word: "Women", short: "W" },
  { word: "Veterans", short: "V" },
  { word: "Herren", short: "H" },
  { word: "Damen", short: "D" },
  { word: "Frauen", short: "F" },
  { word: "Männer", short: "M" },
  { word: "Alte Herren", short: "AH" },
];

/**
 * Short code of a team name for the ball in the event list (at most about 4 characters): a word of the sport profile
 * at the start ("Men 1" → "M1", "Alte Herren" → "AH"); short names stay ("wD", "mC1"); longer ones become initials,
 * keeping parts with digits ("Erste Mannschaft" → "EM", "U13 girls" → "U13G").
 */
export function teamShort(name: string, words: readonly TeamShortWord[] = []): string {
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();
  const hit = [...words]
    .sort((a, b) => b.word.length - a.word.length)
    .find((w) => lower.startsWith(w.word.toLowerCase()) && /^($|[\s\d.])/.test(trimmed.slice(w.word.length)));
  const parts = hit ? [hit.short, ...trimmed.slice(hit.word.length).split(/\s+/)] : trimmed.split(/\s+/);
  const compact = parts.join("");
  if (compact.length <= 4) return compact;
  return parts
    .filter(Boolean)
    .map((p, i) => (/\d/.test(p) || (hit && i === 0) ? p : p[0]!.toUpperCase()))
    .join("");
}

export interface TemplateItem {
  duty: string;
  slots: number;
  before: number;
  after: number;
}

export type VenueKind = "hall" | "pitch" | "venue";

/** Declares a sport profile; keeps the literal id (it becomes part of SportId). */
export function defineSport<const S extends SportProfile>(profile: S): S {
  return profile;
}

/** Duty types many sports share. */
export const DUTY_KIOSK: DutyTypeTemplate = { code: "kiosk", name: { en: "Cake & kiosk", de: "Kuchen & Theke" }, mode: "onsite", whoParents: true, noteAllowed: true };
export const DUTY_SHIRTS: DutyTypeTemplate = { code: "shirts", name: { en: "Wash shirts", de: "Trikots waschen" }, mode: "task", whoParents: true };

/** Birth years of an age class for a season starting in startYear. */
export function birthYears(template: Pick<AgeClassTemplate, "ageFrom" | "ageTo">, startYear: number): { min: number | null; max: number | null } {
  return {
    min: template.ageTo == null ? null : startYear - template.ageTo,
    max: template.ageFrom == null ? null : startYear - template.ageFrom,
  };
}

export type TeamGender = "f" | "m" | "x";

/** Short label of a team's age class and gender, e.g. "wD" / "gE" in German, "D girls" in English. */
export function genderPrefix(locale: Locale, gender: TeamGender): string {
  if (locale === "de") return gender === "f" ? "w" : gender === "m" ? "m" : "g";
  return gender === "f" ? "girls/women" : gender === "m" ? "boys/men" : "mixed";
}

/** Season around a day from the sport's season start, e.g. 2026-07-01 – 2027-06-30 "2026/27". */
export function seasonAround(today: string, start: { month: number; day: number }) {
  const year = Number(today.slice(0, 4));
  const pad = (n: number) => String(n).padStart(2, "0");
  const from = today >= `${year}-${pad(start.month)}-${pad(start.day)}` ? year : year - 1;
  const end = new Date(Date.UTC(from + 1, start.month - 1, start.day - 1));
  return {
    name: start.month === 1 && start.day === 1 ? String(from) : `${from}/${pad((from + 1) % 100)}`,
    startsOn: `${from}-${pad(start.month)}-${pad(start.day)}`,
    endsOn: `${end.getUTCFullYear()}-${pad(end.getUTCMonth() + 1)}-${pad(end.getUTCDate())}`,
  };
}

/** Home game template of the adults: only washing the shirts, no kiosk or table duties. */
export const ADULTS_HOME_TEMPLATE = {
  name: { en: "Home game adults", de: "Heimspiel Erwachsene" },
  ageClasses: ["Adults"],
  items: [{ duty: "shirts", slots: 1, before: 0, after: 0 }],
};
