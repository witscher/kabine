// Club profile: public read, admin edit, logo, manifest, abbreviation in game titles. Invented names.
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { holidaySource } from "../worker/domain/holidays";
import { DEFAULT_CLUB, clubAbbr } from "../shared/club";
import { loadClub, saveClub } from "../worker/domain/club";
import { eventTitle } from "../worker/domain/events";
import { handleFetch } from "../worker/index";
import { api, freshDb, loginAs, one, person, season } from "./helpers";

let adminCookie: string;
let playerCookie: string;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

async function upload(body: BodyInit, type: string, cookie = adminCookie) {
  const res = await exports.default.fetch(
    new Request("http://localhost:5173/api/admin/club/logo", { method: "PUT", headers: { cookie, "content-type": type }, body }),
  );
  return res.status;
}

beforeEach(async () => {
  await freshDb();
  await season();
  const admin = await person("Ada", { admin: true });
  await saveClub(env.DB, { ownerPersonId: admin });
  adminCookie = await loginAs(admin);
  playerCookie = await loginAs(await person("Pia"));
});

describe("Vereinsprofil", () => {
  it("liefert ohne Anmeldung die Vorgaben, ohne Eigentümer", async () => {
    const res = await api("/club");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...DEFAULT_CLUB, defaultLocale: "de", nameStyle: "initial", chatDays: 0 }); // stored by germanClub(), so a club from before chatDays
    expect(res.body.ownerPersonId).toBeUndefined();
  });

  it("nur Admins dürfen es ändern, Farben und Link werden geprüft", async () => {
    const patch = { name: "SV Musterstadt 1900", shortName: "SVM Handball", abbr: "SVM", colors: { primary: "#002244", accent: "#ffcc00" } };
    expect((await api("/admin/club", { method: "PUT", cookie: playerCookie, body: patch })).status).toBe(403);
    expect((await api("/admin/club", { method: "PUT", body: patch })).status).toBe(401);
    expect((await api("/admin/club", { method: "PUT", cookie: adminCookie, body: { colors: { primary: "red", accent: "#ffcc00" } } })).status).toBe(400);
    expect((await api("/admin/club", { method: "PUT", cookie: adminCookie, body: { privacyUrl: "http://example.org" } })).status).toBe(400);
    const res = await api("/admin/club", { method: "PUT", cookie: adminCookie, body: { ...patch, privacyUrl: "https://example.org/datenschutz" } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ...patch, privacyUrl: "https://example.org/datenschutz" });
    expect(res.body.ownerPersonId).toBeUndefined();
    // Der Eigentümer bleibt beim Speichern erhalten
    expect((await loadClub(env.DB)).ownerPersonId).not.toBeNull();
    expect((await api("/club")).body.name).toBe("SV Musterstadt 1900");
  });

  it("Impressum und Datenschutzerklärung: nur https, leer ist erlaubt", async () => {
    const put = (body: object) => api("/admin/club", { method: "PUT", cookie: adminCookie, body });
    expect((await put({ legalNoticeUrl: "http://sv-musterstadt.example/impressum" })).status).toBe(400);
    expect((await put({ legalNoticeUrl: "javascript:alert(1)" })).status).toBe(400);
    const res = await put({ legalNoticeUrl: "https://sv-musterstadt.example/impressum", privacyUrl: "https://sv-musterstadt.example/datenschutz" });
    expect(res.body).toMatchObject({ legalNoticeUrl: "https://sv-musterstadt.example/impressum", privacyUrl: "https://sv-musterstadt.example/datenschutz" });
    expect((await put({ legalNoticeUrl: null })).body.legalNoticeUrl).toBeNull();
  });

  it("die Seiten der App enthalten beide Links als einfaches HTML, auch ohne JavaScript", async () => {
    const shell = '<html><body><div id="app"></div><noscript>JS</noscript></body></html>';
    const assets = { fetch: async () => new Response(shell, { headers: { "content-type": "text/html" } }) };
    const icon = { fetch: async () => new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } }) };
    const page = (e: object) => handleFetch(new Request("http://localhost:5173/termine"), { ...env, ...e } as Env, {} as ExecutionContext).then((r) => r.text());
    // Ohne Links bleibt die Seite unverändert
    expect(await page({ ASSETS: assets })).toBe(shell);
    await saveClub(env.DB, { legalNoticeUrl: "https://sv-musterstadt.example/impressum?a=1&b=2", privacyUrl: "https://sv-musterstadt.example/datenschutz" });
    const html = await page({ ASSETS: assets });
    expect(html).toContain('<a href="https://sv-musterstadt.example/impressum?a=1&amp;b=2">Impressum</a>');
    expect(html).toContain('<a href="https://sv-musterstadt.example/datenschutz">Datenschutzerklärung</a>');
    expect(await page({ ASSETS: icon })).toBe("<svg/>");
  });

  it("fehlende Dateien: 404 ohne Cache, die Wege der App bekommen die Seite", async () => {
    const shell = '<html><body><div id="app"></div></body></html>';
    // Assets with not_found_handling "none": only "/" and one build file exist
    const assets = {
      fetch: async (req: Request) => {
        const path = new URL(req.url).pathname;
        if (path === "/") return new Response(shell, { headers: { "content-type": "text/html" } });
        if (path === "/assets/index-alt.js") return new Response("export {}", { headers: { "content-type": "text/javascript" } });
        return new Response("", { status: 404 });
      },
    };
    const get = (path: string, method = "GET") =>
      handleFetch(new Request(`http://localhost:5173${path}`, { method }), { ...env, ASSETS: assets } as unknown as Env, {} as ExecutionContext);
    // A build file that has not reached this data centre yet: no page in its place, nothing cached
    const missing = await get("/assets/index-neu.js");
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");
    expect((await get("/icons/fehlt.png")).status).toBe(404);
    expect((await get("/termine", "POST")).status).toBe(404);
    expect(await (await get("/assets/index-alt.js")).text()).toBe("export {}");
    for (const path of ["/termine", "/verwaltung/maskottchen", "/heimspieltag/2026-11-29"]) {
      const page = await get(path);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('<div id="app">');
    }
  });

  it("Logo: Hochladen, Ausliefern mit Version, Entfernen", async () => {
    expect(await upload(PNG, "image/png", playerCookie)).toBe(403);
    expect(await upload("<html></html>", "text/html")).toBe(400);
    expect(await upload(new Uint8Array(256 * 1024 + 1), "image/png")).toBe(400);
    expect(await upload(PNG, "image/png")).toBe(200);
    const club = (await api("/club")).body;
    expect(club.logoVersion).toBe(1);
    const logo = await exports.default.fetch(new Request(`http://localhost:5173/api/club/logo?v=${club.logoVersion}`));
    expect(logo.status).toBe(200);
    expect(logo.headers.get("content-type")).toBe("image/png");
    // SVG-Logos dürfen kein Skript ausführen
    expect(logo.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(new Uint8Array(await logo.arrayBuffer())).toEqual(PNG);
    expect((await api("/admin/club/logo", { method: "DELETE", cookie: adminCookie })).status).toBe(200);
    expect((await api("/club")).body.logoVersion).toBeNull();
    expect((await exports.default.fetch(new Request("http://localhost:5173/api/club/logo"))).status).toBe(404);
  });

  it("Manifest mit Name und Farbe des Vereins", async () => {
    await saveClub(env.DB, { name: "SV Musterstadt 1900", shortName: "SVM", colors: { primary: "#002244", accent: "#ffcc00" } });
    const res = await exports.default.fetch(new Request("http://localhost:5173/api/manifest"));
    expect(res.headers.get("content-type")).toBe("application/manifest+json");
    expect(await res.json()).toMatchObject({ name: "SV Musterstadt 1900", short_name: "SVM", theme_color: "#002244" });
  });

  it("Kürzel in Spieltiteln: eingestellt oder aus dem Kurznamen", async () => {
    expect(clubAbbr({ abbr: "", shortName: "SVM Handball" })).toBe("SVM");
    expect(clubAbbr({ abbr: "", shortName: "Sportverein Musterstadt" })).toBe("SM");
    expect(clubAbbr({ abbr: " TuS ", shortName: "Egal" })).toBe("TuS");
    await saveClub(env.DB, { abbr: "SVM" });
    const game = { kind: "game", is_home: 1, home_team: "SV Musterstadt", guest_team: "HSG Gegner", title: null } as any;
    expect(eventTitle(game, [{ id: 1, name: "wD" }])).toBe("SVM wD – HSG Gegner");
  });

  it("Eigentümer übergeben nur an Admins", async () => {
    const plain = await person("Ole");
    expect((await api("/admin/club/owner", { method: "PUT", cookie: adminCookie, body: { personId: plain } })).status).toBe(400);
  });
});

describe("Region und Sportart", () => {
  it("speichert Land, Bundesland, Zeitzone und prüft sie", async () => {
    const ok = await api("/admin/club", { method: "PUT", cookie: adminCookie, body: { country: "AT", subdivision: "AT-9", timeZone: "Europe/Vienna" } });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ country: "AT", subdivision: "AT-9", timeZone: "Europe/Vienna" });
    expect((await api("/admin/club", { method: "PUT", cookie: adminCookie, body: { timeZone: "Mars/Olympus" } })).status).toBe(400);
    expect((await api("/admin/club", { method: "PUT", cookie: adminCookie, body: { country: "deu" } })).status).toBe(400);
  });

  it("Länder und Regionen über den Server, ohne Quelle eine leere Liste", async () => {
    const spy = vi.spyOn(holidaySource, "regions").mockResolvedValue({ countries: [{ code: "DE", name: "Deutschland" }], subdivisions: [{ code: "DE-BW", name: "Baden-Württemberg" }] });
    expect((await api("/admin/regions?country=DE", { cookie: playerCookie })).status).toBe(403);
    const res = await api("/admin/regions?country=DE", { cookie: adminCookie });
    expect(res.body.subdivisions).toEqual([{ code: "DE-BW", name: "Baden-Württemberg" }]);
    expect(spy).toHaveBeenCalledWith("DE", "de");
    spy.mockRejectedValue(new Error("offline"));
    expect((await api("/admin/regions?country=DE", { cookie: adminCookie })).body).toEqual({ countries: [], subdivisions: [] });
    vi.restoreAllMocks();
  });

  it("Altersklassen aus dem Sportprofil für die laufende Saison", async () => {
    const res = await api("/age-classes/from-profile", { cookie: adminCookie });
    expect(res.body.sport).toBe("handball");
    expect(res.body.ageClasses.find((a: any) => a.code === "D")).toEqual({
      code: "D",
      name: "D-Jugend",
      rank: 3,
      isYouth: true,
      birthYearMin: 2014,
      birthYearMax: 2015,
      gameMinutes: 90,
      requiredDuties: [],
      childLimits: { account: true, respond: true, chat: "write", help: true },
    });
    expect((await api("/age-classes", { method: "PUT", cookie: adminCookie, body: { ageClasses: res.body.ageClasses } })).status).toBe(200);
  });
});
