// Where a special event or a game created by hand takes place: one of the club's venues or, for a place that comes up
// only once, free text (docs/dev/decisions.md, "Free text as the place of an event").
import { t } from "@lingui/core/macro";
import { useState } from "preact/hooks";
import type { EventPlace } from "../shared/types";
import { Field, useUniqueId } from "./ui";

/** As the API takes it: at most one of the two. */
export interface PlaceValue {
  locationId: number | null;
  place: string | null;
}

export const NO_PLACE: PlaceValue = { locationId: null, place: null };

export const placeOf = (location: EventPlace | null): PlaceValue => (!location ? NO_PLACE : location.id == null ? { locationId: null, place: location.name } : { locationId: location.id, place: null });

export const samePlace = (a: PlaceValue, b: PlaceValue) => a.locationId === b.locationId && (a.place?.trim() || null) === (b.place?.trim() || null);

const OTHER = "other";

export function PlaceField(props: { label: string; none: string; locations: { id: number; name: string }[]; value: PlaceValue; onChange: (v: PlaceValue) => void }) {
  const { value, onChange } = props;
  const textId = useUniqueId();
  // An empty text is no place, the text field stays open all the same
  const [other, setOther] = useState(value.place != null);
  return (
    <div class="stack">
      <Field label={props.label}>
        {(id) => (
          <select
            id={id}
            class="select"
            value={other ? OTHER : String(value.locationId ?? "")}
            onChange={(e) => {
              const v = (e.target as HTMLSelectElement).value;
              setOther(v === OTHER);
              onChange(v === OTHER ? NO_PLACE : { locationId: Number(v) || null, place: null });
            }}
          >
            <option value="">{props.none}</option>
            <option value={OTHER}>{t`Another place (enter it)`}</option>
            {props.locations.map((l) => (
              <option value={String(l.id)}>{l.name}</option>
            ))}
          </select>
        )}
      </Field>
      {other ? (
        <input
          id={textId}
          class="input"
          type="text"
          aria-label={t`Name or address of the place`}
          placeholder={t`e.g. barbecue area at the lake`}
          maxLength={120}
          value={value.place ?? ""}
          onInput={(e) => onChange({ locationId: null, place: (e.target as HTMLInputElement).value || null })}
        />
      ) : null}
    </div>
  );
}
