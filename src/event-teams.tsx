// Changing the teams of a special event afterwards (docs/dev/decisions.md, "Special events: changing the teams"): admins
// only, before the start, not for cancelled or club-wide events. Chips in the edit sheet of the event page.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import type { EventDetail, TeamRef } from "../shared/types";
import { api } from "./api";
import { useMe } from "./session";
import { invalidate } from "./store";

export interface EventTeamsState {
  canEdit: boolean;
  choices: TeamRef[];
  teamIds: number[];
  setTeamIds: (ids: number[]) => void;
  removed: TeamRef[];
  changed: boolean;
  /** Saves the teams if they changed; call before saving the rest of the sheet. */
  save: () => Promise<void>;
}

export function useEventTeams(event: EventDetail): EventTeamsState {
  const me = useMe();
  const canEdit = me.isAdmin && event.kind === "special" && !event.clubWide && !event.cancelled && !event.isPast;
  const [teamIds, setTeamIds] = useState<number[]>(event.teams.map((tm) => tm.id));
  const choices = [...me.manageableTeams];
  for (const tm of event.teams) if (!choices.some((x) => x.id === tm.id)) choices.push(tm);
  const removed = event.teams.filter((tm) => !teamIds.includes(tm.id));
  const changed = removed.length > 0 || teamIds.some((id) => !event.teams.some((tm) => tm.id === id));
  const save = async () => {
    if (!canEdit || !changed) return;
    await api.put(`/events/${event.id}/teams`, { teamIds });
    invalidate("/events", "/duties");
  };
  return { canEdit, choices, teamIds, setTeamIds, removed, changed, save };
}

export function EventTeamsField({ state }: { state: EventTeamsState }) {
  if (!state.canEdit) return null;
  const { choices, teamIds, setTeamIds } = state;
  return (
    <div class="field" role="group" aria-label={t`Teams`}>
      <span class="field-label">
        <Trans>Teams</Trans>
      </span>
      <span class="field-hint">
        <Trans>Newly selected teams see the event without a notification.</Trans>
        {state.removed.length ? <> {t`Whoever has said yes through a removed team is told.`}</> : null}
      </span>
      <div class="chips">
        {choices.map((tm) => (
          <button
            type="button"
            key={tm.id}
            class={`chip ${teamIds.includes(tm.id) ? "selected" : ""}`}
            aria-pressed={teamIds.includes(tm.id) ? "true" : "false"}
            onClick={() => setTeamIds(teamIds.includes(tm.id) ? teamIds.filter((x) => x !== tm.id) : [...teamIds, tm.id])}
          >
            {tm.name}
          </button>
        ))}
      </div>
    </div>
  );
}
