// Search fields of the administration: the list below follows while typing, nothing leaves the device.
import { t } from "@lingui/core/macro";
import { Icon } from "./icons";

/** Lower case without accents, so that "muller" finds "Müller". */
export const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** Every word of the search somewhere in the text. */
export function matches(text: string, search: string): boolean {
  const hay = plain(text);
  return plain(search)
    .split(/\s+/)
    .every((word) => hay.includes(word));
}

export function SearchField(props: { label: string; value: string; onInput: (v: string) => void; placeholder?: string }) {
  return (
    <div class="search-field">
      <Icon name="search" size={20} />
      <input
        class="input"
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        aria-label={props.label}
        placeholder={props.placeholder ?? props.label}
        value={props.value}
        onInput={(e) => props.onInput((e.target as HTMLInputElement).value)}
      />
      {props.value ? (
        <button type="button" class="icon-btn" aria-label={t`Clear search`} onClick={() => props.onInput("")}>
          <Icon name="x" size={18} />
        </button>
      ) : null}
    </div>
  );
}
