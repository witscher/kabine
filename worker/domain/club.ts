// Club profile: name, colours, logo, privacy notice and owner. Stored in the database (app_meta)
// and edited in the setup wizard, never in code. One installation serves exactly one club.
import type { ClubProfile } from "../../shared/club";
import { NAME_STYLES, type NameStyle } from "../../shared/names";
import { clubAbbr, type ClubModules, DEFAULT_CLUB, DEFAULT_MODULES, isChatDays, isScheduleReminderDays, type ModuleId, moduleOn, type ScheduleReminderDays } from "../../shared/club";
import { venueOf, type VenueKind } from "../../shared/sports";
import { setClubDefaultLocale } from "../i18n";
import { setTimeZone, todayLocal } from "../lib/time";
import { all, first, run } from "../lib/db";
import { randomToken } from "../lib/crypto";

export interface ClubSettings extends ClubProfile {
  /** Person who set up the installation; other admins cannot take their access (worker/auth/owner.ts). */
  ownerPersonId: number | null;
}

const KEY = "club";

/** Club profile with defaults for missing fields (fresh installation, older data). */
export async function loadClub(db: D1Database): Promise<ClubSettings> {
  const row = await first<{ value: string }>(db, "SELECT value FROM app_meta WHERE key = ?", KEY);
  return clubFromStored(row?.value ?? null);
}

function clubFromStored(value: string | null): ClubSettings {
  const stored = value ? (JSON.parse(value) as Partial<ClubSettings>) : {};
  return {
    ...DEFAULT_CLUB,
    ownerPersonId: null,
    ...stored,
    colors: { ...DEFAULT_CLUB.colors, ...stored.colors },
    modules: { ...DEFAULT_MODULES, ...stored.modules },
    scheduleReminderDays: isScheduleReminderDays(stored.scheduleReminderDays) ? stored.scheduleReminderDays : DEFAULT_CLUB.scheduleReminderDays,
    nameStyle: NAME_STYLES.includes(stored.nameStyle as NameStyle) ? stored.nameStyle! : DEFAULT_CLUB.nameStyle,
    // A club from before the setting keeps its chats until an admin chooses: an update must not delete messages unasked
    chatDays: isChatDays(stored.chatDays) ? stored.chatDays : value ? 0 : DEFAULT_CLUB.chatDays,
  };
}

/**
 * Set by the deploy script (scripts/deploy.mjs) while database migrations run: the app answers "being updated"
 * to everyone, admins included. It expires on its own (`until`) in case a build is cut off.
 */
export const UPDATE_KEY = "update_in_progress";

export interface UpdateInProgress {
  since: string;
  until: string;
  version: string | null;
}

let ownUpdate: UpdateInProgress | null = null;

/** The running update, as read with the club profile at the start of this request or cron run. */
export function updateInProgress(now = Date.now()): UpdateInProgress | null {
  return ownUpdate && Date.parse(ownUpdate.until) > now ? ownUpdate : null;
}

function parseUpdate(value: string | undefined): UpdateInProgress | null {
  if (!value) return null;
  try {
    const v = JSON.parse(value) as Partial<UpdateInProgress>;
    return typeof v.since === "string" && typeof v.until === "string" ? { since: v.since, until: v.until, version: v.version ?? null } : null;
  } catch {
    return null;
  }
}

export async function saveClub(db: D1Database, patch: Partial<ClubSettings>): Promise<ClubSettings> {
  const current = await loadClub(db);
  const next = { ...current, ...patch };
  // The club starts with the app when the setup is completed (Help → What's new counts from this day)
  if (next.setupDone && !current.setupDone && !next.startedOn) next.startedOn = todayLocal();
  await run(
    db,
    "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    KEY,
    JSON.stringify(next),
  );
  ownAbbr = clubAbbr(next);
  ownShortName = next.shortName;
  ownModules = next.modules;
  ownSport = next.sport;
  ownReminderDays = next.scheduleReminderDays;
  ownNames = next.nameStyle;
  return next;
}

/** Stable random ID of this installation (calendar UIDs, push subject); created on first use. */
export async function installId(db: D1Database): Promise<string> {
  const row = await first<{ value: string }>(db, "SELECT value FROM app_meta WHERE key = 'install_id'");
  if (row) return row.value;
  const id = randomToken(9).toLowerCase().replace(/[^a-z0-9]/g, "x");
  await run(db, "INSERT OR IGNORE INTO app_meta (key, value) VALUES ('install_id', ?)", id);
  return (await first<{ value: string }>(db, "SELECT value FROM app_meta WHERE key = 'install_id'"))!.value;
}

/** Address of the app for links in e-mails and push messages sent by the cron job. */
export async function appOrigin(env: { DB: D1Database; ORIGIN?: string }): Promise<string> {
  if (env.ORIGIN) return env.ORIGIN;
  return (await first<{ value: string }>(env.DB, "SELECT value FROM app_meta WHERE key = 'app_origin'"))?.value ?? "";
}

/** Remembers the address the app is reached at (admins and push subscriptions record it). */
export async function rememberOrigin(db: D1Database, origin: string): Promise<void> {
  await run(db, "INSERT INTO app_meta (key, value) VALUES ('app_origin', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", origin);
}

// One installation serves one club, so the abbreviation for game titles can live in the isolate.
// Set at the start of every request and cron run (enterClubContext), read by eventTitle and the
// helper notifications, which have no database at hand.
let ownAbbr = clubAbbr(DEFAULT_CLUB);
let ownShortName = DEFAULT_CLUB.shortName;
let ownModules: ClubModules = DEFAULT_MODULES;
let ownSport: string = DEFAULT_CLUB.sport;
let ownReminderDays: ScheduleReminderDays = DEFAULT_CLUB.scheduleReminderDays;
let ownNames: NameStyle = DEFAULT_CLUB.nameStyle;

/** Is a module of this club on? (set with the club context of the request or cron run) */
export function isModuleOn(id: ModuleId): boolean {
  return moduleOn({ modules: ownModules, sport: ownSport }, id);
}

export function ownClubAbbr(): string {
  return ownAbbr;
}

/** Sport of this club (set with the club context of the request or cron run). */
export function ownClubSport(): string {
  return ownSport;
}

/** Where the club's sport is played (hall, pitch or neutral), for texts sent outside a request. */
export function ownVenue(): VenueKind {
  return venueOf(ownSport);
}

/** Days without a sync before coaches are reminded of the game schedule; 0 = off (set with the club context). */
export function ownScheduleReminderDays(): ScheduleReminderDays {
  return ownReminderDays;
}

/** How the club shows names (set with the club context); used through worker/domain/names.ts. */
export function ownNameStyle(): NameStyle {
  return ownNames;
}

export function ownClubShortName(): string {
  return ownShortName;
}

export async function enterClubContext(db: D1Database): Promise<ClubSettings> {
  // One read for both: the profile and the update marker of a running deploy
  const rows = await all<{ key: string; value: string }>(db, "SELECT key, value FROM app_meta WHERE key IN (?, ?)", KEY, UPDATE_KEY);
  const club = clubFromStored(rows.find((r) => r.key === KEY)?.value ?? null);
  ownUpdate = parseUpdate(rows.find((r) => r.key === UPDATE_KEY)?.value);
  ownAbbr = clubAbbr(club);
  ownShortName = club.shortName;
  ownModules = club.modules;
  ownSport = club.sport;
  ownReminderDays = club.scheduleReminderDays;
  ownNames = club.nameStyle;
  setClubDefaultLocale(club.defaultLocale);
  setTimeZone(club.timeZone);
  return club;
}
