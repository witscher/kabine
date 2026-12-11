// Map links and the copied address of an event's location (the location sheet, src/location.tsx). Plain external
// links: nothing is loaded from a map service inside the app, the URL carries only the venue's name and address.

export interface PlaceRef {
  name: string;
  address?: string | null;
  mapUrl?: string | null;
}

/** Which map app the device offers: Apple Maps on iPhone, iPad and Mac, the geo: chooser on Android. */
export type MapPlatform = "apple" | "android" | "other";

export type MapChoice = { kind: "apple" | "geo" | "osm" | "google" | "link"; href: string };

/**
 * Text for "Copy address": the venue's name before the address. Sports halls often have no house number, with the
 * name a navigation app finds them more reliably. Not twice if the address already contains the name.
 */
export function addressForCopy(name: string | null | undefined, address: string): string {
  const n = (name ?? "").trim();
  const a = address.trim();
  if (!n || a.toLowerCase().includes(n.toLowerCase())) return a;
  return `${n}, ${a}`;
}

const GOOGLE_MAPS_URL = /^https:\/\/((www\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+\/|maps\.app\.goo\.gl\/|goo\.gl\/maps\/)/;

/**
 * Google Maps on any device (many iPhone users prefer it). Name before the address, as for copying; on a phone the
 * link opens the Google Maps app if installed. Without an address only a stored Google Maps link.
 */
export function googleMapsHref(place: PlaceRef): string | null {
  if (place.address?.trim()) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressForCopy(place.name, place.address))}`;
  const url = place.mapUrl ?? "";
  return GOOGLE_MAPS_URL.test(url) ? url : null;
}

/**
 * The map choices of the location sheet, the device's own map first: Apple Maps on Apple devices, the geo: chooser
 * on Android (every installed map app), OpenStreetMap elsewhere; then Google Maps. The device's map gets the address
 * alone, which geocoders match best. Without an address only a stored map link (as Google Maps if it is one).
 */
export function mapChoices(place: PlaceRef, platform: MapPlatform): MapChoice[] {
  const google = googleMapsHref(place);
  const address = place.address?.trim();
  if (!address) {
    if (google) return [{ kind: "google", href: google }];
    return place.mapUrl && /^https?:\/\//.test(place.mapUrl) ? [{ kind: "link", href: place.mapUrl }] : [];
  }
  const q = encodeURIComponent(address);
  const own: MapChoice =
    platform === "apple"
      ? { kind: "apple", href: `https://maps.apple.com/?q=${q}` }
      : platform === "android"
        ? { kind: "geo", href: `geo:0,0?q=${q}` }
        : { kind: "osm", href: `https://www.openstreetmap.org/search?query=${q}` };
  return [own, { kind: "google", href: google! }];
}
