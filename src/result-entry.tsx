// Coaches and admins enter the result of a game that has started (docs/dev/decisions.md, "Results entered by coaches").
// The game schedule has the last word: its result replaces this one, and is not editable here.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { scoringOf } from "../shared/sports";
import type { EventDetail } from "../shared/types";
import { api } from "./api";
import { useClub } from "./club";
import { invalidate } from "./store";
import { Button, Field, Sheet, toast } from "./ui";

/** Under the result on the game page, for coaches and admins only: others see an entered result like any other. */
export function ResultEntry({ event, onChanged }: { event: EventDetail; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const g = event.game;
  if (!g || event.cancelled) return null;
  const has = g.homeGoals != null && g.guestGoals != null;
  // A result from the game schedule is final
  if (!event.canManage || !event.isPast || (has && !g.resultManual)) return null;
  return (
    <>
      <div>
        <Button variant="coach" onClick={() => setOpen(true)}>
          {has ? t`Change result` : t`Enter result`}
        </Button>
      </div>
      {open ? <ResultSheet event={event} onClose={() => setOpen(false)} onDone={onChanged} /> : null}
    </>
  );
}

function ResultSheet({ event, onClose, onDone }: { event: EventDetail; onClose: () => void; onDone: () => void }) {
  const g = event.game!;
  const unit = scoringOf(useClub().sport).unit;
  const [home, setHome] = useState(g.homeGoals?.toString() ?? "");
  const [guest, setGuest] = useState(g.guestGoals?.toString() ?? "");
  const save = async (result: { home: number; guest: number } | null) => {
    await api.put(`/events/${event.id}/result`, { result });
    invalidate("/events");
    toast(result ? t`Result saved` : t`Result removed`);
    onClose();
    onDone();
  };
  const field = (label: string, value: string, set: (v: string) => void) => (
    <Field label={label}>
      {(id) => (
        <input id={id} class="input result-input" type="text" inputMode="numeric" autoComplete="off" maxLength={3} value={value} onInput={(e) => set((e.target as HTMLInputElement).value.replace(/\D/g, ""))} />
      )}
    </Field>
  );
  return (
    <Sheet open onClose={onClose} title={g.resultManual ? t`Change result` : t`Enter result`}>
      <div class="grid-2 result-fields">
        {field(g.homeTeam ?? t`Home`, home, setHome)}
        {field(g.guestTeam ?? t`Guest`, guest, setGuest)}
      </div>
      {unit === "sets" ? (
        <p class="muted">
          <Trans>Enter the sets won, e.g. 3 and 1.</Trans>
        </p>
      ) : null}
      {g.source ? (
        <p class="muted">
          <Trans>As soon as the game schedule brings the official result, it replaces yours.</Trans>
        </p>
      ) : null}
      <Button variant="primary" size="lg" block disabled={!home || !guest} onClick={() => save({ home: Number(home), guest: Number(guest) })}>
        <Trans>Save</Trans>
      </Button>
      {g.resultManual ? (
        <Button variant="ghost" block onClick={() => save(null)}>
          <Trans>Remove result</Trans>
        </Button>
      ) : null}
    </Sheet>
  );
}
