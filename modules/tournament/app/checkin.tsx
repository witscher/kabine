// Before the games: check-in, who is there, and for organisers the suggestions and the draft of the teams.
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { api } from "../../../src/api";
import { Icon } from "../../../src/icons";
import { nowLocal, time } from "../../../src/format";
import { Button, Field, Notice, Sheet, TextField, toast } from "../../../src/ui";
import { type FormatId, MAX_TEAMS } from "../shared/plan";
import { tournamentSport } from "../shared/sports";
import { type Frame, firstGame, suggest, type Variant, variant, variantsFor } from "../shared/suggest";
import type { Entry, TournamentView } from "../types";
import { pathOf, Stepper } from "./parts";
import { formatHint, formatName, variantLine } from "./words";

export type Act = (request: Promise<TournamentView>) => Promise<void>;

/** The one thing everyone does: "I'm here", large, for oneself and each child. */
export function OwnCheckIn({ view, act }: { view: TournamentView; act: Act }) {
  if (!view.mine.length) return null;
  const path = pathOf(view.eventId);
  return (
    <section class="card card-pad stack-sm" aria-label={t`Check-in`}>
      {view.mine.map((m) => {
        const name = m.name;
        return m.entryId == null ? (
          <Button key={m.personId} variant="accent" size="lg" block onClick={() => act(api.post(`${path}/entries`, { personId: m.personId }))}>
            {m.self ? t`I'm here` : t`${name} is here`}
          </Button>
        ) : (
          <div key={m.personId} class="tour-here">
            <Icon name="check" size={22} stroke={3} />
            <strong>{m.self ? t`You are checked in` : t`${name} is checked in`}</strong>
            <Button size="sm" variant="ghost" onClick={() => act(api.del(`${path}/entries/${m.entryId}`))}>
              <Trans>Undo</Trans>
            </Button>
          </div>
        );
      })}
      {view.mine.some((m) => m.entryId != null) ? (
        <p class="small muted">
          <Trans>The teams are drawn soon. They appear here by themselves.</Trans>
        </p>
      ) : null}
    </section>
  );
}

/** Everyone who is there, by team of the club. Organisers take somebody out with a tap. */
export function WhoIsThere({ view, act }: { view: TournamentView; act: Act }) {
  const [out, setOut] = useState<Entry | null>(null);
  const groups = new Map<string, Entry[]>();
  for (const e of view.entries) {
    const key = e.from ?? t`Guests`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const count = view.entries.length;
  const name = out?.name ?? "";
  return (
    <section class="card card-pad stack-sm" aria-label={t`Who is there`}>
      <h2 class="section-title tour-title">
        <Trans>Who is there</Trans> <span class="count">{count}</span>
      </h2>
      {count ? null : (
        <p class="small muted">
          <Trans>Nobody yet.</Trans>
        </p>
      )}
      {[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([from, list]) => (
        <div key={from} class="tour-group">
          <span class="small muted">
            {from} · {list.length}
          </span>
          <div class="chips">
            {list.map((e) =>
              view.canManage ? (
                <button key={e.id} type="button" class={`chip ${e.mine ? "selected" : ""}`} onClick={() => setOut(e)}>
                  {e.name}
                </button>
              ) : (
                <span key={e.id} class={`chip ${e.mine ? "selected" : ""}`}>
                  {e.name}
                </span>
              ),
            )}
          </div>
        </div>
      ))}
      {out ? (
        <Sheet open onClose={() => setOut(null)} title={name}>
          <Button
            block
            variant="danger"
            onClick={async () => {
              await act(api.del(`${pathOf(view.eventId)}/entries/${out.id}`));
              setOut(null);
            }}
          >
            <Trans>Is not here after all</Trans>
          </Button>
        </Sheet>
      ) : null}
    </section>
  );
}

/** Organisers: check in someone without a phone, or a guest. Stays open, because one rarely comes alone. */
export function AddPeopleSheet({ view, act, onClose }: { view: TournamentView; act: Act; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const [guest, setGuest] = useState<{ firstName: string; lastName: string; ageClass: string } | null>(null);
  const path = pathOf(view.eventId);
  const words = search.trim().toLocaleLowerCase();
  const list = (view.missing ?? []).filter((m) => !words || m.name.toLocaleLowerCase().includes(words) || m.from?.toLocaleLowerCase() === words);
  if (guest) {
    const name = guest.firstName.trim();
    return (
      <Sheet open onClose={() => setGuest(null)} title={t`Add a guest`}>
        <form
          class="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name) return;
            void act(api.post(`${path}/guests`, { firstName: name, lastName: guest.lastName.trim() || null, ageClass: guest.ageClass || null })).then(() => {
              toast(t`${name} is in.`);
              setGuest(null);
            });
          }}
        >
          <TextField label={t`First name`} value={guest.firstName} maxLength={40} required onInput={(firstName) => setGuest({ ...guest, firstName })} />
          <TextField label={t`Last name (optional)`} value={guest.lastName} maxLength={40} onInput={(lastName) => setGuest({ ...guest, lastName })} />
          <Field label={t`Age class (optional)`} hint={t`So the ages are spread evenly over the teams.`}>
            {(id) => (
              <select id={id} class="input" value={guest.ageClass} onChange={(e) => setGuest({ ...guest, ageClass: (e.target as HTMLSelectElement).value })}>
                <option value="">{t`Not known`}</option>
                {(view.ageClasses ?? []).map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Button type="submit" variant="primary" block disabled={!name}>
            <Trans>Add</Trans>
          </Button>
        </form>
      </Sheet>
    );
  }
  return (
    <Sheet open onClose={onClose} title={t`Check in others`}>
      <div class="stack">
        <TextField label={t`Search by name`} value={search} onInput={setSearch} autoComplete="off" />
        <Button icon="plus" onClick={() => setGuest({ firstName: search.trim(), lastName: "", ageClass: "" })}>
          <Trans>Guest who is not in the app</Trans>
        </Button>
        {list.length ? (
          <ul class="list tour-list">
            {list.slice(0, 60).map((m) => {
              const name = m.name;
              return (
                <li key={m.personId} class="list-row">
                  <span class="main">
                    <span class="title">{name}</span>
                    <span class="sub">{[m.from, m.declined ? t`has declined` : null].filter(Boolean).join(" · ")}</span>
                  </span>
                  <Button size="sm" aria-label={t`Check in ${name}`} onClick={() => act(api.post(`${path}/entries`, { personId: m.personId }))}>
                    <Trans>Is here</Trans>
                  </Button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p class="small muted">{words ? t`Nobody found.` : t`Everyone who is invited is here.`}</p>
        )}
      </div>
    </Sheet>
  );
}

/** Three suggestions; whoever wants something else changes the number of teams or the length of the games below. */
export function DrawSheet({ view, act, onClose }: { view: TournamentView; act: Act; onClose: () => void }) {
  const { setup, plan } = view;
  const sport = tournamentSport(view.sport);
  const people = view.entries.length;
  const date = view.startsAt.slice(0, 10);
  const frame: Frame = { people, fields: setup.fields, start: firstGame(date, setup.start, nowLocal()), finishBy: setup.finishBy && `${date}T${setup.finishBy}` };
  const first = suggest(frame, sport);
  const [teams, setTeams] = useState<number | null>(null);
  const [format, setFormat] = useState<FormatId | null>(null);
  const [minutes, setMinutes] = useState<number | null>(null);
  const list = teams == null ? first : variantsFor(frame, sport, teams);
  const chosen = list.find((v) => v.format === format) ?? list[0];
  if (!chosen) return null;
  const shown = (v: Variant) => (v === chosen && minutes != null ? variant(frame, sport, v.format, v.teams, minutes) : v);
  const picked = shown(chosen);
  const finishBy = setup.finishBy ?? "";
  return (
    <Sheet open onClose={onClose} title={plan ? t`Draw again` : t`Draw the teams`}>
      <div class="stack">
        <p class="small muted">{plural(people, { one: "# person is there.", other: "# people are there." })} {teams == null ? t`This fits:` : t`This is possible with this number of teams:`}</p>
        <div class="stack-sm" role="radiogroup" aria-label={t`Format`}>
          {list.map((item) => {
            const v = shown(item);
            const end = time(v.endsAt);
            return (
              <button
                key={v.format}
                type="button"
                role="radio"
                aria-checked={item === chosen ? "true" : "false"}
                class={`tour-variant ${item === chosen ? "on" : ""}`}
                onClick={() => {
                  if (item !== chosen) setMinutes(null);
                  setFormat(v.format);
                }}
              >
                <span class={`radio ${item === chosen ? "on" : ""}`} aria-hidden="true" />
                <span class="main">
                  <strong>{formatName(v.format)}</strong>
                  <span class="small">{variantLine(v)}</span>
                  <span class="small muted">{formatHint(v.format)}</span>
                  <span class={`small ${v.tooLong ? "tour-late" : "muted"}`}>{v.tooLong ? t`Done around ${end}, too late for ${finishBy}` : t`Done around ${end}`}</span>
                </span>
              </button>
            );
          })}
        </div>
        <details class="tour-fold" open={teams != null || minutes != null}>
          <summary>
            <strong>
              <Trans>Adjust it yourself</Trans>
            </strong>
          </summary>
          <div class="stack-sm">
            <Stepper
              label={t`Number of teams`}
              value={picked.teams}
              min={2}
              max={Math.min(MAX_TEAMS, people)}
              onChange={(n) => {
                setTeams(n);
                setFormat(picked.format);
                setMinutes(null);
              }}
            />
            <Stepper label={t`Length of a game`} value={picked.minutes} min={3} max={60} unit={t`min`} onChange={setMinutes} />
          </div>
        </details>
        <Button
          variant="primary"
          block
          onClick={async () => {
            await act(api.post(`${pathOf(view.eventId)}/draw`, { format: picked.format, teams: picked.teams, minutes: picked.minutes }));
            onClose();
          }}
        >
          <Trans>Draw the teams</Trans>
        </Button>
      </div>
    </Sheet>
  );
}

/** The draft: only organisers see it, can swap, rename and draw again; then it counts for everyone. */
export function Draft({ view, act, onRedraw }: { view: TournamentView; act: Act; onRedraw: () => void }) {
  const plan = view.plan!;
  const path = pathOf(view.eventId);
  return (
    <>
      <section class="card card-pad stack-sm" aria-label={t`Draft`}>
        <h2 class="section-title tour-title">{formatName(plan.format)}</h2>
        <p class="small muted">
          {view.rehearsal
            ? t`Tap a name to swap it with someone of the same age. On the day everyone then sees the teams and gets a message.`
            : t`Only the organisers see this. Tap a name to swap it with someone of the same age.`}
        </p>
        <Button variant="primary" block icon="check" onClick={() => act(api.post(`${path}/confirm`))}>
          {view.rehearsal ? t`Make the schedule` : t`Show everyone, make the schedule`}
        </Button>
        <div class="btn-row">
          <Button onClick={() => act(api.post(`${path}/draw`, { format: plan.format, teams: plan.names.length, minutes: plan.minutes }))}>
            <Trans>Shuffle again</Trans>
          </Button>
          <Button onClick={onRedraw}>
            <Trans>Other format</Trans>
          </Button>
        </div>
      </section>
      <TeamCards view={view} act={act} onTap={(e) => act(api.post(`${path}/swap`, { entryId: e.id }))} />
      {view.entries.some((e) => e.team == null) ? (
        <Notice>
          <Trans>Someone has just checked in and joins a team when you confirm.</Trans>
        </Notice>
      ) : null}
    </>
  );
}

/** All teams with their people; own ones marked. Organisers rename a team with a tap on its name. */
export function TeamCards({ view, act, onTap }: { view: TournamentView; act: Act; onTap?: (e: Entry) => unknown }) {
  const [rename, setRename] = useState<{ no: number; name: string } | null>(null);
  const names = view.plan!.names;
  return (
    <>
      {names.map((name, no) => {
        const list = view.entries.filter((e) => e.team === no);
        return (
          <section key={no} class="card card-pad stack-sm" aria-label={name}>
            <div class="tour-team-head">
              <h3>{name}</h3>
              <span class="small muted">{list.length}</span>
              {view.canManage ? (
                <button type="button" class="icon-btn" aria-label={t`Rename ${name}`} onClick={() => setRename({ no, name })}>
                  <Icon name="edit" size={18} />
                </button>
              ) : null}
            </div>
            <div class="chips">
              {list.map((e) => {
                const text = (
                  <>
                    {e.name}
                    {e.from ? <span class="tour-from">{e.from}</span> : null}
                  </>
                );
                return onTap ? (
                  <button key={e.id} type="button" class={`chip ${e.mine ? "selected" : ""}`} onClick={() => onTap(e)}>
                    {text}
                  </button>
                ) : (
                  <span key={e.id} class={`chip ${e.mine ? "selected" : ""}`}>
                    {text}
                  </span>
                );
              })}
            </div>
          </section>
        );
      })}
      {rename ? (
        <Sheet open onClose={() => setRename(null)} title={t`Name of the team`}>
          <form
            class="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (rename.name.trim()) void act(api.put(`${pathOf(view.eventId)}/teams/${rename.no + 1}`, { name: rename.name.trim() })).then(() => setRename(null));
            }}
          >
            <TextField label={t`Name`} value={rename.name} maxLength={24} required onInput={(name) => setRename({ ...rename, name })} />
            <Button type="submit" variant="primary" block>
              <Trans>Save</Trans>
            </Button>
          </form>
        </Sheet>
      ) : null}
    </>
  );
}
