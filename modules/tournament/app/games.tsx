// The running tournament: own team and next game, schedule with results, tables, the winner.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { api } from "../../../src/api";
import { joinNames, time } from "../../../src/format";
import { Button, Sheet } from "../../../src/ui";
import { FORMAT, groupLetter } from "../shared/plan";
import { allTables, type Game, podium, resolveGames, type Resolved, type TableRow } from "../shared/rules";
import type { TournamentView } from "../types";
import type { Act } from "./checkin";
import { pathOf } from "./parts";
import { differenceWord, slotName, stageName, teamTitle } from "./words";

export interface Standing {
  tables: TableRow[][];
  who: Map<number, Resolved>;
  first: number[];
}

export function standing(view: TournamentView): Standing {
  const plan = view.plan!;
  const games = view.games!;
  const tables = allTables(plan.format, plan.names.length, games, view.setup.rules, plan.lots);
  return { tables, who: resolveGames(games, tables), first: podium(plan.format, games, tables) };
}

const ownTeams = (view: TournamentView) => [...new Set([...view.own, ...view.entries.filter((e) => e.mine && e.team != null).map((e) => e.team!)])];

export function sideName(view: TournamentView, s: Standing, g: Game, side: "home" | "guest"): string {
  const team = s.who.get(g.no)?.[side];
  return team != null ? view.plan!.names[team]! : slotName(g[side], view.games!, view.plan!.format);
}

export function Winner({ view, s }: { view: TournamentView; s: Standing }) {
  const [first, second, third] = s.first.map((n) => teamTitle(view.plan!, n));
  if (!first) return null;
  return (
    <section class="card tour-winner" aria-label={t`Winner`}>
      <span class="kicker">
        <Trans>Winner</Trans>
      </span>
      <strong>{first}</strong>
      <span class="small">{[second ? t`2nd place: ${second}` : null, third ? t`3rd place: ${third}` : null].filter(Boolean).join(" · ")}</span>
    </section>
  );
}

/** "You play in Team 3", and when and where next. */
export function OwnTeam({ view, s }: { view: TournamentView; s: Standing }) {
  const several = view.setup.fields > 1;
  return (
    <>
      {ownTeams(view).map((team) => {
        const name = teamTitle(view.plan!, team);
        const mine = view.entries.filter((e) => e.mine && e.team === team);
        const own = view.mine.find((m) => m.self)?.entryId;
        const self = mine.find((e) => e.id === own);
        const others = joinNames(mine.filter((e) => e.id !== own).map((e) => e.name));
        const next = view.games!.find((g) => !g.score && [s.who.get(g.no)?.home, s.who.get(g.no)?.guest].includes(team));
        const opponent = next ? sideName(view, s, next, s.who.get(next.no)?.home === team ? "guest" : "home") : "";
        const at = next ? time(next.startsAt) : "";
        const field = next?.field ?? 1;
        return (
          <section key={team} class="card dark card-pad stack-sm tour-own" aria-label={name}>
            <span class="kicker">{self?.coach ? [t`You coach`, others].filter(Boolean).join(" · ") : self ? (others ? t`You and ${others}` : t`Your team`) : others || t`Your team`}</span>
            <strong class="tour-own-name">{name}</strong>
            {view.phase === "games" && (next || !s.first.length) ? (
              <span>{next ? (several ? t`Next game at ${at} on field ${field} against ${opponent}` : t`Next game at ${at} against ${opponent}`) : t`No further game is certain at the moment.`}</span>
            ) : null}
          </section>
        );
      })}
    </>
  );
}

export function Schedule({ view, s, act }: { view: TournamentView; s: Standing; act: Act }) {
  const [edit, setEdit] = useState<Game | null>(null);
  const plan = view.plan!;
  const games = [...view.games!].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.no - b.no);
  const own = ownTeams(view);
  const several = view.setup.fields > 1;
  const next = games.find((g) => !g.score);
  return (
    <>
      <ul class="list tour-games" aria-label={t`Games`}>
        {games.map((g) => {
          const who = s.who.get(g.no)!;
          const home = sideName(view, s, g, "home");
          const guest = sideName(view, s, g, "guest");
          const certain = who.home != null && who.guest != null;
          const mine = own.some((n) => n === who.home || n === who.guest);
          const field = g.field;
          const sub = [stageName(g, plan.format), several ? t`Field ${field}` : ""].filter(Boolean).join(" · ");
          const body = (
            <>
              <span class="tour-time">{time(g.startsAt)}</span>
              <span class="main">
                <span class={`tour-side ${who.home == null ? "open" : ""} ${g.score && g.score[0] > g.score[1] ? "won" : ""}`}>{home}</span>
                <span class={`tour-side ${who.guest == null ? "open" : ""} ${g.score && g.score[1] > g.score[0] ? "won" : ""}`}>{guest}</span>
                {sub ? <span class="sub">{sub}</span> : null}
              </span>
              {g.score ? (
                <span class="tour-score">
                  <span>{g.score[0]}</span>
                  <span>{g.score[1]}</span>
                </span>
              ) : view.canManage && certain ? (
                <span class="tour-enter">
                  <Trans>Result</Trans>
                </span>
              ) : null}
            </>
          );
          const cls = `list-row ${mine ? "tour-mine" : ""} ${g === next ? "tour-next" : ""}`;
          return (
            <li key={g.no}>
              {view.canManage && certain ? (
                <button type="button" class={cls} aria-label={t`${home} against ${guest}: enter the result`} onClick={() => setEdit(g)}>
                  {body}
                </button>
              ) : (
                <div class={cls}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
      {edit ? <ScoreSheet game={edit} home={sideName(view, s, edit, "home")} guest={sideName(view, s, edit, "guest")} view={view} act={act} onClose={() => setEdit(null)} /> : null}
    </>
  );
}

function ScoreSheet({ game, home, guest, view, act, onClose }: { game: Game; home: string; guest: string; view: TournamentView; act: Act; onClose: () => void }) {
  const [score, setScore] = useState<[string, string]>(game.score ? [String(game.score[0]), String(game.score[1])] : ["", ""]);
  const valid = score.every((v) => /^\d{1,3}$/.test(v));
  const winnerNeeded = game.stage !== "group" && valid && Number(score[0]) === Number(score[1]);
  const save = (value: [number, number] | null) => act(api.put(`${pathOf(view.eventId)}/games/${game.no}`, { score: value })).then(onClose);
  const field = (i: 0 | 1, name: string) => (
    <label class="tour-score-field">
      <span>{name}</span>
      <input
        class="input result-input"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={3}
        value={score[i]}
        autoFocus={i === 0}
        onFocus={(e) => (e.target as HTMLInputElement).select()}
        onInput={(e) => {
          const v = (e.target as HTMLInputElement).value.replace(/\D/g, "");
          setScore(i === 0 ? [v, score[1]] : [score[0], v]);
        }}
      />
    </label>
  );
  return (
    <Sheet open onClose={onClose} title={t`Result`}>
      <form
        class="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !winnerNeeded) void save([Number(score[0]), Number(score[1])]);
        }}
      >
        <div class="tour-score-fields">
          {field(0, home)}
          <span aria-hidden="true">:</span>
          {field(1, guest)}
        </div>
        {winnerNeeded ? (
          <p class="small tour-late">
            <Trans>This game needs a winner: enter the result after extra time or penalties.</Trans>
          </p>
        ) : null}
        <Button type="submit" variant="primary" block disabled={!valid || winnerNeeded}>
          <Trans>Save</Trans>
        </Button>
        {game.score ? (
          <Button variant="danger" onClick={() => save(null)}>
            <Trans>Delete the result</Trans>
          </Button>
        ) : null}
      </form>
    </Sheet>
  );
}

export function Tables({ view, s }: { view: TournamentView; s: Standing }) {
  const own = ownTeams(view);
  const groups = FORMAT[view.plan!.format].groups;
  const lot = s.tables.flat().some((r) => r.byLot);
  return (
    <>
      {s.tables.map((rows, g) => {
        const letter = groupLetter(g);
        return (
          <section key={g} class="card card-pad league-table" aria-label={groups > 1 ? t`Group ${letter}` : t`Table`}>
            {groups > 1 ? (
              <h2 class="section-title tour-title">
                <Trans>Group {letter}</Trans>
              </h2>
            ) : null}
            <table>
              <thead>
                <tr>
                  <th aria-label={t`Position`}>{t({ message: "Pos.", context: "league table" })}</th>
                  <th class="team">{t({ message: "Team", context: "tournament" })}</th>
                  <th aria-label={t`Games`}>{t({ message: "Gms.", context: "league table" })}</th>
                  <th aria-label={differenceWord(view.sport)}>{t({ message: "Diff.", context: "league table" })}</th>
                  <th aria-label={t`Points`}>{t({ message: "Pts.", context: "league table" })}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.team} class={own.includes(r.team) ? "own" : undefined}>
                    <td>{r.rank}</td>
                    <td class="team">
                      {view.plan!.names[r.team]}
                      {r.byLot ? " *" : ""}
                    </td>
                    <td>{r.games}</td>
                    <td>{r.difference > 0 ? `+${r.difference}` : r.difference}</td>
                    <td>{r.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}
      {lot ? (
        <p class="small muted">
          * <Trans>Completely equal: the order was drawn by lot.</Trans>
        </p>
      ) : null}
    </>
  );
}
