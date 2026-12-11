// Info for helpers: which version of the text this device has already shown, so "My duties" says "New info" when the
// text changed. Only a convenience: without storage (private window) every info counts as new, nothing else changes.
// Stored: event numbers and a short fingerprint of the text, not the text itself (docs/privacy.md).

const KEY = "kabine-helper-info-seen";
/** At most this many events; the lowest event numbers (mostly the oldest events) drop out: number keys keep that order. */
const MAX = 200;

function fingerprint(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

export function readSeen(): Record<string, string> {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
    return value && typeof value === "object" ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function isNewInfo(seen: Record<string, string>, eventId: number, notes: string): boolean {
  return seen[eventId] !== fingerprint(notes);
}

export function markInfoSeen(items: { id: number; notes: string }[]): void {
  if (!items.length) return;
  try {
    const seen = readSeen();
    for (const { id, notes } of items) seen[id] = fingerprint(notes);
    const keys = Object.keys(seen);
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX))) delete seen[k];
    localStorage.setItem(KEY, JSON.stringify(seen));
  } catch {
    // No storage: remember nothing
  }
}
