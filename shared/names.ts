// How people's names are shown to others (Administration → Club). One rule for worker and app: a view passes everyone
// it shows, because only the whole list tells where two names are the same.

/** first: "Lina"; initial: "Lina B."; full: "Lina Berger". */
export const NAME_STYLES = ["first", "initial", "full"] as const;
export type NameStyle = (typeof NAME_STYLES)[number];

export interface NamedPerson {
  id: number;
  firstName: string;
  lastName: string | null;
}

const fold = (s: string) => s.toLocaleLowerCase("de");

export function fullName(p: Pick<NamedPerson, "firstName" | "lastName">): string {
  return p.lastName ? `${p.firstName} ${p.lastName}` : p.firstName;
}

/** "Lina B.", whatever the club shows; for coaches who must recognise someone, e.g. before an approval. */
export function shortName(firstName: string, lastName: string | null): string {
  return lastName ? `${firstName} ${lastName.charAt(0)}.` : firstName;
}

/** The first `length` letters of the last name: "Be.", without the dot once it is the whole name. */
function lastNamePart(lastName: string, length: number): string {
  const letters = [...lastName];
  return length < letters.length || letters.length === 1 ? `${letters.slice(0, length).join("")}.` : lastName;
}

/**
 * The names of everyone in a view, by person id. Where two people share a first name, "first" adds the initial, and
 * both "first" and "initial" add as many letters as it takes to tell them apart ("Lina Ba.", "Lina Be."). People with
 * the same first and last name stay the same; more letters would show the last name without helping anyone.
 * maxLetters limits the letters of the last name.
 */
export function nameLabels(people: Iterable<NamedPerson>, style: NameStyle, maxLetters = Infinity): Map<number, string> {
  const byId = new Map<number, NamedPerson>();
  for (const p of people) byId.set(p.id, p);
  const out = new Map<number, string>();
  const groups = new Map<string, NamedPerson[]>();
  for (const p of byId.values()) {
    if (style === "full") out.set(p.id, fullName(p));
    else {
      const key = fold(p.firstName.trim());
      groups.set(key, [...(groups.get(key) ?? []), p]);
    }
  }
  for (const group of groups.values()) {
    for (const p of group) {
      const last = p.lastName?.trim();
      if (!last || (style === "first" && group.length === 1)) {
        out.set(p.id, p.firstName);
        continue;
      }
      const own = [...fold(last)];
      let length = 1;
      for (const other of group) {
        const theirs = [...fold(other.lastName?.trim() ?? "")];
        if (other.id === p.id || !theirs.length || theirs.join("") === own.join("")) continue;
        let same = 0;
        while (same < own.length && own[same] === theirs[same]) same++;
        length = Math.max(length, Math.min(same + 1, own.length));
      }
      out.set(p.id, `${p.firstName} ${lastNamePart(last, Math.min(length, maxLetters))}`);
    }
  }
  return out;
}

/** One name without others around it, e.g. the sender in a notification. */
export function nameLabel(p: Pick<NamedPerson, "firstName" | "lastName">, style: NameStyle): string {
  return nameLabels([{ ...p, id: 0 }], style).get(0)!;
}

/**
 * Names on an invitation link, which anyone holding it can read without signing in: at most the initial. Where two
 * are still the same, the birth year tells them apart ("Lina B. (2014)").
 */
export function linkNames<T extends { id: number; first_name: string; last_name: string | null; birth_year: number | null }>(people: T[], style: NameStyle): string[] {
  const labels = nameLabels(
    people.map((p) => ({ id: p.id, firstName: p.first_name, lastName: p.last_name })),
    style === "full" ? "initial" : style,
    1,
  );
  const names = people.map((p) => labels.get(p.id)!);
  const count = new Map<string, number>();
  for (const n of names) count.set(n, (count.get(n) ?? 0) + 1);
  return names.map((n, i) => (count.get(n)! > 1 && people[i]!.birth_year ? `${n} (${people[i]!.birth_year})` : n));
}
