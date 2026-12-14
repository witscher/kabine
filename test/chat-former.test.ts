// Chat authors: someone marked as former who is current again, and a new person who gets the id of a deleted one,
// appear with their name; the deleted person's messages stay anonymous. Invented names.
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { forgetInChats, markFormerInChats } from "../worker/domain/chat";
import { exec, freshDb, loginAs, member, person, season, team } from "./helpers";

async function connect(teamId: number, cookie: string) {
  const res = await exports.default.fetch(
    new Request(`http://localhost:5173/api/chat/${teamId}/connect`, { headers: { upgrade: "websocket", cookie, origin: "http://localhost:5173" } }),
  );
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  ws.accept();
  const messages: any[] = [];
  const waiters: ((m: any) => void)[] = [];
  ws.addEventListener("message", (e) => {
    const data = JSON.parse(e.data as string);
    messages.push(data);
    waiters.splice(0).forEach((w) => w(data));
  });
  const next = (type: string) =>
    new Promise<any>((resolve) => {
      const found = messages.find((m) => m.type === type && !m.seen);
      if (found) {
        found.seen = true;
        return resolve(found);
      }
      const check = (m: any) => {
        if (m.type === type) {
          m.seen = true;
          resolve(m);
        } else waiters.push(check);
      };
      waiters.push(check);
    });
  return { ws, next };
}

async function say(teamId: number, personId: number, text: string) {
  const s = await connect(teamId, await loginAs(personId));
  await s.next("hello");
  s.ws.send(JSON.stringify({ type: "send", text }));
  await s.next("message");
  s.ws.close();
}

let wd: number;
let alma: number;
let kid: number;

beforeEach(async () => {
  await freshDb();
  await season();
  wd = await team("wD", "wD");
  alma = await person("Alma");
  kid = await person("Kira");
  await member(alma, wd);
  await member(kid, wd);
});

async function seenByKira() {
  const k = await connect(wd, await loginAs(kid));
  const hello = await k.next("hello");
  k.ws.close();
  return hello.messages.map((m: any) => [m.text, m.authorName, m.isFormer]);
}

describe("Chat authors", () => {
  it("someone marked as former who is current again writes under the own name", async () => {
    await say(wd, alma, "Tschüss");
    await markFormerInChats(env, [wd], alma);
    await say(wd, alma, "Doch wieder da");
    expect(await seenByKira()).toEqual([
      ["Tschüss", "Alma M.", false],
      ["Doch wieder da", "Alma M.", false],
    ]);
  });

  it("a new person with the id of a deleted one writes under the own name, the old messages stay anonymous", async () => {
    await say(wd, alma, "Tschüss");
    await forgetInChats(env, [wd], [alma]);
    await exec("DELETE FROM accounts WHERE person_id = ?", alma);
    await exec("DELETE FROM persons WHERE id = ?", alma);
    await exec("INSERT INTO persons (id, first_name, last_name) VALUES (?, 'Nora', 'Neu')", alma);
    await member(alma, wd);
    await say(wd, alma, "Hallo, ich bin neu");
    expect(await seenByKira()).toEqual([
      ["Tschüss", "Gelöschte Person", true],
      ["Hallo, ich bin neu", "Nora N.", false],
    ]);
  });
});
