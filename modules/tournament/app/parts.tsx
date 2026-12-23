// Small parts the tournament's screens share: number stepper, one place for changes, the sheet with the few questions.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { api } from "../../../src/api";
import type { NewSpecialEvent } from "../../../src/module-api";
import { clubAbbr } from "../../../shared/club";
import { useClub } from "../../../src/club";
import { joinNames } from "../../../src/format";
import { Icon } from "../../../src/icons";
import { useQuery } from "../../../src/store";
import { Button, ErrorBox, Field, Segmented, Sheet, Spinner, SwitchRow, TextField, toast } from "../../../src/ui";
import { MAX_FIELDS, MAX_TEAMS } from "../shared/plan";
import type { Rules } from "../shared/rules";
import { MAX_TEAM_SIZE, type TeamSize, tournamentSport } from "../shared/sports";
import type { ClubTeam, NamedTeam, Setup, TournamentView } from "../types";
import { differenceWord, rulesLine, sizeLine } from "./words";

export const pathOf = (eventId: number) => `/tournament/${eventId}`;

export function Stepper(props: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  const { value, min, max, step = 1 } = props;
  return (
    <div class="tour-step">
      <span>{props.label}</span>
      <div class="stepper" role="group" aria-label={props.label}>
        <button type="button" class="icon-btn" aria-label={t`Fewer`} disabled={value <= min} onClick={() => props.onChange(Math.max(min, value - step))}>
          −
        </button>
        <span class="stepper-value" aria-live="polite">
          {value}
          {props.unit ? <span class="small"> {props.unit}</span> : null}
        </span>
        <button type="button" class="icon-btn" aria-label={t`More`} disabled={value >= max} onClick={() => props.onChange(Math.min(max, value + step))}>
          +
        </button>
      </div>
    </div>
  );
}

export function RulesFields({ rules, sport, onChange }: { rules: Rules; sport: string; onChange: (r: Rules) => void }) {
  const set = (part: Partial<Rules>) => onChange({ ...rules, ...part });
  const difference = differenceWord(sport);
  return (
    <div class="stack-sm">
      <Stepper label={t`Points for a win`} value={rules.win} min={rules.loss + 1} max={10} onChange={(win) => set({ win })} />
      <Stepper label={t`Points for a draw`} value={rules.draw} min={0} max={10} onChange={(draw) => set({ draw })} />
      <Stepper label={t`Points for a loss`} value={rules.loss} min={0} max={rules.win - 1} onChange={(loss) => set({ loss })} />
      <div class="field">
        <span class="field-label">
          <Trans>Equal points: what decides first?</Trans>
        </span>
        <Segmented<Rules["tiebreak"]>
          label={t`Equal points: what decides first?`}
          value={rules.tiebreak}
          onChange={(tiebreak) => set({ tiebreak })}
          options={[
            { value: "difference", label: difference },
            { value: "direct", label: t`Game between the two` },
          ]}
        />
      </div>
      <SwitchRow
        label={t`Limit high wins`}
        sub={t`So nobody has to win by twenty.`}
        checked={rules.cap != null}
        onChange={(on) => set({ cap: on ? 5 : null })}
      />
      {rules.cap != null ? <Stepper label={t`Highest difference that counts per game`} value={rules.cap} min={1} max={30} onChange={(cap) => set({ cap })} /> : null}
    </div>
  );
}

const TimeField = (props: { label: string; value: string; onInput: (v: string) => void }) => (
  <Field label={props.label}>{(id) => <input id={id} class="input" type="time" value={props.value} onInput={(e) => props.onInput((e.target as HTMLInputElement).value)} />}</Field>
);

/** Something with a good default: one line says what applies, a tap opens it. */
export function Fold({ title, sub, children }: { title: string; sub: string; children: ComponentChildren }) {
  return (
    <details class="tour-fold">
      <summary>
        <span>
          <strong>{title}</strong>
          <span class="small muted">{sub}</span>
        </span>
        <span class="tour-fold-word">
          <Trans>Change</Trans>
        </span>
      </summary>
      {children}
    </details>
  );
}

/** Players per team: what one wants, and how far it may go. The other numbers give way. */
export function SizeFold({ size, onChange }: { size: TeamSize; onChange: (size: TeamSize) => void }) {
  const { from, to, max } = size;
  return (
    <Fold title={t`Players per team`} sub={sizeLine(size)}>
      <div class="stack-sm">
        <Stepper label={t`Ideally from`} value={from} min={1} max={MAX_TEAM_SIZE} onChange={(v) => onChange({ from: v, to: Math.max(v, to), max: Math.max(v, max) })} />
        <Stepper label={t`Ideally up to`} value={to} min={1} max={MAX_TEAM_SIZE} onChange={(v) => onChange({ from: Math.min(v, from), to: v, max: Math.max(v, max) })} />
        <Stepper label={t`At most, if time is short`} value={max} min={1} max={MAX_TEAM_SIZE} onChange={(v) => onChange({ from: Math.min(v, from), to: Math.min(v, to), max: v })} />
      </div>
    </Fold>
  );
}

/** Which of the invited teams play: at a youth tournament the whole club is there. */
function PlayingFold({ teams, out, onChange }: { teams: ClubTeam[]; out: number[]; onChange: (out: number[]) => void }) {
  const playing = teams.filter((tm) => !out.includes(tm.id));
  const count = playing.length;
  const all = teams.length;
  const others = teams.filter((tm) => !tm.youth).map((tm) => tm.id);
  const onlyYouth = playing.every((tm) => tm.youth);
  return (
    <Fold title={t`Who plays?`} sub={count === all ? t`All invited teams` : count <= 4 ? joinNames(playing.map((tm) => tm.name)) : t`${count} of ${all} teams`}>
      <div class="stack-sm">
        <div class="chips">
          {teams.map((tm) => {
            const on = !out.includes(tm.id);
            return (
              <button
                key={tm.id}
                type="button"
                class={`chip ${on ? "selected" : ""}`}
                aria-pressed={on ? "true" : "false"}
                onClick={() => {
                  if (on && count === 1) toast(t`At least one team has to play.`);
                  else onChange(on ? [...out, tm.id] : out.filter((id) => id !== tm.id));
                }}
              >
                {tm.name}
              </button>
            );
          })}
        </div>
        {others.length && others.length < all ? (
          <Button size="sm" onClick={() => onChange(onlyYouth ? [] : others)}>
            {onlyYouth ? t`All teams` : t`Only the youth teams`}
          </Button>
        ) : null}
        <p class="small muted">
          <Trans>The others are invited to the event and can watch in the app, but they do not check in.</Trans>
        </p>
      </div>
    </Fold>
  );
}

/** Teams of a tournament with other clubs, one after the other; the own ones with a tap. */
function NamedFields({ named, teams, onChange }: { named: NamedTeam[]; teams: ClubTeam[]; onChange: (named: NamedTeam[]) => void }) {
  const [text, setText] = useState("");
  const club = clubAbbr(useClub());
  const add = (team: NamedTeam): boolean => {
    if (named.some((n) => n.name.toLocaleLowerCase() === team.name.toLocaleLowerCase())) {
      toast(t`This team is in the list already.`, "error");
      return false;
    }
    onChange([...named, team]);
    return true;
  };
  const enter = () => {
    const name = text.trim().slice(0, 40);
    if (name && add({ name })) setText("");
  };
  const own = teams.filter((tm) => !named.some((n) => n.team === tm.id));
  const full = named.length >= MAX_TEAMS;
  return (
    <div class="stack-sm" role="group" aria-label={t`Teams that play`}>
      <span class="field-label">
        <Trans>Teams that play</Trans> <span class="count">{named.length}</span>
      </span>
      {named.length ? (
        <ul class="list tour-list tour-named">
          {named.map((n) => {
            const name = n.name;
            return (
              <li key={name} class="list-row">
                <span class="main">{name}</span>
                <button type="button" class="icon-btn" aria-label={t`Remove ${name}`} onClick={() => onChange(named.filter((x) => x !== n))}>
                  <Icon name="x" size={18} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {full ? null : (
        <>
          <div
            class="tour-add"
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              enter();
            }}
          >
            <TextField label={t({ message: "Name of the team", context: "with other clubs" })} value={text} maxLength={40} autoComplete="off" placeholder={t`e.g. HSG Musterstadt`} onInput={setText} />
            <Button disabled={!text.trim()} onClick={enter}>
              <Trans>Add</Trans>
            </Button>
          </div>
          {own.length ? (
            <div class="chips">
              {own.map((tm) => {
                const name = `${club} ${tm.name}`.trim();
                return (
                  <button key={tm.id} type="button" class="chip" aria-label={t`Add ${name}`} onClick={() => add({ name, team: tm.id })}>
                    + {name}
                  </button>
                );
              })}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

type Kind = "inside" | "named";

/** The few questions; everything with a good default is folded away. `fixed`: it has started, the kind stays. */
function SetupFields({ setup, sport, teams, fixed, onChange }: { setup: Setup; sport: string; teams: ClubTeam[]; fixed?: boolean; onChange: (part: Partial<Setup>) => void }) {
  // Kept while one looks at the other kind
  const [names, setNames] = useState<NamedTeam[]>(setup.named ?? []);
  const { named } = setup;
  return (
    <>
      {fixed ? null : (
        <div class="stack-sm">
          <Segmented<Kind>
            label={t`Kind of tournament`}
            value={named ? "named" : "inside"}
            onChange={(kind) => onChange({ named: kind === "named" ? names : undefined })}
            options={[
              { value: "inside", label: t`Within the club` },
              { value: "named", label: t`With other clubs` },
            ]}
          />
          <p class="small muted">
            {named
              ? t`You enter the teams, without their players. The schedule can be made days before and printed for the guests.`
              : t`Everyone checks in with the app on the day. It then suggests teams, format and length of the games and draws the teams.`}
          </p>
        </div>
      )}
      {named ? (
        <NamedFields
          named={named}
          teams={teams}
          onChange={(next) => {
            setNames(next);
            onChange({ named: next });
          }}
        />
      ) : null}
      <Stepper label={t`Fields you can play on`} value={setup.fields} min={1} max={MAX_FIELDS} onChange={(fields) => onChange({ fields })} />
      <div class="tour-times">
        <TimeField label={t`First game`} value={setup.start} onInput={(start) => onChange({ start })} />
        <TimeField label={t`Free the field by`} value={setup.finishBy ?? ""} onInput={(v) => onChange({ finishBy: v || null })} />
      </div>
      <p class="small muted">
        <Trans>Leave the end empty if there is no hurry.</Trans>
      </p>
      {named ? null : (
        <>
          <div class="tour-switch">
            <SwitchRow
              label={t`Every team gets a coach`}
              sub={t`Coaches of the club who check in are given a team and do not play.`}
              checked={!!setup.coaches}
              onChange={(coaches) => onChange({ coaches })}
            />
          </div>
          {teams.length > 1 ? <PlayingFold teams={teams} out={setup.out ?? []} onChange={(out) => onChange({ out })} /> : null}
          <SizeFold size={tournamentSport(sport, setup.size).size} onChange={(size) => onChange({ size })} />
        </>
      )}
      <Fold title={t`Scoring`} sub={rulesLine(setup.rules, sport)}>
        <RulesFields rules={setup.rules} sport={sport} onChange={(rules) => onChange({ rules })} />
      </Fold>
    </>
  );
}

/** What was entered for a new event; the times follow the event's own until they are changed here. */
type Entered = Partial<Setup> & Pick<Setup, "rules">;

const setupFor = (entered: Entered, event: NewSpecialEvent): Setup => ({ fields: 1, start: event.start, finishBy: event.end || null, ...entered });

/** Switch in the form for a new special event (hook newSpecialEvent). */
export function NewTournament({ value, onChange, event }: { value: unknown; onChange: (next: unknown) => void; event: NewSpecialEvent }) {
  const { sport } = useClub();
  const entered = value as Entered | null;
  const { data } = useQuery<ClubTeam[]>(entered ? "/tournament/teams" : null);
  const teams = (data ?? []).filter((tm) => !event.teamIds || event.teamIds.includes(tm.id));
  return (
    <section class="stack-sm" aria-label={t`Tournament`}>
      <ul class="list">
        <li>
          <SwitchRow
            label={t`This is a tournament`}
            sub={t`With schedule, results and tables in the app.`}
            checked={entered != null}
            onChange={(on) => onChange(on ? { rules: tournamentSport(sport).rules } : null)}
          />
        </li>
      </ul>
      {entered ? (
        <div class="card card-pad stack">
          <SetupFields
            setup={setupFor(entered, event)}
            sport={sport}
            teams={teams}
            onChange={(part) => onChange({ ...entered, ...part })}
          />
        </div>
      ) : null}
    </section>
  );
}

export function checkNew(value: unknown, event: NewSpecialEvent): string | null {
  const { start, finishBy, named, out } = setupFor(value as Entered, event);
  if (!named && event.teamIds?.length && event.teamIds.every((id) => out?.includes(id))) return t`At least one team has to play.`;
  if (!start) return t`Please enter when the first game starts.`;
  return finishBy && finishBy <= start ? t`The field must be free after the first game starts.` : null;
}

export const saveNew = (eventId: number, value: unknown, event: NewSpecialEvent) =>
  api.put<TournamentView>(`${pathOf(eventId)}/setup`, setupFor(value as Entered, event));

/** The questions of SetupFields. Later only the scoring (`only="rules"`). */
export function SetupSheet({ eventId, only, onClose, onSaved }: { eventId: number; only?: "rules"; onClose: () => void; onSaved: (view: TournamentView) => void }) {
  const { data, error, reload } = useQuery<TournamentView>(pathOf(eventId));
  const [draft, setDraft] = useState<Setup | null>(null);
  const setup = draft ?? data?.setup;
  const set = (part: Partial<Setup>) => setup && setDraft({ ...setup, ...part });
  return (
    <Sheet open onClose={onClose} title={only ? t`Scoring` : t`Set up the tournament`}>
      {error && !data ? <ErrorBox error={error} onRetry={reload} /> : null}
      {!data && !error ? <Spinner /> : null}
      {data && setup ? (
        <div class="stack">
          {only ? (
            <RulesFields rules={setup.rules} sport={data.sport} onChange={(rules) => set({ rules })} />
          ) : (
            <SetupFields
              setup={setup}
              sport={data.sport}
              teams={data.teams ?? []}
              fixed={data.phase !== null && data.phase !== "setup"}
              onChange={set}
            />
          )}
          <Button
            variant="primary"
            block
            disabled={!setup.start}
            onClick={async () => {
              onSaved(await api.put<TournamentView>(`${pathOf(eventId)}/setup`, setup));
              onClose();
            }}
          >
            <Trans>Save</Trans>
          </Button>
        </div>
      ) : null}
    </Sheet>
  );
}
