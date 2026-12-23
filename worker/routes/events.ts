import type { NamedPerson } from "../../shared/names";
import { firstNames, named, viewNames } from "../domain/names";
import { select, t } from "@lingui/core/macro";
import { Hono } from "hono";
import { z } from "zod";
import type { ElsewhereEntry, EventSummary, MyDuty, TeamRef } from "../../shared/types";
import { type AppEnv, intParam, requireActor } from "../app";
import { type Actor, isCoachOfAny, mayActFor, PARENTS_HANDLE_IT, requireActFor, requireAdmin } from "../auth/actor";
import { postSystemMessage } from "../domain/chat";
import {
  asksForResponse,
  attendanceEditable,
  deadlineInstant,
  type EventContext,
  type EventRow,
  eventTeams,
  eventTitle,
  familyOf,
  eventPeople,
  familyOverview,
  isManualGame,
  listVisibleEvents,
  loadEvent,
  loadEventContext,
  loadVisibleEvent,
  optionalYesNames,
  type Participant,
  toDetail,
  toSummary,
  waitsForResponse,
} from "../domain/events";
import { loadClub } from "../domain/club";
import { afterMoveStatements, remindAgainStatements } from "../domain/reminders";
import { ATTENDANCE_MARKS, type AttendanceMark, defaultMark, movedRespondBy, unexcusedAllowed, wasThere } from "../../shared/attendance";
import { attendanceSync } from "../domain/attendance";
import { CREATOR_IN_CHARGE_SQL, dutyManagers, ensureEventDuties, loadDutyTypes, loadHelpersNeeded, loadMyDuties, mayManageDuties, minutesBetween, storeWho, type Who } from "../domain/duties";
import { notifyDutyHubs } from "../duties/hub";
import { loadCoachHints } from "../domain/coach-hints";
import { loadEventPage } from "../domain/event-page";
import { eventPlace, placeFields } from "../domain/event-place";
import { elsewhereFor } from "../domain/elsewhere";
import { loadLeagueTable } from "../domain/league-table";
import { absenceChangeable, leaderAccounts, leaderEntries, leaderPeople, loadLeaders } from "../domain/leaders";
import { ensureGenerated, plannedOccurrence } from "../domain/generate";
import { areYouComing, eventLabel, guardianAccounts, notifyCoaches, notifyPersons, pleaseRespond, pushForm, recipientsForPersons, enqueuePush, sendOnce, shortDate, shortTime, staffOf, whoNames } from "../domain/notify";
import { all, first, list, run, stmt } from "../lib/db";
import { moduleEventChanged, moduleEventDetail, moduleEventSummaries, moduleParticipantsLeft } from "../modules";
import type { EventChange } from "../module-api";
import { badRequest, conflict, forbidden, lineText, notFound, parse, readJson } from "../lib/http";
import { addDays, addMinutesLocal, isDate, isLocalDateTime, isTime, localToInstant, nowLocal, todayLocal, utcIso } from "../lib/time";
import { audit, auditEvent, auditStmt } from "../domain/audit";

export const eventRoutes = new Hono<AppEnv>();

const rangeSchema = z.object({
  from: z.string().refine(isDate, { error: () => t`Invalid date` }).optional(),
  to: z.string().refine(isDate, { error: () => t`Invalid date` }).optional(),
  teamId: z.coerce.number().int().positive().optional(),
  kind: z.enum(["training", "game", "special"]).optional(),
  /** Past events of the season, newest first (from/to are then ignored) */
  past: z.literal("1").optional(),
  /** Page by page for the event overview: the next `limit` relevant events (from/to/teamId/kind are dropped) */
  limit: z.coerce.number().int().min(1).max(200).optional(),
  /** Only with limit: one team (older apps; like teams=<id>) */
  team: z.coerce.number().int().positive().optional(),
  /** Only with limit: team buttons of the event overview, "all", "none" or ids separated by commas */
  teams: z.string().regex(/^(all|none|\d{1,9}(,\d{1,9}){0,49})$/).optional(),
  /** Only with limit: kind chip (other = special events) */
  show: z.enum(["all", "training", "game", "other"]).optional(),
});

/** teams=all|none|1,2 (and the older team=<id>) as the selection of loadEventPage: null all, [] none. */
function pickedTeams(q: { teams?: string; team?: number }): number[] | null {
  if (q.teams === "none") return [];
  if (q.teams && q.teams !== "all") return [...new Set(q.teams.split(",").map(Number))];
  return q.team != null ? [q.team] : null;
}

/** Query parameters of modules on the event overview, `<module>.<key>=value` (src/module-api.ts, homeList). */
function moduleParams(query: Record<string, string>): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [key, value] of Object.entries(query)) {
    const m = /^([a-z][a-zA-Z0-9]{0,39})\.([a-zA-Z0-9]{1,40})$/.exec(key);
    if (m && value.length <= 200) (out[m[1]!] ??= {})[m[2]!] = value;
  }
  return out;
}

eventRoutes.get("/events", async (c) => {
  const actor = requireActor(c);
  const q = parse(rangeSchema, c.req.query());
  await ensureGenerated(c.env.DB);
  if (q.limit) {
    return c.json(await loadEventPage(c.env.DB, actor, { limit: q.limit, past: !!q.past, teamIds: pickedTeams(q), show: q.show, moduleParams: moduleParams(c.req.query()) }));
  }
  const from = q.from ?? todayLocal();
  const to = q.to ?? addDays(from, 70);
  if (to < from) throw badRequest(t`Invalid period.`);
  // Events only exist for the current season; the season change deletes the old ones
  const rows = q.past
    ? (await listVisibleEvents(c.env.DB, actor, { from: "0000-01-01T00:00", to: nowLocal(), teamId: q.teamId, kind: q.kind })).reverse()
    : await listVisibleEvents(c.env.DB, actor, {
        from: `${from}T00:00`,
        to: `${addDays(to, 1)}T00:00`,
        teamId: q.teamId,
        kind: q.kind,
      });
  const gameIds = rows.filter((e) => e.kind !== "training").map((e) => e.id);
  const [ctx, duties, needed] = await Promise.all([
    loadEventContext(c.env.DB, rows),
    loadMyDuties(c.env.DB, actor, gameIds),
    // Past games need no more helpers
    q.past ? Promise.resolve(new Map<number, number>()) : loadHelpersNeeded(c.env.DB, actor, gameIds, nowLocal()),
  ]);
  const now = Date.now();
  const [managers, extras] = await Promise.all([
    dutyManagers(c.env.DB, rows.filter((e) => e.kind === "special").map((e) => e.id)),
    q.past ? Promise.resolve(new Map<number, Record<string, unknown>>()) : moduleEventSummaries(c.env.DB, actor, rows, ctx, now),
  ]);
  return c.json({
    events: rows.map((e) => ({
      ...withDuties(toSummary(e, ctx, actor, now), duties, needed),
      organizing: !!managers.get(e.id)?.has(actor.personId),
      modules: extras.get(e.id) ?? {},
    })),
  });
});

/** Helper plan on the event overview: own duties, else possibly "helpers needed". */
function withDuties<T extends EventSummary>(e: T, duties: Map<number, MyDuty[]>, needed: Map<number, number>): T {
  const myDuties = duties.get(e.id) ?? [];
  // Whoever (or whose family) already has a duty gets no call
  return { ...e, myDuties, helpersNeeded: myDuties.length ? 0 : (needed.get(e.id) ?? 0) };
}

async function visibleEventOr404(db: D1Database, actor: Actor, eventId: number): Promise<EventRow> {
  const event = await loadVisibleEvent(db, actor, eventId);
  if (!event) throw notFound(t`This event does not exist or you cannot see it.`);
  return event;
}

/** What coaches still have to do in their own teams (hints at the top of the events list), and schedules due for a sync by itself. */
eventRoutes.get("/coach-hints", async (c) => {
  const actor = requireActor(c);
  return c.json(await loadCoachHints(c.env.DB, actor));
});

eventRoutes.get("/events/:id", async (c) => {
  const actor = requireActor(c);
  const event = await visibleEventOr404(c.env.DB, actor, intParam(c, "id"));
  const gameIds = event.kind !== "training" ? [event.id] : [];
  const [ctx, duties, needed] = await Promise.all([
    loadEventContext(c.env.DB, [event]),
    loadMyDuties(c.env.DB, actor, gameIds),
    loadHelpersNeeded(c.env.DB, actor, gameIds, nowLocal()),
  ]);
  const now = Date.now();
  const teamIds = eventTeams(event, ctx).map((t) => t.id);
  const [info, modules, loadedLeaders, standings, elsewhere] = await Promise.all([
    organizerInfo(c.env.DB, actor, event.id, event.kind, teamIds, event.club_wide === 1),
    moduleEventDetail(c.env.DB, actor, event, ctx, now),
    loadLeaders(c.env.DB, event, teamIds),
    // League table from the last sync: public data of the source, for everyone who sees the game
    event.kind === "game" && event.friendly !== 1 ? loadLeagueTable(c.env.DB, teamIds) : null,
    elsewhereSameDay(c.env.DB, event, ctx, isCoachOfAny(actor, teamIds)),
  ]);
  const { creatorInCharge, people: organizerPeople, ...infoView } = info;
  // Participants, leaders and organisers stand on one page: whoever shares a first name is told apart from all of them
  const others = [...leaderPeople(loadedLeaders), ...organizerPeople];
  const names = viewNames([...eventPeople(event, ctx), ...others]);
  const nameOf = <T extends { id: number; name: string }>(p: T): T => ({ ...p, name: names.get(p.id) ?? p.name });
  const detail = withDuties(toDetail(event, ctx, actor, now, others), duties, needed);
  const leaders = loadedLeaders.map((l) => ({ ...l, name: names.get(l.personId) ?? l.name }));
  if (infoView.organizers) {
    const { creator, people } = infoView.organizers;
    infoView.organizers = { ...infoView.organizers, creator: creator && nameOf(creator), people: people.map(nameOf) };
  }
  const organizing = !!info.organizers && (creatorInCharge === actor.personId || info.organizers.people.some((p) => p.id === actor.personId));
  // Organisers without coach rights see who comes: with "response required" who said yes, with registration per family the
  // families with their number (docs/dev/decisions.md, Special events: attendance modes). Never reasons.
  const forOrganizer = organizing && !detail.canManage;
  const families = detail.families ?? (forOrganizer ? familyOverview(ctx.families.get(event.id)) : null);
  const optionalYes = forOrganizer && detail.optionalAttendance ? optionalYesNames(event, ctx, names) : null;
  // Outcome word at the result: for the youngest only where the league has a table
  const game = detail.game ? { ...detail.game, outcomeWord: !!standings || eventTeams(event, ctx).some((tm) => tm.youngest !== 1) } : null;
  return c.json({ ...detail, game, families, optionalYes, ...infoView, organizing, modules, leaders: leaderEntries(leaders, event, ctx, actor, detail.canManage, now), standings, elsewhere });
});

/** Coaches and admins: where the event's players take part the same day in other teams and groups (without reasons). */
function elsewhereSameDay(db: D1Database, event: EventRow, ctx: EventContext, canManage: boolean): Promise<ElsewhereEntry[] | null> {
  // Club-wide events have every player of the club; that list would say nothing
  if (!canManage || event.club_wide === 1) return Promise.resolve(null);
  const day = event.starts_at.slice(0, 10);
  return elsewhereFor(db, {
    personIds: [...new Set((ctx.participants.get(event.id) ?? []).filter((p) => !p.isHelper).map((p) => p.person.id))],
    from: `${day}T00:00`,
    to: `${addDays(day, 1)}T00:00`,
    excludeTeamIds: ctx.eventTeams.get(event.id) ?? [],
    excludeEventId: event.id,
  });
}

type PersonColumns = { id: number; first_name: string; last_name: string | null };

/** Creator and organisers of a special event; they manage the helper duties. */
async function organizerInfo(db: D1Database, actor: Actor, eventId: number, kind: string, teamIds: number[], clubWide = false) {
  const managers = (await dutyManagers(db, [eventId])).get(eventId);
  // Club events have no team: admins and the organisers manage their helper duties
  const dutyManage = (teamIds.length > 0 || (clubWide && kind === "special")) && (kind === "game" || kind === "special") && mayManageDuties(actor, teamIds, managers);
  if (kind !== "special") return { dutyManage, organizers: null, creatorInCharge: null, people: [] as NamedPerson[] };
  const [creator, organizers] = await Promise.all([
    first<PersonColumns & { in_charge: number }>(
      db,
      `SELECT p.id, p.first_name, p.last_name, ${CREATOR_IN_CHARGE_SQL("e")} AS in_charge FROM events e JOIN persons p ON p.id = e.created_by WHERE e.id = ?`,
      eventId,
    ),
    all<PersonColumns>(
      db,
      `SELECT p.id, p.first_name, p.last_name FROM event_organizers o JOIN persons p ON p.id = o.person_id WHERE o.event_id = ? ORDER BY p.first_name, p.last_name`,
      eventId,
    ),
  ]);
  // The creator stays named; the rights end with the role (CREATOR_IN_CHARGE_SQL)
  const creatorInCharge = creator?.in_charge === 1 ? creator.id : null;
  const people = [...(creator ? [creator] : []), ...organizers].flatMap((p) => named(p.id, p.first_name, p.last_name));
  const names = viewNames(people);
  const ref = (p: PersonColumns) => ({ id: p.id, name: names.get(p.id)! });
  return {
    dutyManage,
    people,
    organizers: { creator: creator ? ref(creator) : null, people: organizers.map(ref), editable: mayEditOrganizers(actor, teamIds, creatorInCharge) },
    creatorInCharge,
  };
}

/** Who changes organisers: coaches of the teams, admins and the creator. */
function mayEditOrganizers(actor: Actor, teamIds: number[], creatorId: number | null): boolean {
  return isCoachOfAny(actor, teamIds) || actor.isAdmin || creatorId === actor.personId;
}

async function organizerEvent(db: D1Database, actor: Actor, eventId: number) {
  const e = await first<{ id: number; kind: string; title: string | null; created_by: number | null; in_charge: number; team_ids: string }>(
    db,
    `SELECT e.id, e.kind, e.title, e.created_by, ${CREATOR_IN_CHARGE_SQL("e")} AS in_charge,
            (SELECT json_group_array(team_id) FROM (SELECT et.team_id FROM event_teams et WHERE et.event_id = e.id ORDER BY et.team_id)) AS team_ids
       FROM events e WHERE e.id = ?`,
    eventId,
  );
  if (!e || e.kind !== "special") throw notFound(t`Only special events have organisers.`);
  const teamIds = JSON.parse(e.team_ids) as number[];
  if (!mayEditOrganizers(actor, teamIds, e.in_charge === 1 ? e.created_by : null)) throw forbidden(t`Organisers are changed by coaches, admins and whoever created the event.`);
  return { ...e, teamIds };
}

eventRoutes.post("/events/:id/organizers", async (c) => {
  const actor = requireActor(c);
  const db = c.env.DB;
  const event = await organizerEvent(db, actor, intParam(c, "id"));
  const { personId } = parse(z.object({ personId: z.number().int().positive() }), await readJson(c.req.raw));
  const ok = await first(
    db,
    `SELECT 1 AS ok FROM persons p WHERE p.id = ? AND p.is_former = 0
        AND EXISTS (SELECT 1 FROM accounts a WHERE a.person_id = p.id AND a.disabled_at IS NULL)
        AND EXISTS (SELECT 1 FROM club_members cm WHERE cm.person_id = p.id)`,
    personId,
  );
  if (!ok) throw badRequest(t`An organiser can only be a full member with access to the app.`, "not_eligible");
  const res = await run(db, "INSERT OR IGNORE INTO event_organizers (event_id, person_id, added_by) VALUES (?, ?, ?)", event.id, personId, actor.personId);
  if (res.meta.changes && personId !== actor.personId) {
    c.executionCtx.waitUntil(
      notifyPersons(c.env, [personId], "events", (who) => {
        const eventName = event.title ?? t`Event`;
        const form = pushForm(who);
        const names = whoNames(who, true);
        return {
          title: select(form, {
            you: `You are co-organising “${eventName}”`,
            one: `${names} is co-organising “${eventName}”`,
            youAnd: `${names} are co-organising “${eventName}”`,
            other: `${names} are co-organising “${eventName}”`,
          }),
          body: select(form, {
            you: "You can now manage the helper duties of this event.",
            one: `${names} can now manage the helper duties of this event.`,
            other: `${names} can now manage the helper duties of this event.`,
          }),
          url: `/termine/${event.id}`,
        };
      }, { teamIds: event.teamIds }),
    );
  }
  notifyDutyHubs(c.env, event.teamIds, (p) => c.executionCtx.waitUntil(p));
  return c.json({ ok: true }, 201);
});

eventRoutes.delete("/events/:id/organizers/:personId", async (c) => {
  const actor = requireActor(c);
  const event = await organizerEvent(c.env.DB, actor, intParam(c, "id"));
  await run(c.env.DB, "DELETE FROM event_organizers WHERE event_id = ? AND person_id = ?", event.id, intParam(c, "personId"));
  notifyDutyHubs(c.env, event.teamIds, (p) => c.executionCtx.waitUntil(p));
  return c.json({ ok: true });
});

// Leaders: "I'm not there" -----------------------------------------------------------

const absenceSchema = z.object({
  note: z.string().trim().max(200, { error: () => t`The note is too long (at most 200 characters).` }).optional(),
  /** Also tell participants and their parents (without the note) */
  informTeam: z.boolean().optional(),
});

/** The event, its context and leaders, if the actor leads it and may still change their entry. */
async function ownLeaderEvent(db: D1Database, actor: Actor, eventId: number) {
  const event = await visibleEventOr404(db, actor, eventId);
  const ctx = await loadEventContext(db, [event]);
  const teamIds = ctx.eventTeams.get(event.id) ?? [];
  const leaders = await loadLeaders(db, event, teamIds);
  const me = leaders.find((l) => l.personId === actor.personId);
  if (!me) throw forbidden(t`Only coaches, leads, staff and organisers of this event can say they are not there.`, "not_leader");
  if (event.cancelled_at) throw conflict(t`The event is not taking place.`);
  if (!absenceChangeable(event, actor, Date.now())) throw conflict(t`The event has already started.`);
  return { event, ctx, teamIds, leaders, me };
}

/** Pushes about a leader's absence: other leaders always (with note), the team only if it is told. */
async function notifyAbsence(
  env: Env,
  actor: Actor,
  { event, ctx, teamIds, leaders, me }: Awaited<ReturnType<typeof ownLeaderEvent>>,
  change: { leaders: boolean; team: boolean; back: boolean; note: string | null },
) {
  const teams = eventTeams(event, ctx);
  const name = me.name;
  const texts = () => ({ what: eventLabel(event.kind, eventTitle(event, teams)), when: `${shortDate(event.starts_at)}, ${shortTime(event.starts_at)}` });
  const url = `/termine/${event.id}`;
  const others = await leaderAccounts(env.DB, leaders.filter((l) => l.personId !== me.personId).map((l) => l.personId));
  if (change.leaders) {
    const note = change.note;
    await enqueuePush(
      env,
      others,
      () => {
        const { what, when } = texts();
        if (change.back) return { title: t`${name} is there after all`, body: t`${what} on ${when}.`, url };
        return { title: t`${name} is not there`, body: note ? t`${what} on ${when}: “${note}”` : t`${what} on ${when}.`, url };
      },
      { exclude: [actor.accountId] },
    );
  }
  if (change.team) {
    // Participants and their parents in charge, without the note; leaders already have theirs
    const leaderIds = new Set(leaders.map((l) => l.personId));
    const persons = (await affectedPersons(env.DB, event, ctx)).filter((id) => !leaderIds.has(id));
    await notifyPersons(
      env,
      persons,
      "events",
      () => {
        const { what, when } = texts();
        return change.back
          ? { title: t`${name} is there after all`, body: t`${name} is there for ${what} on ${when} after all.`, url }
          : { title: t`${name} is not there`, body: t`${name} is not there for ${what} on ${when}. It takes place as planned.`, url };
      },
      { teamIds, exclude: [actor.accountId, ...others] },
    );
  }
}

eventRoutes.put("/events/:id/absence", async (c) => {
  const actor = requireActor(c);
  const input = parse(absenceSchema, await readJson(c.req.raw));
  const target = await ownLeaderEvent(c.env.DB, actor, intParam(c, "id"));
  const before = target.ctx.leaderAbsences.get(`${target.event.id}:${actor.personId}`);
  const note = input.note || null;
  // Once told, the team stays told (a push cannot be taken back)
  const teamInformed = !!before?.teamInformed || !!input.informTeam;
  await run(
    c.env.DB,
    `INSERT INTO leader_absences (event_id, person_id, note, team_informed) VALUES (?, ?, ?, ?)
     ON CONFLICT(event_id, person_id) DO UPDATE SET note = excluded.note, team_informed = excluded.team_informed`,
    target.event.id,
    actor.personId,
    note,
    teamInformed ? 1 : 0,
  );
  // Editing the note sends nothing; telling the team later reaches only the team
  c.executionCtx.waitUntil(notifyAbsence(c.env, actor, target, { leaders: !before, team: teamInformed && !before?.teamInformed, back: false, note }));
  return c.json({ ok: true });
});

eventRoutes.delete("/events/:id/absence", async (c) => {
  const actor = requireActor(c);
  const target = await ownLeaderEvent(c.env.DB, actor, intParam(c, "id"));
  const before = target.ctx.leaderAbsences.get(`${target.event.id}:${actor.personId}`);
  if (!before) return c.json({ ok: true });
  await run(c.env.DB, "DELETE FROM leader_absences WHERE event_id = ? AND person_id = ?", target.event.id, actor.personId);
  // "There after all" to the same people as the absence
  c.executionCtx.waitUntil(notifyAbsence(c.env, actor, target, { leaders: true, team: before.teamInformed, back: true, note: null }));
  return c.json({ ok: true });
});

// Responses ----------------------------------------------------------------------

const respondSchema = z.object({
  personId: z.number().int().positive(),
  status: z.enum(["yes", "no"]),
  reason: z.string().trim().max(200, { error: () => t`The reason is too long (at most 200 characters).` }).optional(),
});

eventRoutes.post("/events/:id/responses", async (c) => {
  const actor = requireActor(c);
  const input = parse(respondSchema, await readJson(c.req.raw));
  const event = await visibleEventOr404(c.env.DB, actor, intParam(c, "id"));
  const result = await respond(c.env, actor, event, input.personId, input.status, input.reason ?? null);
  return c.json(result);
});

export async function respond(
  env: Env,
  actor: Actor,
  event: EventRow,
  personId: number,
  status: "yes" | "no",
  reasonInput: string | null,
  now = Date.now(),
) {
  const ctx = await loadEventContext(env.DB, [event]);
  const teamIds = ctx.eventTeams.get(event.id) ?? [];
  // Coaches of the teams involved and admins may respond for participants,
  // e.g. for families without the app. Parental permissions do not apply then.
  // Also for their own children, when parents are not involved in the team.
  const asCoach = personId !== actor.personId && (event.club_wide === 1 ? actor.isAdmin : isCoachOfAny(actor, teamIds));
  if (!asCoach) requireActFor(actor, personId, status === "yes" ? "may_accept" : "may_decline", teamIds);
  if (event.cancelled_at) throw conflict(t`The event is not taking place.`);
  if (localToInstant(event.starts_at) <= now) throw conflict(t`The event has already started.`);
  if (event.kind === "special" && event.no_attendance === 1) throw conflict(t`Nobody needs to accept or decline this event.`, "no_attendance");
  if (ctx.families.has(event.id)) throw conflict(t`For this event each family says how many people are coming.`, "family_attendance");

  const participant = (ctx.participants.get(event.id) ?? []).find((p) => p.person.id === personId);
  if (!participant) {
    throw forbidden(event.kind === "game" ? t`Only nominated players can respond.` : t`This person does not take part in the event.`);
  }
  if (!participant.isActive) throw conflict(t`Currently marked as inactive. Please talk to your coach.`);
  // Accepting means withdrawing a decline. Whoever has already accepted (also automatically) stays so.
  if (status === "yes" && participant.status === "yes") return toSummary(event, ctx, actor, now);

  // Optional training: "no" just withdraws an acceptance, without reason and never at short notice
  const reason = status === "no" ? (reasonInput ?? "").trim() || null : null;
  if (status === "no" && !reason && !participant.optional) throw badRequest(t`Please give a short reason for declining.`, "reason_required");

  const teams = eventTeams(event, ctx);
  // A decline saved again (e.g. a new reason) keeps when it was given: on time stays on time
  const declinedBefore = status === "no" && participant.response?.status === "no";
  const isLate = status === "no" && !participant.optional && !declinedBefore && now > deadlineInstant(event, teams);
  await run(
    env.DB,
    `INSERT INTO responses (event_id, person_id, status, reason, is_late, by_account, by_person, responded_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(event_id, person_id) DO UPDATE SET status = excluded.status, reason = excluded.reason,
       is_late = CASE WHEN responses.status = 'no' AND excluded.status = 'no' THEN responses.is_late ELSE excluded.is_late END,
       by_account = excluded.by_account, by_person = excluded.by_person,
       responded_at = CASE WHEN responses.status = 'no' AND excluded.status = 'no' THEN responses.responded_at ELSE excluded.responded_at END`,
    event.id,
    personId,
    status,
    reason,
    isLate ? 1 : 0,
    actor.accountId,
    actor.personId,
    utcIso(now),
  );

  // Whoever declines is out for the modules too (e.g. no longer looks for a ride)
  if (status === "no") await moduleParticipantsLeft(env, { event, ctx, teamIds, personIds: [personId], exclude: [actor.accountId] });

  // Notifications: texts per recipient language
  const name = participant.person.firstName;
  // Coaches read about many players: with two of the same first name, a letter of the last name tells them apart
  const nameForCoaches = firstNames(eventPeople(event, ctx)).get(personId) ?? name;
  const actorName = actor.firstName;
  const training = event.kind === "training";
  const texts = () => ({
    when: `${shortDate(event.starts_at)}, ${shortTime(event.starts_at)}`,
    what: eventLabel(event.kind, eventTitle(event, teams)),
  });
  // With "whole team at games" only for nominated players: whoever does not play is not missed at short notice
  if (isLate && (event.kind !== "game" || participant.nominated)) {
    await notifyCoaches(
      env,
      teams.map((tm) => tm.id),
      () => {
        const { when, what } = texts();
        const name = nameForCoaches;
        return {
          title: t`Short-notice decline`,
          body: training ? t`${name} declined training on ${when} at short notice.` : t`${name} declined ${what} on ${when} at short notice.`,
          url: `/termine/${event.id}`,
          tag: `late-${event.id}`,
        };
      },
      { exclude: [actor.accountId] },
    );
  }
  // Inform parents or child when someone else responded.
  const hasOthers = actor.personId !== personId || actor.hasGuardians;
  if (hasOthers) {
    const accounts = await recipientsForPersons(env.DB, [personId], "responses", teamIds);
    const self = actor.personId === personId;
    await enqueuePush(
      env,
      accounts,
      () => {
        const { when, what } = texts();
        const body =
          status === "yes"
            ? self
              ? training
                ? t`${name} accepted training on ${when}.`
                : t`${name} accepted ${what} on ${when}.`
              : training
                ? t`${actorName} accepted training on ${when} for ${name}.`
                : t`${actorName} accepted ${what} on ${when} for ${name}.`
            : self
              ? training
                ? t`${name} declined training on ${when}.`
                : t`${name} declined ${what} on ${when}.`
              : training
                ? t`${actorName} declined training on ${when} for ${name}.`
                : t`${actorName} declined ${what} on ${when} for ${name}.`;
        return { title: status === "yes" ? t`Response: accepted` : t`Response: declined`, body, url: `/termine/${event.id}` };
      },
      { exclude: [actor.accountId] },
    );
  }

  const fresh = (await loadEvent(env.DB, event.id))!;
  const freshCtx = await loadEventContext(env.DB, [fresh]);
  return toSummary(fresh, freshCtx, actor, now);
}

// Management by coaches ------------------------------------------------------

async function managedEvent(db: D1Database, actor: Actor, eventId: number) {
  const event = await loadEvent(db, eventId);
  if (!event) throw notFound(t`This event does not exist.`);
  const ctx = await loadEventContext(db, [event]);
  const teams = eventTeams(event, ctx);
  const allowed = event.club_wide === 1 ? actor.isAdmin : isCoachOfAny(actor, teams.map((t) => t.id));
  if (!allowed) throw forbidden(t`Only coaches of the teams involved may do this.`);
  return { event, ctx, teams };
}

/** Persons who are informed about changes to an event. */
async function affectedPersons(db: D1Database, event: EventRow, ctx: Awaited<ReturnType<typeof loadEventContext>>): Promise<number[]> {
  const parts = ctx.participants.get(event.id) ?? [];
  // Optional participants only once they accepted; whoever is asked for a response hears of it in any case
  const ids = new Set(parts.filter((p) => p.status !== "inactive" && p.status !== "standing" && (!p.optional || p.asked || p.status === "yes")).map((p) => p.person.id));
  // Games: the whole team; special events without attendance have no participants, their teams' members are told
  if (event.kind === "game" || (event.kind === "special" && event.no_attendance === 1)) {
    for (const m of ctx.members.get(event.id)?.values() ?? []) if (m.is_active === 1) ids.add(m.person_id);
  }
  const teamIds = (await all<{ team_id: number }>(db, "SELECT team_id FROM event_teams WHERE event_id = ?", event.id)).map((r) => r.team_id);
  for (const id of await staffOf(db, teamIds)) ids.add(id);
  return [...ids];
}

/**
 * Mandatory or optional for one team at one training ("together with"). Set by hand, it stays
 * when the training plan is generated again.
 */
eventRoutes.put("/events/:id/teams/:teamId/optional", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "teamId");
  const { optional } = parse(z.object({ optional: z.boolean() }), await readJson(c.req.raw));
  const { event, ctx } = await managedEvent(c.env.DB, actor, intParam(c, "id"));
  if (event.kind !== "training") throw badRequest(t`Only trainings can be optional.`, "not_training");
  if (event.cancelled_at || localToInstant(event.starts_at) <= Date.now()) throw conflict(t`This is no longer possible for this event.`);
  const teamIds = ctx.eventTeams.get(event.id) ?? [];
  if (!teamIds.includes(teamId)) throw notFound(t`This team does not take part in the event.`);
  if (optional && teamIds.every((id) => id === teamId || ctx.optional.has(`${event.id}:${id}`))) {
    throw badRequest(t`At least one team must train here as usual.`, "all_optional");
  }
  await run(c.env.DB, "UPDATE event_teams SET optional = ?, optional_manual = 1 WHERE event_id = ? AND team_id = ?", optional ? 1 : 0, event.id, teamId);
  const fresh = (await loadEvent(c.env.DB, event.id))!;
  return c.json(toDetail(fresh, await loadEventContext(c.env.DB, [fresh]), actor, Date.now()));
});

/**
 * After the start: coaches record attendance (shared/attendance.ts). Coaches until the end of the day after the
 * event, admins the whole season. The player's response stays; an entry equal to its default is not stored.
 */
async function setAttendance(env: Env, actor: Actor, eventId: number, personId: number, mark: AttendanceMark | null) {
  const db = env.DB;
  const { event, ctx, teams } = await managedEvent(db, actor, eventId);
  if (event.cancelled_at) throw conflict(t`The event is not taking place.`);
  if (localToInstant(event.starts_at) > Date.now()) throw conflict(t`This is only possible once the event has started.`);
  if (!attendanceEditable(event, actor, Date.now())) {
    throw conflict(t`Attendance can be recorded until the end of the day after the event. Admins can still change it.`, "attendance_closed");
  }
  const part = (ctx.participants.get(event.id) ?? []).find((p) => p.person.id === personId);
  if (!part) throw notFound(t`This person does not take part in the event.`);
  if (mark === "unexcused" && part.optional) throw conflict(t`The training was optional for this person.`, "optional");
  if (mark === "unexcused" && !unexcusedAllowed(part.status, part.optional)) {
    throw conflict(t`Anyone who declined, is permanently absent or inactive is excused.`);
  }
  const stored = mark === defaultMark(part.status, part.optional) ? null : mark;
  await db.batch([
    stored
      ? stmt(
          db,
          `INSERT INTO attendance_marks (event_id, person_id, status, delayed, marked_by, marked_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(event_id, person_id) DO UPDATE SET status = excluded.status, delayed = excluded.delayed, marked_by = excluded.marked_by, marked_at = excluded.marked_at`,
          event.id,
          personId,
          wasThere(stored) ? "present" : stored,
          stored === "delayed" ? 1 : 0,
          actor.personId,
          utcIso(),
        )
      : stmt(db, "DELETE FROM attendance_marks WHERE event_id = ? AND person_id = ?", event.id, personId),
    // If the event is already in the attendance record, it follows
    ...attendanceSync(db, event, part, stored),
  ]);
  if (stored === "unexcused" && ctx.marks.get(`${event.id}:${personId}`) !== "unexcused") await notifyParentsUnexcused(env, actor, event, teams, part);
  return { ok: true, attendance: stored };
}

/**
 * "Unexcused": the parents learn at once that their child did not arrive, according to the coach (safety).
 * Once per event and child, also when the coach takes the mark back and sets it again. Push only, cannot be
 * switched off.
 */
async function notifyParentsUnexcused(env: Env, actor: Actor, event: EventRow, teams: TeamRef[], part: Participant): Promise<void> {
  const accounts = await guardianAccounts(env.DB, part.person.id, teams.map((tm) => tm.id));
  if (!accounts.length) return;
  const name = part.person.firstName;
  const coach = actor.firstName;
  const team = teams.find((tm) => tm.id === part.teamId) ?? teams[0];
  await sendOnce(env.DB, "unexcused_parents", `${event.id}:${part.person.id}`, { table: "events", id: event.id }, () => enqueuePush(env, accounts, () => {
    const title = eventTitle(event, teams);
    const when = `${shortDate(event.starts_at)}, ${shortTime(event.starts_at)}${team ? ` · ${team.name}` : ""}`;
    return {
      title: event.kind === "training" ? t`${name} is missing from training` : event.kind === "game" ? t`${name} is missing from the game` : t`${name} is missing from “${title}”`,
      body:
        part.status === "yes"
          ? t`${when}: ${name} had said yes, but according to ${coach} did not arrive. Recorded as unexcused.`
          : t`${when}: ${name} had not declined, but according to ${coach} did not arrive. Recorded as unexcused.`,
      url: `/termine/${event.id}`,
      tag: `unexcused-${event.id}-${part.person.id}`,
    };
  }));
}

eventRoutes.put("/events/:id/attendance/:personId", async (c) => {
  const actor = requireActor(c);
  const { mark } = parse(z.object({ mark: z.enum(ATTENDANCE_MARKS).nullable() }), await readJson(c.req.raw));
  return c.json(await setAttendance(c.env, actor, intParam(c, "id"), intParam(c, "personId"), mark));
});

/** Before attendance: only "absent without excuse". Stays for app versions still cached on devices. */
eventRoutes.put("/events/:id/unexcused/:personId", async (c) => {
  const actor = requireActor(c);
  const { unexcused } = parse(z.object({ unexcused: z.boolean() }), await readJson(c.req.raw));
  await setAttendance(c.env, actor, intParam(c, "id"), intParam(c, "personId"), unexcused ? "unexcused" : null);
  return c.json({ ok: true });
});

/** The change for the modules' hook eventChanged (worker/module-api.ts). */
function changeOf(change: EventChange["change"], event: EventRow, teams: { id: number }[], startsAt: string, actor: Actor): EventChange {
  return { change, eventId: event.id, kind: event.kind, teamIds: teams.map((tm) => tm.id), before: event.starts_at, startsAt, exclude: [actor.accountId] };
}

const cancelSchema = z.object({ reason: z.string().trim().min(1, { error: () => t`Please give a reason.` }).max(200) });

eventRoutes.post("/events/:id/cancel", async (c) => {
  const actor = requireActor(c);
  const { reason } = parse(cancelSchema, await readJson(c.req.raw));
  const { event, ctx, teams } = await managedEvent(c.env.DB, actor, intParam(c, "id"));
  if (event.cancelled_at) throw conflict(t`The event is already cancelled.`);
  if (localToInstant(event.starts_at) <= Date.now()) throw conflict(t`Past events cannot be cancelled.`);
  await run(
    c.env.DB,
    `UPDATE events SET cancelled_at = ?, cancelled_by = ?, cancel_reason = ?, is_detached = 1,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    utcIso(),
    actor.personId,
    reason,
    event.id,
  );
  await audit(c.env.DB, actor, "event_cancelled", { teamId: teams[0]?.id, eventId: event.id, detail: auditEvent(event) });
  const labelOf = () => (event.kind === "training" ? t`Training` : eventTitle(event, teams));
  await notifyPersons(
    c.env,
    await affectedPersons(c.env.DB, event, ctx),
    "events",
    () => {
      const label = labelOf();
      const when = `${shortDate(event.starts_at)}, ${shortTime(event.starts_at)}`;
      return { title: t`Not taking place: ${label}`, body: t`${label} on ${when} is not taking place. Reason: ${reason}`, url: `/termine/${event.id}` };
    },
    { teamIds: teams.map((tm) => tm.id), exclude: [actor.accountId] },
  );
  await moduleEventChanged(c.env, changeOf("cancelled", event, teams, event.starts_at, actor));
  const actorName = actor.firstName;
  const label = labelOf();
  const date = shortDate(event.starts_at);
  c.executionCtx.waitUntil(
    postSystemMessage(
      c.env,
      teams.map((tm) => tm.id),
      event.kind === "training" ? t`${actorName} cancelled training on ${date}.` : t`${actorName} cancelled ${label} on ${date}.`,
    ),
  );
  return c.json({ ok: true });
});

eventRoutes.post("/events/:id/uncancel", async (c) => {
  const actor = requireActor(c);
  const { event, ctx, teams } = await managedEvent(c.env.DB, actor, intParam(c, "id"));
  if (!event.cancelled_at) throw conflict(t`The event is not cancelled.`);
  if (localToInstant(event.starts_at) <= Date.now()) throw conflict(t`The event is in the past.`);
  // Cancelling detached a training from its plan; it follows the plan again if it is still what the plan wants
  const occ = event.rule_id != null && event.rule_date && event.is_detached === 1 ? await plannedOccurrence(c.env.DB, event.rule_id, event.rule_date) : null;
  const reattach =
    occ != null &&
    occ.startsAt === event.starts_at &&
    occ.endsAt === event.ends_at &&
    occ.locationId === event.location_id &&
    [...(ctx.eventTeams.get(event.id) ?? [])].sort((a, b) => a - b).join(",") === occ.teamIds.join(",");
  await run(
    c.env.DB,
    `UPDATE events SET cancelled_at = NULL, cancelled_by = NULL, cancel_reason = NULL, is_detached = CASE WHEN ? = 1 THEN 0 ELSE is_detached END,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    reattach ? 1 : 0,
    event.id,
  );
  await audit(c.env.DB, actor, "event_uncancelled", { teamId: teams[0]?.id, eventId: event.id, detail: auditEvent(event) });
  const labelOf = () => (event.kind === "training" ? t`Training` : eventTitle(event, teams));
  await notifyPersons(
    c.env,
    await affectedPersons(c.env.DB, event, ctx),
    "events",
    () => {
      const label = labelOf();
      const when = `${shortDate(event.starts_at)}, ${shortTime(event.starts_at)}`;
      return { title: t`Going ahead: ${label}`, body: t`${label} on ${when} is going ahead after all.`, url: `/termine/${event.id}` };
    },
    { teamIds: teams.map((tm) => tm.id), exclude: [actor.accountId] },
  );
  await moduleEventChanged(c.env, changeOf("restored", event, teams, event.starts_at, actor));
  const actorName = actor.firstName;
  const label = labelOf();
  const date = shortDate(event.starts_at);
  c.executionCtx.waitUntil(
    postSystemMessage(
      c.env,
      teams.map((tm) => tm.id),
      event.kind === "training"
        ? t`${actorName} withdrew the cancellation: training on ${date} is going ahead after all.`
        : t`${actorName} withdrew the cancellation: ${label} on ${date} is going ahead after all.`,
    ),
  );
  return c.json({ ok: true });
});

/** Special events that ask for a response: the last day to answer */
const respondByField = z.string().refine(isDate, { error: () => t`Invalid date` }).nullable().optional();

const updateSchema = z.object({
  title: lineText().min(1).max(80).optional(),
  startsAt: z.string().refine(isLocalDateTime, { error: () => t`Invalid time` }).optional(),
  endsAt: z.string().refine(isLocalDateTime, { error: () => t`Invalid time` }).nullable().optional(),
  ...placeFields,
  notes: z.string().trim().max(1000).nullable().optional(),
  meetingPoint: z.string().trim().max(200).nullable().optional(),
  meetingTime: z.string().refine(isTime, { error: () => t`Invalid time` }).nullable().optional(),
  coachNotes: z.string().trim().max(1000).nullable().optional(),
  declineHours: z.number().int().min(0).max(168).nullable().optional(),
  /** Games created by hand only */
  opponent: lineText().min(1, { error: () => t`Please enter the opponent.` }).max(80).optional(),
  isHome: z.boolean().optional(),
  friendly: z.boolean().optional(),
  /** Special events only: how people respond (at most one of the three) */
  noAttendance: z.boolean().optional(),
  optionalAttendance: z.boolean().optional(),
  familyAttendance: z.boolean().optional(),
  respondBy: respondByField,
});

interface AttendanceModes {
  noAttendance: boolean;
  optionalAttendance: boolean;
  familyAttendance: boolean;
}

/**
 * How people respond to a special event, from the input and the stored state: at most one of "without attendance",
 * "response required" (optional_attendance) and "registration per family". Turning one on turns the others off; two at once: 400.
 */
function attendanceModes(input: Partial<AttendanceModes>, current: Pick<EventRow, "no_attendance" | "optional_attendance" | "family_attendance">): AttendanceModes {
  const on = [input.noAttendance, input.optionalAttendance, input.familyAttendance].filter((v) => v === true).length;
  if (on > 1) throw badRequest(t`Only one is possible: no answer needed, response required or registration per family.`, "attendance_conflict");
  const keep = (value: boolean | undefined, stored: number) => value ?? (on ? false : stored === 1);
  return {
    noAttendance: keep(input.noAttendance, current.no_attendance),
    optionalAttendance: keep(input.optionalAttendance, current.optional_attendance),
    familyAttendance: keep(input.familyAttendance, current.family_attendance),
  };
}

/**
 * The last day to answer of a special event that asks for a response (null: none). Left out (older apps) it stays as it
 * is and moves along with the event. A later answer still counts, so a day in the past may stay, but not be chosen.
 */
function respondByOf(input: string | null | undefined, modes: AttendanceModes, startsAt: string, current?: EventRow): string | null {
  if (!modes.optionalAttendance && !modes.familyAttendance) return null;
  const stored = current?.respond_by ?? null;
  if (input === undefined) return current && stored ? movedRespondBy(stored, current.starts_at, startsAt, todayLocal()) : null;
  if (input === null) return null;
  if (input > startsAt.slice(0, 10)) throw badRequest(t`The last day to respond must not be after the event.`, "respond_by_late");
  if (input !== stored && input < todayLocal()) throw badRequest(t`The last day to respond is in the past.`, "respond_by_past");
  return input;
}

/** New opponent or home/away of a game created by hand, or null without a change. The own side keeps its name. */
async function changedPairing(db: D1Database, event: EventRow, input: { opponent?: string; isHome?: boolean }): Promise<{ homeTeam: string; guestTeam: string; isHome: 0 | 1 } | null> {
  const wasHome = event.is_home !== 0;
  const isHome = input.isHome ?? wasHome;
  const before = wasHome ? event.guest_team : event.home_team;
  const opponent = input.opponent ?? before ?? t`Opponent`;
  if (isHome === wasHome && opponent === before) return null;
  const own = (wasHome ? event.home_team : event.guest_team) ?? (await loadClub(db)).name;
  return { homeTeam: isHome ? own : opponent, guestTeam: isHome ? opponent : own, isHome: isHome ? 1 : 0 };
}

function pairingStatements(db: D1Database, event: EventRow, pairing: { homeTeam: string; guestTeam: string; isHome: 0 | 1 }): D1PreparedStatement[] {
  const out = [stmt(db, "UPDATE events SET home_team = ?, guest_team = ?, is_home = ? WHERE id = ?", pairing.homeTeam, pairing.guestTeam, pairing.isHome, event.id)];
  // Home and away games need different helpers: as long as nobody signed up, duties made from the team's template come
  // anew (ensureEventDuties). Duties made only by hand stay.
  if ((pairing.isHome === 0) !== (event.is_home === 0)) {
    const untouched = "duties_generated > 0 AND NOT EXISTS (SELECT 1 FROM duties WHERE event_id = ?1)";
    out.push(
      stmt(db, `DELETE FROM event_duties WHERE event_id = ?1 AND EXISTS (SELECT 1 FROM events WHERE id = ?1 AND ${untouched})`, event.id),
      stmt(db, `UPDATE events SET duties_generated = 0 WHERE id = ?1 AND ${untouched}`, event.id),
    );
  }
  return out;
}

/**
 * Registration per family: the number of people of one's own family (0: not coming). Every family member with an
 * account may set it, children within what their parents allow; it counts once per family. No notification.
 */
eventRoutes.put("/events/:id/family", async (c) => {
  const actor = requireActor(c);
  const event = await visibleEventOr404(c.env.DB, actor, intParam(c, "id"));
  const { count } = parse(
    z.object({ count: z.number().int().min(0).max(30, { error: () => t`At most 30 people per family.` }) }),
    await readJson(c.req.raw),
  );
  if (event.kind !== "special" || event.family_attendance !== 1 || event.no_attendance === 1) {
    throw badRequest(t`This event has no registration per family.`, "not_family_attendance");
  }
  if (event.cancelled_at) throw conflict(t`The event is not taking place.`);
  if (localToInstant(event.starts_at) <= Date.now()) throw conflict(t`The event has already started.`);
  const ctx = await loadEventContext(c.env.DB, [event]);
  const unit = familyOf(ctx, event.id, actor);
  if (!unit) throw forbidden(t`Your family is not invited to this event.`, "not_invited");
  // A participant without a parent of theirs in the family: their parents' permissions apply (as for responses)
  const teamIds = ctx.eventTeams.get(event.id) ?? [];
  const asParent = actor.children.some((ch) => unit.members.some((m) => m.id === ch.id));
  if (!asParent && !mayActFor(actor, actor.personId, count > 0 ? "may_accept" : "may_decline", teamIds)) throw forbidden(PARENTS_HANDLE_IT(), "parents_handle_it");
  await c.env.DB.batch([
    stmt(c.env.DB, "DELETE FROM event_family_responses WHERE event_id = ? AND anchor_id IN (SELECT value FROM json_each(?))", event.id, list(unit.members.map((m) => m.id))),
    stmt(
      c.env.DB,
      "INSERT INTO event_family_responses (event_id, anchor_id, count, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)",
      event.id,
      unit.key,
      count,
      actor.personId,
      utcIso(),
    ),
  ]);
  return c.json(toDetail(event, await loadEventContext(c.env.DB, [event]), actor, Date.now()));
});

eventRoutes.patch("/events/:id", async (c) => {
  const actor = requireActor(c);
  const input = parse(updateSchema, await readJson(c.req.raw));
  const { event, ctx, teams } = await managedEvent(c.env.DB, actor, intParam(c, "id"));
  const startsAt = input.startsAt ?? event.starts_at;
  const manualGame = isManualGame(event);
  if (event.kind === "game" && !manualGame && [input.startsAt, input.endsAt, input.locationId, input.place, input.opponent, input.isHome].some((v) => v !== undefined)) {
    throw badRequest(t`Opponent, start of play and venue come from the game schedule and cannot be changed here.`, "schedule_game");
  }
  const shift = startsAt === event.starts_at ? 0 : minutesBetween(event.starts_at, startsAt);
  // The form of a game has no end: a moved game keeps its length
  const endsAt = input.endsAt !== undefined ? input.endsAt : manualGame && shift && event.ends_at ? addMinutesLocal(event.ends_at, shift) : event.ends_at;
  if (endsAt && endsAt <= startsAt) throw badRequest(t`The end must be after the start.`);
  if (input.title && event.kind !== "special") throw badRequest(t`Only special events have a title.`);
  const modeInput = { noAttendance: input.noAttendance, optionalAttendance: input.optionalAttendance, familyAttendance: input.familyAttendance };
  if (event.kind !== "special" && Object.values(modeInput).some((v) => v !== undefined)) {
    throw badRequest(t`Only special events can change how people respond.`, "not_special");
  }
  const modes = attendanceModes(modeInput, event);
  const respondBy = respondByOf(input.respondBy, modes, startsAt, event);
  if (!manualGame && input.friendly !== undefined) throw badRequest(t`Only games created by hand can be a friendly.`, "not_manual_game");
  if (!manualGame && (input.opponent !== undefined || input.isHome !== undefined)) throw badRequest(t`Only games have an opponent.`);
  const pairing = manualGame ? await changedPairing(c.env.DB, event, input) : null;
  if (event.kind === "training" && input.place) throw badRequest(t`A training takes place at one of the venues.`);
  const where = await eventPlace(c.env.DB, input, event);
  const placeChanged = where.locationId !== event.location_id || where.place !== event.place;
  const moved =
    startsAt !== event.starts_at || placeChanged || endsAt !== event.ends_at;
  if (moved && localToInstant(event.starts_at) <= Date.now()) throw conflict(t`Past events cannot be moved.`);
  // Not into the past either (the app's date picker prevents it; this is for direct calls)
  if (startsAt !== event.starts_at && startsAt <= nowLocal()) throw badRequest(t`The event must be in the future.`);

  // The time blocks of helper duties move along (games: ensureEventDuties below, as when the schedule moves them)
  // Tasks "after the event" stay at its end, also when only the end changes
  const dueAfter = event.ends_at ?? addMinutesLocal(event.starts_at, 120);
  const dueAfterNew = endsAt ?? addMinutesLocal(startsAt, 120);
  const blocks = event.kind !== "game" && (shift || dueAfter !== dueAfterNew) ? await all<{ id: number; starts_at: string; ends_at: string }>(c.env.DB, "SELECT id, starts_at, ends_at FROM event_duties WHERE event_id = ?", event.id) : [];
  const update = stmt(
    c.env.DB,
    `UPDATE events SET title = ?, starts_at = ?, ends_at = ?, location_id = ?, place = ?, notes = ?, meeting_point = ?, meeting_time = ?,
       coach_notes = ?, decline_hours = ?, is_detached = ?, no_attendance = ?, optional_attendance = ?, family_attendance = ?,
       respond_by = ?, friendly = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
    input.title ?? event.title,
    startsAt,
    endsAt,
    where.locationId,
    where.place,
    input.notes === undefined ? event.notes : input.notes,
    input.meetingPoint === undefined ? event.meeting_point : input.meetingPoint,
    input.meetingTime === undefined ? event.meeting_time : input.meetingTime,
    input.coachNotes === undefined ? event.coach_notes : input.coachNotes,
    input.declineHours === undefined ? event.decline_hours : input.declineHours,
    moved ? 1 : event.is_detached,
    modes.noAttendance ? 1 : 0,
    modes.optionalAttendance ? 1 : 0,
    modes.familyAttendance ? 1 : 0,
    respondBy,
    (input.friendly ?? event.friendly === 1) ? 1 : 0,
    event.id,
  );
  await c.env.DB.batch([
    // Only while the event still has the start read above: two moves at once shift the blocks once each
    ...blocks.map((b) =>
      stmt(
        c.env.DB,
        "UPDATE event_duties SET starts_at = ?, ends_at = ? WHERE id = ? AND (SELECT starts_at FROM events WHERE id = ?) = ?",
        ...(b.starts_at === b.ends_at && b.starts_at === dueAfter ? [dueAfterNew, dueAfterNew] : [addMinutesLocal(b.starts_at, shift), addMinutesLocal(b.ends_at, shift)]),
        b.id,
        event.id,
        event.starts_at,
      ),
    ),
    update,
    ...(pairing ? pairingStatements(c.env.DB, event, pairing) : []),
  ]);
  if (manualGame && (shift || pairing)) {
    await ensureEventDuties(c.env.DB, [event.id], todayLocal());
    notifyDutyHubs(c.env, teams.map((tm) => tm.id), (p) => c.executionCtx.waitUntil(p));
  }
  if (startsAt !== event.starts_at) {
    // The reminders before the new date come again (not after a small move)
    const after = afterMoveStatements(c.env.DB, (await loadEvent(c.env.DB, event.id))!, eventTeams(event, ctx));
    if (after.length) await c.env.DB.batch(after);
  } else if (respondBy !== event.respond_by) {
    // Another last day to answer: its reminders count anew
    const again = remindAgainStatements(c.env.DB, (await loadEvent(c.env.DB, event.id))!, eventTeams(event, ctx));
    if (again.length) await c.env.DB.batch(again);
  }

  // Not for a cancelled event: "is now on …" would sound as if it took place
  // Neither for a past one: a corrected opponent is no news then
  const renamed = pairing != null && localToInstant(event.starts_at) > Date.now();
  if (!event.cancelled_at && (moved || renamed || input.meetingPoint !== undefined || input.meetingTime !== undefined)) {
    const fresh = (await loadEvent(c.env.DB, event.id))!;
    const location = fresh.loc_name;
    const point = fresh.meeting_point;
    const meetAt = fresh.meeting_time;
    await notifyPersons(
      c.env,
      await affectedPersons(c.env.DB, event, ctx),
      "events",
      () => {
        const label = event.kind === "training" ? t`Training` : eventTitle(pairing ? fresh : event, teams);
        const oldLabel = eventTitle(event, teams);
        const oldDate = shortDate(event.starts_at);
        const date = shortDate(fresh.starts_at);
        const time = shortTime(fresh.starts_at);
        const body = moved
          ? location
            ? t`${label} on ${oldDate} is now on ${date} at ${time}, ${location}.`
            : t`${label} on ${oldDate} is now on ${date} at ${time}.`
          : renamed
            ? t`${oldLabel} on ${date} is now: ${label}.`
            : point
              ? meetAt
                ? t`New info on ${label} on ${date}: meeting point ${point} at ${meetAt}.`
                : t`New info on ${label} on ${date}: meeting point ${point}.`
              : meetAt
                ? t`New info on ${label} on ${date} at ${meetAt}.`
                : t`New info on ${label} on ${date}.`;
        return { title: moved || renamed ? t`Changed: ${label}` : t`Info: ${label}`, body, url: `/termine/${event.id}` };
      },
      { teamIds: teams.map((tm) => tm.id), exclude: [actor.accountId] },
    );
    // Others (fans) only care about the start and the venue, not the end or the meeting point
    if (!event.cancelled_at && (fresh.starts_at !== event.starts_at || placeChanged)) {
      await moduleEventChanged(c.env, changeOf("moved", event, teams, fresh.starts_at, actor));
    }
  }
  const fresh = (await loadEvent(c.env.DB, event.id))!;
  // Switched to registration per family: earlier responses no longer count (they stay stored), everyone invited learns
  // to register their family. Only for upcoming events that take place.
  if (modes.familyAttendance && event.family_attendance !== 1 && !event.cancelled_at && localToInstant(fresh.starts_at) > Date.now()) {
    await notifyPersons(
      c.env,
      (ctx.participants.get(event.id) ?? []).filter((p) => p.isActive).map((p) => p.person.id),
      "events",
      (who) => {
        const title = eventTitle(fresh, teams);
        const date = shortDate(fresh.starts_at);
        const time = shortTime(fresh.starts_at);
        const ask = pleaseRespond(who, true, fresh.respond_by);
        return {
          title: t`Registration per family: ${title}`,
          body: t`${date}, ${time}. Earlier acceptances no longer count. ${ask}`,
          url: `/termine/${event.id}`,
        };
      },
      { teamIds: teams.map((tm) => tm.id), exclude: [actor.accountId] },
    );
  }
  return c.json(toDetail(fresh, await loadEventContext(c.env.DB, [fresh]), actor, Date.now()));
});

const goals = z.number().int().min(0).max(999);
const resultSchema = z.object({ home: goals, guest: goals }).nullable();

/**
 * Coaches and admins enter the result of a game that has started, so the team knows before the game schedule does (or
 * without one, for games entered by hand); null takes it away again. A result from the game schedule is final: it
 * replaces this one with the next sync (importGames) and cannot be changed here.
 */
eventRoutes.put("/events/:id/result", async (c) => {
  const actor = requireActor(c);
  const { result } = parse(z.object({ result: resultSchema }), await readJson(c.req.raw));
  const { event } = await managedEvent(c.env.DB, actor, intParam(c, "id"));
  if (event.kind !== "game") throw badRequest(t`Only games have a result.`);
  if (event.cancelled_at) throw conflict(t`This game did not take place.`);
  if (localToInstant(event.starts_at) > Date.now()) throw conflict(t`The result can be entered once the game has started.`);
  const saved = await run(
    c.env.DB,
    `UPDATE events SET home_goals = ?, guest_goals = ?, result_manual = ?, updated_at = ?
      WHERE id = ? AND (home_goals IS NULL OR result_manual = 1)`,
    result?.home ?? null,
    result?.guest ?? null,
    result ? 1 : 0,
    utcIso(),
    event.id,
  );
  if (!saved.meta.changes) throw conflict(t`The official result is already there. It comes from the game schedule and cannot be changed here.`);
  return c.json({ ok: true });
});

const REMIND_LOCK_MS = 15 * 60_000;
const remindSchema = z.object({ personIds: z.array(z.number().int().positive()).max(60).optional() });

eventRoutes.post("/events/:id/remind", async (c) => {
  const actor = requireActor(c);
  const { personIds } = parse(remindSchema, await readJson(c.req.raw));
  const { event, ctx, teams } = await managedEvent(c.env.DB, actor, intParam(c, "id"));
  if (event.cancelled_at || localToInstant(event.starts_at) <= Date.now()) throw conflict(t`Reminders are no longer possible for this event.`);
  const open = (ctx.participants.get(event.id) ?? []).filter(waitsForResponse).map((p) => p.person.id);
  const targets = personIds ? open.filter((id) => personIds.includes(id)) : open;
  if (!targets.length) return c.json({ sent: 0, persons: 0 });
  // At most one reminder per person and event in a quarter of an hour, whatever selection it comes with: one lock per
  // event that holds who was reminded until when
  const key = `remind:${event.id}`;
  const now = Date.now();
  const recent = Object.fromEntries(Object.entries((await c.env.KV.get<Record<string, number>>(key, "json")) ?? {}).filter(([, until]) => until > now));
  const due = targets.filter((id) => !recent[id]);
  if (!due.length) throw conflict(t`A reminder was just sent. Please wait a few minutes.`, "rate_limited");
  for (const id of due) recent[id] = now + REMIND_LOCK_MS;
  await c.env.KV.put(key, JSON.stringify(recent), { expirationTtl: REMIND_LOCK_MS / 1000 });
  const sent = await notifyPersons(
    c.env,
    due,
    "reminders",
    (who) => {
      const label = event.kind === "training" ? t`Training` : eventTitle(event, teams);
      const when = `${shortDate(event.starts_at)}, ${shortTime(event.starts_at)}`;
      const question = areYouComing(who);
      const ask = asksForResponse(event) ? pleaseRespond(who, ctx.families.has(event.id), event.respond_by) : null;
      return {
        title: t`Please let us know`,
        body: ask ? t`${label} on ${when}. ${ask}` : t`${label} on ${when}: ${question}`,
        url: `/termine/${event.id}`,
        tag: `remind-${event.id}`,
      };
    },
    { teamIds: teams.map((tm) => tm.id) },
  );
  return c.json({ sent, persons: due.length });
});

// Special events -----------------------------------------------------------------

const specialSchema = z.object({
  title: lineText().min(1, { error: () => t`Please enter a title.` }).max(80),
  startsAt: z.string().refine(isLocalDateTime, { error: () => t`Invalid start` }),
  endsAt: z.string().refine(isLocalDateTime, { error: () => t`Invalid end` }).nullable().optional(),
  ...placeFields,
  notes: z.string().trim().max(1000).nullable().optional(),
  teamIds: z.array(z.number().int().positive()).max(30).default([]),
  clubWide: z.boolean().default(false),
  declineHours: z.number().int().min(0).max(168).nullable().optional(),
  /** How people respond (at most one): nobody, everyone with yes or no, or one number per family */
  noAttendance: z.boolean().default(false),
  optionalAttendance: z.boolean().default(false),
  familyAttendance: z.boolean().default(false),
  respondBy: respondByField,
  /** Helper duties as time blocks; newTypeName creates a special duty for this event only. */
  duties: z
    .array(
      z.object({
        dutyTypeId: z.number().int().positive().optional(),
        newTypeName: z.string().trim().min(1).max(40).optional(),
        /** Of the special duty: a shift on site or a task, note allowed, adults only */
        newMode: z.enum(["onsite", "task"]).default("onsite"),
        noteAllowed: z.boolean().default(false),
        adultsOnly: z.boolean().default(false),
        /** Which people help and whether they are assigned; without them as the duty type */
        who: z.object({ parents: z.boolean(), players: z.boolean(), coaches: z.boolean(), members: z.boolean() }).optional(),
        assignOnly: z.boolean().optional(),
        startsAt: z.string().refine(isLocalDateTime, { error: () => t`Invalid time` }),
        endsAt: z.string().refine(isLocalDateTime, { error: () => t`Invalid time` }),
        slots: z.number().int().min(1).max(20),
        /** "Helpers from": certain teams instead of "who helps" of the duty type */
        helperTeams: z.array(z.number().int().positive()).max(30).default([]),
      }),
    )
    .max(30)
    .default([]),
});

eventRoutes.post("/events", async (c) => {
  const actor = requireActor(c);
  const input = parse(specialSchema, await readJson(c.req.raw));
  if (input.clubWide) requireAdmin(actor);
  const teamIds = input.clubWide ? [] : [...new Set(input.teamIds)];
  if (!input.clubWide && !teamIds.length) throw badRequest(t`Please choose at least one team.`);
  if (teamIds.length > 1 && !actor.isAdmin && !teamIds.every((t) => actor.coachTeamIds.includes(t))) {
    throw forbidden(t`Events for several teams are created by admins or the coaches of all those teams.`);
  }
  if (!actor.isAdmin && !teamIds.every((t) => actor.coachTeamIds.includes(t))) throw forbidden(t`Only coaches of this team may do this.`);
  if (input.startsAt <= nowLocal()) throw badRequest(t`The event must be in the future.`);
  if (input.endsAt && input.endsAt <= input.startsAt) throw badRequest(t`The end must be after the start.`);
  const modes = attendanceModes(input, { no_attendance: 0, optional_attendance: 0, family_attendance: 0 });
  const respondBy = respondByOf(input.respondBy, modes, input.startsAt);
  const db = c.env.DB;
  const where = await eventPlace(db, input);
  if (teamIds.length && (await all<{ id: number }>(db, "SELECT id FROM teams WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(teamIds))).length !== teamIds.length) {
    throw badRequest(t`Unknown team.`, "unknown_team");
  }
  // Everything is checked before anything is written, and written in one batch: a rejected time block leaves no
  // event behind. Inside the batch the new event is the one with the highest id.
  const dutyStatements = input.duties.length && (teamIds.length || input.clubWide) ? await dutyBlockStatements(db, input.duties) : [];
  const [inserted] = await db.batch<{ id: number }>([
    stmt(
      db,
      `INSERT INTO events (kind, title, starts_at, ends_at, location_id, place, notes, club_wide, decline_hours, created_by,
                           no_attendance, optional_attendance, family_attendance, respond_by)
       VALUES ('special', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      input.title,
      input.startsAt,
      input.endsAt ?? null,
      where.locationId,
      where.place,
      input.notes ?? null,
      input.clubWide ? 1 : 0,
      input.declineHours ?? null,
      actor.personId,
      modes.noAttendance ? 1 : 0,
      modes.optionalAttendance ? 1 : 0,
      modes.familyAttendance ? 1 : 0,
      respondBy,
    ),
    ...teamIds.map((t) => stmt(db, "INSERT INTO event_teams (event_id, team_id) VALUES ((SELECT max(id) FROM events), ?)", t)),
    ...dutyStatements,
  ]);
  const row = inserted!.results[0];
  const event = (await loadEvent(c.env.DB, row!.id))!;
  const ctx = await loadEventContext(c.env.DB, [event]);
  const title = input.title;
  const location = event.loc_name;
  // Without attendance nobody takes part: the members of the teams are told, without a request
  const invited = modes.noAttendance
    ? [...(ctx.members.get(event.id)?.values() ?? [])].filter((m) => m.is_active === 1).map((m) => m.person_id)
    : (ctx.participants.get(event.id) ?? []).filter((p) => p.isActive).map((p) => p.person.id);
  await notifyPersons(
    c.env,
    invited,
    "events",
    (who) => {
      const when = `${shortDate(input.startsAt)}, ${shortTime(input.startsAt)}`;
      const form = pushForm(who);
      const names = whoNames(who);
      const ask = modes.noAttendance
        ? t`No need to accept or decline.`
        : modes.familyAttendance || modes.optionalAttendance
          ? pleaseRespond(who, modes.familyAttendance, respondBy)
          : select(form, {
              you: "Please let us know if you are coming.",
              one: `Please let us know if ${names} is coming.`,
              youAnd: `Please let us know if ${names} are coming.`,
              other: `Please let us know if ${names} are coming.`,
            });
      return {
        title: t`New event: ${title}`,
        body: location ? t`${when}, ${location}. ${ask}` : t`${when}. ${ask}`,
        url: `/termine/${event.id}`,
      };
    },
    { teamIds, exclude: [actor.accountId] },
  );
  // Staff do not respond, so their message carries no request
  await notifyPersons(
    c.env,
    await staffOf(c.env.DB, teamIds),
    "events",
    () => {
      const when = `${shortDate(input.startsAt)}, ${shortTime(input.startsAt)}`;
      return { title: t`New event: ${title}`, body: location ? `${when}, ${location}` : when, url: `/termine/${event.id}` };
    },
    { teamIds, exclude: [actor.accountId] },
  );
  return c.json(toDetail(event, ctx, actor, Date.now()), 201);
});

/**
 * Time blocks of a new special event, checked before anything is written; special duties with the same name are
 * created once. The statements run in the batch that creates the event, as the newest event.
 */
async function dutyBlockStatements(
  db: D1Database,
  blocks: {
    dutyTypeId?: number;
    newTypeName?: string;
    newMode?: "onsite" | "task";
    noteAllowed?: boolean;
    adultsOnly?: boolean;
    who?: Who;
    assignOnly?: boolean;
    startsAt: string;
    endsAt: string;
    slots: number;
    helperTeams?: number[];
  }[],
): Promise<D1PreparedStatement[]> {
  const types = await loadDutyTypes(db);
  // "Helpers from": only teams (no groups) that exist
  const teamIds = blocks.some((b) => b.helperTeams?.length) ? new Set((await all<{ id: number }>(db, "SELECT id FROM teams WHERE kind = 'team'")).map((r) => r.id)) : new Set<number>();
  const EVENT = "(SELECT max(id) FROM events)";
  const created = new Map<string, string>();
  const newTypes: D1PreparedStatement[] = [];
  const statements: D1PreparedStatement[] = [];
  for (const [i, b] of blocks.entries()) {
    if (b.endsAt < b.startsAt) throw badRequest(t`In one time block the end is before the start.`);
    let typeId: number | null = b.dutyTypeId ?? null;
    let typeName: string | null = null;
    if (typeId != null) {
      const type = types.get(typeId);
      if (!type || type.archived || type.whoQualified) throw badRequest(t`This duty does not exist.`);
    } else if (b.newTypeName) {
      // The same name twice is one duty, unless it is something else (a task and a shift)
      const key = JSON.stringify([b.newTypeName.toLowerCase(), b.newMode ?? "onsite", !!b.noteAllowed, !!b.adultsOnly]);
      typeName = created.get(key) ?? null;
      if (typeName == null) {
        typeName = b.newTypeName;
        newTypes.push(
          stmt(
            db,
            `INSERT INTO duty_types (name, mode, who_parents, who_players, who_coaches, who_members, note_allowed, adults_only, event_id, sort)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${EVENT}, 50)`,
            typeName,
            b.newMode ?? "onsite",
            (b.who?.parents ?? true) ? 1 : 0,
            b.who?.players ? 1 : 0,
            b.who?.coaches ? 1 : 0,
            b.who?.members ? 1 : 0,
            b.noteAllowed ? 1 : 0,
            b.adultsOnly ? 1 : 0,
          ),
        );
        created.set(key, typeName);
      }
    } else throw badRequest(t`Please choose a duty for each time block.`);
    const helperTeams = [...new Set(b.helperTeams ?? [])];
    if (helperTeams.some((id) => !teamIds.has(id))) throw badRequest(t`Unknown team under “Who helps”.`, "unknown_team");
    statements.push(
      stmt(
        db,
        `INSERT INTO event_duties (event_id, duty_type_id, starts_at, ends_at, slots, sort, helper_mode, helper_teams, who, assign_only)
         VALUES (${EVENT}, coalesce(?, (SELECT id FROM duty_types WHERE event_id = ${EVENT} AND name = ? AND mode = ? AND note_allowed = ? AND adults_only = ? LIMIT 1)),
                 ?, ?, ?, ?, ?, ?, ?, ?)`,
        typeId,
        typeName,
        b.newMode ?? "onsite",
        b.noteAllowed ? 1 : 0,
        b.adultsOnly ? 1 : 0,
        b.startsAt,
        b.endsAt,
        b.slots,
        i + 1,
        helperTeams.length ? "teams" : "default",
        helperTeams.length ? JSON.stringify(helperTeams) : null,
        storeWho(b.who && helperTeams.length ? { ...b.who, members: false } : b.who),
        b.assignOnly == null ? null : b.assignOnly ? 1 : 0,
      ),
    );
  }
  return [...newTypes, ...statements];
}

eventRoutes.delete("/events/:id", async (c) => {
  const actor = requireActor(c);
  const { event, teams } = await managedEvent(c.env.DB, actor, intParam(c, "id"));
  if (event.kind !== "special" && !isManualGame(event)) {
    throw badRequest(t`Only special events and games created by hand can be deleted. Please cancel trainings and games from a schedule instead.`);
  }
  await c.env.DB.batch([
    auditStmt(c.env.DB, actor, "event_deleted", { teamId: teams[0]?.id, eventId: event.id, detail: auditEvent(event) }),
    stmt(c.env.DB, "DELETE FROM events WHERE id = ?", event.id),
  ]);
  if (event.kind === "game") notifyDutyHubs(c.env, teams.map((tm) => tm.id), (p) => c.executionCtx.waitUntil(p));
  return c.json({ ok: true });
});

/**
 * Change the teams of a special event afterwards (docs/dev/decisions.md, "Special events: changing the teams"). Admins
 * only, so coaches cannot invite or drop teams they do not coach; meant for a forgotten team, so the newly invited get
 * no push. Whoever counted as attending through a removed team and is not invited through another one is told.
 * Stored responses stay but no longer count; duty entries stay.
 */
eventRoutes.put("/events/:id/teams", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const { teamIds: input } = parse(
    z.object({ teamIds: z.array(z.number().int().positive()).min(1, { error: () => t`Please choose at least one team.` }).max(30) }),
    await readJson(c.req.raw),
  );
  const db = c.env.DB;
  const { event, ctx, teams } = await managedEvent(db, actor, intParam(c, "id"));
  if (event.kind !== "special") throw badRequest(t`Only special events can change their teams.`, "not_special");
  if (event.club_wide === 1) throw badRequest(t`An event for the whole club already includes every team.`, "club_wide");
  if (event.cancelled_at) throw conflict(t`The event is cancelled.`);
  if (localToInstant(event.starts_at) <= Date.now()) throw conflict(t`The event has already started.`);
  const teamIds = [...new Set(input)];
  const known = await all<{ id: number; name: string }>(db, "SELECT id, name FROM teams WHERE id IN (SELECT value FROM json_each(?)) ORDER BY name", list(teamIds));
  if (known.length !== teamIds.length) throw badRequest(t`Unknown team.`, "unknown_team");
  const before = teams.map((tm) => tm.id);
  const added = teamIds.filter((id) => !before.includes(id));
  const removed = before.filter((id) => !teamIds.includes(id));
  if (!added.length && !removed.length) return c.json(toDetail(event, ctx, actor, Date.now()));

  await db.batch([
    ...removed.map((id) => stmt(db, "DELETE FROM event_teams WHERE event_id = ? AND team_id = ?", event.id, id)),
    ...added.map((id) => stmt(db, "INSERT OR IGNORE INTO event_teams (event_id, team_id) VALUES (?, ?)", event.id, id)),
    auditStmt(db, actor, "event_teams_changed", {
      teamId: teamIds[0],
      eventId: event.id,
      detail: { ...auditEvent(event), teams: known.map((tm) => tm.name).join(", ") },
    }),
  ]);
  const fresh = (await loadEvent(db, event.id))!;
  const freshCtx = await loadEventContext(db, [fresh]);

  if (removed.length) {
    const stillInvited = new Set((freshCtx.participants.get(event.id) ?? []).map((p) => p.person.id));
    for (const m of freshCtx.members.get(event.id)?.values() ?? []) stillInvited.add(m.person_id);
    const gone = (ctx.participants.get(event.id) ?? []).filter((p) => !stillInvited.has(p.person.id));
    // Who counted as attending: without a decline ("response required": with a yes), a registered family, and for
    // events without attendance every active member of the team (they were told about it)
    const family = event.family_attendance === 1;
    const counted = new Set(gone.filter((p) => !family && p.isActive && p.status === "yes").map((p) => p.person.id));
    const goneIds = new Set(gone.map((p) => p.person.id));
    for (const unit of ctx.families.get(event.id)?.units ?? []) {
      if (unit.count) for (const m of unit.members) if (goneIds.has(m.id)) counted.add(m.id);
    }
    if (event.no_attendance === 1) {
      for (const m of ctx.members.get(event.id)?.values() ?? []) if (m.is_active === 1 && removed.includes(m.team_id)) counted.add(m.person_id);
    }
    const dropped = [...counted].filter((id) => !stillInvited.has(id));
    if (dropped.length) {
      await notifyPersons(
        c.env,
        dropped,
        "events",
        () => {
          const label = eventTitle(event, teams);
          const date = shortDate(event.starts_at);
          return { title: t`No longer invited: ${label}`, body: t`${label} on ${date} no longer includes your team. A yes given for it no longer counts.`, url: "/" };
        },
        { teamIds: removed, exclude: [actor.accountId] },
      );
    }
    // Modules release what belonged to taking part (e.g. a lift)
    if (gone.length) await moduleParticipantsLeft(c.env, { event, ctx, teamIds: before, personIds: gone.map((p) => p.person.id), exclude: [actor.accountId] });
  }
  notifyDutyHubs(c.env, [...new Set([...before, ...teamIds])], (p) => c.executionCtx.waitUntil(p));
  return c.json(toDetail(fresh, freshCtx, actor, Date.now()));
});

// Standing absences (coaches only) ------------------------------------------

const standingSchema = z.object({
  active: z.boolean(),
  validFrom: z.string().refine(isDate).nullable().optional(),
  validTo: z.string().refine(isDate).nullable().optional(),
  reason: z.string().trim().max(200).nullable().optional(),
});

eventRoutes.put("/rules/:ruleId/standing-absences/:personId", async (c) => {
  const actor = requireActor(c);
  const ruleId = intParam(c, "ruleId");
  const personId = intParam(c, "personId");
  const input = parse(standingSchema, await readJson(c.req.raw));
  const ruleTeams = await all<{ team_id: number }>(
    c.env.DB,
    `SELECT rt.team_id FROM rule_teams rt WHERE rt.rule_id = ?
     UNION SELECT tp.team_id FROM training_rules tr JOIN training_plans tp ON tp.id = tr.plan_id WHERE tr.id = ?`,
    ruleId,
    ruleId,
  );
  if (!ruleTeams.length) throw notFound(t`This training time does not exist.`);
  if (!isCoachOfAny(actor, ruleTeams.map((r) => r.team_id))) throw forbidden(t`Only coaches set standing absences.`);
  const member = await first(
    c.env.DB,
    "SELECT 1 AS ok FROM team_memberships WHERE person_id = ? AND team_id IN (SELECT value FROM json_each(?)) AND role IN ('player', 'helper')",
    personId,
    list(ruleTeams.map((r) => r.team_id)),
  );
  if (!member) throw badRequest(t`This person does not belong to the teams of this training time.`);
  if (input.active) {
    await run(
      c.env.DB,
      `INSERT INTO standing_absences (person_id, rule_id, valid_from, valid_to, reason, created_by) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(person_id, rule_id) DO UPDATE SET valid_from = excluded.valid_from, valid_to = excluded.valid_to, reason = excluded.reason`,
      personId,
      ruleId,
      input.validFrom ?? null,
      input.validTo ?? null,
      input.reason ?? null,
      actor.personId,
    );
  } else {
    await run(c.env.DB, "DELETE FROM standing_absences WHERE person_id = ? AND rule_id = ?", personId, ruleId);
  }
  return c.json({ ok: true });
});

export { PARENTS_HANDLE_IT };
