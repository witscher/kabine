// Restore: namesakes of the export stay two people, also when they come in different chunks, and one person of the
// installation stands for one person of the export. Invented names.
import { beforeEach, describe, expect, it } from "vitest";
import { api, freshDb, loginAs, person, rows } from "./helpers";

let cookie: string;

beforeEach(async () => {
  await freshDb();
  cookie = await loginAs(await person("Ada", { lastName: "Admin", admin: true }));
});

const lea = (id: number) => ({ id, first_name: "Lea", last_name: "Muster", birth_year: 2014, is_active: 1, is_former: 0, is_admin: 0 });

async function restore(chunks: object[][]) {
  let maps: Record<string, Record<string, number>> = {};
  for (const chunk of chunks) {
    const res = await api("/admin/restore/rows", { cookie, body: { table: "persons", rows: chunk, maps } });
    expect(res.status).toBe(200);
    maps = { persons: { ...maps.persons, ...res.body.ids } };
  }
  return maps.persons!;
}

const leas = async () => (await rows<{ id: number }>("SELECT id FROM persons WHERE first_name = 'Lea'")).length;

describe("Restore of namesakes", () => {
  it("keeps two people with the same name across chunks", async () => {
    const ids = await restore([[lea(1)], [lea(2)]]);
    expect(await leas()).toBe(2);
    expect(ids["1"]).not.toBe(ids["2"]);
  });

  it("maps one person of the installation to one person of the export", async () => {
    await person("Lea", { lastName: "Muster", birthYear: 2014 });
    const ids = await restore([[lea(1), lea(2)]]);
    expect(await leas()).toBe(2);
    expect(ids["1"]).not.toBe(ids["2"]);
  });

  it("restoring the same export again finds everyone and adds nobody", async () => {
    const first = await restore([[lea(1)], [lea(2)]]);
    const again = await restore([[lea(1)], [lea(2)]]);
    expect(await leas()).toBe(2);
    expect(new Set(Object.values(again))).toEqual(new Set(Object.values(first)));
  });
});
