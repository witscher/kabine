// Events of all teams for admins: Administration → Events, and the start page of admins without a team. Trainings, games
// and special events by day, page by page (GET /admin/events), with filters by team, venue and kind.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import type { AllEventsPage, EventShow } from "../shared/types";
import { longDate, relativeDay, time } from "./format";
import { Icon } from "./icons";
import { useQuery } from "./store";
import { Button, Empty, ErrorBox, Spinner } from "./ui";

const kindLabels = (): { value: EventShow; label: string }[] => [
  { value: "all", label: t({ message: "All", context: "event kinds" }) },
  { value: "training", label: t`Training` },
  { value: "game", label: t`Games` },
  { value: "other", label: t({ message: "Other", context: "event kinds" }) },
];

/** `show`: the kind is chosen outside (home has its own chips), then the chips are left out. */
export function AllEvents({ show: given }: { show?: EventShow }) {
  const teams = useQuery<{ teams: { id: number; name: string }[] }>("/teams");
  const places = useQuery<{ locations: { id: number; name: string }[] }>("/locations?all=1");
  const [picked, setPicked] = useState<EventShow>("all");
  const [teamId, setTeamId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [past, setPast] = useState(false);
  const show = given ?? picked;
  const query = new URLSearchParams({ show });
  if (teamId) query.set("teamId", teamId);
  if (locationId) query.set("locationId", locationId);
  if (past) query.set("past", "1");
  const path = `/admin/events?${query}`;
  const select = (label: string, all: string, value: string, set: (v: string) => void, options: { id: number; name: string }[]) => (
    <select class="select" aria-label={label} value={value} onChange={(e) => set((e.target as HTMLSelectElement).value)}>
      <option value="">{all}</option>
      {options.map((o) => (
        <option value={String(o.id)}>{o.name}</option>
      ))}
    </select>
  );
  return (
    <section class="stack" aria-label={t`Events of all teams`}>
      {given ? (
        <h2 class="section-title">
          <Trans>Events of all teams</Trans>
        </h2>
      ) : null}
      <div class="list-controls">
        <div class="grid-2">
          {select(t({ message: "Team", context: "filter" }), t`All teams`, teamId, setTeamId, teams.data?.teams ?? [])}
          {select(t`Venue`, t`All venues`, locationId, setLocationId, places.data?.locations ?? [])}
        </div>
        {given ? null : (
          <div class="kind-chips" role="group" aria-label={t`Kind of events`}>
            {kindLabels().map((o) => (
              <button type="button" aria-pressed={show === o.value ? "true" : "false"} onClick={() => setPicked(o.value)}>
                {o.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {past ? (
        <h2 class="section-title">
          <Trans>Past events</Trans>
        </h2>
      ) : null}
      <EventsPage key={path} path={path} />
      <button type="button" class="link-btn small" style={{ alignSelf: "center" }} onClick={() => setPast(!past)}>
        {past ? t`Show upcoming events` : t`Show past events`}
      </button>
    </section>
  );
}

/** One page of the list; the next one hangs below it once asked for. `day`: the last day of the page before. */
function EventsPage({ path, after, day }: { path: string; after?: string; day?: string }) {
  // Events change on many screens: look again when the list opens
  const { data, error, reload } = useQuery<AllEventsPage>(after ? `${path}&after=${after}` : path, { refreshMs: 5_000 });
  const [more, setMore] = useState(false);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  if (!data.events.length)
    return after ? null : (
      <Empty title={t`No events`} icon="calendar">
        <Trans>There are no events for this selection.</Trans>
      </Empty>
    );
  const days: { day: string; events: AllEventsPage["events"] }[] = [];
  for (const e of data.events) {
    const d = e.startsAt.slice(0, 10);
    if (days.at(-1)?.day !== d) days.push({ day: d, events: [] });
    days.at(-1)!.events.push(e);
  }
  return (
    <>
      {days.map((d) => (
        <div class="stack-sm" key={d.day}>
          {d.day !== day ? <DayTitle day={d.day} /> : null}
          <ul class="list">
            {d.events.map((e) => (
              <EventRow key={e.id} event={e} />
            ))}
          </ul>
        </div>
      ))}
      {!data.next ? null : more ? (
        <EventsPage key={data.next} path={path} after={data.next} day={days.at(-1)!.day} />
      ) : (
        <Button onClick={() => setMore(true)}>
          <Trans>More events</Trans>
        </Button>
      )}
    </>
  );
}

function DayTitle({ day }: { day: string }) {
  const date = longDate(`${day}T00:00`);
  return (
    <h3 class="month-label">
      {date} · {relativeDay(day)}
    </h3>
  );
}

function EventRow({ event: e }: { event: AllEventsPage["events"][number] }) {
  const title = e.title;
  const end = e.endsAt && e.endsAt.slice(0, 10) === e.startsAt.slice(0, 10) ? time(e.endsAt) : "";
  return (
    <li>
      <a class={`list-row ${e.cancelled ? "dim" : ""}`} href={`/termine/${e.id}`}>
        <span class="row-time">
          <strong>{time(e.startsAt)}</strong>
          {end ? <span>{end}</span> : null}
        </span>
        <span class="main">
          <span class="title">{e.cancelled ? t`Not taking place: ${title}` : title}</span>
          <span class="sub">{[e.clubWide ? t`Whole club` : e.teams.map((x) => x.name).join(" + "), e.location].filter(Boolean).join(" · ")}</span>
        </span>
        <Icon name="chevron" size={18} />
      </a>
    </li>
  );
}
