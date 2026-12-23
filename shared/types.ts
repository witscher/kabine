// Shared types for API responses (worker and frontend).
import { t } from "@lingui/core/macro";
import type { AttendanceMark } from "./attendance";
import { MODULES, type ModuleNotificationTopic } from "./modules";

/** staff: team staff such as physio or manager, sees everything of the team but does not take part. */
export type Role = "player" | "coach" | "helper" | "staff";

export interface TeamRef {
  id: number;
  name: string;
}

/** Something a coach still has to do in an own team (worker/domain/coach-hints.ts). */
export type CoachHint =
  /** The game schedule from a fixture source was not synced for a while; days null: never. */
  | { kind: "schedule"; teamId: number; team: string; days: number | null; source: string }
  /** A game in the next days has no meeting time yet. */
  | { kind: "meeting"; eventId: number; team: string; startsAt: string; opponent: string | null };

/**
 * A team whose schedule the coach's device syncs now, in the background, because its source syncs by itself
 * (connector `autoSyncDays` / `autoSyncResults`): the last sync is that old, or a game is over without a result
 * (GET /api/coach-hints, worker/domain/fixtures.ts).
 */
export interface ScheduleAutoSync {
  teamId: number;
  team: string;
  source: string;
}

export interface PersonRef {
  id: number;
  firstName: string;
  lastName: string | null;
}

export type ChildPermission = "may_accept" | "may_decline" | "may_read_chat" | "may_write_chat" | "may_answer_help";

export type ChildPermissions = Record<ChildPermission, boolean>;

export type ChildChat = "none" | "read" | "write";

/**
 * What players of a youth age class may do in the app themselves (children in the app): the limit of the age
 * class, made stricter by the team. Parents' permissions apply within it. Without an own account nothing else either.
 */
export interface ChildLimits {
  account: boolean;
  respond: boolean;
  chat: ChildChat;
  help: boolean;
}

export const childPermissionLabels = (): Record<ChildPermission, string> => ({
  may_accept: t`Withdraw declines on their own`,
  may_decline: t`Decline on their own`,
  may_read_chat: t`Read chat`,
  may_write_chat: t`Write in chat`,
  may_answer_help: t`Answer stand-in requests on their own`,
});

export const CORE_NOTIFICATION_TOPICS = ["events", "reminders", "squad", "responses", "chat", "mentions", "coach", "updates"] as const;
/** Topics people can switch off; modules add their own (manifest `notificationTopics`). */
export type NotificationTopic = (typeof CORE_NOTIFICATION_TOPICS)[number] | ModuleNotificationTopic;

export const notificationTopicLabels = (): Record<NotificationTopic, string> => ({
  events: t`New, changed and cancelled events`,
  reminders: t`Reminders about pending responses`,
  squad: t`Nominations, reminders before games and stand-in requests`,
  responses: t`Responses by parents or child`,
  chat: t`Chat messages`,
  mentions: t`Mentions in the chat (@name)`,
  coach: t`Coach notes (short-notice declines, stand-ins)`,
  updates: t`New Kabine versions (admins)`,
  ...(Object.fromEntries(MODULES.flatMap((m) => ("notificationTopics" in m ? m.notificationTopics : []).map((topic) => [topic.id, topic.label()]))) as Record<
    ModuleNotificationTopic,
    string
  >),
});

export interface Me {
  accountId: number;
  person: PersonRef & { isAdmin: boolean };
  isAdmin: boolean;
  /**
   * Linked children, without the own person. parentsInCharge: parents are involved in at least
   * one of the child's teams.
   */
  children: (PersonRef & { teams: (TeamRef & { parentsEnabled: boolean })[]; parentsInCharge: boolean })[];
  /** Own team memberships. */
  memberships: (TeamRef & { role: Role; parentsEnabled: boolean })[];
  /** Teams this account may manage (coaches; admins: all). */
  manageableTeams: TeamRef[];
  /** Child with linked parents. */
  hasGuardians: boolean;
  /** The parents' permissions apply (parents are involved in at least one own team). */
  parentsInCharge: boolean;
  permissions: ChildPermissions;
  vapidPublicKey: string | null;
  /**
   * Teams with a helper plan where this person can help or manage it ("Helfer" tab); own ones first. organizedOnly:
   * only through a special event one created or organises; loaded, but without a filter chip of its own.
   */
  helperTeams: (TeamRef & { own: boolean; organizedOnly: boolean })[];
  /** Admins only: current view (player, parent, coach), otherwise null. */
  viewAs: { mode: "player" | "parent" | "trainer" | "referee"; readOnly: boolean } | null;
  /** Approved (personally or for a child) for a duty taken from all teams, e.g. youth referee. */
  referee: boolean;
  /**
   * Lists of duties taken by approved people from all teams (e.g. youth referees) in the Helpers tab: the ones the
   * person or a child is approved for (`mine`), for coaches and admins all of them.
   */
  qualifiedLists: { id: number; name: string; mine: boolean }[];
  /** Can help out at other teams' events (oneself or a child, "helpers from" on templates and time blocks): list "Help out". */
  helpOut: boolean;
  /** Upcoming club events with helper duties where one can help or which one manages: list "Whole club" in the Helpers tab. */
  clubDuties: boolean;
  /** IDs of all groups (chat and special events only, see docs/dev/design.md, Groups). */
  groupIds: number[];
  /** Admins with a coach role only: admin/coach switch in the profile (coachMode = currently working as coach). */
  adminSwitch: { coachMode: boolean } | null;
  /** Language chosen on the account; null: the app's language or the club default. */
  locale: import("./i18n").Locale | null;
  /**
   * Under 14 by birth year in the club's year: results show the mascot face (src/result.tsx). Only this flag leaves
   * the server, never the birth year.
   */
  young: boolean;
  /** Admins and coaches: release notes and (admins) modules they have not seen yet (src/news.tsx); null when there is nothing new. */
  news: AdminNews | null;
  /** Admins in their own view: a newer Kabine release (worker/domain/releases.ts), else null. */
  update: import("./releases").AvailableUpdate | null;
  /**
   * The access came through a team link and waits for a coach: the app shows only a waiting screen and the profile.
   * teams: the teams whose coaches decide. Null otherwise.
   */
  waiting: { teams: string[] } | null;
}

/** Administration → Events: one page of the events of all teams (worker/domain/all-events.ts). */
export interface AllEventsPage {
  events: {
    id: number;
    kind: EventKind;
    title: string;
    startsAt: string;
    endsAt: string | null;
    teams: TeamRef[];
    clubWide: boolean;
    cancelled: boolean;
    location: string | null;
  }[];
  /** Cursor for the next page, null: nothing more */
  next: string | null;
}

/** Figures for the start page of the administration (GET /admin/overview): only what it cannot know otherwise. */
export interface AdminOverview {
  /** People in the club, without former ones */
  people: number;
  /** Youth teams, but no holiday period in the current season */
  holidaysMissing: boolean;
  /** Players of several teams whose main team is still open */
  openMainTeams: number;
}

/** What is new for an admin or coach since they last marked it as read (worker/domain/news.ts). */
export interface AdminNews {
  /** Installed version of Kabine. */
  version: string;
  /** Release notes of the versions since then, newest first: `items` for admins only, `coachItems` for coaches and admins. */
  entries: { version: string; date: string; items: string[]; coachItems: import("./changelog").CoachNote[] }[];
  /** Modules the admin was not told about yet (offered for the club's sport, beta ones included). */
  newModules: { id: string; label: string; description: string; beta: boolean }[];
}

export type SessionResponse = { authenticated: false } | { authenticated: true; me: Me };

export interface LocationRef {
  id: number;
  name: string;
  address: string | null;
  mapUrl: string | null;
  kind: "hall" | "custom" | "external";
}

/** Where an event takes place: a venue, or free text for this event only (then without id, address and map). */
export type EventPlace = Omit<LocationRef, "id"> & { id: number | null };

export type EventKind = "training" | "game" | "special";

/** Effective status of a person for an event. */
export type ParticipationStatus = "yes" | "no" | "open" | "standing" | "inactive";

/**
 * "Elsewhere": an event of another team or group where one of the coach's players takes part. Coaches and admins of
 * the team only, with status, never the reason, no link (docs/dev/decisions.md, Players elsewhere).
 */
export interface ElsewhereEntry {
  person: PersonRef;
  event: { id: number; kind: EventKind; title: string; startsAt: string; endsAt: string | null; teams: string[] };
  status: ParticipationStatus;
}

export type RespondedBy = "self" | "guardian" | "child" | "other";

export interface MyParticipation {
  person: PersonRef;
  /** false for games without nomination (unless the whole team takes part). */
  participant: boolean;
  nominated: boolean;
  isHelper: boolean;
  /** Optional training for this person: no automatic acceptance, accepting is voluntary. */
  optional: boolean;
  status: ParticipationStatus | null;
  reason: string | null;
  isLate: boolean;
  respondedAt: string | null;
  respondedBy: RespondedBy | null;
  respondedByName: string | null;
  /** Marked by the coach after the event as "absent without excuse" (attendance "unexcused") */
  unexcused: boolean;
  /** The coach's attendance entry after the event, if it differs from the response; otherwise null */
  attendance: AttendanceMark | null;
  /** Action allowed for this account (parental permissions, inactivity, event over). */
  canAccept: boolean;
  canDecline: boolean;
  blockedReason: string | null;
  helpRequest: { id: number; status: "open" | "accepted" | "declined" | "withdrawn"; teamName: string; canAnswer: boolean } | null;
}

export interface EventCounts {
  yes: number;
  no: number;
  open: number;
  standing: number;
  inactive: number;
  /** Optional participants who have not accepted (not counted as open or declined). */
  optional: number;
  /** Past events only: who was really there (accepted or recorded "present", not "excused"/"unexcused"); else null. */
  present: number | null;
}

/**
 * One page of the event list (GET /events?limit=…). `events` in date order, past events newest
 * first. `live`: games that have already started today. `next`: the next own event for the big
 * card (with others on the same day) if it lies beyond the page. `openHelp`: events with an open
 * stand-in request, also beyond the page. `trainingsUntil`: trainings are generated up to this
 * day, after that only games and special events follow.
 */
/** Kind chips of the event overview: everything, trainings, games, or other (special events). */
export type EventShow = "all" | "training" | "game" | "other";

export interface EventPage {
  events: EventSummary[];
  hasMore: boolean;
  live: EventSummary[];
  next: EventSummary[];
  openHelp: EventSummary[];
  trainingsUntil: string | null;
  /** Holiday plans and training breaks of the own teams (and the children's) that are not over yet. */
  breaks: TrainingBreak[];
  /** Data of the active modules for this page, by module id (worker/module-api.ts, eventPage; app hook homeList). */
  modules: Record<string, unknown>;
}

/**
 * A holiday plan of one or more teams in the timeline. `training`: the plan has training times
 * (other times than usual); without, it is a training break.
 */
export interface TrainingBreak {
  name: string;
  startsOn: string;
  endsOn: string;
  training: boolean;
  teams: string[];
}

export interface EventSummary {
  id: number;
  kind: EventKind;
  title: string;
  /**
   * Games: title without the team name ("SVM 2 – HSG Opponent", the club abbreviation with the team level from the second
   * team on) for lists that show the team next to it; otherwise like title.
   */
  shortTitle: string;
  startsAt: string;
  endsAt: string | null;
  location: EventPlace | null;
  teams: TeamRef[];
  /** Special event of a training group (e.g. goalkeeper training): under the chip "Training" instead of "Other" */
  asTraining: boolean;
  /** Teams for which this training is optional ("together with"). */
  optionalTeamIds: number[];
  clubWide: boolean;
  /** Special event "without attendance": nobody responds, no reminders, no counts (helper duties stay) */
  noAttendance: boolean;
  /** Special event with "response required" (RSVP): everyone is asked for a yes or no, open until then */
  optionalAttendance: boolean;
  /** Special event with "registration per family": each family says how many people come */
  familyAttendance: boolean;
  /** Response required or registration per family: the last day to answer (local date), if the coach set one */
  respondBy: string | null;
  /** Registration per family: one's own family (or oneself without parent links), else null */
  myFamily: MyFamily | null;
  cancelled: { at: string; byName: string | null; reason: string | null } | null;
  notes: string | null;
  deadline: string | null; // local time
  deadlineHours: number;
  isPast: boolean;
  /** Started and not over yet (end, for games the playing time, else 2 hours); stays under "Upcoming" */
  isRunning: boolean;
  counts: EventCounts | null;
  mine: MyParticipation[];
  canManage: boolean;
  game: GameInfo | null;
  isDetached: boolean;
  ruleId: number | null;
  /** Own duties in the helper plan and those for the own children. */
  myDuties: MyDuty[];
  /** Creator or organiser of this special event (manages the helper duties). */
  organizing: boolean;
  /** Staff of one of the event's teams: sees the event and who takes part, without responding. */
  staff: boolean;
  /** Data of the active modules for this event, by module id (worker/module-api.ts, eventSummaries). */
  modules: Record<string, unknown>;
  /** Free helper slots one could take on (or for the child); 0 = none or already signed up. */
  helpersNeeded: number;
  /** "Absent without excuse" at this event, only for coaches and admins (otherwise 0). */
  unexcusedCount: number;
  /** I lead this event (coach, lead, staff, organiser) and said "I'm not there". */
  leaderAbsent: boolean;
}

/** How someone leads an event: coach of a team, lead of a group, team staff, organiser of a special event. */
export type LeaderRole = "coach" | "lead" | "staff" | "organizer";

export interface LeaderEntry {
  personId: number;
  /** Name as the club shows it (shared/names.ts) */
  name: string;
  role: LeaderRole;
  /** Said "I'm not there" (no entry: present) */
  absent: boolean;
  /** For coaches and admins of the event, and one's own; otherwise null */
  note: string | null;
  /** Participants and parents were told (coaches, admins and one's own entry; otherwise false) */
  teamInformed: boolean;
  /** One's own entry, before the start of an event that is not cancelled */
  canChange: boolean;
}

export interface MyDuty {
  dutyTypeId: number;
  /** Duty taken by approved people from all teams, e.g. youth referee (own list in the "Helfer" tab) */
  referee: boolean;
  label: string;
  /** First name of the child if someone else took on the duty for my child */
  child: string | null;
  mine: boolean;
}

export interface GameInfo {
  homeTeam: string | null;
  guestTeam: string | null;
  isHome: boolean | null;
  homeGoals: number | null;
  guestGoals: number | null;
  /** Entered by a coach or admin; a result from the game schedule replaces it. */
  resultManual: boolean;
  gameNo: string | null;
  meetingPoint: string | null;
  meetingTime: string | null;
  coachNotes: string | null;
  squadPublished: boolean;
  nominatedCount: number;
  /** Whole team at games: every player takes part, the nomination only decides who plays. */
  allPlayers: boolean;
  /** A friendly (games created by hand): said wherever the game shows, and without the league table */
  friendly: boolean;
  /** League table at the team's schedule source (fixture connector), if one is linked. */
  table: { url: string; name: string; connector: string } | null;
  /**
   * The result shows the outcome word ("Win", "Draw", "Loss"): always, except for the youngest age classes while their
   * league has no stored table (worker/domain/league-table.ts, teamsWithOutcomeWord). Only set on games with a result
   * where the app shows it (event list, event page, fan game page).
   */
  outcomeWord?: boolean;
  /**
   * Imported games: the connector module, the game's id there and what the team's connector fetches
   * (modules use it for links such as a live ticker, fetched only when tapped).
   */
  source: { connector: string; externalId: string; scheduleUrl: string | null } | null;
  /** Created by hand: coaches may edit and delete it (games from a schedule only follow their source). */
  manual: boolean;
  /** For this many minutes after throw-off the game counts as "in progress", after that there is the game report. */
  liveMinutes: number;
}

/** A row of a league table as a fixture connector delivers it. */
export interface LeagueTableRow {
  /** Position; null when the source gives none (e.g. the same place as the row above). */
  pos: number | null;
  team: string;
  /** The team of this installation the table belongs to. */
  own: boolean;
  games: number;
  won: number;
  draw: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  pointsPlus: number;
  /** Minus points (handball counts 2:0); null for sports that count only plus points. */
  pointsMinus: number | null;
}

/** A league table from a fixture connector's schedule (FixtureSchedule.table), without the fetch time. */
export interface FixtureTable {
  leagueName: string | null;
  /** Note of the source about the table, plain text. */
  comment: string | null;
  rows: LeagueTableRow[];
}

/** League table of a game's team as of its last sync (public data of the source, no extra fetch). */
export interface LeagueTable extends FixtureTable {
  /** Brand name of the source ("handball4all"). */
  source: string;
  /** UTC time of the sync that brought it. */
  fetchedAt: string;
}

/**
 * What game links (fixture modules, hook gameLinks) and the "in progress" window need of a game: an event, or a game
 * one only follows (fans module), which has no squad, meeting point or responses.
 */
export interface GameRef {
  id: number;
  kind: EventKind;
  startsAt: string;
  cancelled: object | null;
  game: Pick<GameInfo, "homeTeam" | "guestTeam" | "isHome" | "homeGoals" | "guestGoals" | "table" | "outcomeWord" | "source" | "liveMinutes"> | null;
}

export interface ParticipantDetail {
  person: PersonRef;
  /** The name as the club shows it, told apart from everyone else on the page (shared/names.ts) */
  name: string;
  /** Games: nominated (plays). With "whole team at games" players who are not nominated take part too. */
  nominated: boolean;
  teamId: number;
  /** All of the person's teams involved (players in two teams) */
  teamIds: number[];
  isHelper: boolean;
  /** Takes part optionally (joint training of another team) */
  optional: boolean;
  status: ParticipationStatus;
  reason: string | null;
  isLate: boolean;
  respondedAt: string | null;
  respondedBy: RespondedBy | null;
  respondedByName: string | null;
  hasStandingAbsence: boolean;
  /** "Absent without excuse" (marked by the coach after the start) */
  unexcused: boolean;
  /** The coach's attendance entry; null: the response decides (shared/attendance.ts, defaultMark) */
  attendance: AttendanceMark | null;
}

export interface MyFamily {
  /** "Kim, Lea and Mona K." */
  label: string;
  /** How many people belong to the family (1: without parent links) */
  members: number;
  /** null: no answer yet; 0: not coming */
  count: number | null;
  /** Name of who changed it last, as the club shows it */
  updatedBy: string | null;
  updatedAt: string | null;
}

/** Registration per family: overview for coaches, admins and organisers. */
export interface FamilyOverview {
  /** People registered in all */
  persons: number;
  /** Families registered (count > 0) */
  registered: number;
  /** Families not coming */
  declined: number;
  /** Families without an answer */
  open: number;
  /** Registered families, largest first */
  units: { label: string; count: number }[];
  /** Families without an answer, for coaches and admins only (else null) */
  waiting: string[] | null;
}

export interface EventDetail extends EventSummary {
  /** Coaches and admins only. */
  participants: ParticipantDetail[] | null;
  /** Registration per family: for coaches, admins and organisers, else null */
  families: FamilyOverview | null;
  /** Response required: who said yes (names as the club shows them), for organisers without coach rights, else null */
  optionalYes: string[] | null;
  /** Only if the team has turned on "responses visible to all" (without reasons), otherwise null. */
  roster: RosterEntry[] | null;
  /** May manage this event's helper duties (coaches, admins, creator, organisers). */
  dutyManage: boolean;
  /** Special events only: creator and organisers (names as the club shows them). */
  organizers: { creator: { id: number; name: string } | null; people: { id: number; name: string }[]; editable: boolean } | null;
  /** Coaches record attendance until then (local time; null: admins, the whole season) */
  attendanceUntil: string | null;
  /** Attendance can be recorded now (coaches and admins, after the start, not cancelled) */
  attendanceEditable: boolean;
  /**
   * Who leads the event. Coaches and admins see everyone with their note; everyone else only absent
   * leaders (and themselves), without the note, also when responses are visible to all.
   */
  leaders: LeaderEntry[];
  /** Games: league table of the team from its last sync, if the source delivers one (public data, for everyone who sees the game). */
  standings?: LeagueTable | null;
  /** Coaches and admins: where the players take part elsewhere the same day (other teams and groups), else null */
  elsewhere: ElsewhereEntry[] | null;
}

export interface RosterEntry {
  personId: number;
  /** Name as the club shows it (shared/names.ts) */
  name: string;
  status: ParticipationStatus;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}

// Statistics (docs/dev/design.md, Statistics) ------------------------------------------

/** Time span of the statistics: the last 4 weeks or the current season. */
export type StatsRange = "4w" | "season";

/** A person's figures for trainings or games. expected counts only events where the person was expected. */
export interface AttendanceCounts {
  expected: number;
  present: number;
  /** of which late: there, but not on time */
  delayed: number;
  /** Declined (in time or at short notice) */
  declined: number;
  /** of which after the decline deadline */
  late: number;
  unexcused: number;
  /** No response, not there */
  open: number;
  /** Events the person was away long-term (do not count) */
  standing: number;
  /** Events the person was inactive (do not count) */
  inactive: number;
  /** Games only: nominated and present */
  played: number;
  /** Games only: present but not nominated ("whole team at games") */
  presentNotNominated: number;
}

export interface TeamStatsPlayer {
  person: PersonRef;
  training: AttendanceCounts;
  games: AttendanceCounts;
}

export interface TeamStats {
  teamName: string;
  range: StatsRange;
  /** First day of the range (local date) */
  from: string;
  /** Since when there is data at all, if later than the start of the range */
  dataSince: string | null;
  trainings: number;
  games: number;
  /** Per training and game: who was really there (stand-ins included), newest first */
  events: { eventId: number; startsAt: string; kind: "training" | "game"; title: string | null; present: number; expected: number; delayed: number; late: number; unexcused: number }[];
  /** Average nominated per game (stand-ins included) */
  avgSquad: number | null;
  players: TeamStatsPlayer[];
  /** The team uses the helper plan (the helper duties module adds its view) */
  helperPlan: boolean;
}

export interface StatsEventRow {
  eventId: number;
  startsAt: string;
  kind: "training" | "game";
  title: string | null;
  status: "present" | "open" | "declined" | "standing" | "inactive" | "unexcused";
  /** Declined after the deadline */
  late: boolean;
  /** There, but not on time */
  delayed: boolean;
  nominated: boolean;
}

/** One's own statistics (player) or a child's (parents), per team. */
export interface MyStats {
  persons: {
    person: PersonRef;
    self: boolean;
    teams: {
      teamId: number;
      teamName: string;
      ranges: Record<StatsRange, { training: AttendanceCounts; games: AttendanceCounts }>;
    }[];
  }[];
}

/**
 * Short facts of a protocol entry, e.g. `{ role: "helper" }`, `{ new: 2, moved: 1, cancelled: 0 }`,
 * `{ title: "Summer party", startsAt: "2027-06-20T15:00" }`. The app turns them into text.
 */
export type AuditDetail = Record<string, string | number | boolean | null>;

/** An entry of Administration → Protocol (admins only). */
export interface AuditEntry {
  id: number;
  at: string;
  actor: { id: number | null; name: string | null };
  action: string;
  person: { id: number; name: string | null } | null;
  team: { id: number; name: string | null } | null;
  eventId: number | null;
  detail: AuditDetail | null;
}

// Messages (Profile → Messages, worker/domain/messages.ts) ---------------------------------------------------

/** A message as its recipient sees it (Profile → Messages). */
export interface ReceivedMessage {
  id: number;
  kind: string;
  /** "First L." of the sender; null once the person is deleted. */
  senderName: string | null;
  /** What it is about: team names, a poll's title, "Whole club". */
  context: string;
  text: string;
  createdAt: string;
  read: boolean;
}

/** A sent message with counts only, never names (the admin page, a poll's page). */
export interface SentMessage {
  id: number;
  senderName: string | null;
  context: string;
  text: string;
  createdAt: string;
  recipients: number;
  read: number;
}
