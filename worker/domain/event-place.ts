// Where an event takes place: a venue the club keeps (events.location_id) or free text for this one event
// (events.place), never both (docs/dev/decisions.md, "Free text as the place of an event").
import { t } from "@lingui/core/macro";
import { z } from "zod";
import { first } from "../lib/db";
import { badRequest, lineText } from "../lib/http";

/** For the input of an event; the text wins over a venue. */
export const placeFields = {
  locationId: z.number().int().positive().nullable().optional(),
  place: lineText().max(120).nullable().optional(),
};

/** What to store, checked. Without either field in the input: as stored so far. */
export async function eventPlace(
  db: D1Database,
  input: { locationId?: number | null; place?: string | null },
  current: { location_id: number | null; place: string | null } = { location_id: null, place: null },
): Promise<{ locationId: number | null; place: string | null }> {
  // An app from before free text sends "no venue" with every change to such an event: that keeps the text
  if (input.place === undefined && (input.locationId === undefined || (input.locationId === null && current.place))) return { locationId: current.location_id, place: current.place };
  if (input.place) return { locationId: null, place: input.place };
  const locationId = input.locationId === undefined ? current.location_id : input.locationId;
  if (locationId != null && !(await first(db, "SELECT 1 AS ok FROM locations WHERE id = ?", locationId))) throw badRequest(t`Unknown location.`);
  return { locationId, place: null };
}
