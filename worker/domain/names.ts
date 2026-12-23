// Names as the club shows them to others (shared/names.ts), with the style of the current club context.
import { type NamedPerson, nameLabel, nameLabels } from "../../shared/names";
import { ownNameStyle } from "./club";

/** A person from a database row: id, first_name, last_name (null where a LEFT JOIN found nobody). */
export function named(id: number | null, firstName: string | null, lastName: string | null): NamedPerson[] {
  return id != null && firstName != null ? [{ id, firstName, lastName }] : [];
}

/** Names of everyone in a view; pass all of them, so equal first names are told apart. */
export const viewNames = (people: Iterable<NamedPerson>): Map<number, string> => nameLabels(people, ownNameStyle());

/** Rows with id, first_name and last_name, in the same order with their name. */
export function withNames<T extends { id: number; first_name: string; last_name: string | null }>(rows: T[], among: NamedPerson[] = []): (T & { name: string })[] {
  const names = viewNames([...among, ...rows.flatMap((r) => named(r.id, r.first_name, r.last_name))]);
  return rows.map((r) => ({ ...r, name: names.get(r.id)! }));
}

/** One name on its own, e.g. the sender of a notification. */
export const ownName = (p: Pick<NamedPerson, "firstName" | "lastName">): string => nameLabel(p, ownNameStyle());

/** First names only, whatever the club shows, with letters of the last name where two are the same. */
export const firstNames = (people: Iterable<NamedPerson>): Map<number, string> => nameLabels(people, "first");
