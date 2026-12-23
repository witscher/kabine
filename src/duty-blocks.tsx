// Shifts and tasks of helper duties: time display, the forms to add and change them, and "Who helps" (which people,
// from which teams, do they sign up or does the coach assign them) with the finished sentence.
// Used in the duty plan, in the Helpers tab (manage duties), on the event page and when creating a special event.
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { intlTag } from "../shared/dates";
import { time } from "./format";
import { currentLocale } from "./i18n";
import { useQuery } from "./store";
import type { HelpText } from "./help-texts";
import { Button, Field, InfoButton, Segmented, Sheet, SwitchRow, TextField } from "./ui";

export interface DutyTypeInfo {
  id: number;
  name: string;
  mode: "onsite" | "task";
  whoParents: boolean;
  whoPlayers: boolean;
  whoCoaches: boolean;
  whoMembers: boolean;
  whoQualified: boolean;
  noteAllowed: boolean;
  needsSkill: boolean;
  /** Who approves the prior knowledge: the person in the profile or an admin */
  skillGrant: "self" | "admin";
  /** Assigned by the coach: nobody signs up themselves */
  assignOnly?: boolean;
  /** Send "helpers wanted" */
  notifyOpen?: boolean;
  /** Adults only (by birth year) */
  adultsOnly?: boolean;
  archived: boolean;
  /** Admins only: where the type is used (it can only be deleted when nowhere) */
  usage?: { blocks: number; templates: number; ageClasses: number; grants: number };
}

export interface TemplateInfo {
  id: number;
  name: string;
  defaultFor: "home" | "away" | null;
  items: {
    dutyTypeId: number;
    slots: number;
    beforeMin: number;
    afterMin: number;
    taskWhen: "before" | "after";
    helperMode?: HelperMode;
    helperTeams?: number[];
    who?: Who;
    assignOnly?: boolean;
  }[];
}

/** Which people help. */
export interface Who {
  parents: boolean;
  players: boolean;
  coaches: boolean;
  members: boolean;
}

/** From which teams: the event's own, certain teams, or certain teams taking turns (duty plan only). */
export type HelperMode = "default" | "teams" | "rotate";

/** "Helpers from" on a block, as the server sends it */
export interface HelperFrom {
  mode: "teams" | "rotate";
  teams: { id: number; name: string }[];
  /** Taking turns: the team in charge this time */
  current: { id: number; name: string } | null;
  /** Managers: the team in charge has an event of its own at the same time */
  conflict: string | null;
}

export function helperFromText(h: HelperFrom | null | undefined): string | null {
  if (!h) return null;
  if (h.mode === "rotate") {
    const team = h.current?.name;
    return team ? t`this time ${team}` : t`taking turns, no team yet`;
  }
  const teams = h.teams.map((tm) => tm.name).join(", ");
  return t`from ${teams}`;
}

export const whoHelpsHelp = (): HelpText => ({
  title: t`Who helps`,
  text: t`Parents do the duty themselves, players of children's teams are signed up by their parents. In teams without parents the players take the parents' place. With certain teams people find the duty in the Helpers tab under “Help out”. When teams take turns, the team is next whose last duty was longest ago; its chat is told a week before. Coaches and admins can change the team for a single game.`,
  example: t`Home game of the first team: wipers are players of the under-11s and under-13s, taking turns; the counter is run by parents of the under-13s.`,
});

export function useTeamOptions() {
  return useQuery<{ teams: { id: number; name: string }[] }>("/duties/team-options").data?.teams ?? [];
}

export const EVERYONE: Who = { parents: true, players: true, coaches: true, members: false };

export interface Helpers {
  who: Who;
  assignOnly: boolean;
  mode: HelperMode;
  teams: number[];
}

/** Names joined as in a sentence: "A, B and C". */
function joined(names: string[]): string {
  return new Intl.ListFormat(intlTag(currentLocale()), { type: "conjunction" }).format(names);
}

/**
 * The finished sentence: "Parents of the team", "Players of A, B and C, taking turns", "Coach assigns: …".
 * invited: at special events the people come from all invited teams.
 */
export function whoText(h: { who: Who; assignOnly?: boolean; mode: HelperMode; teamNames: string[]; invited?: boolean }): string {
  const w = h.who;
  const all = w.parents && w.players && w.coaches;
  if (h.mode === "default" && all && h.invited) return h.assignOnly ? t`The coach assigns: everyone invited` : t`Everyone invited`;
  const people = joined(
    [
      w.parents ? t`Parents` : null,
      w.players ? t({ message: "Players", context: "short" }) : null,
      w.coaches ? t({ message: "Coaches", context: "short" }) : null,
      w.members && h.mode === "default" ? t`Members` : null,
    ].filter((x): x is string => !!x),
  );
  if (!people) return t`Nobody chosen yet`;
  const teams = joined(h.teamNames);
  const text =
    h.mode === "default"
      ? h.invited
        ? t`${people} of the invited teams`
        : t`${people} of the team`
      : !h.teamNames.length
        ? t`${people}, no team chosen yet`
        : h.mode === "rotate"
          ? t`${people} of ${teams}, taking turns`
          : t`${people} of ${teams}`;
  return h.assignOnly ? t`The coach assigns: ${text}` : text;
}

/** The sentence for a block from the server. */
export function blockWho(b: { who?: Who | null; assignOnly?: boolean; helperFrom?: HelperFrom | null }, invited: boolean): string | null {
  if (!b.who) return null;
  const hf = b.helperFrom ?? null;
  // Taking turns: at the event only the team of this time counts
  const names = hf ? (hf.mode === "rotate" ? (hf.current ? [hf.current.name] : []) : hf.teams.map((tm) => tm.name)) : [];
  const text = whoText({ who: b.who, assignOnly: b.assignOnly, mode: hf ? "teams" : "default", teamNames: names, invited });
  return hf?.mode === "rotate" && hf.current ? t`${text} (this time)` : text;
}

export const helpersValid = (h: Helpers) => (h.who.parents || h.who.players || h.who.coaches || h.who.members) && (h.mode === "default" || h.teams.length > 0);

/** "Who helps" in three questions, with the finished sentence below. */
export function WhoHelpsField(props: { value: Helpers; allowRotate: boolean; invited?: boolean; onChange: (h: Helpers) => void }) {
  const h = props.value;
  const options = useTeamOptions();
  const name = (id: number) => options.find((tm) => tm.id === id)?.name ?? "?";
  const set = (patch: Partial<Helpers>) => props.onChange({ ...h, ...patch });
  const chip = (label: string, on: boolean, toggle: () => void) => (
    <button type="button" class={`chip ${on ? "selected" : ""}`} aria-pressed={on ? "true" : "false"} onClick={toggle}>
      {label}
    </button>
  );
  const certain = h.mode !== "default";
  return (
    <section class="who-helps" aria-label={t`Who helps`}>
      <span class="field-label">
        <Trans>Who helps?</Trans> <InfoButton topic={whoHelpsHelp()} />
      </span>
      <div class="chips" role="group" aria-label={t`People who help`}>
        {chip(t`Parents`, h.who.parents, () => set({ who: { ...h.who, parents: !h.who.parents } }))}
        {chip(t({ message: "Players", context: "short" }), h.who.players, () => set({ who: { ...h.who, players: !h.who.players } }))}
        {chip(t({ message: "Coaches", context: "short" }), h.who.coaches, () => set({ who: { ...h.who, coaches: !h.who.coaches } }))}
        {!certain ? chip(t`Members`, h.who.members, () => set({ who: { ...h.who, members: !h.who.members } })) : null}
      </div>
      <Segmented<"own" | "teams">
        label={t`From which teams`}
        value={certain ? "teams" : "own"}
        onChange={(v) => set(v === "own" ? { mode: "default", teams: [] } : { mode: "teams", who: { ...h.who, members: false } })}
        options={[
          { value: "own", label: props.invited ? t`Invited teams` : t`Own team` },
          { value: "teams", label: t`Certain teams` },
        ]}
      />
      {certain ? (
        <div class="chips" role="group" aria-label={t`Teams that help`}>
          {options.map((tm) => chip(tm.name, h.teams.includes(tm.id), () => set({ teams: h.teams.includes(tm.id) ? h.teams.filter((x) => x !== tm.id) : [...h.teams, tm.id] })))}
        </div>
      ) : null}
      <ul class="list">
        {certain && props.allowRotate ? (
          <li>
            <SwitchRow label={t`Teams take turns`} sub={t`One team per game, always the one whose last duty was longest ago`} checked={h.mode === "rotate"} onChange={(on) => set({ mode: on ? "rotate" : "teams" })} />
          </li>
        ) : null}
        <li>
          <SwitchRow label={t`The coach assigns`} sub={t`Otherwise people sign up themselves`} checked={h.assignOnly} onChange={(assignOnly) => set({ assignOnly })} />
        </li>
      </ul>
      <p class="duty-preview" aria-live="polite">
        {whoText({ who: h.who, assignOnly: h.assignOnly, mode: h.mode, teamNames: h.teams.map(name), invited: props.invited })}
      </p>
    </section>
  );
}

/** "Who helps" folded to its sentence; opens on a tap. For forms where the default usually fits. */
export function WhoHelpsFold(props: Parameters<typeof WhoHelpsField>[0]) {
  const [open, setOpen] = useState(!helpersValid(props.value));
  const options = useTeamOptions();
  if (open) return <WhoHelpsField {...props} />;
  const h = props.value;
  return (
    <button type="button" class="who-fold" onClick={() => setOpen(true)}>
      <span class="main">
        <span class="small muted">
          <Trans>Who helps?</Trans>
        </span>
        <strong>{whoText({ who: h.who, assignOnly: h.assignOnly, mode: h.mode, teamNames: h.teams.map((id) => options.find((tm) => tm.id === id)?.name ?? "?"), invited: props.invited })}</strong>
      </span>
      <span class="small">
        <Trans>Change</Trans>
      </span>
    </button>
  );
}

/** "Who helps" as set on the duty type: the suggestion for a new line or block. */
export function typeHelpers(type: DutyTypeInfo | undefined): Helpers {
  const who = type ? { parents: type.whoParents, players: type.whoPlayers, coaches: type.whoCoaches, members: type.whoMembers } : { ...EVERYONE, players: false, coaches: false };
  return { who, assignOnly: type?.assignOnly ?? false, mode: "default", teams: [] };
}

/** For the server. */
export const helpersBody = (h: Helpers) => ({ who: h.who, assignOnly: h.assignOnly, helperMode: h.mode, helperTeams: h.mode === "default" ? [] : h.teams });

/** Local time plus minutes (for suggestions in the UI; the server checks). */
export function addMinutes(local: string, minutes: number): string {
  const [d, t] = local.split("T") as [string, string];
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  const [h, min] = t.split(":").map(Number) as [number, number];
  const dt = new Date(Date.UTC(y, m - 1, day, h, min + minutes));
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${p(dt.getUTCMonth() + 1)}-${p(dt.getUTCDate())}T${p(dt.getUTCHours())}:${p(dt.getUTCMinutes())}`;
}

export function minutesBetween(from: string, to: string): number {
  const ms = (l: string) => {
    const [d, t] = l.split("T") as [string, string];
    const [y, m, day] = d.split("-").map(Number) as [number, number, number];
    const [h, min] = t.split(":").map(Number) as [number, number];
    return Date.UTC(y, m - 1, day, h, min);
  };
  return Math.round((ms(to) - ms(from)) / 60_000);
}

export const taskLabel = (when: "start" | "end") => (when === "start" ? t`ready by the start` : t`after the event`);

/** "13:00–16:00", or for tasks when they are due. */
export function blockTime(b: { mode: "onsite" | "task"; startsAt: string; endsAt: string }, eventStart: string): string {
  if (b.mode === "task") return taskLabel(b.startsAt <= eventStart ? "start" : "end");
  return `${time(b.startsAt)}–${time(b.endsAt)}`;
}

export const DURATIONS = [30, 60, 90, 120, 150, 180] as const;

export function durationLabel(min: number): string {
  if (min < 60) return `${min} min`;
  const h = min / 60;
  return `${new Intl.NumberFormat(intlTag(currentLocale())).format(h)} h`;
}

export type TaskWhen = "start" | "end";

/** When a task is due: at the start of the event or at its end (without an end two hours after the start). */
export const taskTime = (when: TaskWhen, eventStart: string, eventEnd: string | null) => (when === "start" ? eventStart : (eventEnd ?? addMinutes(eventStart, 120)));

export function TaskWhenField(props: { value: TaskWhen; onChange: (v: TaskWhen) => void }) {
  return (
    <Segmented<TaskWhen>
      label={t`When`}
      value={props.value}
      onChange={props.onChange}
      options={[
        { value: "start", label: t`Ready by the start` },
        { value: "end", label: t`After the event` },
      ]}
    />
  );
}

export function SlotsStepper({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div class="duty-stepper">
      <span>
        <Trans>Slots</Trans>
      </span>
      <button type="button" class="icon-btn icon-btn-sm" aria-label={t`One slot fewer`} onClick={() => onChange(Math.max(1, value - 1))}>
        −
      </button>
      <strong aria-live="polite">{value}</strong>
      <button type="button" class="icon-btn icon-btn-sm" aria-label={t`One slot more`} onClick={() => onChange(Math.min(20, value + 1))}>
        +
      </button>
    </div>
  );
}

export interface NewBlock {
  dutyTypeId?: number;
  newTypeName?: string;
  mode: "onsite" | "task";
  /** Tasks only */
  when?: TaskWhen;
  /** Of a duty made for this event */
  noteAllowed?: boolean;
  adultsOnly?: boolean;
  /** Display name (for the list in the form) */
  label: string;
  startsAt: string;
  endsAt: string;
  slots: number;
  helpers: Helpers;
}

const editTitle = (name: string) => t`Edit ${name}`;

/**
 * End of a shift from its time of day: before the start means the next day (a shift until 1 am), but null when that
 * makes it longer than 12 hours (then it is a typo) or a time is missing.
 */
export function shiftEnd(startsAt: string, end: string): string | null {
  if (!end || startsAt.length < 16) return null;
  const sameDay = `${startsAt.slice(0, 10)}T${end}`;
  if (sameDay > startsAt) return sameDay;
  const nextDay = addMinutes(sameDay, 1440);
  return minutesBetween(startsAt, nextDay) <= 12 * 60 ? nextDay : null;
}

/** What the server gets for a new block (times of tasks from the event). */
export function newBlockBody(b: NewBlock) {
  return {
    ...(b.newTypeName ? { newTypeName: b.newTypeName, newMode: b.mode, noteAllowed: b.noteAllowed ?? false, adultsOnly: b.adultsOnly ?? false } : { dutyTypeId: b.dutyTypeId }),
    slots: b.slots,
    ...helpersBody(b.helpers),
  };
}

/**
 * Add a duty. Special events (kind): a task or a shift, with a name of one's own or a duty of the club, everyone invited
 * may help unless changed. Games: a duty of the club; whether it is a shift or a task comes from the duty. With `block`
 * it changes one that is not saved yet (special events): a shift then has an end time instead of a duration, because one
 * from the duty plan can be of any length.
 */
export function BlockSheet(props: {
  kind?: "onsite" | "task";
  block?: NewBlock;
  date: string;
  start: string;
  eventStart: string;
  /** End of the event for "until end of event" */
  eventEnd: string | null;
  onClose: () => void;
  onSave: (b: NewBlock) => Promise<void> | void;
}) {
  const { kind, block } = props;
  const types = useQuery<{ types: DutyTypeInfo[] }>("/duty-types");
  const choices = (types.data?.types ?? []).filter((ty) => !ty.whoQualified && !ty.archived && (!kind || ty.mode === kind));
  const [typeId, setTypeId] = useState("");
  const [name, setName] = useState(block?.label ?? "");
  const [start, setStart] = useState(block ? block.startsAt.slice(11, 16) : props.start);
  const [end, setEnd] = useState(block ? block.endsAt.slice(11, 16) : "");
  const [duration, setDuration] = useState<number | "end">(120);
  const [when, setWhen] = useState<TaskWhen>(block?.when ?? (kind ? "start" : "end"));
  const [slots, setSlots] = useState(block?.slots ?? 2);
  const [noteAllowed, setNoteAllowed] = useState(block?.noteAllowed ?? false);
  const [adultsOnly, setAdultsOnly] = useState(block?.adultsOnly ?? false);
  const [changed, setChanged] = useState<Helpers | null>(block?.helpers ?? null);
  // A typed name that the club has as a duty is that duty
  const selected = kind ? choices.find((ty) => ty.name.toLowerCase() === name.trim().toLowerCase()) : choices.find((ty) => String(ty.id) === typeId);
  // Unchanged it stays the duty it was, also one that is not offered here (from a duty plan) or not loaded yet
  const dutyTypeId = selected?.id ?? (block?.label === name.trim() ? block.dutyTypeId : undefined);
  const helpers = changed ?? (kind ? { who: EVERYONE, assignOnly: false, mode: "default" as const, teams: [] } : typeHelpers(selected));
  const mode = kind ?? selected?.mode ?? "onsite";
  const label = kind ? (selected?.name ?? name.trim()) : (selected?.name ?? "");
  const startsAt = mode === "task" ? taskTime(when, props.eventStart, props.eventEnd) : `${props.date}T${start}`;
  const endsAt = mode === "task" ? startsAt : block ? (shiftEnd(startsAt, end) ?? "") : duration === "end" && props.eventEnd ? props.eventEnd : addMinutes(startsAt, duration === "end" ? 120 : duration);
  const valid = !!label && (mode === "task" || (!!start && endsAt > startsAt)) && helpersValid(helpers);
  return (
    <Sheet open onClose={props.onClose} title={block ? editTitle(block.label) : kind === "task" ? t`New task` : kind === "onsite" ? t`New shift` : t`Add duty`}>
      {kind ? (
        <>
          <TextField label={kind === "task" ? t`What is to be done?` : t`Which duty?`} value={name} onInput={setName} maxLength={40} placeholder={kind === "task" ? t`e.g. bring waffle batter` : t`e.g. counter`} />
          {choices.length ? (
            <div class="chips" role="group" aria-label={t`Duties of the club`}>
              {choices.map((ty) => (
                <button type="button" class={`chip ${selected?.id === ty.id ? "selected" : ""}`} aria-pressed={selected?.id === ty.id ? "true" : "false"} onClick={() => setName(ty.name)}>
                  {ty.name}
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : (
        <Field label={t`Duty`}>
          {(id) => (
            <select
              id={id}
              class="select"
              value={typeId}
              onChange={(e) => {
                setTypeId((e.target as HTMLSelectElement).value);
                setChanged(null);
              }}
            >
              <option value="">{t`– Choose duty –`}</option>
              {choices.map((ty) => (
                <option value={String(ty.id)}>{ty.name}</option>
              ))}
            </select>
          )}
        </Field>
      )}
      {mode === "task" ? (
        <TaskWhenField value={when} onChange={setWhen} />
      ) : (
        <>
          <div class={block ? "grid-2" : undefined}>
            <Field label={t`Start time`}>{(id) => <input id={id} class="input" type="time" value={start} onInput={(e) => setStart((e.target as HTMLInputElement).value)} />}</Field>
            {block ? <Field label={t`End time`}>{(id) => <input id={id} class="input" type="time" value={end} onInput={(e) => setEnd((e.target as HTMLInputElement).value)} />}</Field> : null}
          </div>
          {block ? null : (
            <div class="field" role="group" aria-label={t`Duration`}>
              <span class="field-label">
                <Trans>Duration</Trans>
              </span>
              <div class="chips">
                {DURATIONS.map((d) => (
                  <button type="button" class={`chip ${duration === d ? "selected" : ""}`} aria-pressed={duration === d ? "true" : "false"} onClick={() => setDuration(d)}>
                    {durationLabel(d)}
                  </button>
                ))}
                {props.eventEnd ? (
                  <button type="button" class={`chip ${duration === "end" ? "selected" : ""}`} aria-pressed={duration === "end" ? "true" : "false"} onClick={() => setDuration("end")}>
                    <Trans>until end of event</Trans>
                  </button>
                ) : null}
              </div>
            </div>
          )}
        </>
      )}
      <SlotsStepper value={slots} onChange={setSlots} />
      {kind && !dutyTypeId ? (
        <ul class="list">
          <li>
            <SwitchRow label={t`Note allowed`} sub={t`Whoever signs up can add something, e.g. which cake.`} checked={noteAllowed} onChange={setNoteAllowed} />
          </li>
          <li>
            <SwitchRow label={t`Adults only`} checked={adultsOnly} onChange={setAdultsOnly} />
          </li>
        </ul>
      ) : null}
      {label ? <WhoHelpsFold key={kind ?? typeId} value={helpers} allowRotate={false} invited={!!kind} onChange={setChanged} /> : null}
      {valid ? (
        <p class="duty-preview">
          {label} · {blockTime({ mode, startsAt, endsAt }, props.eventStart)} · {plural(slots, { one: "# slot", other: "# slots" })}
        </p>
      ) : null}
      <Button
        variant="primary"
        size="lg"
        block
        disabled={!valid}
        onClick={async () => {
          await props.onSave({
            ...(dutyTypeId ? { dutyTypeId } : { newTypeName: name.trim(), noteAllowed, adultsOnly }),
            mode,
            ...(mode === "task" ? { when } : {}),
            label,
            startsAt,
            endsAt,
            slots,
            helpers,
          });
          props.onClose();
        }}
      >
        {block ? t`Save` : t`Add`}
      </Button>
    </Sheet>
  );
}

export interface BlockEdit {
  startsAt: string;
  endsAt: string;
  rotateTeamId?: number;
  helperMode?: "default" | "teams";
  helperTeams?: number[];
  who?: Who;
  assignOnly?: boolean;
}

/** Change the time, who helps or, when teams take turns, the team in charge of an existing block. */
export function BlockEditSheet(props: {
  block: {
    label: string;
    mode: "onsite" | "task";
    startsAt: string;
    endsAt: string;
    total: number;
    helperFrom?: HelperFrom | null;
    who?: Who | null;
    assignOnly?: boolean;
  };
  /** Special event: people of the invited teams */
  invited: boolean;
  /** Start and end of the event: a task is due at one of them */
  eventStart: string;
  eventEnd: string | null;
  onClose: () => void;
  onSave: (v: BlockEdit) => Promise<void> | void;
}) {
  const hf = props.block.helperFrom ?? null;
  const turns = hf?.mode === "rotate";
  const [rotateTeam, setRotateTeam] = useState(hf?.current?.id ?? hf?.teams[0]?.id ?? 0);
  const [helpers, setHelpers] = useState<Helpers>({
    who: props.block.who ?? EVERYONE,
    assignOnly: props.block.assignOnly ?? false,
    mode: hf ? "teams" : "default",
    teams: hf?.mode === "teams" ? hf.teams.map((tm) => tm.id) : [],
  });
  const extra = (): Partial<BlockEdit> =>
    turns
      ? rotateTeam && rotateTeam !== hf?.current?.id
        ? { rotateTeamId: rotateTeam }
        : {}
      : { ...helpersBody(helpers), helperMode: helpers.mode === "default" ? "default" : "teams" };
  const order = hf ? hf.teams.map((tm) => tm.name).join(", ") : "";
  const date = props.block.startsAt.slice(0, 10);
  const [start, setStart] = useState(props.block.startsAt.slice(11, 16));
  const [end, setEnd] = useState(props.block.endsAt.slice(11, 16));
  const [when, setWhen] = useState<TaskWhen>(props.block.startsAt <= props.eventStart ? "start" : "end");
  const task = props.block.mode === "task";
  const until = start ? shiftEnd(`${date}T${start}`, end) : null;
  return (
    <Sheet open onClose={props.onClose} title={props.block.label}>
      <p class="small muted">
        <Trans>Only applies to this event.</Trans>
      </p>
      {task ? (
        <TaskWhenField value={when} onChange={setWhen} />
      ) : (
        <div class="grid-2">
          <Field label={t`Start time`}>{(id) => <input id={id} class="input" type="time" value={start} onInput={(e) => setStart((e.target as HTMLInputElement).value)} />}</Field>
          <Field label={t`End time`}>{(id) => <input id={id} class="input" type="time" value={end} onInput={(e) => setEnd((e.target as HTMLInputElement).value)} />}</Field>
        </div>
      )}
      {turns ? (
        <div class="field stack-sm">
          <Field label={t`In charge this time`}>
            {(id) => (
              <select id={id} class="select" value={String(rotateTeam)} onChange={(e) => setRotateTeam(Number((e.target as HTMLSelectElement).value))}>
                {hf!.teams.map((tm) => (
                  <option value={String(tm.id)}>{tm.name}</option>
                ))}
              </select>
            )}
          </Field>
          {hf!.conflict ? <p class="small duty-conflict">{hf!.conflict}</p> : null}
          <span class="small muted">
            <Trans>These teams take turns: {order}. The new team is told in its chat in good time.</Trans>
          </span>
        </div>
      ) : (
        <WhoHelpsFold value={helpers} allowRotate={false} invited={props.invited} onChange={setHelpers} />
      )}
      <Button
        variant="primary"
        size="lg"
        block
        disabled={(!task && !until) || (!turns && !helpersValid(helpers))}
        onClick={async () => {
          if (task) {
            const at = taskTime(when, props.eventStart, props.eventEnd);
            await props.onSave({ startsAt: at, endsAt: at, ...extra() });
          } else
            await props.onSave({
              startsAt: `${date}T${start}`,
              endsAt: until!,
              ...extra(),
            });
          props.onClose();
        }}
      >
        <Trans>Save</Trans>
      </Button>
    </Sheet>
  );
}
