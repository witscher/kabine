// Friendlies (games created by hand): the box in the forms for a new game and for editing it.
import { Trans } from "@lingui/react/macro";

export function FriendlyRow({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label class="list-row choice-row">
      <input type="checkbox" checked={checked} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
      <span class="main">
        <span class="title">
          <Trans>Friendly</Trans>
        </span>
        <span class="sub">
          <Trans>Says so at the game, without the league table</Trans>
        </span>
      </span>
    </label>
  );
}
