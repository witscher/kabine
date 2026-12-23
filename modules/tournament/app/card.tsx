// The tournament on the event page: organisers set it up and start it here, everyone else finds the way to it.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLocation } from "preact-iso";
import { useState } from "preact/hooks";
import type { EventDetail } from "../../../shared/types";
import { api } from "../../../src/api";
import { invalidate } from "../../../src/store";
import { Button } from "../../../src/ui";
import type { TournamentAtEvent } from "../types";
import { pathOf, SetupSheet } from "./parts";

export function TournamentCard({ event, data, reload }: { event: EventDetail; data: unknown; reload: () => void }) {
  const { named, phase, canManage, rehearsal, today, winner } = data as TournamentAtEvent;
  const [open, setOpen] = useState(false);
  const { route } = useLocation();
  const changed = () => {
    invalidate("/events");
    reload();
  };
  const page = `/turnier/${event.id}`;
  const running = phase === "checkin" || phase === "games";
  const sheet = open ? <SetupSheet eventId={event.id} onClose={() => setOpen(false)} onSaved={changed} /> : null;
  // Most special events are no tournament (the form for a new one asks): only a button for organisers
  if (phase === null)
    return (
      <section aria-label={t`Tournament`}>
        <Button variant="coach" block onClick={() => setOpen(true)}>
          <Trans>Make this a tournament</Trans>
        </Button>
        {sheet}
      </section>
    );
  return (
    <section class="card card-pad stack-sm" aria-label={t`Tournament`}>
      <h2 class="section-title tour-title">
        <Trans>Tournament</Trans>
      </h2>
      {phase === "setup" ? (
        <p class="small muted">
          {named
            ? canManage
              ? t`Make the schedule as soon as you know the teams, also days before. Then you can print it for the guests.`
              : t`The schedule appears here as soon as it is fixed.`
            : !canManage
            ? t`On the day everyone who plays checks in here in the app, then the teams are drawn.`
            : today
              ? t`Everything is ready. With the start, check-in opens for everyone.`
              : t`Everything is ready. You start the tournament on the day of the event, then check-in opens.`}
          {rehearsal ? ` ${t`Until the event begins you can play it through: only the organisers see that, and nobody gets a message.`}` : null}
        </p>
      ) : phase === "ended" ? (
        <p>{winner ? t`Winner: ${winner}` : t`The tournament is over.`}</p>
      ) : (
        <p class="small muted">{phase === "checkin" ? t`Check-in is open.` : today ? t`The games are running.` : t`The schedule is fixed.`}</p>
      )}
      {named && phase === "setup" && canManage ? (
        <a class="btn btn-primary" href={page}>
          <Trans>Make the schedule</Trans>
        </a>
      ) : null}
      {!named && phase === "setup" && canManage && today ? (
        <Button
          variant="primary"
          block
          onClick={async () => {
            await api.post(`${pathOf(event.id)}/start`);
            invalidate(pathOf(event.id));
            invalidate("/events");
            route(page);
          }}
        >
          <Trans>Start the tournament</Trans>
        </Button>
      ) : null}
      {rehearsal ? (
        <Button
          variant="coach"
          onClick={async () => {
            if (rehearsal === "possible") await api.post(`${pathOf(event.id)}/rehearse`);
            invalidate(pathOf(event.id));
            invalidate("/events");
            route(page);
          }}
        >
          {rehearsal === "possible" ? t`Trial run` : t`Continue the trial run`}
        </Button>
      ) : null}
      {canManage && phase === "setup" ? (
        <Button variant="coach" onClick={() => setOpen(true)}>
          <Trans>Change settings</Trans>
        </Button>
      ) : null}
      {running || phase === "ended" ? (
        <a class={`btn ${running ? "btn-primary" : ""}`} href={page}>
          {!running ? t`Results and tables` : named && !today ? t`To the schedule` : t`To the tournament`}
        </a>
      ) : null}
      {sheet}
    </section>
  );
}
