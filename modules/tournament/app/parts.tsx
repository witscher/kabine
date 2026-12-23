// Small parts the tournament's screens share: number stepper, one place for changes, the sheet with the few questions.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { api } from "../../../src/api";
import { useQuery } from "../../../src/store";
import { Button, ErrorBox, Field, Segmented, Sheet, Spinner, SwitchRow } from "../../../src/ui";
import { MAX_FIELDS } from "../shared/plan";
import type { Rules } from "../shared/rules";
import type { Setup, TournamentView } from "../types";
import { differenceWord, rulesLine } from "./words";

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

/** Three questions; the scoring is filled in for the sport and folded away. Later only the scoring (`only="rules"`). */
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
          {only ? null : (
            <>
              <Stepper label={t`Fields you can play on`} value={setup.fields} min={1} max={MAX_FIELDS} onChange={(fields) => set({ fields })} />
              <div class="tour-times">
                <TimeField label={t`First game`} value={setup.start} onInput={(start) => set({ start })} />
                <TimeField label={t`Free the field by`} value={setup.finishBy ?? ""} onInput={(v) => set({ finishBy: v || null })} />
              </div>
              <p class="small muted">
                <Trans>Leave the end empty if there is no hurry. Teams, format and length of the games are suggested once everyone has checked in.</Trans>
              </p>
            </>
          )}
          {only ? (
            <RulesFields rules={setup.rules} sport={data.sport} onChange={(rules) => set({ rules })} />
          ) : (
            <details class="tour-fold">
              <summary>
                <span>
                  <strong>
                    <Trans>Scoring</Trans>
                  </strong>
                  <span class="small muted">{rulesLine(setup.rules, data.sport)}</span>
                </span>
                <span class="tour-fold-word">
                  <Trans>Change</Trans>
                </span>
              </summary>
              <RulesFields rules={setup.rules} sport={data.sport} onChange={(rules) => set({ rules })} />
            </details>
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
