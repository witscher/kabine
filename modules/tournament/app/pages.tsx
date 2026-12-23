// The tournament as its own page (/turnier/:id) and in place of the start page: one screen that follows the tournament
// from check-in to the winner. Changes of others arrive over the live channel.
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLocation } from "preact-iso";
import { useState } from "preact/hooks";
import { api, errorMessage } from "../../../src/api";
import { Icon } from "../../../src/icons";
import { useLiveReload } from "../../../src/live-reload";
import { invalidate, useQuery } from "../../../src/store";
import { Button, confirmDialog, Empty, ErrorBox, Segmented, Sheet, Spinner, toast, useDocumentTitle } from "../../../src/ui";
import type { RunningTournament, TournamentView } from "../types";
import { type Act, AddPeopleSheet, Draft, DrawSheet, OwnCheckIn, TeamCards, WhoIsThere } from "./checkin";
import { OwnTeam, Schedule, type Standing, standing, Tables, Winner } from "./games";
import { pathOf, SetupSheet, Stepper } from "./parts";
import { formatName, rulesLine } from "./words";

/** Other phones ask a moment later than the organisers', each at another time. */
const SPREAD_MS = 8_000;

export function TournamentPage({ id }: { id: string }) {
  return <Tournament eventId={Number(id)} />;
}

export function TournamentHome({ data, toEvents }: { data: unknown; toEvents: () => void }) {
  return <Tournament eventId={(data as RunningTournament).eventId} toEvents={toEvents} />;
}

/** The code and the fonts for it load only now. */
async function printOut(view: TournamentView, s: Standing): Promise<void> {
  try {
    const { printTournament } = await import("./print");
    await printTournament(view, s, document.documentElement.lang || "de");
  } catch {
    toast(t`The PDF could not be made. Please try again with a connection.`, "error");
  }
}

type Tab = "games" | "table" | "teams";
type Open = "people" | "draw" | "menu" | "rules" | "setup" | "shift" | null;

function Tournament({ eventId, toEvents }: { eventId: number; toEvents?: () => void }) {
  const { data: view, error, reload, mutate } = useQuery<TournamentView>(pathOf(eventId), { refreshMs: 2_000 });
  const [tab, setTab] = useState<Tab>("games");
  const [open, setOpen] = useState<Open>(null);
  useDocumentTitle(view?.title || t`Tournament`);
  const canManage = !!view?.canManage;
  // Also before the start: whoever waits with the page open sees check-in open
  const live = !!view?.phase && view.phase !== "ended";
  useLiveReload(live ? `/api${pathOf(eventId)}/live` : null, reload, { spread: canManage ? 0 : SPREAD_MS });

  // Every change answers with the new tournament; if it is refused, the screen shows what is true now
  const act: Act = async (request) => {
    try {
      const next = await request;
      mutate(next);
      if (next.phase !== view?.phase) invalidate("/events");
    } catch (err) {
      toast(errorMessage(err), "error");
      void reload();
      throw err;
    }
  };
  const quiet: Act = (request) => act(request).catch(() => undefined);

  const count = view?.entries.length ?? 0;
  const players = view?.entries.filter((e) => !e.coach).length ?? 0;
  const here = plural(count, { one: "# person is there", other: "# people are there" });
  const sub = !view
    ? ""
    : view.phase === "checkin"
      ? `${t`Check-in is open`} · ${here}`
      : view.plan && view.phase === "games"
        ? formatName(view.plan.format)
        : view.phase === "ended"
          ? t`The tournament is over.`
          : "";
  const s = view?.plan && view.games ? standing(view) : null;

  return (
    <main class="page">
      <header class="hero tour-hero">
        <div class="hero-top">
          {toEvents ? (
            <button type="button" class="tour-to-events" onClick={toEvents}>
              <Icon name="calendar" size={18} />
              <Trans>To the events</Trans>
            </button>
          ) : (
            <a class="icon-btn" href={`/termine/${eventId}`} aria-label={t`Back`}>
              <Icon name="back" size={24} stroke={2.2} />
            </a>
          )}
          {canManage && view?.phase && (view.phase !== "setup" || view.setup.named) ? (
            <button type="button" class="icon-btn" aria-label={t`Manage the tournament`} onClick={() => setOpen("menu")}>
              <Icon name="settings" size={22} />
            </button>
          ) : null}
        </div>
        <h1>{view?.title}</h1>
        {sub ? <div class="hero-sub">{sub}</div> : null}
      </header>
      <div class="content">
        {error && !view ? <ErrorBox error={error} onRetry={reload} /> : null}
        {!view && !error ? <Spinner /> : null}

        {view?.rehearsal ? <TrialRun view={view} act={quiet} /> : null}

        {view && canManage && view.setup.named && view.phase === "setup" ? (
          view.plan ? (
            <Draft view={view} act={quiet} onRedraw={() => setOpen("draw")} />
          ) : (
            <NamedTeams view={view} go={setOpen} />
          )
        ) : view && (view.phase === null || view.phase === "setup") ? (
          <Empty title={t`The tournament has not started yet`} icon="clock">
            {canManage ? (
              <a class="btn" href={`/termine/${eventId}`}>
                <Trans>To the event</Trans>
              </a>
            ) : view.setup.named ? (
              t`The schedule appears here as soon as it is fixed.`
            ) : (
              t`As soon as it starts you can check in here.`
            )}
          </Empty>
        ) : null}

        {view?.phase === "checkin" ? (
          <>
            <OwnCheckIn view={view} act={quiet} />
            {canManage && view.plan ? <Draft view={view} act={quiet} onRedraw={() => setOpen("draw")} /> : null}
            {view.rehearsal && !view.plan && view.missing?.some((m) => !m.declined) ? (
              <Button block onClick={() => quiet(api.post(`${pathOf(eventId)}/entries/all`))}>
                <Trans>Check in everyone invited</Trans>
              </Button>
            ) : null}
            {canManage && !view.plan ? (
              <div class="btn-row">
                <Button icon="plus" onClick={() => setOpen("people")}>
                  <Trans>Check in others</Trans>
                </Button>
                <Button variant="primary" disabled={players < 2} onClick={() => setOpen("draw")}>
                  <Trans>Draw the teams</Trans>
                </Button>
              </div>
            ) : null}
            {view.plan ? null : <WhoIsThere view={view} act={quiet} />}
          </>
        ) : null}

        {view && s && (view.phase === "games" || view.phase === "ended") ? (
          <>
            <Winner view={view} s={s} />
            {/* Late, but still welcome: joins a team at once */}
            {view.phase === "games" && view.mine.some((m) => m.entryId == null) && !view.mine.some((m) => m.entryId != null) ? <OwnCheckIn view={view} act={quiet} /> : null}
            <OwnTeam view={view} s={s} />
            <Segmented<Tab>
              label={t`View`}
              value={tab}
              onChange={setTab}
              options={[
                { value: "games", label: t`Games` },
                { value: "table", label: t`Table` },
                ...(view.setup.named ? [] : [{ value: "teams" as const, label: t({ message: "Teams", context: "tournament" }) }]),
              ]}
            />
            {canManage ? (
              <Button size="sm" onClick={() => printOut(view, s)}>
                {view.setup.named ? t`Print or send as PDF (A4)` : view.entries.length ? t`Schedule and teams as PDF (A4)` : t`Schedule as PDF (A4)`}
              </Button>
            ) : null}
            {tab === "games" ? (
              <Schedule view={{ ...view, canManage: canManage && view.phase === "games" }} s={s} act={quiet} />
            ) : tab === "table" ? (
              <>
                <Tables view={view} s={s} />
                <p class="small muted">{rulesLine(view.setup.rules, view.sport)}</p>
              </>
            ) : view.entries.length ? (
              <TeamCards view={view} act={quiet} />
            ) : (
              <p class="small muted">
                <Trans>The names are deleted a week after the event.</Trans>
              </p>
            )}
          </>
        ) : null}
        {view?.phase === "ended" && !s ? <Empty title={t`This tournament ended without games`} icon="calendar" /> : null}
      </div>

      {view && open === "people" ? <AddPeopleSheet view={view} act={quiet} onClose={() => setOpen(null)} /> : null}
      {view && open === "draw" ? <DrawSheet view={view} act={act} onClose={() => setOpen(null)} /> : null}
      {view && open === "rules" ? <SetupSheet eventId={eventId} only="rules" onClose={() => setOpen(null)} onSaved={mutate} /> : null}
      {view && open === "setup" ? <SetupSheet eventId={eventId} onClose={() => setOpen(null)} onSaved={mutate} /> : null}
      {view && open === "shift" ? <ShiftSheet view={view} act={act} onClose={() => setOpen(null)} /> : null}
      {view && open === "menu" ? <Menu view={view} act={quiet} go={setOpen} /> : null}
    </main>
  );
}

/** With other clubs, before there is a schedule. */
function NamedTeams({ view, go }: { view: TournamentView; go: (o: Open) => void }) {
  const names = view.setup.named!.map((n) => n.name);
  return (
    <section class="card card-pad stack-sm" aria-label={t`Teams that play`}>
      <h2 class="section-title tour-title">
        <Trans>Teams that play</Trans> <span class="count">{names.length}</span>
      </h2>
      {names.length ? (
        <div class="chips">
          {names.map((n) => (
            <span key={n} class="chip">
              {n}
            </span>
          ))}
        </div>
      ) : null}
      <p class="small muted">{names.length < 2 ? t`Enter at least two teams.` : t`The app suggests formats that fit the teams, fields and time.`}</p>
      <div class="btn-row">
        <Button onClick={() => go("setup")}>
          <Trans>Change teams</Trans>
        </Button>
        <Button variant="primary" disabled={names.length < 2} onClick={() => go("draw")}>
          <Trans>Choose a format</Trans>
        </Button>
      </div>
    </section>
  );
}

/** Always in sight during a trial run, so nobody takes it for the real thing. */
function TrialRun({ view, act }: { view: TournamentView; act: Act }) {
  const { route } = useLocation();
  const path = pathOf(view.eventId);
  return (
    <section class="card card-pad stack-sm tour-trial" aria-label={t`Trial run`}>
      <strong>
        <Trans>Trial run</Trans>
      </strong>
      <p class="small">
        <Trans>Only the organisers see this, and nobody gets a message. In the end everything is discarded except the settings.</Trans>
      </p>
      <div class="btn-row">
        <Button
          size="sm"
          onClick={async () => {
            await act(api.post(`${path}/end`));
            route(`/termine/${view.eventId}`, true);
          }}
        >
          <Trans>End the trial run</Trans>
        </Button>
        {view.today ? (
          <Button
            size="sm"
            variant="primary"
            onClick={async () => {
              const ok = await confirmDialog({
                title: t`Start the tournament?`,
                message: t`The trial run is discarded, check-in opens for everyone and they get a message.`,
                confirmLabel: t`Start the tournament`,
              });
              if (ok) await act(api.post(`${path}/start`));
            }}
          >
            <Trans>Start the tournament</Trans>
          </Button>
        ) : null}
      </div>
    </section>
  );
}

/** Everything one rarely needs, in one place. */
function Menu({ view, act, go }: { view: TournamentView; act: Act; go: (o: Open) => void }) {
  const path = pathOf(view.eventId);
  const running = view.phase !== "ended";
  const named = !!view.setup.named;
  const row = (title: string, sub: string, onClick: () => unknown, danger = false) => (
    <li>
      <button type="button" class={`list-row ${danger ? "danger" : ""}`} onClick={() => void onClick()}>
        <span class="main">
          <span class="title">{title}</span>
          {sub ? <span class="sub">{sub}</span> : null}
        </span>
      </button>
    </li>
  );
  const ask = async (title: string, message: string, confirmLabel: string, request: () => Promise<TournamentView>, danger = true) => {
    go(null);
    if (await confirmDialog({ title, message, confirmLabel, danger })) await act(request());
  };
  const reset = (what: "results" | "teams" | "all") => () => api.post<TournamentView>(`${path}/reset`, { what });
  return (
    <Sheet open onClose={() => go(null)} title={t`Manage the tournament`}>
      <ul class="list tour-list">
        {running && view.plan && !named ? row(t`Check in others`, t`Whoever comes late joins one of the smallest teams.`, () => go("people")) : null}
        {/* Fields and times are in the schedule once there is one */}
        {view.games
          ? row(t`Scoring`, rulesLine(view.setup.rules, view.sport), () => go("rules"))
          : row(t`Change settings`, named ? t`Teams, fields, times and scoring` : t`Fields, times and scoring`, () => go("setup"))}
        {running && view.games ? row(t`Move the games`, t`If you are running late or take a break.`, () => go("shift")) : null}
        {view.games ? row(t`Delete all results`, t`Teams and schedule stay.`, () => ask(t`Delete all results?`, t`All results entered so far are gone. Teams and schedule stay.`, t`Delete all results`, reset("results")), true) : null}
        {named && view.games
          ? row(t`Make a new schedule`, t`To change teams, fields, times or format.`, () => ask(t`Make a new schedule?`, t`Schedule and results are gone. The teams stay in the list.`, t`Make a new schedule`, reset("teams")), true)
          : null}
        {view.plan && !named ? row(t`Draw new teams`, t`Everyone stays checked in.`, () => ask(t`Draw new teams?`, t`Teams, schedule and results are gone. Everyone stays checked in.`, t`Draw new teams`, reset("teams")), true) : null}
        {running && !view.rehearsal && (!named || (view.today && view.games))
          ? row(t`End the tournament`, t`The start page shows the events again. The results stay at the event.`, () =>
              ask(t`End the tournament?`, t`The start page shows the events again for everyone. The results stay at the event.`, t`End the tournament`, () => api.post<TournamentView>(`${path}/end`), false),
            )
          : null}
        {!running && view.today ? row(t`Continue the tournament`, t`If you ended it by mistake.`, () => (go(null), act(api.post(`${path}/start`)))) : null}
        {view.rehearsal ? null : row(t`Delete the tournament`, named ? t`With teams, schedule and results.` : t`With check-ins, teams and results.`, () => ask(t`Delete the tournament?`, named ? t`Teams, schedule and results are gone. The event stays.` : t`Check-ins, teams, schedule and results are gone. The event stays.`, t`Delete the tournament`, reset("all")), true)}
      </ul>
    </Sheet>
  );
}

function ShiftSheet({ view, act, onClose }: { view: TournamentView; act: Act; onClose: () => void }) {
  const [minutes, setMinutes] = useState(5);
  return (
    <Sheet open onClose={onClose} title={t`Move the games`}>
      <div class="stack">
        <Stepper label={t`Later by`} value={minutes} min={-60} max={120} step={5} unit={t`min`} onChange={setMinutes} />
        <p class="small muted">
          <Trans>All games without a result move. With a minus they start earlier.</Trans>
        </p>
        <Button variant="primary" block disabled={!minutes} onClick={() => act(api.post(`${pathOf(view.eventId)}/shift`, { minutes })).then(onClose)}>
          <Trans>Move the games</Trans>
        </Button>
      </div>
    </Sheet>
  );
}
