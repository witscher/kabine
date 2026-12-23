// How people respond to a special event (docs/dev/decisions.md, Special events: attendance modes): without attendance,
// response required or registration per family. The choice for the create and edit forms, the notice on the event page,
// the family registration and the overviews for coaches, admins and organisers.
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { RESPONSE_REMINDER_DAYS } from "../shared/attendance";
import type { EventDetail, EventSummary, FamilyOverview, MyFamily } from "../shared/types";
import { api } from "./api";
import { refreshBadge } from "./badge";
import { longDate, shortDate, todayLocal } from "./format";
import { invalidate } from "./store";
import { Button, Notice, toast, useUniqueId } from "./ui";

export interface AttendanceModes {
  noAttendance: boolean;
  optionalAttendance: boolean;
  familyAttendance: boolean;
  /** The last day to answer, only with one of the last two */
  respondBy: string | null;
}

export const NO_MODE: AttendanceModes = { noAttendance: false, optionalAttendance: false, familyAttendance: false, respondBy: null };

/**
 * How do those invited respond? One question with three answers, as rows for a `<ul class="list">`. Without any mode
 * everyone counts as coming until they decline; the server refuses two modes at once. Registration per family is a
 * box under "response required": there too, whoever has not answered is reminded. It always shows, as does the last day
 * to answer; using either takes that answer, another answer clears both. eventDate: no later day can be chosen.
 */
export function AttendanceModeChoice({ value, eventDate, onChange }: { value: AttendanceModes; eventDate: string; onChange: (v: AttendanceModes) => void }) {
  const name = useUniqueId();
  const { first, last } = RESPONSE_REMINDER_DAYS;
  const current = value.noAttendance ? "noAttendance" : value.optionalAttendance || value.familyAttendance ? "optionalAttendance" : null;
  type Mode = Exclude<keyof AttendanceModes, "respondBy">;
  const choose = (mode: Mode | null, respondBy = value.respondBy) =>
    onChange(mode ? { ...NO_MODE, [mode]: true, respondBy: mode === "noAttendance" ? null : respondBy } : NO_MODE);
  const answers: { mode: Mode | null; label: string; sub: string }[] = [
    { mode: null, label: t`Everyone comes, whoever can't declines`, sub: t`As for training` },
    { mode: "optionalAttendance", label: t`Response required (RSVP)`, sub: t`Everyone says yes or no. Whoever has not answered is reminded.` },
    { mode: "noAttendance", label: t`No answer needed`, sub: t`Whoever wants to just comes along` },
  ];
  return (
    <>
      <li class="choice-head">
        <Trans>How do those invited respond?</Trans>
      </li>
      {answers.map((a) => (
        <li key={a.mode ?? "all"}>
          <label class="list-row choice-row">
            <input type="radio" name={name} checked={current === a.mode} onChange={() => choose(a.mode)} />
            <span class="main">
              <span class="title">{a.label}</span>
              <span class="sub">{a.sub}</span>
            </span>
          </label>
          {a.mode === "optionalAttendance" ? (
            <>
              <label class="list-row choice-row choice-sub">
                <input
                  type="checkbox"
                  checked={value.familyAttendance}
                  onChange={(e) => choose((e.target as HTMLInputElement).checked ? "familyAttendance" : "optionalAttendance")}
                />
                <span class="main">
                  <span class="title">
                    <Trans>Families register together</Trans>
                  </span>
                  <span class="sub">
                    <Trans>One registration per family with the number of people, for example for the summer party</Trans>
                  </span>
                </span>
              </label>
              <div class="list-row choice-sub choice-date">
                <label class="main" for={`${name}-by`}>
                  <span class="title">
                    <Trans>Respond by (optional)</Trans>
                  </span>
                  <span class="sub">
                    <Trans>Reminders then go out {first} and {last} days before this day</Trans>
                  </span>
                </label>
                <input
                  id={`${name}-by`}
                  class="input"
                  type="date"
                  value={value.respondBy ?? ""}
                  min={todayLocal()}
                  max={eventDate}
                  onInput={(e) => choose(value.familyAttendance ? "familyAttendance" : "optionalAttendance", (e.target as HTMLInputElement).value || null)}
                />
              </div>
            </>
          ) : null}
        </li>
      ))}
    </>
  );
}

/** Old name, still used by src/pages/special.tsx. */
export { AttendanceModeChoice as AttendanceModeSwitches };

/** At the top of the event page: how to respond to this event. */
export function AttendanceModeNotice({ event }: { event: EventSummary }) {
  if (event.cancelled) return null;
  if (event.noAttendance) {
    return (
      <Notice icon="info">
        <Trans>No need to accept or decline: whoever wants to, just comes along. Whoever signed up for a helper duty comes at their time, of course.</Trans>
      </Notice>
    );
  }
  if (event.optionalAttendance) {
    return (
      <Notice icon="info">
        <Trans>Response required: please say yes or no.</Trans>
        <RespondBy event={event} />
      </Notice>
    );
  }
  if (event.familyAttendance) {
    return (
      <Notice icon="info">
        <Trans>Registration per family: please say how many of your family are coming.</Trans>
        <RespondBy event={event} />
      </Notice>
    );
  }
  return null;
}

/** Until when an answer is wanted, in bold; after that day also that a late one still counts. */
function RespondBy({ event }: { event: EventSummary }) {
  if (!event.respondBy || event.isPast) return null;
  const date = longDate(event.respondBy);
  return (
    <>
      {" "}
      <strong>
        <Trans>Deadline: {date}</Trans>
      </strong>
      {event.respondBy < todayLocal() ? <> {t`(over, but a late answer still helps)`}</> : null}
    </>
  );
}

/** On the start page: the last day to answer, as long as an own answer is missing. */
export function RespondByLine({ event }: { event: EventSummary }) {
  const waiting = event.familyAttendance ? event.myFamily?.count === null : event.mine.some((m) => m.participant && m.status === "open");
  if (!event.respondBy || !waiting || event.cancelled || event.isPast) return null;
  const date = shortDate(event.respondBy);
  return (
    <p class="small muted">
      <Trans>Please respond by {date}</Trans>
    </p>
  );
}

const personsText = (n: number) => plural(n, { one: "# person", other: "# people" });

function familyState(family: MyFamily): string {
  const persons = personsText(family.count ?? 0);
  if (family.count) return t`Registered · ${persons}`;
  if (family.count === 0) return family.members === 1 ? t`You are not coming` : t`Your family is not coming`;
  return t`Not registered yet`;
}

/** Registration per family in lists (home): the state and the way to the event. */
export function FamilyShort({ event }: { event: EventSummary }) {
  const f = event.myFamily;
  if (!f) return null;
  const open = !event.isPast && !event.cancelled;
  return (
    <div class="row-gap" style={{ justifyContent: "space-between" }}>
      <span class={`pill ${f.count ? "pill-yes" : "pill-muted"}`}>{familyState(f)}</span>
      {open ? (
        <a class="btn btn-sm" href={`/termine/${event.id}`}>
          {f.count == null ? t`Register` : t`Change`}
        </a>
      ) : null}
    </div>
  );
}

/** Registration per family on the event page: one number for the whole family, anyone in it can change it. */
export function FamilyCard({ event, family, onChanged }: { event: EventSummary; family: MyFamily; onChanged: () => void }) {
  const [draft, setDraft] = useState(family.count && family.count > 0 ? family.count : family.members);
  const editable = !event.isPast && !event.cancelled;
  const alone = family.members === 1;
  const save = async (count: number) => {
    await api.put(`/events/${event.id}/family`, { count });
    invalidate("/events");
    refreshBadge();
    const persons = personsText(count);
    toast(count ? t`Registered: ${persons}.` : alone ? t`You are not coming.` : t`Saved: your family is not coming.`);
    onChanged();
  };
  const draftPersons = personsText(draft);
  const by = family.updatedBy;
  return (
    <section class="card card-body stack-sm" aria-label={alone ? t`Your registration` : t`Your family`}>
      <h2 class="section-title" style={{ margin: 0 }}>
        {alone ? t`Your registration` : t`Your family`}
      </h2>
      {alone ? null : <div class="small muted">{family.label}</div>}
      <div class="row-gap">
        <span class={`pill ${family.count ? "pill-yes" : "pill-muted"}`}>{familyState(family)}</span>
      </div>
      {editable ? (
        <>
          <div class="row-gap" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <strong>{alone ? t`How many are coming, including you?` : t`How many are coming?`}</strong>
            <div class="stepper" role="group" aria-label={t`People`}>
              <button type="button" class="icon-btn" aria-label={t`Fewer`} disabled={draft <= 1} onClick={() => setDraft(draft - 1)}>
                −
              </button>
              <span class="stepper-value" aria-live="polite">
                {draft}
              </span>
              <button type="button" class="icon-btn" aria-label={t`More`} disabled={draft >= 30} onClick={() => setDraft(draft + 1)}>
                +
              </button>
            </div>
          </div>
          {alone ? (
            <p class="small muted" style={{ margin: 0 }}>
              <Trans>You count yourself, e.g. 2 with your partner.</Trans>
            </p>
          ) : null}
          <div class="btn-row">
            {family.count !== draft ? (
              <Button variant="primary" icon="check" onClick={() => save(draft)}>
                {family.count ? t`Change to ${draft}` : t`Register: ${draftPersons}`}
              </Button>
            ) : null}
            {family.count !== 0 ? <Button onClick={() => save(0)}>{alone ? t`I'm not coming` : t`We're not coming`}</Button> : null}
          </div>
        </>
      ) : null}
      {alone ? null : (
        <p class="small muted" style={{ margin: 0 }}>
          <Trans>Counts once for the whole family. Anyone in the family can change the number.</Trans>
          {by ? ` ${t`Last changed by ${by}`}` : ""}
        </p>
      )}
    </section>
  );
}

/** Registration per family: numbers and registered families for coaches, admins and organisers. */
export function FamilyOverviewCard({ families, respondBy, onRemind }: { families: FamilyOverview; respondBy: string | null; onRemind?: () => Promise<void> }) {
  const registered = families.registered;
  const waiting = families.waiting ?? [];
  return (
    <>
      <div class="stat-tiles" role="group" aria-label={t`Registrations`}>
        <div class="stat-tile yellow">
          <div class="n">{families.persons}</div>
          <div class="l">
            <Trans>people</Trans>
          </div>
        </div>
        <div class="stat-tile">
          <div class="n">{registered}</div>
          <div class="l">{plural(registered, { one: "family", other: "families" })}</div>
        </div>
        <div class="stat-tile">
          <div class="n">{families.declined}</div>
          <div class="l">
            <Trans>not coming</Trans>
          </div>
        </div>
        <div class="stat-tile dark">
          <div class="n">{families.open}</div>
          <div class="l">
            <Trans>no answer</Trans>
          </div>
        </div>
      </div>
      {waiting.length && onRemind ? <WaitingCard names={waiting} respondBy={respondBy} onRemind={onRemind} /> : null}
      <section class="card card-body" aria-label={t`Registered families`}>
        <h2 class="section-title" style={{ margin: 0 }}>
          {plural(registered, { one: "Registered · # family", other: "Registered · # families" })}
        </h2>
        {families.units.length ? (
          <ul class="list">
            {families.units.map((u) => (
              <li class="list-row">
                <span class="main">
                  <span class="title">{u.label}</span>
                </span>
                <strong>{u.count}</strong>
              </li>
            ))}
          </ul>
        ) : (
          <p class="small muted">
            <Trans>No family has registered yet.</Trans>
          </p>
        )}
      </section>
    </>
  );
}

/**
 * "Response required": who has not answered yet, for coaches and admins, with the button to remind them all. onSelect
 * opens a person (families have none).
 */
export function WaitingCard({ names, respondBy, onRemind, onSelect }: { names: string[]; respondBy: string | null; onRemind: () => Promise<void>; onSelect?: (index: number) => void }) {
  const { first, last } = RESPONSE_REMINDER_DAYS;
  const date = respondBy ? shortDate(respondBy) : "";
  return (
    <section class="card dark card-body" aria-label={t`No response`}>
      <div class="row-gap waiting-head">
        <h2 class="section-title">
          <Trans>No response</Trans> · {names.length}
        </h2>
        <Button variant="coach" size="sm" onClick={onRemind}>
          {names.length > 1 ? <Trans>Remind all</Trans> : <Trans>Remind</Trans>}
        </Button>
      </div>
      <div class="chips">
        {names.map((n, i) =>
          onSelect ? (
            <button type="button" class="chip" onClick={() => onSelect(i)}>
              {n}
            </button>
          ) : (
            <span class="chip">{n}</span>
          ),
        )}
      </div>
      <p class="small">
        {!respondBy
          ? t`Reminders also go out by themselves, ${first} and ${last} days before the event.`
          : respondBy < todayLocal()
            ? t`The deadline was ${date}. Reminders no longer go out by themselves.`
            : t`Deadline: ${date}. Reminders also go out by themselves, ${first} and ${last} days before it.`}
      </p>
    </section>
  );
}

/** Response required: who said yes, for organisers without coach rights. */
export function OptionalYesCard({ event }: { event: EventDetail }) {
  const names = event.optionalYes ?? [];
  return (
    <section class="card card-body" aria-label={t`Accepted`}>
      <h2 class="section-title" style={{ margin: 0 }}>
        <Trans>Accepted</Trans> · {names.length}
      </h2>
      {names.length ? (
        <div class="chips">
          {names.map((n) => (
            <span class="chip">{n}</span>
          ))}
        </div>
      ) : (
        <p class="small muted">
          <Trans>Nobody has said yes yet.</Trans>
        </p>
      )}
      <p class="small muted">
        <Trans>You see this as an organiser.</Trans>
      </p>
    </section>
  );
}
