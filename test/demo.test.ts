import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { app } from "../worker/index";
import { MODULES } from "../modules";
import { DEMO_ROLES, demoLocalHour, resetDemo } from "../worker/demo/reset";
import { splitSql } from "../worker/demo/split-sql";
import { loadClub, saveClub } from "../worker/domain/club";
import { freshDb, one, rows } from "./helpers";

const demoEnv = { ...env, APP_ENV: "demo", DEMO_RESET_TOKEN: "demo-reset-token-0123456789" } as Env;
const ctx = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
const fetchApp = (request: Request, e: Env = demoEnv) => Promise.resolve(app.fetch(request, e, ctx));

describe("splitSql", () => {
  it("splits at semicolons outside strings and drops comments", () => {
    expect(splitSql("-- header; not a statement\nINSERT INTO a VALUES ('x;y', 'it''s');\nSELECT 1 -- tail\n;\n")).toEqual(["INSERT INTO a VALUES ('x;y', 'it''s')", "SELECT 1 \n"].map((s) => s.trim()));
  });
});

describe("demo local hour", () => {
  it("is Berlin time, summer and winter", () => {
    expect(demoLocalHour(Date.UTC(2026, 6, 1, 1, 0))).toBe(3);
    expect(demoLocalHour(Date.UTC(2026, 11, 1, 2, 0))).toBe(3);
    expect(demoLocalHour(Date.UTC(2026, 11, 1, 1, 0))).toBe(2);
  });
});

describe("demo installation", () => {
  beforeAll(async () => {
    await freshDb();
    // Something a visitor left behind: a person and a session that the reset must remove
    await env.DB.prepare("INSERT INTO persons (id, first_name, last_name) VALUES (9999, 'Besucher', 'Spuren')").run();
    await resetDemo(demoEnv, (req) => fetchApp(req));
  });

  it("starts over with the invented club and its scenes", async () => {
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM persons WHERE id = 9999")).toEqual({ n: 0 });
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM teams")).toEqual({ n: 3 });
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE kind = 'game'")).toEqual({ n: 2 });
    // Players accept by default, so only the two declines are stored
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM responses WHERE status = 'no' AND reason IS NOT NULL")).toEqual({ n: 2 });
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM carpool_offers")).n).toBe(1);
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM duties")).n).toBe(1);
    // One message of the admin to the whole club
    expect(await one<{ n: number; kind: string }>("SELECT COUNT(*) AS n, kind FROM messages")).toEqual({ n: 1, kind: "club" });
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM message_recipients")).n).toBeGreaterThan(5);
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM sessions")).toEqual({ n: 0 });
    expect((await one<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE kind = 'training'")).n).toBeGreaterThan(0);
  });

  it("is the same again after a second reset", async () => {
    await resetDemo(demoEnv, (req) => fetchApp(req));
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM teams")).toEqual({ n: 3 });
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE kind = 'game'")).toEqual({ n: 2 });
  });

  it("signs in as each role by link", async () => {
    for (const [role, personId] of Object.entries(DEMO_ROLES)) {
      const res = await fetchApp(new Request(`https://demo.example/api/demo/login/${role}?lang=en`, { redirect: "manual" }));
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/?lang=en");
      const cookie = res.headers.get("set-cookie")!.split(";")[0]!;
      const session = await fetchApp(new Request("https://demo.example/api/session", { headers: { cookie } }));
      const body = (await session.json()) as { authenticated: boolean; me: { person: { id: number } } };
      expect(body.authenticated).toBe(true);
      expect(body.me.person.id).toBe(personId);
    }
    expect((await fetchApp(new Request("https://demo.example/api/demo/login/hacker", { redirect: "manual" }))).status).toBe(404);
  });

  it("shared accounts keep no language: the visitor's browser or link decides", async () => {
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM accounts WHERE locale IS NOT NULL")).toEqual({ n: 0 });
    const res = await fetchApp(new Request("https://demo.example/api/demo/login/player?lang=en", { redirect: "manual" }));
    const cookie = res.headers.get("set-cookie")!.split(";")[0]!;
    await fetchApp(new Request("https://demo.example/api/session", { headers: { cookie, "x-kabine-locale": "en" } }));
    const put = await fetchApp(new Request("https://demo.example/api/me/locale", { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ locale: "en" }) }));
    expect(put.status).toBe(403);
    expect(await one<{ n: number }>("SELECT COUNT(*) AS n FROM accounts WHERE locale IS NOT NULL")).toEqual({ n: 0 });
  });

  it("has no game schedules from handball4all, so visitors' browsers load nothing from third parties", async () => {
    const club = JSON.parse((await one<{ value: string }>("SELECT value FROM app_meta WHERE key = 'club'"))!.value);
    for (const m of MODULES.filter((x) => x.kind === "fixtures")) expect(club.modules[m.id], m.id).toBe(false);
  });

  it("links the legal notice and privacy policy of kabine.dev, which visitors cannot change", async () => {
    const club = JSON.parse((await one<{ value: string }>("SELECT value FROM app_meta WHERE key = 'club'"))!.value);
    expect(club).toMatchObject({ legalNoticeUrl: "https://kabine.dev/impressum/", privacyUrl: "https://kabine.dev/datenschutz/" });
    const login = await fetchApp(new Request("https://demo.example/api/demo/login/admin", { redirect: "manual" }));
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const put = (body: object) =>
      fetchApp(new Request("https://demo.example/api/admin/club", { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }));
    expect((await put({ legalNoticeUrl: "https://evil.example/" })).status).toBe(403);
    expect((await put({ privacyUrl: null })).status).toBe(403);
    expect((await put({ sourceUrl: "https://evil.example/" })).status).toBe(403);
    for (const m of MODULES.filter((x) => x.kind === "fixtures")) expect((await put({ modules: { [m.id]: true } })).status, m.id).toBe(403);
    // The settings form sends the unchanged links along with everything else
    expect((await put({ shortName: club.shortName, legalNoticeUrl: club.legalNoticeUrl, privacyUrl: club.privacyUrl, sourceUrl: null })).status).toBe(200);
  });

  it("only exists in the demo environment", async () => {
    const res = await fetchApp(new Request("https://demo.example/api/demo/login/admin", { redirect: "manual" }), { ...env, APP_ENV: "production" } as Env);
    expect(res.status).toBe(404);
  });

  it("blocks passkeys, owner handover, mail settings, photos and restoring an export for visitors", async () => {
    const login = await fetchApp(new Request("https://demo.example/api/demo/login/admin", { redirect: "manual" }));
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    // Also where a module that takes photos or payment details is switched on
    await saveClub(env.DB, { modules: { ...(await loadClub(env.DB)).modules, polls: true, mascot: true } });
    for (const [method, path] of [
      ["POST", "/api/me/passkeys/options"],
      ["PUT", "/api/admin/club/owner"],
      ["PUT", "/api/admin/mail"],
      ["PUT", "/api/me/email"],
      ["PUT", "/api/persons/1/avatar"],
      ["PUT", "/api/admin/club/logo"],
      // Polls module: product photos, and the PayPal name and account every visitor would be sent to
      ["PUT", "/api/polls/1/options/2/image"],
      ["PUT", "/api/polls/payment"],
      // Club mascot module: pictures every visitor would see
      ["PUT", "/api/mascot/images/win"],
      ["DELETE", "/api/mascot/images/win"],
      // Restore would bring in photos, other links and handball4all past the checks above
      ["POST", "/api/admin/restore/rows"],
      // Maintenance would lock everyone else out
      ["PUT", "/api/admin/maintenance"],
      ["POST", "/api/admin/maintenance"],
      ["POST", "/api/admin/restore/fixups"],
      ["POST", "/api/admin/restore/chat"],
      ["POST", "/api/admin/restore/club"],
    ] as const) {
      const res = await fetchApp(new Request(`https://demo.example${path}`, { method, headers: { cookie, "content-type": "application/json" }, body: "{}" }));
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("demo_restricted");
    }
  });

  it("resets over HTTP only with the token", async () => {
    const post = (authorization?: string) =>
      fetchApp(new Request("https://demo.example/api/demo/reset", { method: "POST", headers: authorization ? { authorization } : {} }));
    expect((await post()).status).toBe(404);
    expect((await post("Bearer wrong-token-0123456789")).status).toBe(404);
    expect((await post("Bearer demo-reset-token-0123456789")).status).toBe(200);
    expect(await rows("SELECT id FROM teams")).toHaveLength(3);
  });
});
