import { t } from "@lingui/core/macro";
// Club profile: public read (login page, splash, manifest) and admin edit.
import { Hono } from "hono";
import { z } from "zod";
import { type ClubModules, type ClubProfile, isHexColor, isChatDays, isScheduleReminderDays, isTimeZone, type ModuleId } from "../../shared/club";
import { NAME_STYLES } from "../../shared/names";
import { SPORT_IDS } from "../../shared/sports";
import { MODULES } from "../../shared/modules";
import { LOCALES } from "../../shared/i18n";
import { type AppEnv, requireActor } from "../app";
import { requireAdmin } from "../auth/actor";
import { type ClubSettings, loadClub, saveClub } from "../domain/club";
import { moduleMascot } from "../modules";
import { markModulesSeen } from "../domain/news";
import { holidaySource } from "../domain/holidays";
import { currentLocale } from "../i18n";
import { badRequest, forbidden, lineText, parse, readJson } from "../lib/http";
import { run } from "../lib/db";
import { isDate, utcIso } from "../lib/time";
import { audit } from "../domain/audit";

export const clubRoutes = new Hono<AppEnv>();

const LOGO_KEY = "club-logo";
const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];
const LOGO_MAX_BYTES = 256 * 1024;

/** The profile as the app gets it: without the owner, with the mascot's pictures while a module provides them. */
async function publicClub(db: D1Database, settings: ClubSettings): Promise<ClubProfile> {
  const { ownerPersonId: _, ...club } = settings;
  const mascot = await moduleMascot(db);
  return Object.keys(mascot).length ? { ...club, mascot } : club;
}

clubRoutes.get("/club", async (c) => {
  const club = await publicClub(c.env.DB, await loadClub(c.env.DB));
  c.header("Cache-Control", "no-cache");
  return c.json(club);
});

const color = z.string().refine(isHexColor, { error: () => t`Invalid colour.` });
const isHttps = (url: string) => /^https:\/\//.test(url);

const clubSchema = z.object({
  // One line each: they stand in mail subjects and calendar entries (rule 29)
  name: lineText().min(1).max(80).optional(),
  shortName: lineText().min(1).max(24).optional(),
  abbr: lineText().max(8).optional(),
  colors: z.object({ primary: color, accent: color }).optional(),
  legalNoticeUrl: z.string().trim().url().max(300).nullable().optional(),
  privacyUrl: z.string().trim().url().max(300).nullable().optional(),
  privacyText: z.string().trim().max(5000).nullable().optional(),
  contact: z.string().trim().max(200).nullable().optional(),
  sourceUrl: z.string().trim().url().max(300).nullable().optional(),
  defaultLocale: z.enum(LOCALES).optional(),
  sport: z.enum(SPORT_IDS).optional(),
  country: z.string().regex(/^[A-Z]{2}$/).optional(),
  subdivision: z.string().regex(/^[A-Z]{2}-[A-Z0-9]{1,4}$/).nullable().optional(),
  timeZone: z.string().max(64).refine(isTimeZone, { error: () => t`Unknown time zone.` }).optional(),
  modules: z.object(Object.fromEntries(MODULES.map((m) => [m.id, z.boolean()])) as Record<ModuleId, z.ZodBoolean>).partial().optional(),
  scheduleReminderDays: z.number().refine(isScheduleReminderDays, { error: () => t`Please choose 15, 30 or 60 days, or off.` }).optional(),
  groupLinks: z.boolean().optional(),
  nameStyle: z.enum(NAME_STYLES).optional(),
  chatDays: z.number().refine(isChatDays, { error: () => t`Please choose one of the periods.` }).optional(),
  setupDone: z.boolean().optional(),
});

/**
 * The club profile of an export (Administration → Restore): a field that PUT /admin/club would refuse is left out, so
 * the current value stays. Otherwise one damaged value (a name that is null) would stop the whole app.
 */
export function validClubFields(imported: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const checks = clubSchema.shape as Record<string, z.ZodType>;
  for (const [key, value] of Object.entries(imported)) {
    const parsed = checks[key]?.safeParse(value);
    if (!parsed?.success || parsed.data === undefined) continue;
    if (/Url$/.test(key) && typeof parsed.data === "string" && !isHttps(parsed.data)) continue;
    out[key] = parsed.data;
  }
  if (typeof imported.logoVersion === "number") out.logoVersion = imported.logoVersion;
  if (typeof imported.startedOn === "string" && isDate(imported.startedOn)) out.startedOn = imported.startedOn;
  return out;
}

clubRoutes.put("/admin/club", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const input = parse(clubSchema, await readJson(c.req.raw));
  for (const url of [input.legalNoticeUrl, input.privacyUrl, input.sourceUrl]) if (url && !isHttps(url)) throw badRequest(t`The link must start with https://.`);
  const current = await loadClub(c.env.DB);
  const { modules: changed, ...rest } = input;
  const modules: ClubModules = { ...current.modules };
  for (const [k, v] of Object.entries(changed ?? {})) if (typeof v === "boolean") modules[k as ModuleId] = v;
  const club = await publicClub(c.env.DB, await saveClub(c.env.DB, { ...rest, modules }));
  if (input.groupLinks !== undefined && input.groupLinks !== current.groupLinks) {
    // Switched off, the open group links are withdrawn: switching on again does not bring back a forwarded old link
    if (!input.groupLinks) {
      await run(c.env.DB, "UPDATE invites SET revoked_at = ? WHERE kind IN ('player', 'parent') AND person_id IS NULL AND revoked_at IS NULL", utcIso());
    }
    await audit(c.env.DB, actor, input.groupLinks ? "group_links_on" : "group_links_off");
  }
  if (input.nameStyle !== undefined && input.nameStyle !== current.nameStyle) await audit(c.env.DB, actor, "name_style", { detail: { style: input.nameStyle } });
  if (input.chatDays !== undefined && input.chatDays !== current.chatDays) await audit(c.env.DB, actor, "chat_days", { detail: { days: input.chatDays } });
  // Whoever saves the module switches has seen the new ones
  if (changed) await markModulesSeen(c.env.DB, actor.accountId);
  return c.json(club);
});

/** Hands the protected owner role to another admin. Only the owner can do this. */
clubRoutes.put("/admin/club/owner", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const { personId } = parse(z.object({ personId: z.number().int().positive() }), await readJson(c.req.raw));
  const club = await loadClub(c.env.DB);
  if (club.ownerPersonId !== null && club.ownerPersonId !== actor.personId) throw forbidden(t`Only the owner can hand over this role.`, "owner_only");
  const target = await c.env.DB.prepare("SELECT 1 FROM persons WHERE id = ? AND is_admin = 1 AND is_former = 0").bind(personId).first();
  if (!target) throw badRequest(t`The new owner must be an admin.`);
  await saveClub(c.env.DB, { ownerPersonId: personId });
  return c.json({ ok: true });
});

clubRoutes.get("/club/logo", async (c) => {
  const { value, metadata } = await c.env.KV.getWithMetadata<{ type: string }>(LOGO_KEY, "arrayBuffer");
  if (!value || !metadata) return c.body(null, 404);
  return c.body(value, 200, {
    "Content-Type": metadata.type,
    // The URL carries the version, so the logo can be cached for long
    "Cache-Control": "public, max-age=31536000, immutable",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
  });
});

clubRoutes.put("/admin/club/logo", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const type = (c.req.header("content-type") ?? "").split(";")[0]!.trim();
  if (!LOGO_TYPES.includes(type)) throw badRequest(t`Please upload a PNG, JPEG, WebP or SVG file.`);
  const body = await c.req.arrayBuffer();
  if (!body.byteLength || body.byteLength > LOGO_MAX_BYTES) throw badRequest(t`The logo may be at most 256 KB.`);
  await c.env.KV.put(LOGO_KEY, body, { metadata: { type } });
  const club = await loadClub(c.env.DB);
  await saveClub(c.env.DB, { logoVersion: (club.logoVersion ?? 0) + 1 });
  return c.json({ ok: true });
});

clubRoutes.delete("/admin/club/logo", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  await c.env.KV.delete(LOGO_KEY);
  await saveClub(c.env.DB, { logoVersion: null });
  return c.json({ ok: true });
});

/** Countries and subdivisions for the club's region (school and public holidays). */
clubRoutes.get("/admin/regions", async (c) => {
  requireAdmin(requireActor(c));
  try {
    return c.json(await holidaySource.regions(c.req.query("country") ?? null, currentLocale()));
  } catch (err) {
    console.warn("Regions not loaded", err instanceof Error ? err.message : err);
    return c.json({ countries: [], subdivisions: [] });
  }
});

/** Web app manifest with the club's name and colours (installation on the home screen). */
clubRoutes.get("/manifest", async (c) => {
  const club = await loadClub(c.env.DB);
  c.header("Content-Type", "application/manifest+json");
  c.header("Cache-Control", "no-cache");
  return c.body(
    JSON.stringify({
      name: club.name,
      short_name: club.shortName,
      description: club.name,
      start_url: "/",
      scope: "/",
      display: "standalone",
      orientation: "portrait",
      background_color: club.colors.primary,
      theme_color: club.colors.primary,
      icons: [
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
        { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        { src: "/icons/icon.svg", sizes: "any", type: "image/svg+xml" },
      ],
    }),
  );
});
