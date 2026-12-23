import { plural, select, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLocation } from "preact-iso";
import { useState } from "preact/hooks";
import type { EventDetail } from "../../shared/types";
import { api, errorMessage } from "../api";
import { addMinutes, BlockSheet, blockTime, minutesBetween, newBlockBody, taskLabel, taskTime, typeHelpers, whoText, useTeamOptions, type DutyTypeInfo, type NewBlock, type TemplateInfo } from "../duty-blocks";
import { addDays, time as timeOf, todayLocal } from "../format";
import { Icon } from "../icons";
import { useActiveModules } from "../modules";
import { useMe } from "../session";
import { invalidate, useQuery } from "../store";
import {
  Button,
  Field,
  Segmented,
  SwitchRow,
  TextField,
  toast,
  TopBar,
  useDocumentTitle,
} from "../ui";
import { useLocations } from "./event";
import { AttendanceModeSwitches, NO_MODE } from "../special-attendance";
import { useVenue } from "../club";
import { FriendlyRow } from "../friendly";
import { NO_PLACE, PlaceField, type PlaceValue } from "../place-field";

type NewKind = "game" | "special";

/**
 * Create an event: a game that is not in the game schedule (friendly, tournament) for one team, or a special event.
 * From within a team it is for that team; under Administration the team is chosen, for special events also several.
 */
export function SpecialEventPage({ id }: { id?: string }) {
  useDocumentTitle(t`Create event`);
  const [kind, setKind] = useState<NewKind>("special");
  const me = useMe();
  const { route } = useLocation();
  const { data: locs } = useLocations();
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(addDays(todayLocal(), 7));
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("");
  const [place, setPlace] = useState<PlaceValue>(NO_PLACE);
  const [notes, setNotes] = useState("");
  const [modes, setModes] = useState(NO_MODE);
  const teams = me.manageableTeams;
  // From within a team it is preselected, likewise if there is only one
  const [teamIds, setTeamIds] = useState<number[]>(
    id ? [Number(id)] : teams.length === 1 ? [teams[0]!.id] : [],
  );
  const [clubWide, setClubWide] = useState(false);
  // What modules make of the event (a tournament), by module id; null or missing: nothing
  const moduleParts = useActiveModules().flatMap((m) => (m.newSpecialEvent ? [{ id: m.manifest.id, part: m.newSpecialEvent }] : []));
  const [extras, setExtras] = useState<Record<string, unknown>>({});
  const formEvent = { start, end, teamIds: clubWide ? null : teamIds };
  const [blocks, setBlocks] = useState<NewBlock[]>([]);
  // Groups only have special events
  const isGroup = !!id && me.groupIds.includes(Number(id));
  const gameTeams = teams.filter((x) => !me.groupIds.includes(x.id));
  const [gameTeam, setGameTeam] = useState<number | null>(id ? Number(id) : gameTeams.length === 1 ? gameTeams[0]!.id : null);
  const gamePossible = id ? !isGroup : gameTeams.length > 0;

  return (
    <main class="page">
      <TopBar
        title={kind === "game" ? t`Create game` : t`Special event`}
        kicker={clubWide ? t`Whole club` : t`Create event`}
        back={id ? `/team/${id}` : "/verwaltung/sondertermine"}
      />
      <div class="content">
        {isGroup ? (
          <p class="small muted">
            <Trans>E.g. a meeting or a training course. All members of the group are invited and accept or decline.</Trans>
          </p>
        ) : null}
        {gamePossible ? (
          <>
            <Segmented<NewKind>
              label={t`Kind of event`}
              value={kind}
              onChange={setKind}
              options={[
                { value: "game", label: t`Game` },
                { value: "special", label: t`Special event` },
              ]}
            />
            <p class="small muted">
              {kind === "game"
                ? t`A game that is not in the game schedule, e.g. a friendly or a tournament at another club. With squad, meeting point and helper duties like every game.`
                : t`E.g. a photo shoot, a party or a parents' evening. Everyone in the team is invited and accepts or declines.`}
            </p>
          </>
        ) : null}
        {kind === "game" && !id && gameTeams.length > 1 ? (
          <Field label={t({ message: "Team", context: "filter" })}>
            {(fid) => (
              <select id={fid} class="select" value={gameTeam ?? ""} onChange={(e) => setGameTeam(Number((e.target as HTMLSelectElement).value) || null)}>
                <option value="">{t`Please choose`}</option>
                {gameTeams.map((x) => (
                  <option value={x.id}>{x.name}</option>
                ))}
              </select>
            )}
          </Field>
        ) : null}
        {kind === "game" ? (
          <NewGameForm teamId={gameTeam} locations={locs?.locations ?? []} />
        ) : null}
        {kind === "special" ? (
          <>
            {moduleParts.map(({ id: module, part }) => (
              <part.fields
                key={module}
                value={extras[module] ?? null}
                onChange={(next) => setExtras((x) => ({ ...x, [module]: next }))}
                event={formEvent}
              />
            ))}
            <TextField
              label={t`Title`}
              value={title}
              onInput={setTitle}
              maxLength={80}
              placeholder={t`e.g. end of season, tournament, photo shoot`}
            />
            <Field label={t`Date`}>
              {(fid) => (
                <input
                  id={fid}
                  class="input"
                  type="date"
                  value={date}
                  onInput={(e) => setDate((e.target as HTMLInputElement).value)}
                />
              )}
            </Field>
            <div class="grid-2">
              <Field label={t`Start`}>
                {(fid) => (
                  <input
                    id={fid}
                    class="input"
                    type="time"
                    value={start}
                    onInput={(e) =>
                      setStart((e.target as HTMLInputElement).value)
                    }
                  />
                )}
              </Field>
              <Field label={t`End (optional)`}>
                {(fid) => (
                  <input
                    id={fid}
                    class="input"
                    type="time"
                    value={end}
                    onInput={(e) =>
                      setEnd((e.target as HTMLInputElement).value)
                    }
                  />
                )}
              </Field>
            </div>
            <PlaceField label={t`Location (optional)`} none={t`No location`} locations={locs?.locations ?? []} value={place} onChange={setPlace} />
            <Field label={t`Info (optional)`}>
              {(fid) => (
                <textarea
                  id={fid}
                  class="textarea"
                  value={notes}
                  maxLength={1000}
                  onInput={(e) =>
                    setNotes((e.target as HTMLTextAreaElement).value)
                  }
                />
              )}
            </Field>
            <ul class="list" aria-label={t`Responses`}>
              <AttendanceModeSwitches value={modes} eventDate={date} onChange={setModes} />
            </ul>
            {me.isAdmin ? (
              <ul class="list">
                <li>
                  <SwitchRow
                    label={t`For the whole club`}
                    sub={t`All players of all teams`}
                    checked={clubWide}
                    onChange={setClubWide}
                  />
                </li>
              </ul>
            ) : null}
            {!clubWide && teams.length ? (
              <div class="field" role="group" aria-label={t`Teams`}>
                <span class="field-label">
                  <Trans>Teams</Trans>
                </span>
                {teams.length > 1 ? (
                  <span class="field-hint">
                    <Trans>Several possible</Trans>
                  </span>
                ) : null}
                <div class="chips">
                  {teams.map((t) => (
                    <button
                      type="button"
                      class={`chip ${teamIds.includes(t.id) ? "selected" : ""}`}
                      aria-pressed={teamIds.includes(t.id) ? "true" : "false"}
                      onClick={() =>
                        setTeamIds(
                          teamIds.includes(t.id)
                            ? teamIds.filter((x) => x !== t.id)
                            : [...teamIds, t.id],
                        )
                      }
                    >
                      {t.name}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <HelperBlocks date={date} start={start} end={end} blocks={blocks} onChange={setBlocks} />
            <Button
              variant="primary"
              size="lg"
              disabled={!title.trim() || (!clubWide && !teamIds.length)}
              onClick={async () => {
                if (end && end <= start) {
                  toast(t`The end must be after the start.`, "error");
                  return;
                }
                if (modes.respondBy && modes.respondBy > date) {
                  toast(t`The last day to respond must not be after the event.`, "error");
                  return;
                }
                const chosen = moduleParts.filter((m) => extras[m.id] != null);
                const wrong = chosen.map((m) => m.part.check(extras[m.id], formEvent)).find((x) => x);
                if (wrong) {
                  toast(wrong, "error");
                  return;
                }
                const event = await api.post<EventDetail>("/events", {
                  title: title.trim(),
                  startsAt: `${date}T${start}`,
                  endsAt: end ? `${date}T${end}` : null,
                  ...place,
                  notes: notes.trim() || null,
                  ...modes,
                  teamIds: clubWide ? [] : teamIds,
                  clubWide,
                  // Time slots follow the date of the event (the date may have been changed after the slots were created)
                  duties: blocks.map((b) => {
                    const due = b.when ? taskTime(b.when, `${date}T${start}`, end ? `${date}T${end}` : null) : null;
                    const startsAt = due ?? `${date}${b.startsAt.slice(10)}`;
                    // By length, so a shift past midnight ends on the next day
                    return { ...newBlockBody(b), startsAt, endsAt: due ?? addMinutes(startsAt, minutesBetween(b.startsAt, b.endsAt)) };
                  }),
                });
                if (blocks.length) invalidate("/duties");
                invalidate("/events");
                toast(t`Event created. Everyone involved has been notified.`);
                // The event exists by now: if a module's part fails, it says so and can be done on the event page
                for (const m of chosen) await m.part.save(event.id, extras[m.id], formEvent).catch((err) => toast(errorMessage(err), "error"));
                route(`/termine/${event.id}`, true);
              }}
            >
              <Trans>Create event</Trans>
            </Button>
          </>
        ) : null}
      </div>
    </main>
  );
}

function NewGameForm({
  teamId,
  locations,
}: {
  /** null: not chosen yet */
  teamId: number | null;
  locations: { id: number; name: string }[];
}) {
  const { route } = useLocation();
  const venue = useVenue();
  const [opponent, setOpponent] = useState("");
  const [where, setWhere] = useState<"home" | "away">("home");
  const [date, setDate] = useState(addDays(todayLocal(), 7));
  const [time, setTime] = useState("11:00");
  const [friendly, setFriendly] = useState(false);
  const [place, setPlace] = useState<PlaceValue>(NO_PLACE);
  return (
    <>
      <TextField
        label={t`Opponent or tournament`}
        value={opponent}
        onInput={setOpponent}
        maxLength={80}
        placeholder={t`e.g. HSG Musterstadt`}
      />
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
        <Field label={t`Date`}>
          {(fid) => (
            <input
              id={fid}
              class="input"
              type="date"
              value={date}
              onInput={(e) => setDate((e.target as HTMLInputElement).value)}
            />
          )}
        </Field>
        <Field label={t`Start of play`}>
          {(fid) => (
            <input
              id={fid}
              class="input"
              type="time"
              value={time}
              onInput={(e) => setTime((e.target as HTMLInputElement).value)}
            />
          )}
        </Field>
      </div>
      <PlaceField
        label={select(venue, { hall: "Hall (optional)", pitch: "Pitch (optional)", other: "Venue (optional)" })}
        none={select(venue, { hall: "No hall given", pitch: "No pitch given", other: "No venue given" })}
        locations={locations}
        value={place}
        onChange={setPlace}
      />
      <ul class="list">
        <li>
          <FriendlyRow checked={friendly} onChange={setFriendly} />
        </li>
      </ul>
      <Button
        variant="primary"
        size="lg"
        disabled={!teamId || !opponent.trim() || !date || !time}
        onClick={async () => {
          const res = await api.post<{ id: number }>(
            `/duties/teams/${teamId}/games`,
            {
              opponent: opponent.trim(),
              isHome: where === "home",
              date,
              time,
              ...place,
              friendly,
            },
          );
          invalidate("/events");
          invalidate("/duties");
          toast(t`Game created. The team has been notified.`);
          route(`/termine/${res.id}`, true);
        }}
      >
        <Trans>Create game</Trans>
      </Button>
    </>
  );
}

/**
 * "Helpers needed" when creating a special event: tasks (done outside the event) and shifts on site, "Next shift"
 * (same duty, same duration, directly after) and "Apply duty plan".
 */
function HelperBlocks({ date, start, end, blocks, onChange }: { date: string; start: string; end: string; blocks: NewBlock[]; onChange: (b: NewBlock[]) => void }) {
  const [on, setOn] = useState(blocks.length > 0);
  const [adding, setAdding] = useState<"task" | "onsite" | null>(null);
  const [editing, setEditing] = useState<NewBlock | null>(null);
  const replace = (b: NewBlock, by: NewBlock) => onChange(blocks.map((x) => (x === b ? by : x)));
  const teamOptions = useTeamOptions();
  const [templateId, setTemplateId] = useState("");
  const types = useQuery<{ types: DutyTypeInfo[] }>(on ? "/duty-types" : null);
  const templates = useQuery<{ templates: TemplateInfo[] }>(on ? "/duty-templates" : null);
  const eventStart = `${date}T${start}`;
  const eventEnd = end && end > start ? `${date}T${end}` : null;
  const sorted = [...blocks].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const last = blocks.filter((b) => b.mode === "onsite").at(-1);

  const applyTemplate = () => {
    const t = templates.data?.templates.find((x) => String(x.id) === templateId);
    if (!t) return;
    const coreEnd = eventEnd ?? addMinutes(eventStart, 120);
    const added: NewBlock[] = [];
    for (const item of t.items) {
      const type = types.data?.types.find((x) => x.id === item.dutyTypeId);
      if (!type) continue;
      // Taking turns only exists for games: here all teams of the list may help
      const own = typeHelpers(type);
      const helpers = {
        who: item.who ?? own.who,
        assignOnly: item.assignOnly ?? own.assignOnly,
        mode: item.helperTeams?.length ? ("teams" as const) : ("default" as const),
        teams: item.helperTeams ?? [],
      };
      const base = { dutyTypeId: type.id, label: type.name, slots: item.slots, mode: type.mode, helpers };
      if (type.mode === "task") {
        const when = item.taskWhen === "before" ? "start" : "end";
        const at = taskTime(when, eventStart, eventEnd);
        added.push({ ...base, when, startsAt: at, endsAt: at });
      } else added.push({ ...base, startsAt: addMinutes(eventStart, -item.beforeMin), endsAt: addMinutes(coreEnd, item.afterMin) });
    }
    onChange([...blocks, ...added]);
    setTemplateId("");
    const count = added.length;
    toast(plural(count, { one: "# duty applied. It is saved with the event.", other: "# duties applied. They are saved with the event." }));
  };

  const group = (kind: "task" | "onsite", title: string, sub: string) => {
    const list = sorted.filter((b) => b.mode === kind);
    return (
      <section class="stack-sm" aria-label={title}>
        <div>
          <strong>{title}</strong>
          <span class="small muted duty-list-sub">{sub}</span>
        </div>
        {list.length ? (
          <ul class="duty-block-list">
            {list.map((b) => {
              // Two shifts of the same duty differ by their time
              const label = kind === "task" ? b.label : `${b.label} ${timeOf(b.startsAt)}`;
              const h = b.helpers;
              return (
                <li class="duty-block-row">
                  <button type="button" class="duty-block-label" aria-label={t`${label}: change`} onClick={() => setEditing(b)}>
                    <strong>{b.label}</strong>
                    <span class="small muted">{b.when ? taskLabel(b.when) : blockTime(b, eventStart)}</span>
                    <span class="small muted">
                      {whoText({ who: h.who, assignOnly: h.assignOnly, mode: h.mode, teamNames: h.teams.map((id) => teamOptions.find((tm) => tm.id === id)?.name ?? "?"), invited: true })}
                    </span>
                  </button>
                  <div class="duty-stepper-inline">
                    <button type="button" class="icon-btn icon-btn-sm" aria-label={t`${label}: one slot fewer`} disabled={b.slots <= 1} onClick={() => replace(b, { ...b, slots: b.slots - 1 })}>
                      −
                    </button>
                    <strong aria-live="polite">{b.slots}</strong>
                    <button type="button" class="icon-btn icon-btn-sm" aria-label={t`${label}: one slot more`} disabled={b.slots >= 20} onClick={() => replace(b, { ...b, slots: b.slots + 1 })}>
                      +
                    </button>
                  </div>
                  <button type="button" class="icon-btn icon-btn-sm" aria-label={t`Remove ${label}`} onClick={() => onChange(blocks.filter((x) => x !== b))}>
                    <Icon name="trash" size={16} />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
        <div class="btn-row">
          <Button size="sm" variant="dashed" icon="plus" onClick={() => setAdding(kind)}>
            {kind === "task" ? t`Add task` : t`Add shift`}
          </Button>
          {kind === "onsite" && last ? (
            <Button
              size="sm"
              variant="dashed"
              icon="plus"
              onClick={() => {
                const minutes = minutesBetween(last.startsAt, last.endsAt);
                onChange([...blocks, { ...last, startsAt: last.endsAt, endsAt: addMinutes(last.endsAt, minutes) }]);
              }}
            >
              <Trans>Next shift</Trans>
            </Button>
          ) : null}
        </div>
      </section>
    );
  };

  return (
    <section class="stack-sm" aria-label={t`Helpers needed`}>
      <ul class="list">
        <li>
          <SwitchRow
            label={t`Helpers needed`}
            sub={t`Tasks and shifts appear in the Helpers tab, where people sign up.`}
            checked={on}
            onChange={(v) => {
              setOn(v);
              if (!v) onChange([]);
            }}
          />
        </li>
      </ul>
      {on ? (
        <>
          {group("task", t`Tasks`, t`Done outside the event: ready by the start or after it`)}
          {group("onsite", t`Shifts on site`, t`During the event, with start and end`)}
          {templates.data?.templates.length ? (
            <div class="duty-template-apply">
              <Field label={t`Apply duty plan`}>
                {(fid) => (
                  <select id={fid} class="select" value={templateId} onChange={(e) => setTemplateId((e.target as HTMLSelectElement).value)}>
                    <option value="">{t`– Choose duty plan –`}</option>
                    {templates.data!.templates.map((t) => (
                      <option value={String(t.id)}>{t.name}</option>
                    ))}
                  </select>
                )}
              </Field>
              <Button size="sm" disabled={!templateId || !types.data} onClick={applyTemplate}>
                <Trans>Apply</Trans>
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
      {adding ? (
        <BlockSheet
          date={date}
          kind={adding}
          start={last ? last.endsAt.slice(11, 16) : start}
          eventStart={eventStart}
          eventEnd={eventEnd}
          onClose={() => setAdding(null)}
          onSave={(b) => onChange([...blocks, b])}
        />
      ) : null}
      {editing ? (
        <BlockSheet
          date={editing.startsAt.slice(0, 10)}
          kind={editing.mode}
          block={editing}
          start={start}
          eventStart={eventStart}
          eventEnd={eventEnd}
          onClose={() => setEditing(null)}
          onSave={(b) => replace(editing, b)}
        />
      ) : null}
    </section>
  );
}
