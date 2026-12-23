// Before the games: check-in, who is there, and for organisers the suggestions and the draft of the teams.
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Fragment } from "preact";
import { useState } from "preact/hooks";
import { api } from "../../../src/api";
import { Icon } from "../../../src/icons";
import { joinNames, nowLocal, time } from "../../../src/format";
import { Button, confirmDialog, Field, Notice, Sheet, SwitchRow, TextField, toast } from "../../../src/ui";
import { FORMAT, type FormatId, groupOf, MAX_TEAMS, teamsOfGroup } from "../shared/plan";
import { type TeamSize, tournamentSport } from "../shared/sports";
import { type Frame, firstGame, suggest, type Variant, variant, variantsFor } from "../shared/suggest";
import type { Entry, TournamentView } from "../types";
import { pathOf, SizeFold, Stepper } from "./parts";
import { formatHint, formatName, groupName, variantLine } from "./words";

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
            <strong>
              {m.coach ? (m.self ? t`You are checked in as a coach` : t`${name} is checked in as a coach`) : m.self ? t`You are checked in` : t`${name} is checked in`}
            </strong>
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
  const coaches = view.entries.filter((e) => e.coach);
  for (const e of view.entries.filter((x) => !x.coach)) {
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
      {[...(coaches.length ? [[t({ message: "Coaches", context: "tournament" }), coaches] as const] : []), ...[...groups].sort(([a], [b]) => a.localeCompare(b))].map(([from, list]) => (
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
          {view.setup.coaches && !out.onlyCoach ? (
            <Button
              block
              onClick={async () => {
                await act(api.put(`${pathOf(view.eventId)}/entries/${out.id}`, { coach: !out.coach }));
                setOut(null);
              }}
            >
              {out.coach ? t`Plays instead of coaching` : t`Coaches a team instead of playing`}
            </Button>
          ) : null}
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
  const [guest, setGuest] = useState<{ firstName: string; lastName: string; ageClass: string; coach: boolean } | null>(null);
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
            void act(api.post(`${path}/guests`, { firstName: name, lastName: guest.lastName.trim() || null, ageClass: guest.ageClass || null, coach: guest.coach })).then(() => {
              toast(t`${name} is in.`);
              setGuest(null);
            });
          }}
        >
          <TextField label={t`First name`} value={guest.firstName} maxLength={40} required onInput={(firstName) => setGuest({ ...guest, firstName })} />
          <TextField label={t`Last name (optional)`} value={guest.lastName} maxLength={40} onInput={(lastName) => setGuest({ ...guest, lastName })} />
          {view.setup.coaches ? (
            <SwitchRow label={t`Coaches a team`} sub={t`For example a parent. Does not play.`} checked={guest.coach} onChange={(coach) => setGuest({ ...guest, coach })} />
          ) : null}
          {guest.coach ? null : (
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
          )}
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
        <Button icon="plus" onClick={() => setGuest({ firstName: search.trim(), lastName: "", ageClass: "", coach: false })}>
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
                    <span class="sub">{[m.from, m.coach ? t({ message: "Coach", context: "tournament" }) : null, m.declined ? t`has declined` : null].filter(Boolean).join(" · ")}</span>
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
  const [size, setSize] = useState<TeamSize | undefined>(setup.size);
  const sport = tournamentSport(view.sport, size);
  // With other clubs the teams are there already: as many people as make every size right
  const named = setup.named?.length;
  const people = named ? named * sport.size.from : view.entries.filter((e) => !e.coach).length;
  const coaches = view.entries.length - people;
  const date = view.startsAt.slice(0, 10);
  const frame: Frame = { people, fields: setup.fields, start: firstGame(date, setup.start, nowLocal()), finishBy: setup.finishBy && `${date}T${setup.finishBy}` };
  const first = named ? variantsFor(frame, sport, named) : suggest(frame, sport);
  const [teams, setTeams] = useState<number | null>(null);
  const [format, setFormat] = useState<FormatId | null>(null);
  const [minutes, setMinutes] = useState<number | null>(null);
  const list = teams == null ? first : variantsFor(frame, sport, teams);
  const chosen = list.find((v) => v.format === format) ?? list[0];
  if (!chosen) return null;
  const shown = (v: Variant) => (v === chosen && minutes != null ? variant(frame, sport, v.format, v.teams, minutes) : v);
  const picked = shown(chosen);
  const finishBy = setup.finishBy ?? "";
  const without = setup.coaches && !named ? Math.max(0, picked.teams - coaches) : 0;
  return (
    <Sheet open onClose={onClose} title={named ? t`Format and length` : plan ? t`Draw again` : t`Draw the teams`}>
      <div class="stack">
        <p class="small muted">{named ? plural(named, { one: "# team.", other: "# teams." }) : setup.coaches
            ? `${plural(people, { one: "# player", other: "# players" })}, ${plural(coaches, { one: "# coach for a team", other: "# coaches for the teams" })}.`
            : plural(people, { one: "# person is there.", other: "# people are there." })} {teams == null ? t`This fits:` : t`This is possible with this number of teams:`}</p>
        {named ? null : (
          <SizeFold
            size={sport.size}
            onChange={(next) => {
              setSize(next);
              setTeams(null);
              setFormat(null);
              setMinutes(null);
            }}
          />
        )}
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
                  <span class="small">{variantLine(v, !!named)}</span>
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
            {named ? null : (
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
            )}
            <Stepper label={t`Length of a game`} value={picked.minutes} min={3} max={60} unit={t`min`} onChange={setMinutes} />
          </div>
        </details>
        {without ? (
          <Notice>
            {plural(without, { one: "# team would have no coach.", other: "# teams would have no coach." })} <Trans>Check in more coaches, or choose somebody after the draw.</Trans>
          </Notice>
        ) : null}
        <Button
          variant="primary"
          block
          onClick={async () => {
            await act(api.post(`${pathOf(view.eventId)}/draw`, { format: picked.format, teams: picked.teams, minutes: picked.minutes, size }));
            onClose();
          }}
        >
          {named ? t`Use this format` : t`Draw the teams`}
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
          {plan.from
            ? FORMAT[plan.format].groups > 1
              ? t`Only the organisers see this. The groups were drawn; tap a team to rename it or put it in another group.`
              : t`Only the organisers see this. Tap a team to rename it.`
            : view.rehearsal
            ? t`Tap a name to swap it with someone of the same age. On the day everyone then sees the teams and gets a message.`
            : t`Only the organisers see this. Tap a name to swap it with someone of the same age.`}
        </p>
        <Button variant="primary" block icon="check" onClick={() => act(api.post(`${path}/confirm`))}>
          {view.rehearsal || plan.from ? t`Make the schedule` : t`Show everyone, make the schedule`}
        </Button>
        <div class="btn-row">
          {plan.from && FORMAT[plan.format].groups === 1 ? null : (
            <Button onClick={() => act(api.post(`${path}/draw`, { format: plan.format, teams: plan.names.length, minutes: plan.minutes }))}>
              <Trans>Shuffle again</Trans>
            </Button>
          )}
          <Button onClick={onRedraw}>
            <Trans>Other format</Trans>
          </Button>
        </div>
      </section>
      {plan.from ? <NamedGroups view={view} act={act} /> : <TeamCards view={view} act={act} onTap={(e) => act(api.post(`${path}/swap`, { entryId: e.id }))} />}
      {view.entries.some((e) => e.team == null) ? (
        <Notice>
          <Trans>Someone has just checked in and joins a team when you confirm.</Trans>
        </Notice>
      ) : null}
    </>
  );
}

/** With other clubs: who is in which group. A tap renames a team or lets it change places with one of another group. */
function NamedGroups({ view, act }: { view: TournamentView; act: Act }) {
  const [edit, setEdit] = useState<{ no: number; name: string } | null>(null);
  const { format, names } = view.plan!;
  const { groups } = FORMAT[format];
  const path = pathOf(view.eventId);
  const others = edit ? names.map((name, no) => ({ name, no })).filter((x) => groupOf(format, x.no) !== groupOf(format, edit.no)) : [];
  const now = edit ? names[edit.no]! : "";
  return (
    <>
      {Array.from({ length: groups }, (_, g) => {
        const title = groups > 1 ? groupName(g) : t({ message: "Teams", context: "tournament" });
        return (
          <section key={g} class="card card-pad stack-sm" aria-label={title}>
            <h3>{title}</h3>
            <div class="chips">
              {teamsOfGroup(format, names.length, g).map((no) => (
                <button key={no} type="button" class="chip" onClick={() => setEdit({ no, name: names[no]! })}>
                  {names[no]}
                </button>
              ))}
            </div>
          </section>
        );
      })}
      {edit ? (
        <Sheet open onClose={() => setEdit(null)} title={now}>
          <form
            class="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (edit.name.trim()) void act(api.put(`${path}/teams/${edit.no + 1}`, { name: edit.name.trim() })).then(() => setEdit(null));
            }}
          >
            <TextField label={t({ message: "Name of the team", context: "with other clubs" })} value={edit.name} maxLength={40} required onInput={(name) => setEdit({ ...edit, name })} />
            <Button type="submit" variant="primary" block disabled={!edit.name.trim() || edit.name.trim() === now}>
              <Trans>Save</Trans>
            </Button>
          </form>
          {others.length ? (
            <div class="stack-sm tour-exchange">
              <span class="field-label">
                <Trans>Change places with</Trans>
              </span>
              <ul class="list tour-list">
                {others.map((o) => (
                  <li key={o.no}>
                    <button type="button" class="list-row" onClick={() => void act(api.post(`${path}/places`, { teams: [edit.no, o.no] })).then(() => setEdit(null))}>
                      <span class="main">
                        <span class="title">{o.name}</span>
                        <span class="sub">{groupName(groupOf(format, o.no))}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Sheet>
      ) : null}
    </>
  );
}

/** Another coach for a team: one of another team, who swaps, or without one here a player of the team. */
function CoachSheet({ view, act, team, onClose }: { view: TournamentView; act: Act; team: number; onClose: () => void }) {
  const names = view.plan!.names;
  const name = names[team]!;
  const has = view.entries.some((e) => e.coach && e.team === team);
  const choose = async (e: Entry) => {
    const who = e.name;
    if (!e.coach) {
      const ok = await confirmDialog({ title: t`${who} coaches ${name}?`, message: t`${who} then does not play.`, confirmLabel: t`Coaches the team` });
      if (!ok) return;
    }
    await act(api.post(`${pathOf(view.eventId)}/coach`, { team, entryId: e.id }));
    onClose();
  };
  const list = (title: string, people: Entry[], sub: (e: Entry) => string) =>
    people.length ? (
      <div class="stack-sm">
        <span class="field-label">{title}</span>
        <ul class="list tour-list">
          {people.map((e) => (
            <li key={e.id}>
              <button type="button" class="list-row" onClick={() => void choose(e)}>
                <span class="main">
                  <span class="title">{e.name}</span>
                  <span class="sub">{sub(e)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  const others = view.entries.filter((e) => e.coach && e.team !== team);
  return (
    <Sheet open onClose={onClose} title={t`Coach of ${name}`}>
      <div class="stack">
        {list(t({ message: "Coaches", context: "tournament" }), others, (e) => {
          const now = e.team != null ? names[e.team]! : "";
          return has ? t`Swaps, now coaches ${now}` : t`Now coaches ${now}`;
        })}
        {has ? null : list(t`Players of the team`, view.entries.filter((e) => !e.coach && e.team === team), (e) => e.from ?? "")}
        {has && !others.length ? (
          <p class="small muted">
            <Trans>There is no other coach here. Check in somebody else as a coach first.</Trans>
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}

/** All teams with their people; own ones marked. Organisers rename a team with a tap on its name. */
export function TeamCards({ view, act, onTap }: { view: TournamentView; act: Act; onTap?: (e: Entry) => unknown }) {
  const [rename, setRename] = useState<{ no: number; name: string } | null>(null);
  const [coachOf, setCoachOf] = useState<number | null>(null);
  const { names, format } = view.plan!;
  const { groups } = FORMAT[format];
  // Group by group: A1, A2, A3, then B1
  const order = Array.from({ length: groups }, (_, g) => teamsOfGroup(format, names.length, g)).flat();
  const mayChoose = view.canManage && view.phase !== "ended";
  return (
    <>
      {order.map((no, i) => {
        const name = names[no]!;
        const group = groupOf(format, no);
        const list = view.entries.filter((e) => e.team === no && !e.coach);
        const coaches = view.entries.filter((e) => e.team === no && e.coach);
        return (
          <Fragment key={no}>
          {groups > 1 && (i === 0 || groupOf(format, order[i - 1]!) !== group) ? <h2 class="section-title tour-title tour-group-title">{groupName(group)}</h2> : null}
          <section class="card card-pad stack-sm" aria-label={name}>
            <div class="tour-team-head">
              <h3>{name}</h3>
              <span class="small muted">{list.length}</span>
              {view.canManage ? (
                <button type="button" class="icon-btn" aria-label={t`Rename ${name}`} onClick={() => setRename({ no, name })}>
                  <Icon name="edit" size={18} />
                </button>
              ) : null}
            </div>
            {view.setup.coaches ? (
              <div class="tour-coach">
                <span class={`small ${coaches.length ? "" : "tour-late"}`}>
                  {coaches.length ? (
                    <>
                      {t({ message: "Coach", context: "tournament" })}: <strong>{joinNames(coaches.map((e) => e.name))}</strong>
                    </>
                  ) : (
                    <Trans>No coach yet</Trans>
                  )}
                </span>
                {mayChoose ? (
                  <Button size="sm" variant="ghost" aria-label={t`Choose the coach of ${name}`} onClick={() => setCoachOf(no)}>
                    {coaches.length ? t`Change` : t`Choose`}
                  </Button>
                ) : null}
              </div>
            ) : null}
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
          </Fragment>
        );
      })}
      {coachOf != null ? <CoachSheet view={view} act={act} team={coachOf} onClose={() => setCoachOf(null)} /> : null}
      {rename ? (
        <Sheet open onClose={() => setRename(null)} title={t`Name of the team`}>
          <form
            class="stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (rename.name.trim()) void act(api.put(`${pathOf(view.eventId)}/teams/${rename.no + 1}`, { name: rename.name.trim() })).then(() => setRename(null));
            }}
          >
            <TextField label={t`Name`} value={rename.name} maxLength={40} required onInput={(name) => setRename({ ...rename, name })} />
            <Button type="submit" variant="primary" block>
              <Trans>Save</Trans>
            </Button>
          </form>
        </Sheet>
      ) : null}
    </>
  );
}
