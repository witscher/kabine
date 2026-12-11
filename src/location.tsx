import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { ComponentChildren } from "preact";
import { addressForCopy, type MapChoice, mapChoices, type MapPlatform, type PlaceRef } from "../shared/location";
import { Icon, type IconName } from "./icons";
import { Button, copyText, Sheet } from "./ui";

// The location of an event: tapping the venue's name or address opens a small sheet with the map apps and
// "Copy address" (shared/location.ts). One sheet per page; the page keeps whether it is open.

function platform(): MapPlatform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod|Macintosh/.test(ua)) return "apple";
  return /Android/.test(ua) ? "android" : "other";
}

function copyable(place: PlaceRef): string | null {
  return place.address?.trim() ? addressForCopy(place.name, place.address) : null;
}

/** Whether the sheet has anything to offer; without, the location stays plain text. */
export function hasLocationSheet(place: PlaceRef): boolean {
  return !!copyable(place) || mapChoices(place, "other").length > 0;
}

/** The venue's name or address as a button that opens the location sheet. */
export function LocationButton(props: { place: PlaceRef; onOpen: () => void; class?: string; children: ComponentChildren }) {
  if (!hasLocationSheet(props.place)) return <span class={props.class}>{props.children}</span>;
  return (
    <button type="button" class={`place-btn ${props.class ?? ""}`} aria-haspopup="dialog" onClick={props.onOpen}>
      {props.children}
    </button>
  );
}

function choiceLabel(kind: MapChoice["kind"]): string {
  return {
    apple: t`Open in Apple Maps`,
    geo: t`Open in a map app`,
    osm: t`Open in OpenStreetMap`,
    google: t`Open in Google Maps`,
    link: t`Open map`,
  }[kind];
}

const choiceIcon: Record<MapChoice["kind"], IconName> = { apple: "pin", geo: "pin", osm: "map", google: "map", link: "link" };

export function LocationSheet(props: { place: PlaceRef; open: boolean; onClose: () => void }) {
  const { place } = props;
  const choices = mapChoices(place, platform());
  const copy = copyable(place);
  return (
    <Sheet open={props.open} onClose={props.onClose} title={place.name}>
      {place.address?.trim() ? <p class="muted">{place.address}</p> : null}
      <div class="stack-sm">
        {choices.map((c) => (
          <a
            key={c.kind}
            class="btn btn-block"
            href={c.href}
            target={c.href.startsWith("http") ? "_blank" : undefined}
            rel="noopener noreferrer"
            onClick={props.onClose}
          >
            <Icon name={choiceIcon[c.kind]} size={18} stroke={2.4} />
            {choiceLabel(c.kind)}
          </a>
        ))}
        {copy ? (
          <Button
            block
            icon="copy"
            onClick={async () => {
              await copyText(copy, t`Address copied.`);
              props.onClose();
            }}
          >
            <Trans>Copy address</Trans>
          </Button>
        ) : null}
      </div>
    </Sheet>
  );
}
