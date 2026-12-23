// Club profile shared by worker and app (GET /api/club).
import type { Locale } from "./i18n";
import type { MascotImages, MascotSlot } from "./module-api";
import type { NameStyle } from "./names";
import type { SportId } from "./sports";

export { type ClubModules, DEFAULT_MODULES, type ModuleId, moduleOn } from "./modules";
import { type ClubModules, DEFAULT_MODULES } from "./modules";

export interface ClubProfile {
  /** Full name, e.g. "SV Musterstadt 1900". */
  name: string;
  /** Short name for headers, the home screen icon and notifications, e.g. "SVM Handball". */
  shortName: string;
  /** Abbreviation in front of the own team in game titles, e.g. "SVM" in "SVM wD – HSG Gegner". Empty: initials of the short name. */
  abbr: string;
  colors: {
    /** Dark main colour (header, buttons). */
    primary: string;
    /** Bright accent colour (badges, highlights). */
    accent: string;
  };
  /** Version of the uploaded logo, null without logo (GET /api/club/logo?v=…). */
  logoVersion: number | null;
  /**
   * The club's legal notice (Impressum) and privacy policy. The club is the provider and controller of its
   * installation; both links appear on every screen and in every e-mail. Empty until an admin enters them.
   */
  legalNoticeUrl: string | null;
  privacyUrl: string | null;
  /** Additional privacy notes for this installation (optional, plain text). */
  privacyText: string | null;
  /** Contact for questions about the app, shown under Help (optional). */
  contact: string | null;
  /**
   * Source code of this installation (AGPL). Empty: the Kabine repository. A club running a changed
   * version links its own copy here.
   */
  sourceUrl: string | null;
  /** Sport profile (shared/sports.ts): age classes, playing times, default duties. */
  sport: SportId;
  /** ISO country code and subdivision (OpenHolidays codes, e.g. "DE-BW") for school and public holidays. */
  country: string;
  subdivision: string | null;
  /** IANA time zone; events are stored and computed in it. */
  timeZone: string;
  /** Language for people who have not chosen one, and for texts outside a request. */
  defaultLocale: Locale;
  modules: ClubModules;
  /**
   * Days without a sync after which coaches see "game schedule not synced" for their team; 0 = never.
   * Administration → game schedule (named after the source when only one is switched on).
   */
  scheduleReminderDays: ScheduleReminderDays;
  /**
   * Teams may use group links, their shared player and parent link (shared/invites.ts). Off: none can be created and
   * existing ones stop working; personal links and parent links for one child stay. Administration → People.
   */
  groupLinks: boolean;
  /**
   * How people see each other's names (shared/names.ts): first name, first name and initial, or the full name.
   * Coaches and admins see full names in their own lists either way. Administration → Club.
   */
  nameStyle: NameStyle;
  /** Days after which messages leave the team chats (nightly); 0 = only at the season change. Administration → Club. */
  chatDays: ChatDays;
  /** The installation wizard has been completed. */
  setupDone: boolean;
  /**
   * Day the club started with the app (YYYY-MM-DD, club time zone): set when the setup wizard is completed;
   * installations from before 0.9 got the day of their first access. Help → What's new lists only releases
   * after it. Null: not known, all releases.
   */
  startedOn: string | null;
  /**
   * Pictures of the club's mascot by slot, added by GET /api/club from the worker hook `mascot` while a module
   * provides them; never stored in the profile. Ask with `mascotImage`.
   */
  mascot?: MascotImages;
}

/** URL of the mascot's picture for a slot, null while no module provides one or the slot is empty. */
export function mascotImage(club: Pick<ClubProfile, "mascot">, slot: MascotSlot): string | null {
  return club.mascot?.[slot] ?? null;
}

/** Choices for the reminder to sync the game schedule; 0 = off. */
export const SCHEDULE_REMINDER_CHOICES = [15, 30, 60, 0] as const;
export type ScheduleReminderDays = (typeof SCHEDULE_REMINDER_CHOICES)[number];
export const isScheduleReminderDays = (n: unknown): n is ScheduleReminderDays => (SCHEDULE_REMINDER_CHOICES as readonly unknown[]).includes(n);

/** Choices for how long the chats keep messages; 0 = until the season change. */
export const CHAT_DAY_CHOICES = [7, 14, 30, 60, 90, 180, 0] as const;
export type ChatDays = (typeof CHAT_DAY_CHOICES)[number];
export const isChatDays = (n: unknown): n is ChatDays => (CHAT_DAY_CHOICES as readonly unknown[]).includes(n);

/** Upstream repository, the source code link when a club has not set its own. */
export const KABINE_SOURCE = "https://github.com/witscher/kabine";

export const DEFAULT_CLUB: ClubProfile = {
  name: "Kabine",
  shortName: "Kabine",
  abbr: "",
  colors: { primary: "#16202b", accent: "#f5b700" },
  logoVersion: null,
  legalNoticeUrl: null,
  privacyUrl: null,
  privacyText: null,
  contact: null,
  sourceUrl: null,
  sport: "handball",
  country: "DE",
  subdivision: null,
  timeZone: "Europe/Berlin",
  defaultLocale: "en",
  modules: DEFAULT_MODULES,
  scheduleReminderDays: 15,
  groupLinks: true,
  nameStyle: "first",
  chatDays: 30,
  setupDone: false,
  startedOn: null,
};

/** Are the club's legal notice or privacy policy still missing? (admins see a warning) */
export const legalLinksMissing = (club: Pick<ClubProfile, "legalNoticeUrl" | "privacyUrl">) => !club.legalNoticeUrl || !club.privacyUrl;

const HEX = /^#[0-9a-f]{6}$/i;
export const isHexColor = (v: string) => HEX.test(v);

/** Abbreviation of the club for game titles: the configured one or the initials of the short name. */
export function clubAbbr(club: Pick<ClubProfile, "abbr" | "shortName">): string {
  if (club.abbr.trim()) return club.abbr.trim();
  const words = club.shortName.split(/\s+/).filter(Boolean);
  const first = words[0] ?? "";
  if (first.length <= 4 && first === first.toUpperCase()) return first;
  return words
    .slice(0, 3)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

/** Is this an IANA time zone the runtime knows? */
export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone.includes("/") || zone === "UTC";
  } catch {
    return false;
  }
}
