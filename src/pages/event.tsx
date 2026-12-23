import { plural, select, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { type AttendanceMark, defaultMark, movedRespondBy, unexcusedAllowed, wasThere } from "../../shared/attendance";
import type { EventDetail, LeaderRole, LocationRef, MyParticipation, ParticipantDetail, RosterEntry } from "../../shared/types";
import { api, errorMessage } from "../api";
import { dutyLines, helperPath, neededText } from "../duties";
import { EventDutyManager } from "../duty-manage";
import { ElsewhereList } from "../elsewhere";
import { longDate, nowLocal, personName, stamp, time, timeRange, todayLocal, weekdayPlural } from "../format";
import { Icon, type IconName } from "../icons";
import { LeagueTableCard } from "../league-table";
import { ResultLine } from "../result";
import { ResultEntry } from "../result-entry";
import { GameLinks, isLiveWindow, isReportWindow } from "../live";
import { AttendanceBadge, byGuardianText, DeclineSheet, deadlineText, PersonResponseRow, quickReasons, ResponseButtons, respondedByText, sendResponse } from "../respond";
import { useActiveModules } from "../modules";
import { useMe, useSession } from "../session";
import { invalidate, useQuery, useSearch } from "../store";
import { Button, CoachMark, confirmDialog, ErrorBox, Field, Notice, Segmented, Sheet, Spinner, SquadPill, StatusPill, SwitchRow, TextField, toast, useDocumentTitle } from "../ui";
import { useVenue } from "../club";
import { LocationButton, LocationSheet } from "../location";
import { PlaceField, placeOf, type PlaceValue, samePlace } from "../place-field";
import { FriendlyRow } from "../friendly";
import { type AttendanceModes, AttendanceModeChoice, AttendanceModeNotice, FamilyCard, FamilyOverviewCard, OptionalYesCard, WaitingCard } from "../special-attendance";
import { EventTeamsField, useEventTeams } from "../event-teams";

const kindLabel = (kind: EventDetail["kind"]) => ({ training: t`Training`, game: t`Game`, special: t`Event` })[kind];

function weekdayOf(local: string): number {
  const [y, m, d] = local.slice(0, 10).split("-").map(Number) as [number, number, number];
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 ? 7 : wd;
}

/** Reason or other free text in quotation marks of the app's language. */
function quoted(text: string): string {
  return t`“${text}”`;
}

function permanentlyAbsent(weekdays: string): string {
  return t`Permanently absent: ${weekdays}`;
}

function lastResponse(when: string): string {
  return t`Last response: ${when}`;
}

export function EventPage({ id }: { id: string }) {
  const me = useMe();
  const { data: event, error, loading, reload } = useQuery<EventDetail>(`/events/${id}`, { refreshMs: 10_000 });
  const [declineFor, setDeclineFor] = useState<MyParticipation | null>(null);
  const [absenceOpen, setAbsenceOpen] = useState(false);
  const [placeOpen, setPlaceOpen] = useState(false);
  const modules = useActiveModules();
  useDocumentTitle(event ? `${kindLabel(event.kind)} ${longDate(event.startsAt)}` : t`Event`);

  if (loading) return <Spinner />;
  if (error || !event) {
    return (
      <main class="page">
        <header class="topbar">
          <a class="icon-btn" href="/" aria-label={t`Back`}>
            <Icon name="back" size={24} />
          </a>
          <h1>
            <Trans>Event</Trans>
          </h1>
        </header>
        <div class="content">
          <ErrorBox error={error} onRetry={reload} />
        </div>
      </main>
    );
  }

  const mine = event.mine.filter((m) => m.participant || m.helpRequest || event.kind === "game");
  const single = mine.length === 1 && mine[0]!.person.id === me.person.id ? mine[0]! : null;
  const cancelledBy = event.cancelled?.byName;
  const myReason = single?.reason;
  const deadline = deadlineText(event);
  const hours = event.deadlineHours;
  // Coaches and admins of the event: the responses come first, what they change sits in the menu at the top right
  const coach = event.canManage;
  const preparing = coach && event.kind === "game" && !event.isPast && !event.cancelled;
  // A game cancelled by its schedule comes back by itself with the next sync
  const canRestore = coach && !event.isPast && event.cancelled && (event.kind !== "game" || event.game?.manual || cancelledBy);

  const gameInfo = event.kind === "game" && event.game ? <GameInfo event={event} brief={preparing} onOpenPlace={() => setPlaceOpen(true)} onChanged={reload} /> : null;
  const standings = event.kind === "game" && event.standings ? <LeagueTableCard table={event.standings} /> : null;
  // Club events have no team, but can have helper duties too
  const helpers =
    event.kind === "special" && !event.isPast && !event.cancelled && (event.teams.length || event.clubWide) ? <SpecialHelpers event={event} onChanged={reload} /> : null;
  const notes = event.notes ? (
    <div class="card card-pad">
      <div class="small muted" style={{ fontWeight: 700 }}>
        <Trans>INFO</Trans>
      </div>
      <p style={{ whiteSpace: "pre-wrap" }}>{event.notes}</p>
    </div>
  ) : null;
  const family =
    event.familyAttendance && event.myFamily ? (
      <FamilyCard key={`${event.myFamily.count}-${event.myFamily.updatedAt}`} event={event} family={event.myFamily} onChanged={reload} />
    ) : null;
  const own =
    mine.length && !event.familyAttendance ? (
      <section class="card card-body" aria-label={t`Your response`}>
        <h2 class="section-title" style={{ margin: 0 }}>
          {single ? t`Your response` : t`Responses`}
        </h2>
        {single && !single.helpRequest ? (
          <>
            <div class="row-gap">
              <StatusPill status={single.status} late={single.isLate} nominated={single.nominated} game={event.kind === "game"} optional={single.optional && !event.optionalAttendance} />
              <SquadPill allPlayers={!!event.game?.allPlayers} published={!!event.game?.squadPublished} participant={single.participant} nominated={single.nominated} status={single.status} />
              <AttendanceBadge mark={single.attendance} />
              {single.respondedAt && respondedByText(single, me.person.id) ? (
                <span class="small muted">
                  {respondedByText(single, me.person.id)}, {stamp(single.respondedAt)}
                </span>
              ) : null}
            </div>
            {event.kind === "game" && !single.participant ? (
              <p class="muted">
                <Trans>You are not nominated for this game.</Trans>
              </p>
            ) : null}
            <ResponseButtons event={event} p={single} onDecline={setDeclineFor} />
            {single.status === "no" && myReason ? (
              <p class="small muted">
                <Trans>Your reason: “{myReason}”</Trans>
              </p>
            ) : null}
          </>
        ) : (
          mine.map((m) => <PersonResponseRow key={m.person.id} event={event} p={m} onDecline={setDeclineFor} />)
        )}
        {event.deadline && !event.isPast && !event.cancelled && mine.some((m) => m.participant && m.canDecline && !m.optional && (m.status === "yes" || m.status === "open")) ? (
          <p class="small muted">
            <Trans>Please decline in good time, by {deadline} ({hours} hrs before), so your coaches can plan better.</Trans>
          </p>
        ) : null}
      </section>
    ) : null;
  const leaders = <Leaders event={event} onAbsence={() => setAbsenceOpen(true)} onChanged={reload} />;
  const sectionsOf = (atTop: boolean) => modules.map((m) => {
    const Section = m.eventSection;
    const data = event.modules[m.manifest.id];
    return Section && data != null && (m.eventSectionFirst?.(data) ?? false) === atTop ? <Section key={m.manifest.id} event={event} data={data} reload={reload} /> : null;
  });

  return (
    <main class="page">
      <header class={`hero ${event.cancelled ? "cancelled" : ""}`} style={{ paddingTop: "calc(14px + var(--safe-top))" }}>
        <div class="hero-top">
          <button type="button" class="icon-btn" aria-label={t`Back`} onClick={() => (history.length > 1 ? history.back() : location.assign("/"))} style={{ marginLeft: "-12px" }}>
            <Icon name="back" size={24} stroke={2.2} />
          </button>
          <div class="row-gap hero-badges">
            {event.clubWide ? <span class="team-badge">
                <Trans>Club</Trans>
              </span> : event.teams.map((t) => <span class="team-badge">{t.name}</span>)}
            {event.isDetached && event.kind === "training" ? <span class="team-badge outline">
                <Trans>changed</Trans>
              </span> : null}
          </div>
          {coach ? <EventMenu event={event} onChanged={reload} onAbsence={() => setAbsenceOpen(true)} /> : null}
        </div>
        <div class="kicker">{event.kind === "special" ? event.title : preparing ? homeAway(event) : event.game?.friendly ? t`Friendly` : kindLabel(event.kind)}</div>
        <h1>{longDate(event.startsAt)}</h1>
        {event.kind === "game" ? <div class="hero-game" style={{ fontWeight: 700, fontSize: "18px" }}>{event.title}</div> : null}
        <div class="meta-line">
          <span>
            <Icon name="clock" size={18} />
            {timeRange(event.startsAt, event.endsAt)}
          </span>
          {event.location ? (
            <LocationButton place={event.location} onOpen={() => setPlaceOpen(true)}>
              <Icon name="pin" size={18} />
              {event.location.name}
            </LocationButton>
          ) : null}
        </div>
      </header>
      {event.location ? <LocationSheet place={event.location} open={placeOpen} onClose={() => setPlaceOpen(false)} /> : null}

      <div class="content">
        {event.cancelled ? (
          <div class="notice warn" role="status">
            <Icon name="alert" />
            <div>
              <strong>{cancelledBy ? t`Not taking place (cancelled by ${cancelledBy}).` : t`Not taking place.`}</strong>
              {event.cancelled.reason ? ` ${event.cancelled.reason}` : ""}
            </div>
          </div>
        ) : null}

        {canRestore ? <RestoreButton event={event} onChanged={reload} /> : null}
        <AttendanceModeNotice event={event} />
        {sectionsOf(true)}
        {coach ? (
          <>
            {preparing ? <GamePreparation event={event} onChanged={reload} /> : gameInfo}
            <CoachView event={event} onChanged={reload} />
            {family}
            {own}
            {helpers}
            {notes}
            {preparing ? gameInfo : null}
            {standings}
            {leaders}
            {sectionsOf(false)}
            <CoachDetails event={event} onChanged={reload} />
          </>
        ) : (
          <>
            {gameInfo}
            {standings}
            {helpers}
            {notes}
            {family}
            {own}
            {leaders}
            {sectionsOf(false)}
            {event.counts && !event.participants ? <TeamCounts counts={event.counts} /> : null}
            {event.families ? <FamilyOverviewCard families={event.families} respondBy={event.respondBy} /> : null}
            {event.optionalYes ? <OptionalYesCard event={event} /> : null}
          </>
        )}
        {event.roster ? <RosterList roster={event.roster} /> : null}
      </div>
      {declineFor ? <DeclineSheet event={event} person={declineFor} onClose={() => setDeclineFor(null)} /> : null}
      {absenceOpen ? <AbsenceSheet event={event} onClose={() => setAbsenceOpen(false)} onDone={reload} /> : null}
    </main>
  );
}

/** Numbers of the team for players and parents, without names. */
function TeamCounts({ counts }: { counts: NonNullable<EventDetail["counts"]> }) {
  return (
    <section class="stats" aria-label={t`Team responses`}>
      {/* Past: who was really there (with recorded attendance) */}
      <div class="stat" style={{ background: "var(--card)" }}>
        <div class="n">{counts.present ?? counts.yes}</div>
        <div class="l">{counts.present != null ? <Trans>Were there</Trans> : <Trans>Taking part</Trans>}</div>
      </div>
      <div class="stat" style={{ background: "var(--card)" }}>
        <div class="n">{counts.no + counts.standing}</div>
        <div class="l">
          <Trans>Declines</Trans>
        </div>
      </div>
      <div class="stat" style={{ background: "var(--card)" }}>
        <div class="n">{counts.inactive}</div>
        <div class="l">
          <Trans>Inactive</Trans>
        </div>
      </div>
    </section>
  );
}

function homeAway(event: EventDetail): string {
  const isHome = event.game?.isHome;
  const where = isHome ? t`Home game` : isHome === false ? t`Away game` : t`Game`;
  return event.game?.friendly ? `${t`Friendly`} · ${where}` : where;
}

/** brief: for coaches before the game, without what the header and GamePreparation say already. */
function GameInfo({ event, brief, onOpenPlace, onChanged }: { event: EventDetail; brief: boolean; onOpenPlace: () => void; onChanged: () => void }) {
  const me = useMe();
  const g = event.game!;
  const helperPlan = event.teams.some((t) => me.helperTeams.some((h) => h.id === t.id));
  const tableSource = g.table?.name ?? "";
  const gameNo = g.gameNo;
  const text = event.myDuties.length ? dutyLines(event.myDuties).join(" · ") : event.helpersNeeded ? neededText(event.helpersNeeded) : null;
  const point = g.meetingPoint ?? t`to follow`;
  const meetTime = g.meetingTime;
  const count = g.nominatedCount;
  if (brief && !gameNo && !event.location?.address && !g.table && !g.coachNotes) return null;
  return (
    <section class="card card-pad stack-sm" aria-label={t`Game info`}>
      <div class="row-gap" style={{ justifyContent: "space-between" }}>
        {brief ? null : <span class="badge outline">{homeAway(event)}</span>}
        {gameNo ? (
          <span class="small muted">
            <Trans>Game no. {gameNo}</Trans>
          </span>
        ) : null}
      </div>
      {brief ? null : (
        <div style={{ fontWeight: 700, fontSize: "17px" }}>
          {g.homeTeam} – {g.guestTeam}
        </div>
      )}
      {g.homeGoals != null && g.guestGoals != null && !event.cancelled ? (
        <ResultLine home={g.homeGoals} guest={g.guestGoals} isHome={g.isHome} showWord={!!g.outcomeWord} size="page" />
      ) : null}
      <ResultEntry event={event} onChanged={onChanged} />
      {isLiveWindow(event) ? <GameLinks event={event} phase="live" /> : isReportWindow(event) ? <GameLinks event={event} phase="after" /> : null}
      {event.location?.address ? (
        <p class="small muted row-gap" style={{ gap: "6px", alignItems: "center" }}>
          <LocationButton place={event.location} onOpen={onOpenPlace}>
            {event.location.address}
          </LocationButton>
        </p>
      ) : null}
      {helperPlan && !event.isPast && !brief ? (
        <a class="ext-link" href={helperPath(event, me)}>
          <Icon name="helping" size={16} />
          {text ? t`Helper plan · ${text}` : t`Helper plan: duties for this game`}
        </a>
      ) : null}
      {g.table ? (
        <a class="ext-link" href={g.table.url} target="_blank" rel="noopener noreferrer">
          <Icon name="link" size={16} />
          <Trans>Table on {tableSource}</Trans>
        </a>
      ) : null}
      {!brief && (g.meetingPoint || g.meetingTime) ? (
        <p>
          {meetTime ? (
            <Trans>
              <strong>Meeting point:</strong> {point}, {meetTime}
            </Trans>
          ) : (
            <Trans>
              <strong>Meeting point:</strong> {point}
            </Trans>
          )}
        </p>
      ) : null}
      {g.coachNotes ? <p style={{ whiteSpace: "pre-wrap" }}>{g.coachNotes}</p> : null}
      {brief ? null : g.squadPublished ? (
        <p class="small muted">
          <Trans>Squad: {count} nominated</Trans>
        </p>
      ) : (
        <p class="small muted">
          <Trans>The squad has not been published yet.</Trans>
        </p>
      )}
    </section>
  );
}

// Coaches ------------------------------------------------------------------------

type EventAction = "edit" | "move" | "cancel" | "delete";

/** What can be done with the event now; the server checks the same (worker/routes/events.ts). */
function eventActions(event: EventDetail): EventAction[] {
  if (!event.canManage || event.isPast) return [];
  // Trainings follow their plan, games from a schedule their source: neither is deleted here
  const byHand = event.kind === "special" || !!event.game?.manual;
  const actions: EventAction[] = [];
  if (!event.cancelled) {
    if (byHand) actions.push("edit");
    if (event.kind === "training") actions.push("move");
    actions.push("cancel");
  }
  if (byHand) actions.push("delete");
  return actions;
}

/** The menu at the top right: change, cancel or delete the event. The same for trainings, games and special events. */
function EventMenu({ event, onChanged, onAbsence }: { event: EventDetail; onChanged: () => void; onAbsence: () => void }) {
  const [open, setOpen] = useState<"menu" | EventAction | null>(null);
  const actions = eventActions(event);
  const game = event.kind === "game";
  const training = event.kind === "training";
  const title = training ? t`Change training` : game ? t`Change game` : t`Change event`;
  const close = () => setOpen(null);
  const refresh = () => {
    invalidate("/events");
    onChanged();
  };
  const remove = async () => {
    close();
    const ok = await confirmDialog(
      game
        ? {
            title: t`Delete game?`,
            message: (
              <>
                <Trans>The game is deleted with everything entered for it (helper duties, responses, squad). This cannot be undone.</Trans>{" "}
                <Trans>Nobody is told. If the team already knows about the game, cancel it instead.</Trans>
              </>
            ),
            confirmLabel: t`Delete`,
            danger: true,
          }
        : { title: t`Delete event?`, message: t`The event and all responses will be deleted.`, confirmLabel: t`Delete`, danger: true },
    );
    if (!ok) return;
    try {
      await api.del(`/events/${event.id}`);
    } catch (err) {
      toast(errorMessage(err), "error");
      return;
    }
    invalidate("/events", "/duties", "/coach-hints");
    toast(game ? t`Game deleted.` : t`Event deleted.`);
    if (history.length > 1) history.back();
    else location.assign("/");
  };
  const rows: Record<EventAction, { icon: IconName; label: string; sub: string; danger?: boolean }> = {
    edit: { icon: "edit", label: t`Edit`, sub: game ? t`Opponent, day, time, venue` : t`Title, day, time, venue, responses` },
    move: { icon: "calendar", label: t`Move`, sub: t`Day, time or venue, only this training` },
    cancel: { icon: "x", label: training ? t`Cancel training` : game ? t`Cancel game` : t`Cancel event`, sub: t`Everyone involved is told`, danger: true },
    delete: { icon: "trash", label: game ? t`Delete game` : t`Delete event`, sub: t`With all entries, nobody is told`, danger: true },
  };
  if (!actions.length) return null;
  return (
    <>
      <button type="button" class="icon-btn hero-menu" aria-label={title} aria-haspopup="dialog" onClick={() => setOpen("menu")}>
        <Icon name="more" size={26} />
      </button>
      {open === "menu" ? (
        <Sheet open onClose={close} title={title}>
          <ul class="list menu-list">
            {actions.map((a) => {
              const row = rows[a];
              return (
                <li key={a}>
                  <button type="button" class={`list-row ${row.danger ? "danger" : ""}`} onClick={() => (a === "delete" ? void remove() : setOpen(a))}>
                    <Icon name={row.icon} size={22} />
                    <span class="main">
                      <span class="title">{row.label}</span>
                      <span class="sub">{row.sub}</span>
                    </span>
                    <Icon name="chevron" size={18} />
                  </button>
                </li>
              );
            })}
          </ul>
        </Sheet>
      ) : null}
      {open === "move" ? <MoveSheet event={event} onClose={close} onDone={refresh} /> : null}
      {open === "edit" ? game ? <GameEditSheet event={event} onClose={close} onDone={refresh} /> : <EditSheet event={event} onClose={close} onDone={refresh} /> : null}
      {open === "cancel" ? (
        <CancelSheet
          event={event}
          onClose={close}
          onDone={refresh}
          onAbsence={() => {
            close();
            onAbsence();
          }}
        />
      ) : null}
    </>
  );
}

function RestoreButton({ event, onChanged }: { event: EventDetail; onChanged: () => void }) {
  return (
    <Button
      variant="coach"
      onClick={async () => {
        await api.post(`/events/${event.id}/uncancel`);
        toast(t`The event is back on.`);
        invalidate("/events");
        onChanged();
      }}
    >
      <Trans>Undo cancellation</Trans>
    </Button>
  );
}

/**
 * Before a game: what coaches still have to do, each line leading there. Done lines stay as the way to change
 * something. Only from what the page has loaded: coaches without children in the team get no number of free places.
 */
function GamePreparation({ event, onChanged }: { event: EventDetail; onChanged: () => void }) {
  const me = useMe();
  const g = event.game!;
  // From the coach hint on the home screen (src/coach-hints.tsx): the meeting point sheet opens right away
  const [infoOpen, setInfoOpen] = useState(() => new URLSearchParams(location.search).has("treffpunkt"));
  const helperPlan = event.teams.some((team) => me.helperTeams.some((h) => h.id === team.id));
  const nominated = g.nominatedCount;
  const free = event.helpersNeeded;
  // The time is what matters, the place is usually the same (docs/dev/design.md, Meeting point before the game)
  const meeting = [g.meetingPoint, g.meetingTime].filter(Boolean).join(", ");
  const openBadge = (
    <span class="badge warn">
      <Trans context="to do">Open</Trans>
    </span>
  );
  const title = !g.squadPublished || !g.meetingTime || (helperPlan && free > 0) ? t`Still to do` : t`Preparation`;
  return (
    <section class="card card-body" aria-label={title}>
      <h2 class="section-title coach-head" style={{ margin: 0 }}>
        <CoachMark />
        {title}
      </h2>
      <ul class="list flush-list">
        <li>
          <a class="list-row" href={`/spiele/${event.id}/kader`}>
            <Icon name="users" size={22} />
            <span class="main">
              <span class="title">
                <Trans>Nominate squad</Trans>
              </span>
              <span class="sub">
                {!nominated ? t`Nobody nominated yet` : g.squadPublished ? plural(nominated, { one: "# nominated", other: "# nominated" }) : t`Not published yet`}
              </span>
            </span>
            {g.squadPublished ? null : openBadge}
            <Icon name="chevron" size={18} />
          </a>
        </li>
        <li>
          <button type="button" class="list-row" onClick={() => setInfoOpen(true)}>
            <Icon name="pin" size={22} />
            <span class="main">
              <span class="title">
                <Trans>Meeting point & info</Trans>
              </span>
              <span class="sub">{g.meetingTime ? meeting : g.meetingPoint ? t`The time is missing` : t`Place and time are missing`}</span>
            </span>
            {g.meetingTime ? null : openBadge}
            <Icon name="chevron" size={18} />
          </button>
        </li>
        {helperPlan ? (
          <li>
            <a class="list-row" href={helperPath(event, me)}>
              <Icon name="helping" size={22} />
              <span class="main">
                <span class="title">
                  <Trans>Helper plan</Trans>
                </span>
                <span class="sub">
                  {free ? plural(free, { one: "# spot free", other: "# spots free" }) : event.myDuties.length ? dutyLines(event.myDuties).join(" · ") : t`Duties for this game`}
                </span>
              </span>
              {free ? openBadge : null}
              <Icon name="chevron" size={18} />
            </a>
          </li>
        ) : null}
      </ul>
      {infoOpen ? (
        <GameInfoSheet
          event={event}
          onClose={() => setInfoOpen(false)}
          onDone={() => {
            invalidate("/events");
            onChanged();
          }}
        />
      ) : null}
    </section>
  );
}

function Tile({ n, label, kind }: { n: number; label: string; kind?: "yellow" | "dark" }) {
  return (
    <div class={`stat-tile ${kind ?? ""}`}>
      <div class="n">{n}</div>
      <div class="l">{label}</div>
    </div>
  );
}

/** Who comes and who does not: two numbers, then the missing with their reason, then everyone who is in. */
function CoachView({ event, onChanged }: { event: EventDetail; onChanged: () => void }) {
  const parts = event.participants ?? [];
  const [person, setPerson] = useState<ParticipantDetail | null>(null);
  const yes = parts.filter((p) => p.status === "yes" && !p.unexcused);
  const nominatedYes = yes.filter((p) => p.nominated).length;
  // Declined, away or inactive: for the event they all mean the same, the reason stands with the name
  const missing = [
    ...parts.filter((p) => p.unexcused),
    ...parts.filter((p) => !p.unexcused && p.status === "no" && !p.optional),
    ...parts.filter((p) => !p.unexcused && p.status === "standing"),
    ...parts.filter((p) => !p.unexcused && p.status === "inactive"),
  ];
  const coming = yes.length;
  const absent = missing.length;
  const open = parts.filter((p) => p.status === "open" && !p.unexcused && !p.optional);
  // Special event with "response required": who said no and who has not answered (neither counts as missing)
  const asked = event.optionalAttendance;
  const declined = parts.filter((p) => p.status === "no");
  const waiting = parts.filter((p) => p.status === "open");
  // Optional training: who could join but has not accepted (not missing, no reminder)
  const optionalOut = parts.filter((p) => p.optional && (p.status === "open" || p.status === "no"));
  const grouped = event.teams.length > 1;
  const canRemind = !event.isPast && !event.cancelled;
  // After the start: attendance instead of responses
  const recording = event.isPast && !event.cancelled && parts.length > 0;
  const deadline = deadlineText(event);
  const hours = event.deadlineHours;

  const refresh = () => {
    invalidate("/events");
    onChanged();
  };

  const remind = async (personIds?: number[]) => {
    const res = await api.post<{ sent: number; persons: number }>(`/events/${event.id}/remind`, personIds ? { personIds } : {});
    const persons = res.persons;
    toast(
      res.sent
        ? plural(persons, { one: "Reminder sent to # person.", other: "Reminder sent to # people." })
        : t`Reminded. Without push notifications switched on, nothing arrives.`,
    );
  };

  const teamName = (teamId: number) => event.teams.find((t) => t.id === teamId)?.name ?? "";
  const nameFor = (p: ParticipantDetail) =>
    `${p.name}${grouped ? ` (${(p.teamIds.length ? p.teamIds : [p.teamId]).map(teamName).join(" · ")})` : ""}${p.isHelper ? ` · ${t`Stand-in`}` : ""}`;

  const sheet = person ? <ParticipantSheet event={event} p={person} onClose={() => setPerson(null)} onDone={refresh} /> : null;
  const families = event.familyAttendance && event.families ? <FamilyOverviewCard families={event.families} respondBy={event.respondBy} onRemind={canRemind ? () => remind() : undefined} /> : null;
  if (recording) {
    return (
      <>
        {families}
        <AttendanceList event={event} onChanged={refresh} onPerson={setPerson} />
        {sheet}
      </>
    );
  }
  if (event.noAttendance || event.familyAttendance) return families;
  if (!parts.length) {
    // Before a game GamePreparation says so already
    return event.kind === "game" && canRemind ? null : <Notice>{event.kind === "game" ? t`Nobody nominated yet.` : t`There are no participants for this event.`}</Notice>;
  }
  return (
    <>
      <div class={`stat-tiles ${open.length || asked ? "three" : "two"}`} role="group" aria-label={t`Overview`}>
        <Tile kind="yellow" n={yes.length} label={plural(coming, { one: "is in", other: "are in" })} />
        {asked ? (
          <Tile n={declined.length} label={t`not coming`} />
        ) : (
          <Tile n={missing.length} label={plural(absent, { one: "is missing", other: "are missing" })} />
        )}
        {open.length || asked ? <Tile kind="dark" n={asked ? waiting.length : open.length} label={t`open`} /> : null}
      </div>

      {asked && waiting.length && canRemind ? <WaitingCard names={waiting.map(nameFor)} respondBy={event.respondBy} onRemind={() => remind()} onSelect={(i) => setPerson(waiting[i]!)} /> : null}

      {missing.length && !asked ? (
        <section class="card card-body" aria-label={t({ message: "Missing", context: "responses" })}>
          <h2 class="section-title" style={{ margin: 0 }}>
            <Trans context="responses">Missing</Trans> · {missing.length}
          </h2>
          <ul class="list flush-list">
            {missing.map((p) => (
              <li key={p.person.id}>
                <button type="button" class="list-row" onClick={() => setPerson(p)}>
                  <span class="main">
                    <span class="title">{nameFor(p)}</span>
                    <span class="sub">{whyMissing(event, p)}</span>
                  </span>
                  <MissingBadge p={p} />
                  <Icon name="chevron" size={18} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {open.length ? (
        <section class="card dark card-body" aria-label={t`No response`}>
          <div class="row-gap" style={{ justifyContent: "space-between" }}>
            <h2 class="section-title" style={{ margin: 0, color: "var(--yellow)" }}>
              <Trans>No response</Trans> · {open.length}
            </h2>
            {canRemind && open.length > 1 ? (
              <Button variant="coach" size="sm" onClick={() => remind()}>
                <Trans>Remind all</Trans>
              </Button>
            ) : null}
          </div>
          {open.map((p) => (
            <div class="row-gap" style={{ justifyContent: "space-between" }}>
              <button type="button" style={{ border: 0, background: "none", color: "#fff", fontWeight: 700, fontSize: "17px", padding: "6px 0", textAlign: "left" }} onClick={() => setPerson(p)}>
                {nameFor(p)}
              </button>
              {canRemind ? (
                <Button variant="coach" size="sm" onClick={() => remind([p.person.id])}>
                  <Trans>Remind</Trans>
                </Button>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}

      <section class="card card-body" aria-label={t({ message: "Taking part", context: "responses" })}>
        <h2 class="section-title" style={{ margin: 0 }}>
          <Trans context="responses">Taking part</Trans> · {yes.length}
          {event.game?.allPlayers ? ` · ${t`${nominatedYes} nominated`}` : ""}
        </h2>
        {yes.length ? (
          <div class="chips">
            {yes.map((p) => {
              // Whole team at games: nominated players stand out, the others take part but do not play
              const marked = !!event.game?.allPlayers && p.nominated;
              const name = nameFor(p);
              return (
                <button type="button" class={`chip ${marked ? "selected" : ""}`} aria-label={marked ? t`${name}, nominated` : name} onClick={() => setPerson(p)}>
                  {name}
                </button>
              );
            })}
          </div>
        ) : (
          <p class="small muted">{asked ? t`Nobody has said yes yet.` : t`Nobody at the moment.`}</p>
        )}
        {event.game?.allPlayers ? (
          <p class="small muted">
            <Trans>Dark: nominated. The others take part but do not play.</Trans>
          </p>
        ) : null}
        {asked || event.isPast ? null : (
          <p class="small muted">
            <Trans>Decline deadline: {hours} hours before the start ({deadline}).</Trans>
            {event.ruleId == null && event.kind === "training" ? ` ${t`One-off event.`}` : ""}
          </p>
        )}
      </section>

      {asked && declined.length ? (
        <section class="card card-body" aria-label={t`Declined`}>
          <h2 class="section-title" style={{ margin: 0 }}>
            <Trans>Declined</Trans> · {declined.length}
          </h2>
          <div class="chips">
            {declined.map((p) => (
              <button type="button" class="chip" onClick={() => setPerson(p)}>
                {nameFor(p)}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {optionalOut.length && !asked ? (
        <section class="card card-body" aria-label={t`Optional, not said yes`}>
          <h2 class="section-title" style={{ margin: 0 }}>
            <Trans>Optional, not said yes</Trans> · {optionalOut.length}
          </h2>
          <p class="small muted">
            <Trans>They may join this training if they want to. Nobody counts as missing.</Trans>
          </p>
          <div class="chips">
            {optionalOut.map((p) => (
              <button type="button" class="chip" onClick={() => setPerson(p)}>
                {nameFor(p)}
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {sheet}
    </>
  );
}

/** Second line of a missing person: the reason, when and by whom, or why nobody expects them. */
function whyMissing(event: EventDetail, p: ParticipantDetail): string {
  if (p.status === "standing") return permanentlyAbsent(weekdayPlural(weekdayOf(event.startsAt)));
  if (p.status === "inactive") return t`Counts as absent from everything until active again`;
  const by = p.respondedBy === "guardian" ? byGuardianText(p.respondedByName) : p.respondedBy === "self" ? "" : (p.respondedByName ?? "");
  return [p.reason ? quoted(p.reason) : "", p.respondedAt ? stamp(p.respondedAt) : "", p.respondedAt ? by : ""].filter(Boolean).join(" · ");
}

function MissingBadge({ p }: { p: ParticipantDetail }) {
  if (p.unexcused) return <span class="badge warn">{t`Unexcused`}</span>;
  if (p.status === "standing")
    return (
      <span class="badge muted">
        <Trans>Absent</Trans>
      </span>
    );
  if (p.status === "inactive")
    return (
      <span class="badge muted">
        <Trans>Inactive</Trans>
      </span>
    );
  return p.isLate ? (
    <span class="badge warn">
      <Trans>Short notice</Trans>
    </span>
  ) : (
    <span class="badge outline">
      <Trans>Declined</Trans>
    </span>
  );
}

/** Further down for coaches: which teams must come, and who plays elsewhere the same day. */
function CoachDetails({ event, onChanged }: { event: EventDetail; onChanged: () => void }) {
  return (
    <>
      {event.kind === "training" && event.teams.length > 1 && !event.isPast && !event.cancelled ? (
        <JoiningTeams
          event={event}
          onChanged={() => {
            invalidate("/events");
            onChanged();
          }}
        />
      ) : null}
      {event.elsewhere?.length ? (
        <section class="card card-body stack-sm" aria-label={t`Elsewhere the same day`}>
          <h2 class="section-title" style={{ margin: 0 }}>
            <Trans>Elsewhere the same day</Trans>
          </h2>
          <ElsewhereList entries={event.elsewhere} showPerson showDate={false} overlapWith={{ startsAt: event.startsAt, endsAt: event.endsAt }} />
          <p class="small muted">
            <Trans>Events of other teams and groups where your players take part. Reasons are only seen by those in charge there.</Trans>
          </p>
        </section>
      ) : null}
    </>
  );
}

const markLabel = (mark: AttendanceMark, optional: boolean) =>
  mark === "present"
    ? t`Present`
    : mark === "delayed"
      ? t({ message: "Late", context: "attendance" })
      : mark === "excused"
        ? optional
          ? t`Not there`
          : t`Excused`
        : t`Unexcused`;

function MarkBadge({ mark, optional }: { mark: AttendanceMark | null; optional: boolean }) {
  if (!mark) return <span class="badge outline">{t({ message: "Open", context: "attendance" })}</span>;
  return <span class={`badge ${mark === "unexcused" ? "warn" : mark === "delayed" ? "late" : "muted"}`}>{markLabel(mark, optional)}</span>;
}

/** What counts for a person: the coach's entry, otherwise the response. */
const effectiveMark = (p: ParticipantDetail) => p.attendance ?? defaultMark(p.status, p.optional);

/**
 * After the start: who was there. Without an entry the response counts (accepted: present, declined, away or
 * inactive: excused); who did not respond is listed first. The rows only show the state, a tap opens the choices:
 * buttons in every row were hit by accident while scrolling.
 */
function AttendanceList({ event, onChanged, onPerson }: { event: EventDetail; onChanged: () => void; onPerson: (p: ParticipantDetail) => void }) {
  const [editing, setEditing] = useState<ParticipantDetail | null>(null);
  const parts = event.participants ?? [];
  const grouped = event.teams.length > 1;
  // Optional participants appear once they accepted or were recorded as there
  const listed = parts.filter((p) => !p.optional || p.status === "yes" || wasThere(p.attendance));
  const open = listed.filter((p) => effectiveMark(p) === null);
  const done = listed.filter((p) => effectiveMark(p) !== null);
  const count = (...marks: AttendanceMark[]) => listed.filter((p) => marks.some((m) => m === effectiveMark(p))).length;
  const late = count("delayed");
  const until = event.attendanceUntil ? longDate(event.attendanceUntil) : null;
  const teamName = (teamId: number) => event.teams.find((t) => t.id === teamId)?.name ?? "";

  const rows = (list: ParticipantDetail[]) => (
    <ul class="list">
      {list.map((p) => {
        const more = [grouped ? (p.teamIds.length ? p.teamIds : [p.teamId]).map(teamName).join(" · ") : "", p.isHelper ? t`Stand-in` : ""].filter(Boolean).join(" · ");
        return (
          <li key={p.person.id}>
            <button type="button" class="list-row" onClick={() => (event.attendanceEditable ? setEditing(p) : onPerson(p))}>
              <span class="main">
                <span class="title">{p.name}</span>
                {more ? <span class="sub">{more}</span> : null}
              </span>
              <MarkBadge mark={effectiveMark(p)} optional={p.optional} />
              <Icon name="chevron" size={18} />
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      <div class="stat-tiles" role="group" aria-label={t`Attendance`}>
        <div class="stat-tile yellow">
          <div class="n">{count("present", "delayed")}</div>
          <div class="l">
            <Trans>present</Trans>
            {late ? <div>{t`${late} of them late`}</div> : null}
          </div>
        </div>
        <div class="stat-tile">
          <div class="n">{count("excused")}</div>
          <div class="l">
            <Trans>excused</Trans>
          </div>
        </div>
        <div class="stat-tile">
          <div class="n">{count("unexcused")}</div>
          <div class="l">
            <Trans>unexcused</Trans>
          </div>
        </div>
        <div class="stat-tile dark">
          <div class="n">{open.length}</div>
          <div class="l">
            <Trans>open</Trans>
          </div>
        </div>
      </div>
      <p class="small muted">
        {event.attendanceEditable
          ? until
            ? t`Tap a name to record who was there (until the end of ${until}). Without an entry the response counts.`
            : t`Tap a name to record who was there. Without an entry the response counts.`
          : t`Attendance can no longer be changed here. Admins can still change it.`}
      </p>
      {open.length ? (
        <section class="stack-sm" aria-label={t`Still to record`}>
          <h2 class="section-title" style={{ margin: 0 }}>
            <Trans>Still to record</Trans> · {open.length}
          </h2>
          {rows(open)}
        </section>
      ) : null}
      {done.length ? (
        <section class="stack-sm" aria-label={t`Attendance`}>
          <h2 class="section-title" style={{ margin: 0 }}>
            <Trans>Attendance</Trans> · {done.length}
          </h2>
          {rows(done)}
        </section>
      ) : null}
      {editing ? (
        <AttendanceSheet
          event={event}
          p={editing}
          onClose={() => setEditing(null)}
          onChanged={onChanged}
          onMore={() => {
            setEditing(null);
            onPerson(editing);
          }}
        />
      ) : null}
    </>
  );
}

/** Was this person there? A tap on an answer saves and closes; the list shows the result, so no toast covers the next names. */
function AttendanceSheet(props: { event: EventDetail; p: ParticipantDetail; onClose: () => void; onChanged: () => void; onMore: () => void }) {
  const { event, p } = props;
  const name = p.person.firstName;
  const mark = effectiveMark(p);
  const [saving, setSaving] = useState(false);
  const options: { value: AttendanceMark; sub: string }[] = [
    { value: "present", sub: t`Was there.` },
    { value: "delayed", sub: t`Was there, but not on time. Counts as present and shows separately in the statistics.` },
    { value: "excused", sub: p.optional ? t`Was not there. Does not count as missed.` : t`Was not there, and that is all right.` },
    ...(unexcusedAllowed(p.status, p.optional)
      ? [{ value: "unexcused" as const, sub: t`Did not come and let nobody know. Parents of a child are told at once.` }]
      : []),
  ];
  const save = async (value: AttendanceMark) => {
    if (saving) return;
    if (value === mark) return props.onClose();
    setSaving(true);
    try {
      await api.put(`/events/${event.id}/attendance/${p.person.id}`, { mark: value });
      invalidate("/events");
      props.onChanged();
      props.onClose();
    } catch (err) {
      setSaving(false);
      toast(errorMessage(err), "error");
    }
  };
  return (
    <Sheet open onClose={props.onClose} title={personName(p.person)}>
      <div class="row-gap">
        <span class="small muted">
          <Trans>Response:</Trans>
        </span>
        <StatusPill status={p.status} late={p.isLate} optional={p.optional && !event.optionalAttendance} />
      </div>
      {p.reason ? <p>{quoted(p.reason)}</p> : null}
      <ul class="list" aria-label={t`Attendance of ${name}`}>
        {options.map((o) => (
          <li key={o.value}>
            <button type="button" class="list-row" aria-pressed={o.value === mark} disabled={saving} onClick={() => save(o.value)}>
              <span class="main">
                <span class="title">{markLabel(o.value, p.optional)}</span>
                <span class="sub">{o.sub}</span>
              </span>
              {o.value === mark ? <Icon name="check" size={20} /> : null}
            </button>
          </li>
        ))}
      </ul>
      <button type="button" class="link-btn" onClick={props.onMore}>
        {t`More about ${name}`}
      </button>
    </Sheet>
  );
}

function CancelSheet({ event, onClose, onDone, onAbsence }: { event: EventDetail; onClose: () => void; onDone: () => void; onAbsence: () => void }) {
  const venue = useVenue();
  const me = useMe();
  const [reason, setReason] = useState("");
  const date = longDate(event.startsAt);
  const clock = time(event.startsAt);
  const title = event.kind === "training" ? t`Cancel training` : event.kind === "game" ? t`Cancel game` : t`Cancel event`;
  const own = event.leaders.find((l) => l.personId === me.person.id);
  return (
    <Sheet open onClose={onClose} title={title}>
      <p class="muted">
        <Trans>{date}, {clock}. Everyone involved will be notified, and a note appears in the team chat.</Trans>
      </p>
      {own?.canChange && !own.absent ? (
        <Notice kind="yellow">
          <Trans>Only you cannot make it? Say “I'm not there” instead: the event takes place and the others in charge are told.</Trans>{" "}
          <button type="button" class="link-btn" onClick={onAbsence}>
            <Trans>I'm not there</Trans>
          </button>
        </Notice>
      ) : null}
      <div class="chips">
        {[select(venue, { hall: "Hall unavailable", pitch: "Pitch unavailable", other: "Venue unavailable" }), t`Coach unavailable`, t`School holidays`, t`Too few acceptances`].map((r) => (
          <button type="button" class={`chip ${reason === r ? "selected" : ""}`} onClick={() => setReason(r)}>
            {r}
          </button>
        ))}
      </div>
      <TextField label={t`Reason`} value={reason} onInput={setReason} maxLength={200} />
      <Button
        variant="danger-solid"
        size="lg"
        block
        disabled={!reason.trim()}
        onClick={async () => {
          // Ask again, because coaches have mistaken "Cancel" for reporting their own absence
          const training = event.kind === "training";
          if (
            !(await confirmDialog({
              title: training ? t`Cancel this training session for everyone?` : t`Cancel this event for everyone?`,
              message: training
                ? t`The training session is off for everyone and everyone involved will be notified. If only you cannot make it, use “I'm not there” instead.`
                : t`The event is off for everyone and everyone involved will be notified. If only you cannot make it, use “I'm not there” instead.`,
              confirmLabel: t`Cancel for everyone`,
              danger: true,
            }))
          )
            return;
          await api.post(`/events/${event.id}/cancel`, { reason: reason.trim() });
          toast(t`Cancelled. Everyone has been informed.`);
          onClose();
          onDone();
        }}
      >
        <Trans>Cancel and inform</Trans>
      </Button>
    </Sheet>
  );
}

export function useLocations(forTraining = true) {
  return useQuery<{ locations: (LocationRef & { inUse: boolean })[] }>(forTraining ? "/locations" : "/locations?all=1");
}

/**
 * Edit a special event: title, date, time, location, info. If date, time or location change,
 * the server notifies everyone involved; title and info are saved quietly.
 */
function EditSheet({ event, onClose, onDone }: { event: EventDetail; onClose: () => void; onDone: () => void }) {
  const { data } = useLocations();
  const [title, setTitle] = useState(event.title);
  const [date, setDate] = useState(event.startsAt.slice(0, 10));
  const [start, setStart] = useState(time(event.startsAt));
  const [end, setEnd] = useState(event.endsAt ? time(event.endsAt) : "");
  const [place, setPlace] = useState<PlaceValue>(placeOf(event.location));
  const [notes, setNotes] = useState(event.notes ?? "");
  const [modes, setModes] = useState<AttendanceModes>({
    noAttendance: event.noAttendance,
    optionalAttendance: event.optionalAttendance,
    familyAttendance: event.familyAttendance,
    respondBy: event.respondBy,
  });
  // Until another day is chosen, the last day to answer moves along with the event
  const shown = date && modes.respondBy && modes.respondBy === event.respondBy ? { ...modes, respondBy: movedRespondBy(modes.respondBy, event.startsAt, date, todayLocal()) } : modes;
  // Switching to registration per family: responses given so far no longer count (they stay stored)
  const answered = (event.participants ?? []).filter((p) => p.respondedAt).length;
  const accepted = (event.participants ?? []).filter((p) => p.respondedAt && p.status === "yes").length;
  const past = event.isPast;
  const teams = useEventTeams(event);
  const moved = `${date}T${start}` !== event.startsAt || (end ? `${date}T${end}` : null) !== (event.endsAt ?? null) || !samePlace(place, placeOf(event.location));
  return (
    <Sheet open onClose={onClose} title={t`Edit event`}>
      <TextField label={t`Title`} value={title} onInput={setTitle} maxLength={80} />
      {past ? (
        <p class="small muted">
          <Trans>The event has already started, date, time and venue can no longer be changed.</Trans>
        </p>
      ) : (
        <>
          <Field label={t`Date`}>{(id) => <input id={id} class="input" type="date" value={date} min={todayLocal()} onInput={(e) => setDate((e.target as HTMLInputElement).value)} />}</Field>
          <div class="grid-2">
            <Field label={t`Start time`}>{(id) => <input id={id} class="input" type="time" value={start} onInput={(e) => setStart((e.target as HTMLInputElement).value)} />}</Field>
            <Field label={t`End time (optional)`}>{(id) => <input id={id} class="input" type="time" value={end} onInput={(e) => setEnd((e.target as HTMLInputElement).value)} />}</Field>
          </div>
          <PlaceField label={t`Venue (optional)`} none={t`No venue`} locations={data?.locations ?? []} value={place} onChange={setPlace} />
        </>
      )}
      <Field label={t`Info (optional)`}>
        {(id) => <textarea id={id} class="textarea" value={notes} maxLength={1000} onInput={(e) => setNotes((e.target as HTMLTextAreaElement).value)} />}
      </Field>
      <EventTeamsField state={teams} />
      <ul class="list" aria-label={t`Responses`}>
        <AttendanceModeChoice value={shown} eventDate={date} onChange={setModes} />
      </ul>
      {modes.familyAttendance && !event.familyAttendance && !past ? (
        <Notice kind="warn" icon="alert">
          {answered ? `${plural(answered, { one: `# response is not carried over (yes: ${accepted}).`, other: `# responses are not carried over (yes: ${accepted}).` })} ` : ""}
          <Trans>Everyone invited gets a notification on saving to register their family.</Trans>
        </Notice>
      ) : null}
      <p class="small muted">
        {moved ? t`Date, time or venue change: everyone involved will be notified.` : t`Title and info are saved quietly, without notification.`}
      </p>
      <Button
        variant="primary"
        block
        disabled={!title.trim() || !date || !start || (teams.canEdit && !teams.teamIds.length)}
        onClick={async () => {
          if (end && end <= start) {
            toast(t`The end must be after the start.`, "error");
            return;
          }
          if (!past && `${date}T${start}` !== event.startsAt && `${date}T${start}` <= nowLocal()) {
            toast(t`The event must be in the future.`, "error");
            return;
          }
          if (shown.respondBy && shown.respondBy > date) {
            toast(t`The last day to respond must not be after the event.`, "error");
            return;
          }
          await teams.save();
          const body: Record<string, unknown> = { title: title.trim(), notes: notes.trim() || null, ...shown };
          if (!past) Object.assign(body, { startsAt: `${date}T${start}`, endsAt: end ? `${date}T${end}` : null, ...place });
          await api.patch(`/events/${event.id}`, body);
          toast(moved ? t`Saved, everyone has been informed.` : t`Saved.`);
          onDone();
          onClose();
        }}
      >
        {moved ? t`Save and inform` : t`Save`}
      </Button>
    </Sheet>
  );
}

function MoveSheet({ event, onClose, onDone }: { event: EventDetail; onClose: () => void; onDone: () => void }) {
  const { data } = useLocations();
  const [date, setDate] = useState(event.startsAt.slice(0, 10));
  const [start, setStart] = useState(time(event.startsAt));
  const [end, setEnd] = useState(time(event.endsAt));
  const [locationId, setLocationId] = useState<number | null>(event.location?.id ?? null);
  return (
    <Sheet open onClose={onClose} title={t`Move event`}>
      <p class="muted">
        <Trans>Only this one event changes, the training schedule stays the same. Everyone involved will be notified.</Trans>
      </p>
      <Field label={t`Date`}>{(id) => <input id={id} class="input" type="date" value={date} min={todayLocal()} onInput={(e) => setDate((e.target as HTMLInputElement).value)} />}</Field>
      <div class="grid-2">
        <Field label={t`Start time`}>{(id) => <input id={id} class="input" type="time" value={start} onInput={(e) => setStart((e.target as HTMLInputElement).value)} />}</Field>
        <Field label={t`End time`}>{(id) => <input id={id} class="input" type="time" value={end} onInput={(e) => setEnd((e.target as HTMLInputElement).value)} />}</Field>
      </div>
      <Field label={t`Venue`}>
        {(id) => (
          <select id={id} class="select" value={locationId ?? ""} onChange={(e) => setLocationId(Number((e.target as HTMLSelectElement).value) || null)}>
            {(data?.locations ?? []).map((l) => (
              <option value={l.id}>{l.name}</option>
            ))}
          </select>
        )}
      </Field>
      <Button
        variant="primary"
        size="lg"
        block
        onClick={async () => {
          if (`${date}T${start}` !== event.startsAt && `${date}T${start}` <= nowLocal()) {
            toast(t`The event must be in the future.`, "error");
            return;
          }
          await api.patch(`/events/${event.id}`, { startsAt: `${date}T${start}`, endsAt: end ? `${date}T${end}` : null, locationId });
          toast(t`Event moved.`);
          onClose();
          onDone();
        }}
      >
        <Trans>Save and inform</Trans>
      </Button>
    </Sheet>
  );
}

/** Edit a game created by hand. Games from a schedule follow their source and have no such sheet. */
function GameEditSheet({ event, onClose, onDone }: { event: EventDetail; onClose: () => void; onDone: () => void }) {
  const g = event.game!;
  const venue = useVenue();
  const { data } = useLocations(false);
  const wasHome = g.isHome !== false;
  const before = (wasHome ? g.guestTeam : g.homeTeam) ?? "";
  const [opponent, setOpponent] = useState(before);
  const [where, setWhere] = useState<"home" | "away">(wasHome ? "home" : "away");
  const [date, setDate] = useState(event.startsAt.slice(0, 10));
  const [start, setStart] = useState(time(event.startsAt));
  const [place, setPlace] = useState<PlaceValue>(placeOf(event.location));
  const [friendly, setFriendly] = useState(g.friendly);
  const startsAt = `${date}T${start}`;
  // The mark alone is saved quietly
  const changed = opponent.trim() !== before || (where === "home") !== wasHome || startsAt !== event.startsAt || !samePlace(place, placeOf(event.location));
  return (
    <Sheet open onClose={onClose} title={t`Edit game`}>
      <TextField label={t`Opponent or tournament`} value={opponent} onInput={setOpponent} maxLength={80} />
      <Segmented<"home" | "away">
        label={t`Home or away`}
        value={where}
        onChange={setWhere}
        options={[
          { value: "home", label: t`Home game` },
          { value: "away", label: t`Away` },
        ]}
      />
      <div class="grid-2">
        <Field label={t`Date`}>{(id) => <input id={id} class="input" type="date" value={date} min={todayLocal()} onInput={(e) => setDate((e.target as HTMLInputElement).value)} />}</Field>
        <Field label={t`Start of play`}>{(id) => <input id={id} class="input" type="time" value={start} onInput={(e) => setStart((e.target as HTMLInputElement).value)} />}</Field>
      </div>
      <PlaceField
        label={select(venue, { hall: "Hall (optional)", pitch: "Pitch (optional)", other: "Venue (optional)" })}
        none={select(venue, { hall: "No hall given", pitch: "No pitch given", other: "No venue given" })}
        locations={data?.locations ?? []}
        value={place}
        onChange={setPlace}
      />
      <ul class="list">
        <li>
          <FriendlyRow checked={friendly} onChange={setFriendly} />
        </li>
      </ul>
      <p class="small muted">
        <Trans>The team is told about the change. Helper duties move along with the game.</Trans>
      </p>
      <Button
        variant="primary"
        size="lg"
        block
        disabled={(!changed && friendly === g.friendly) || !opponent.trim() || !date || !start}
        onClick={async () => {
          if (startsAt !== event.startsAt && startsAt <= nowLocal()) {
            toast(t`The event must be in the future.`, "error");
            return;
          }
          await api.patch(`/events/${event.id}`, { opponent: opponent.trim(), isHome: where === "home", startsAt, ...place, friendly });
          invalidate("/duties", "/coach-hints");
          toast(changed ? t`Saved, everyone has been informed.` : t`Saved.`);
          onClose();
          onDone();
        }}
      >
        {changed || friendly === g.friendly ? t`Save and inform` : t`Save`}
      </Button>
    </Sheet>
  );
}

function GameInfoSheet({ event, onClose, onDone }: { event: EventDetail; onClose: () => void; onDone: () => void }) {
  const g = event.game!;
  const venue = useVenue();
  const [meetingPoint, setMeetingPoint] = useState(g.meetingPoint ?? "");
  const [meetingTime, setMeetingTime] = useState(g.meetingTime ?? "");
  const [notes, setNotes] = useState(g.coachNotes ?? "");
  // Quick selection: the club's halls and the game venue
  const halls = useLocations(false).data?.locations.filter((l) => l.kind === "hall").map((l) => l.name) ?? [];
  const pointChoices = [...new Set([...halls, ...(event.location ? [event.location.name] : [])])];
  return (
    <Sheet open onClose={onClose} title={t`Meeting point & info`}>
      <p class="muted">
        <Trans>These details are kept even when the fixture list is synced again.</Trans>
      </p>
      <TextField label={t`Meeting point`} value={meetingPoint} onInput={setMeetingPoint} placeholder={select(venue, { hall: "e.g. hall car park", pitch: "e.g. car park at the pitch", other: "e.g. car park at the venue" })} maxLength={200} />
      {pointChoices.length ? (
        <div class="chips" role="group" aria-label={t`Choose meeting point`}>
          {pointChoices.map((name) => (
            <button type="button" class={`chip ${meetingPoint === name ? "selected" : ""}`} aria-pressed={meetingPoint === name ? "true" : "false"} onClick={() => setMeetingPoint(name)}>
              {name}
            </button>
          ))}
        </div>
      ) : null}
      <Field label={t`Meet at`}>{(id) => <input id={id} class="input" type="time" value={meetingTime} onInput={(e) => setMeetingTime((e.target as HTMLInputElement).value)} />}</Field>
      <Field label={t`Notes`}>
        {(id) => <textarea id={id} class="textarea" value={notes} maxLength={1000} onInput={(e) => setNotes((e.target as HTMLTextAreaElement).value)} />}
      </Field>
      <Button
        variant="primary"
        size="lg"
        block
        onClick={async () => {
          await api.patch(`/events/${event.id}`, { meetingPoint: meetingPoint.trim() || null, meetingTime: meetingTime || null, coachNotes: notes.trim() || null });
          invalidate("/coach-hints");
          toast(t`Saved. The team has been informed.`);
          onClose();
          onDone();
        }}
      >
        <Trans>Save</Trans>
      </Button>
    </Sheet>
  );
}

/** Coaches enter a response for players, e.g. for families without the app. */
function CoachResponse({ event, p, onDone }: { event: EventDetail; p: ParticipantDetail; onDone: () => void }) {
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const name = p.person.firstName;
  if (event.isPast || event.cancelled || p.status === "inactive") return null;
  if (p.status === "no") {
    return (
      <Button
        icon="check"
        onClick={async () => {
          await sendResponse(event, p.person.id, "yes");
          toast(t`${name} is accepted again.`);
          onDone();
        }}
      >
        <Trans>Accept again</Trans>
      </Button>
    );
  }
  if (!declining) {
    return (
      <div class="stack-sm">
        {p.status !== "yes" ? (
          <Button
            icon="check"
            onClick={async () => {
              await sendResponse(event, p.person.id, "yes");
              toast(t`Acceptance entered for ${name}.`);
              onDone();
            }}
          >
            <Trans>Accept</Trans>
          </Button>
        ) : null}
        <Button
          icon="x"
          onClick={async () => {
            // "Response required": a no needs no reason
            if (!event.optionalAttendance) return setDeclining(true);
            await sendResponse(event, p.person.id, "no");
            toast(t`Decline entered for ${name}.`);
            onDone();
          }}
        >
          <Trans>Decline this event</Trans>
        </Button>
      </div>
    );
  }
  return (
    <div class="field card card-pad" aria-label={t`Enter decline`}>
      <span class="field-label">
        <Trans>Reason for declining</Trans>
      </span>
      <div class="chips" role="group" aria-label={t`Quick selection`}>
        {quickReasons().map((r) => (
          <button type="button" class={`chip ${reason === r ? "selected" : ""}`} aria-pressed={reason === r ? "true" : "false"} onClick={() => setReason(r)}>
            {r}
          </button>
        ))}
      </div>
      <input class="input" aria-label={t`Reason`} value={reason} maxLength={200} placeholder={t`e.g. school event`} onInput={(e) => setReason((e.target as HTMLInputElement).value)} />
      <div class="btn-row">
        <Button
          variant="primary"
          disabled={!reason.trim()}
          onClick={async () => {
            await sendResponse(event, p.person.id, "no", reason.trim());
            toast(t`Decline entered for ${name}.`);
            onDone();
          }}
        >
          <Trans>Enter decline</Trans>
        </Button>
        <Button variant="ghost" onClick={() => setDeclining(false)}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </div>
  );
}

/** Joint training: mandatory or optional per team, for this event only. */
function JoiningTeams({ event, onChanged }: { event: EventDetail; onChanged: () => void }) {
  return (
    <section class="card card-body stack-sm" aria-label={t`Teams at this training`}>
      <h2 class="section-title" style={{ margin: 0 }}>
        <Trans>Teams at this training</Trans>
      </h2>
      {event.teams.map((team) => {
        const teamName = team.name;
        const optional = event.optionalTeamIds.includes(team.id);
        return (
          <div class="row-gap" style={{ justifyContent: "space-between" }}>
            <span class="team-badge">{teamName}</span>
            <Segmented
              label={t`Joining for ${teamName}`}
              value={optional ? "optional" : "mandatory"}
              options={[
                { value: "mandatory", label: t`Mandatory` },
                { value: "optional", label: t({ message: "Optional", context: "training" }) },
              ]}
              onChange={async (v) => {
                await api.put(`/events/${event.id}/teams/${team.id}/optional`, { optional: v === "optional" });
                onChanged();
              }}
            />
          </div>
        );
      })}
      <p class="small muted">
        <Trans>Applies to this training only. The training plan sets it for all trainings.</Trans>
      </p>
    </section>
  );
}

function ParticipantSheet({ event, p, onClose, onDone }: { event: EventDetail; p: ParticipantDetail; onClose: () => void; onDone: () => void }) {
  const wd = weekdayOf(event.startsAt);
  const teamId = p.teamId;
  const name = p.person.firstName;
  const weekdays = weekdayPlural(wd);
  return (
    <Sheet open onClose={onClose} title={personName(p.person)}>
      <div class="row-gap">
        <StatusPill status={p.status} late={p.isLate} optional={p.optional && !event.optionalAttendance} />
        {p.isHelper ? <span class="badge muted">{t`Stand-in`}</span> : null}
        <AttendanceBadge mark={p.attendance} />
      </div>
      {p.reason ? <p>{quoted(p.reason)}</p> : null}
      <CoachResponse
        event={event}
        p={p}
        onDone={() => {
          onClose();
          onDone();
        }}
      />
      {event.kind === "training" && event.ruleId != null ? (
        <div class="list">
          <SwitchRow
            label={t`Permanently absent (${weekdays})`}
            sub={t`Applies to all trainings in this training slot. Accepting individual sessions remains possible.`}
            checked={p.hasStandingAbsence}
            onChange={async (active) => {
              await api.put(`/rules/${event.ruleId}/standing-absences/${p.person.id}`, { active });
              toast(active ? t`Marked as permanently absent.` : t`Permanent absence removed.`);
              onClose();
              onDone();
            }}
          />
        </div>
      ) : null}
      <div class="stack-sm">
        {p.status === "inactive" ? (
          <Button
            icon="check"
            onClick={async () => {
              await api.post(`/persons/${p.person.id}/active`, { active: true });
              toast(t`${name} is active again.`);
              onClose();
              onDone();
            }}
          >
            <Trans>Activate</Trans>
          </Button>
        ) : (
          <Button
            onClick={async () => {
              if (
                !(await confirmDialog({
                  title: t`Set ${name} to inactive?`,
                  message: t`For example for an injury, illness or a school exchange. The app does not store a reason. All events then count as “absent (inactive)” and reminders stop.`,
                  confirmLabel: t`Set inactive`,
                }))
              )
                return;
              await api.post(`/persons/${p.person.id}/active`, { active: false });
              toast(t`${name} is now inactive.`);
              onClose();
              onDone();
            }}
          >
            <Trans>Set inactive</Trans>
          </Button>
        )}
        {teamId ? (
          <a class="btn btn-ghost" href={`/team/${teamId}/person/${p.person.id}`}>
            <Trans>Go to person</Trans>
          </a>
        ) : null}
      </div>
      {p.respondedAt ? <p class="small muted">{lastResponse(stamp(p.respondedAt))}</p> : null}
    </Sheet>
  );
}

const leaderRole = (role: LeaderRole) =>
  ({ coach: t`Coach`, lead: t`Lead`, staff: t({ message: "Staff", context: "team role" }), organizer: t`Organiser` })[role];

/**
 * Who leads the event, and one's own "I'm not there". Coaches and admins see everyone with their notes;
 * players and parents only the leaders who are not there.
 */
function Leaders({ event, onAbsence, onChanged }: { event: EventDetail; onAbsence: () => void; onChanged: () => void }) {
  const me = useMe();
  const leaders = event.leaders;
  // Afterwards only of interest if someone was not there
  if (!leaders.length || (event.isPast && !leaders.some((l) => l.absent))) return null;
  const own = leaders.find((l) => l.personId === me.person.id);
  const heads = leaders.filter((l) => l.role === "coach" || l.role === "lead");
  const nobodyLeft = event.canManage && !event.isPast && !event.cancelled && heads.length > 0 && heads.every((l) => l.absent);
  return (
    <section class="card card-body stack-sm" aria-label={t`In charge`}>
      <h2 class="section-title" style={{ margin: 0 }}>
        <Trans>In charge</Trans>
      </h2>
      {nobodyLeft ? (
        <Notice kind="warn">
          {heads.every((l) => l.role === "lead")
            ? t`No lead is there. Cancel the event for everyone, or sort out a stand-in in the chat.`
            : t`No coach is there. Cancel the event for everyone, or sort out a stand-in in the team chat.`}
        </Notice>
      ) : null}
      {leaders.map((l) => {
        const note = l.note;
        return (
          <div key={l.personId}>
            <div class="row-gap" style={{ gap: "8px" }}>
              <strong>{l.personId === me.person.id ? t`You` : l.name}</strong>
              <span class="small muted">{leaderRole(l.role)}</span>
              {l.absent ? (
                <span class="badge warn">
                  <Trans>Not there</Trans>
                </span>
              ) : null}
            </div>
            {note ? <p class="small muted" style={{ margin: "2px 0 0" }}>{quoted(note)}</p> : null}
          </div>
        );
      })}
      {own?.canChange ? (
        own.absent ? (
          <div class="row-gap">
            <Button size="sm" onClick={onAbsence}>
              <Trans>Change note</Trans>
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                await api.del(`/events/${event.id}/absence`);
                invalidate("/events");
                toast(t`Noted: you are there after all.`);
                onChanged();
              }}
            >
              <Trans>I'm there after all</Trans>
            </Button>
          </div>
        ) : (
          <Button onClick={onAbsence}>
            <Trans>I'm not there</Trans>
          </Button>
        )
      ) : null}
    </section>
  );
}

/** "I'm not there" for one's own entry: the event takes place, the others in charge are told. */
function AbsenceSheet({ event, onClose, onDone }: { event: EventDetail; onClose: () => void; onDone: () => void }) {
  const me = useMe();
  const own = event.leaders.find((l) => l.personId === me.person.id);
  const editing = !!own?.absent;
  const [note, setNote] = useState(own?.note ?? "");
  const [informTeam, setInformTeam] = useState(false);
  const date = longDate(event.startsAt);
  const clock = time(event.startsAt);
  return (
    <Sheet open onClose={onClose} title={editing ? t`Your absence` : t`I'm not there`}>
      <p class="muted">
        <Trans>{date}, {clock}. The event takes place, it is not cancelled. The others in charge get a push with your note.</Trans>
      </p>
      <TextField label={t`Note for the others in charge (optional)`} value={note} onInput={setNote} maxLength={200} placeholder={t`e.g. Sam runs the training`} />
      {own?.teamInformed ? (
        <p class="small muted">
          <Trans>The team has been told that you are not there.</Trans>
        </p>
      ) : (
        <SwitchRow
          label={t`Also tell the team`}
          sub={t`Players and their parents get a push that you are not there, without your note.`}
          checked={informTeam}
          onChange={setInformTeam}
        />
      )}
      <Button
        variant="primary"
        size="lg"
        block
        onClick={async () => {
          await api.put(`/events/${event.id}/absence`, { note: note.trim() || undefined, informTeam });
          invalidate("/events");
          toast(editing ? t`Saved.` : t`Noted: you are not there.`);
          onClose();
          onDone();
        }}
      >
        {editing ? <Trans>Save</Trans> : <Trans>I'm not there</Trans>}
      </Button>
    </Sheet>
  );
}

/** Team with "responses visible to everyone": who is coming, who is not (without reasons). */
function RosterList({ roster }: { roster: RosterEntry[] }) {
  const groups: { title: string; items: RosterEntry[] }[] = [
    { title: t`Accepted`, items: roster.filter((r) => r.status === "yes") },
    { title: t`Declined`, items: roster.filter((r) => r.status === "no") },
    { title: t`Pending`, items: roster.filter((r) => r.status === "open") },
    { title: t`Absent`, items: roster.filter((r) => r.status === "standing" || r.status === "inactive") },
  ].filter((g) => g.items.length);
  return (
    <section class="card card-body stack-sm" aria-label={t`Who is coming`}>
      <h2 class="section-title" style={{ margin: 0 }}>
        <Trans>Who is coming</Trans>
      </h2>
      {groups.map((g) => (
        <div>
          <div class="small muted" style={{ fontWeight: 700 }}>
            {g.title} · {g.items.length}
          </div>
          <div>{g.items.map((r) => r.name).join(", ")}</div>
        </div>
      ))}
    </section>
  );
}

/**
 * Special event: note on your own duties or open spots. Coaches, the creator and organisers manage the helper duties
 * right here (the same sheet as in the Helpers tab); coaches, admins and the creator assign organisers.
 */
function SpecialHelpers({ event, onChanged }: { event: EventDetail; onChanged: () => void }) {
  const me = useMe();
  const { refresh: refreshSession } = useSession();
  const [managing, setManaging] = useState(false);
  const [addOrganizer, setAddOrganizer] = useState(false);
  const text = event.myDuties.length ? dutyLines(event.myDuties).join(" · ") : event.helpersNeeded ? neededText(event.helpersNeeded) : null;
  const org = event.organizers;
  const showOrganizers = !!org && (org.editable || event.dutyManage || org.people.length > 0);
  if (!text && !event.dutyManage && !showOrganizers) return null;
  return (
    <section class="card card-pad stack-sm" aria-label={t`Helpers`}>
      {text ? (
        <a class="ext-link" href={helperPath(event, me)}>
          <Icon name="helping" size={16} />
          <Trans>Helper plan · {text}</Trans>
        </a>
      ) : null}
      {event.dutyManage ? (
        <Button size="sm" variant="coach" onClick={() => setManaging(true)}>
          <Trans>Manage helper duties</Trans>
        </Button>
      ) : null}
      {showOrganizers && org ? (
        <div class="stack-sm" aria-label={t`Organisers`} role="group">
          <strong>
            <Trans>Organisers</Trans>
          </strong>
          <ul class="list">
            {org.creator ? (
              <li class="list-row">
                <span class="main">
                  <span class="title">{org.creator.name}</span>
                  <span class="sub">
                    <Trans>created the event</Trans>
                  </span>
                </span>
              </li>
            ) : null}
            {org.people.map((p) => {
              const name = p.name;
              return (
                <li class="list-row">
                  <span class="main">
                    <span class="title">{p.name}</span>
                  </span>
                  {org.editable ? (
                    <button
                      type="button"
                      class="icon-btn icon-btn-sm"
                      aria-label={t`Remove ${name} as organiser`}
                      onClick={async (e) => {
                        const button = e.currentTarget as HTMLButtonElement;
                        button.disabled = true;
                        try {
                          await api.del(`/events/${event.id}/organizers/${p.id}`);
                          toast(t`${name} is no longer an organiser.`);
                          onChanged();
                        } catch (err) {
                          toast(errorMessage(err), "error");
                        } finally {
                          button.disabled = false;
                        }
                      }}
                    >
                      <Icon name="x" size={16} />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <p class="small muted">
            <Trans>Organisers manage the helper duties of this event.</Trans>
          </p>
          {org.editable ? (
            <Button size="sm" variant="coach" onClick={() => setAddOrganizer(true)}>
              <Trans>Add organiser</Trans>
            </Button>
          ) : null}
        </div>
      ) : null}
      {managing ? (
        <EventDutyManager
          eventId={event.id}
          onClose={() => setManaging(false)}
          onChanged={() => {
            invalidate("/duties");
            void refreshSession();
            onChanged();
          }}
        />
      ) : null}
      {addOrganizer ? <OrganizerSheet eventId={event.id} onClose={() => setAddOrganizer(false)} onDone={onChanged} /> : null}
    </section>
  );
}

/** Search for an organiser: full members with access, without input those of the teams involved. */
function OrganizerSheet({ eventId, onClose, onDone }: { eventId: number; onClose: () => void; onDone: () => void }) {
  const [search, setSearch] = useState("");
  const q = search.trim();
  type Option = { personId: number; name: string; teams?: string | null };
  const team = useQuery<{ people: Option[] }>(`/duties/events/${eventId}/people?account=1`);
  const club = useSearch<{ people: Option[] }>(`/duties/events/${eventId}/people/search`, q.length >= 2 ? { q, account: true } : null);
  const people = q.length >= 2 ? club : team;
  const needle = q.toLowerCase();
  const list = (people.data?.people ?? []).filter((p) => q.length >= 2 || !needle || p.name.toLowerCase().includes(needle));
  return (
    <Sheet open onClose={onClose} title={t`Add organiser`}>
      <TextField
        label={t`Search by name`}
        value={search}
        onInput={setSearch}
        maxLength={60}
        hint={t`Full members with access to the app. From 2 letters: everyone in the club.`}
      />
      <ul class="list" aria-label={t`People`}>
        {list.slice(0, 30).map((p) => (
          <li>
            <button
              type="button"
              class="list-row"
              onClick={async () => {
                try {
                  await api.post(`/events/${eventId}/organizers`, { personId: p.personId });
                  const name = p.name;
                  toast(t`${name} is now co-organising.`);
                  onDone();
                  onClose();
                } catch (err) {
                  toast(errorMessage(err), "error");
                }
              }}
            >
              <span class="main">
                <span class="title">{p.name}</span>
                {p.teams ? <span class="sub">{p.teams}</span> : null}
              </span>
              <Icon name="plus" size={18} />
            </button>
          </li>
        ))}
      </ul>
      {people.data && !list.length ? (
        <p class="small muted">
          <Trans>Nobody found.</Trans>
        </p>
      ) : null}
    </Sheet>
  );
}
