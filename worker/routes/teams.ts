import { t } from "@lingui/core/macro";
import { Hono } from "hono";
import { z } from "zod";
import { type AppEnv, intParam, requireActor } from "../app";
import { requireAdmin, requireCoach } from "../auth/actor";
import { syncAutoSquads } from "../domain/auto-squad";
import { closeChildConnections, closeParentConnections, endChat, revalidateChatAccess } from "../domain/chat";
import { elsewhereFor } from "../domain/elsewhere";
import { listExtraEvents } from "../domain/extra-events";
import { requireTeam, syncAutoGroups, teamKind } from "../domain/groups";
import { clubMemberStmt, resetTeamDuties } from "../domain/duties";
import { assertGuardianCapacity, createInvite, inviteUrl, tokenForNonce } from "../domain/invites";
import { FULL_LIMITS, type LimitRow, loosens, NO_CHILD_ACCOUNT, teamLimits, toLimits } from "../domain/child-limits";
import type { ChildLimits } from "../../shared/types";
import { helpCandidates, teamCandidates } from "./squad";
import { notifyCoaches } from "../domain/notify";
import { ageWarning } from "./squad";
import { all, first, list, run, stmt } from "../lib/db";
import { moduleParticipantsDropped } from "../modules";
import { ApiError, badRequest, conflict, lineText, notFound, parse, readJson } from "../lib/http";
import { addDays, nowLocal, todayLocal, utcIso } from "../lib/time";
import { relyingParty } from "../auth/webauthn";
import { accessNotManaged, assertManagesPerson, personNotManaged } from "../auth/access-links";
import { audit, auditStmt } from "../domain/audit";
import { approveJoin, declineJoin, groupLinkCounts, groupLinksOn, teamJoinRequests, waitingSql } from "../domain/join-requests";
import { teamSetUp } from "../../shared/invites";

export const teamRoutes = new Hono<AppEnv>();

const nameField = lineText().min(1, { error: () => t`Please enter a name.` }).max(50, { error: () => t`The name is too long.` });
const birthYearField = z.number().int().min(1930).max(2100).nullable();

teamRoutes.get("/teams", async (c) => {
  const actor = requireActor(c);
  const rows = await all<{
    id: number;
    name: string;
    kind: "team" | "group";
    auto_skill: number | null;
    auto_skill_name: string | null;
    age_class_code: string;
    gender: "f" | "m" | "x";
    level: number;
    parents_enabled: number;
    players: number;
    coaches: number;
    coach_names: string | null;
  }>(
    c.env.DB,
    `SELECT t.id, t.name, t.kind, t.auto_skill, (SELECT dt.name FROM duty_types dt WHERE dt.id = t.auto_skill) AS auto_skill_name,
            t.age_class_code, t.gender, t.level, t.parents_enabled,
            (SELECT count(*) FROM team_memberships tm JOIN persons p ON p.id = tm.person_id
              WHERE tm.team_id = t.id AND tm.role = 'player' AND p.is_former = 0) AS players,
            (SELECT count(*) FROM team_memberships tm WHERE tm.team_id = t.id AND tm.role = 'coach') AS coaches,
            CASE WHEN ?1 = 1 THEN (SELECT json_group_array(p.first_name || coalesce(' ' || p.last_name, '')) FROM team_memberships tm JOIN persons p ON p.id = tm.person_id
              WHERE tm.team_id = t.id AND tm.role = 'coach') END AS coach_names
       FROM teams t
      WHERE ?1 = 1 OR t.id IN (SELECT value FROM json_each(?2))
      ORDER BY t.name`,
    actor.isAdmin ? 1 : 0,
    list(actor.coachTeamIds),
  );
  return c.json({
    teams: rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      // Group of everyone approved for a duty (e.g. all youth referees)
      autoSkill: r.kind === "group" && r.auto_skill != null ? { id: r.auto_skill, name: r.auto_skill_name ?? "" } : null,
      ageClassCode: r.age_class_code,
      gender: r.gender,
      level: r.level,
      parentsEnabled: r.parents_enabled === 1,
      players: r.players,
      coaches: r.coaches,
      /** Admins only: full names for the list of teams in the administration */
      coachNames: r.coach_names == null ? null : (JSON.parse(r.coach_names) as string[]),
    })),
  });
});

const createTeamSchema = z.object({
  name: lineText().min(1).max(30),
  ageClassCode: z.string().trim().min(1).max(10),
  /** f female, m male, x mixed */
  gender: z.enum(["f", "m", "x"]).default("x"),
  level: z.number().int().min(1).max(9).default(1),
  /** If not given: youth with parents, adults without. */
  parentsEnabled: z.boolean().optional(),
});

teamRoutes.post("/teams", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const input = parse(createTeamSchema, await readJson(c.req.raw));
  const ageClass = await first<{ is_youth: number }>(
    c.env.DB,
    "SELECT ac.is_youth FROM age_classes ac JOIN seasons s ON s.id = ac.season_id AND s.is_current = 1 WHERE ac.code = ?",
    input.ageClassCode,
  );
  const parentsEnabled = input.parentsEnabled ?? (ageClass ? ageClass.is_youth === 1 : true);
  try {
    const row = await first<{ id: number }>(
      c.env.DB,
      "INSERT INTO teams (name, age_class_code, gender, level, parents_enabled, max_squad) VALUES (?, ?, ?, ?, ?, 20) RETURNING id",
      input.name,
      input.ageClassCode,
      input.gender,
      input.level,
      parentsEnabled ? 1 : 0,
    );
    return c.json({ id: row!.id }, 201);
  } catch (err) {
    if (err instanceof Error && /UNIQUE/.test(err.message)) throw conflict(t`A team with this name already exists.`);
    throw err;
  }
});

const createGroupSchema = z.object({
  name: lineText().min(1).max(30),
  /** Members are everyone approved for this duty type (e.g. all youth referees); admins assign the leads. */
  autoSkill: z.number().int().positive().nullable().default(null),
});

/** Creates a group: only chat and special events (admins). */
teamRoutes.post("/groups", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const input = parse(createGroupSchema, await readJson(c.req.raw));
  if (input.autoSkill != null) {
    const type = await first(c.env.DB, "SELECT 1 AS ok FROM duty_types WHERE id = ? AND event_id IS NULL AND skill_grant = 'admin'", input.autoSkill);
    if (!type) throw badRequest(t`No admin approves this duty.`);
  }
  try {
    const row = await first<{ id: number }>(
      c.env.DB,
      `INSERT INTO teams (name, kind, auto_skill, age_class_code, level, parents_enabled, helper_plan, max_squad)
       VALUES (?, 'group', ?, '', 1, 0, 0, 40) RETURNING id`,
      input.name,
      input.autoSkill,
    );
    if (input.autoSkill != null) await syncAutoGroups(c.env.DB);
    return c.json({ id: row!.id }, 201);
  } catch (err) {
    if (err instanceof Error && /UNIQUE/.test(err.message)) throw conflict(t`A team or group with this name already exists.`);
    throw err;
  }
});

interface TeamRow {
  id: number;
  name: string;
  gender: "f" | "m" | "x";
  home_template_id: number | null;
  away_template_id: number | null;
  kind: "team" | "group";
  auto_skill: number | null;
  age_class_code: string;
  level: number;
  parents_enabled: number;
  decline_hours_training: number;
  decline_hours_game: number;
  max_squad: number;
  auto_squad: number;
  helper_plan: number;
  show_responses: number;
  game_all_players: number;
  training_group: number;
  child_account: number | null;
  child_respond: number | null;
  child_chat: "none" | "read" | "write" | null;
  child_help: number | null;
}

/** The team's own restriction (children in the app): only the fields the team sets, the rest follows the age class. */
function teamChildLimits(team: TeamRow): Partial<ChildLimits> {
  return {
    ...(team.child_account === 0 ? { account: false } : {}),
    ...(team.child_respond === 0 ? { respond: false } : {}),
    ...(team.child_chat && team.child_chat !== "write" ? { chat: team.child_chat } : {}),
    ...(team.child_help === 0 ? { help: false } : {}),
  };
}

/** Limits of the team's age class in the current season; null for adult classes and groups (never limited). */
async function ageClassChildLimits(db: D1Database, team: TeamRow): Promise<ChildLimits | null> {
  if (team.kind !== "team") return null;
  const ac = await first<LimitRow & { is_youth: number }>(
    db,
    `SELECT ac.is_youth, ac.child_account, ac.child_respond, ac.child_chat, ac.child_help FROM age_classes ac
       JOIN seasons s ON s.id = ac.season_id AND s.is_current = 1 WHERE ac.code = ?`,
    team.age_class_code,
  );
  if (!ac) return FULL_LIMITS;
  return ac.is_youth === 1 ? toLimits(ac) : null;
}

teamRoutes.get("/teams/:id", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  const db = c.env.DB;
  const team = await first<TeamRow>(db, "SELECT * FROM teams WHERE id = ?", teamId);
  if (!team) throw notFound(t`This team does not exist.`);

  const [members, guardians, core, invites, ac, unexcusedRows] = await Promise.all([
    all<{
      person_id: number;
      role: "player" | "coach" | "helper" | "staff";
      helper_trainings: number;
      first_name: string;
      last_name: string | null;
      birth_year: number | null;
      is_active: number;
      has_account: number;
      has_push: number;
      home_team: string | null;
      main_id: number | null;
      main_name: string | null;
      plays_in: number;
    }>(
      db,
      `SELECT tm.person_id, tm.role, tm.helper_trainings, mt.id AS main_id, mt.name AS main_name, p.first_name, p.last_name, p.birth_year, p.is_active,
              EXISTS (SELECT 1 FROM accounts a WHERE a.person_id = p.id AND a.disabled_at IS NULL) AND NOT ${waitingSql("p.id")} AS has_account,
              EXISTS (SELECT 1 FROM accounts a JOIN push_subscriptions ps ON ps.account_id = a.id WHERE a.person_id = p.id AND a.disabled_at IS NULL) AS has_push,
              (SELECT count(*) FROM team_memberships m3 JOIN teams t3 ON t3.id = m3.team_id AND t3.kind = 'team'
                WHERE m3.person_id = p.id AND m3.role = 'player') AS plays_in,
              (SELECT group_concat(name, ' · ') FROM (SELECT t2.name FROM team_memberships m2 JOIN teams t2 ON t2.id = m2.team_id
                WHERE m2.person_id = p.id AND m2.role = 'player' AND m2.team_id <> tm.team_id AND t2.kind = 'team' ORDER BY t2.name)) AS home_team
         FROM team_memberships tm JOIN persons p ON p.id = tm.person_id
         LEFT JOIN team_memberships mm ON mm.person_id = p.id AND mm.is_main = 1 LEFT JOIN teams mt ON mt.id = mm.team_id
        WHERE tm.team_id = ? AND p.is_former = 0
        ORDER BY p.first_name, p.last_name, p.id`,
      teamId,
    ),
    all<{ child_id: number; guardian_id: number; first_name: string; last_name: string | null; has_account: number; has_push: number }>(
      db,
      `SELECT g.child_id, g.guardian_id, p.first_name, p.last_name,
              EXISTS (SELECT 1 FROM accounts a WHERE a.person_id = p.id AND a.disabled_at IS NULL) AS has_account,
              EXISTS (SELECT 1 FROM accounts a JOIN push_subscriptions ps ON ps.account_id = a.id WHERE a.person_id = p.id AND a.disabled_at IS NULL) AS has_push
         FROM guardianships g JOIN persons p ON p.id = g.guardian_id
        WHERE g.child_id IN (SELECT person_id FROM team_memberships WHERE team_id = ? AND role IN ('player', 'helper'))
          AND p.is_former = 0 AND ? = 1
        ORDER BY p.first_name`,
      teamId,
      team.parents_enabled,
    ),
    all<{ person_id: number }>(db, "SELECT person_id FROM core_squad WHERE team_id = ?", teamId),
    all<{ id: number; kind: "player" | "parent"; nonce: string; expires_at: string; created_at: string }>(
      db,
      `SELECT id, kind, nonce, expires_at, created_at FROM invites
        WHERE team_id = ? AND kind IN ('player', 'parent') AND person_id IS NULL AND revoked_at IS NULL AND expires_at > ?`,
      teamId,
      utcIso(),
    ),
    first<{ name: string; birth_year_min: number | null; birth_year_max: number | null }>(
      db,
      `SELECT ac.name, ac.birth_year_min, ac.birth_year_max FROM age_classes ac
         JOIN seasons s ON s.id = ac.season_id AND s.is_current = 1 WHERE ac.code = ?`,
      team.age_class_code,
    ),
    // Unexcused absences at this team's events; events exist only from the current season
    all<{ person_id: number; n: number }>(
      db,
      `SELECT am.person_id, count(*) AS n FROM attendance_marks am
         JOIN event_teams et ON et.event_id = am.event_id AND et.team_id = ?
        WHERE am.status = 'unexcused'
        GROUP BY am.person_id`,
      teamId,
    ),
  ]);

  const origin = relyingParty(c.env, c.req.raw).origin;
  const people = [
    ...members.filter((m) => m.role !== "coach").map((m) => ({ id: m.person_id, firstName: m.first_name })),
    ...guardians.map((g) => ({ id: g.guardian_id, firstName: g.first_name })),
  ];
  const [limits, classLimits, linkHints, manageHints, counts, joinRequests, linksOn] = await Promise.all([
    teamLimits(db, teamId),
    ageClassChildLimits(db, team),
    accessNotManaged(db, actor, people),
    personNotManaged(db, actor, members.filter((m) => m.role === "player").map((m) => ({ id: m.person_id, firstName: m.first_name }))),
    groupLinkCounts(db, teamId),
    teamJoinRequests(db, teamId),
    groupLinksOn(db),
  ]);
  /** Where other coaches or an admin look after the access: the hint instead of the link (auth/access-links.ts) */
  const adminCreatesLink = (personId: number) => linkHints.get(personId) ?? null;
  const inviteView = async (kind: "player" | "parent") => {
    if (kind === "parent" && team.parents_enabled !== 1) return null;
    if (kind === "player" && !limits.account) return null;
    const inv = invites.filter((i) => i.kind === kind).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    if (!inv) return null;
    return { id: inv.id, url: inviteUrl(origin, await tokenForNonce(c.env, inv.nonce)), expiresAt: inv.expires_at };
  };

  const coreIds = new Set(core.map((r) => r.person_id));
  const unexcused = new Map(unexcusedRows.map((r) => [r.person_id, r.n]));
  const players = members.filter((m) => m.role === "player");
  const playerIds = new Set(players.map((p) => p.person_id));
  const nameCount = new Map<string, { label: string; n: number }>();
  for (const p of players) {
    const label = `${p.first_name} ${p.last_name ?? ""}`.trim();
    const entry = nameCount.get(label.toLowerCase()) ?? { label, n: 0 };
    entry.n++;
    nameCount.set(label.toLowerCase(), entry);
  }

  return c.json({
    id: team.id,
    name: team.name,
    kind: team.kind,
    autoSkill: team.kind === "group" && team.auto_skill != null ? { id: team.auto_skill, name: (await first<{ name: string }>(c.env.DB, "SELECT name FROM duty_types WHERE id = ?", team.auto_skill))?.name ?? "" } : null,
    ageClassCode: team.age_class_code,
    ageClassName: ac?.name ?? team.age_class_code,
    level: team.level,
    parentsEnabled: team.parents_enabled === 1,
    declineHoursTraining: team.decline_hours_training,
    declineHoursGame: team.decline_hours_game,
    maxSquad: team.max_squad,
    autoSquad: team.auto_squad === 1,
    helperPlan: team.helper_plan === 1,
    showResponses: team.show_responses === 1,
    gameAllPlayers: team.game_all_players === 1,
    trainingGroup: team.training_group === 1,
    homeTemplateId: team.home_template_id,
    awayTemplateId: team.away_template_id,
    coaches: members
      .filter((m) => m.role === "coach")
      .map((m) => ({ person: { id: m.person_id, firstName: m.first_name, lastName: m.last_name }, hasAccount: m.has_account === 1 })),
    staff: members
      .filter((m) => m.role === "staff")
      .map((m) => ({
        person: { id: m.person_id, firstName: m.first_name, lastName: m.last_name },
        hasAccount: m.has_account === 1,
        hasPush: m.has_push === 1,
        adminCreatesLink: adminCreatesLink(m.person_id),
      })),
    players: players.map((m) => ({
      person: { id: m.person_id, firstName: m.first_name, lastName: m.last_name },
      birthYear: m.birth_year,
      isActive: m.is_active === 1,
      hasAccount: m.has_account === 1,
      hasPush: m.has_push === 1,
      adminCreatesLink: adminCreatesLink(m.person_id),
      /** Plays in other teams too: which one is the main team (null: an admin has not decided yet) */
      severalTeams: m.plays_in > 1 ? { main: m.main_id != null ? { id: m.main_id, name: m.main_name! } : null } : null,
      /** Parent links and leaving the club are looked after elsewhere: the hint instead of the buttons */
      managedElsewhere: manageHints.get(m.person_id) ?? null,
      isCore: coreIds.has(m.person_id),
      unexcused: unexcused.get(m.person_id) ?? 0,
      ageWarning: ageWarning(m.birth_year, ac),
      guardians: guardians
        .filter((g) => g.child_id === m.person_id)
        .map((g) => ({
          id: g.guardian_id,
          firstName: g.first_name,
          lastName: g.last_name,
          hasAccount: g.has_account === 1,
          hasPush: g.has_push === 1,
          adminCreatesLink: adminCreatesLink(g.guardian_id),
        })),
    })),
    helpers: members
      .filter((m) => m.role === "helper")
      .map((m) => ({
        person: { id: m.person_id, firstName: m.first_name, lastName: m.last_name },
        homeTeam: m.main_name ?? m.home_team,
        trainings: m.helper_trainings === 1,
        isActive: m.is_active === 1,
        isCore: coreIds.has(m.person_id),
        unexcused: unexcused.get(m.person_id) ?? 0,
      })),
    invites: { player: await inviteView("player"), parent: await inviteView("parent") },
    // Group links (shared/invites.ts): switched on for the club, how far the team is, and who waits for approval
    groupLinks: {
      on: linksOn,
      ...counts,
      setUp: { player: teamSetUp("player", counts.player, counts.players), parent: teamSetUp("parent", counts.parent, counts.players) },
    },
    joinRequests,
    // Children in the app: effective limits, the age class's and the team's own restriction (null: never limited)
    childLimits: limits,
    ageClassChildLimits: classLimits,
    teamChildLimits: teamChildLimits(team),
    duplicateNames: [...nameCount.values()].filter((e) => e.n > 1).map((e) => e.label),
    missingLastNames: players.filter((p) => !p.last_name).length,
    missingBirthYears: players.filter((p) => p.birth_year == null).length,
  });
});

const updateTeamSchema = z.object({
  name: lineText().min(1).max(30).optional(),
  ageClassCode: z.string().trim().min(1).max(10).optional(),
  gender: z.enum(["f", "m", "x"]).optional(),
  level: z.number().int().min(1).max(9).optional(),
  declineHoursTraining: z.number().int().min(0).max(168).optional(),
  declineHoursGame: z.number().int().min(0).max(168).optional(),
  maxSquad: z.number().int().min(1).max(40).optional(),
  autoSquad: z.boolean().optional(),
  parentsEnabled: z.boolean().optional(),
  /** Helper plan for this team (coaches and admins). */
  helperPlan: z.boolean().optional(),
  /** Responses (without reasons) visible to players and parents (coaches and admins). */
  showResponses: z.boolean().optional(),
  /** Whole team at games, the nomination only decides who plays (coaches and admins). */
  gameAllPlayers: z.boolean().optional(),
  /** Training group: its special events count as trainings in the event overview (groups only, admins). */
  trainingGroup: z.boolean().optional(),
  /** Helper duty template for home or away games, null = default (coaches and admins). */
  homeTemplateId: z.number().int().positive().nullable().optional(),
  awayTemplateId: z.number().int().positive().nullable().optional(),
  /**
   * Children in the app: the team restricts what players may do beyond the age class (coaches and admins).
   * A field set to null (or the whole object) follows the age class again.
   */
  childLimits: z
    .object({
      account: z.boolean().nullable().optional(),
      respond: z.boolean().nullable().optional(),
      chat: z.enum(["none", "read", "write"]).nullable().optional(),
      help: z.boolean().nullable().optional(),
    })
    .nullable()
    .optional(),
});

teamRoutes.patch("/teams/:id", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  const input = parse(updateTeamSchema, await readJson(c.req.raw));
  if ((input.name || input.ageClassCode || input.gender || input.level || input.parentsEnabled !== undefined || input.trainingGroup !== undefined) && !actor.isAdmin) {
    requireAdmin(actor);
  }
  const team = await first<TeamRow>(c.env.DB, "SELECT * FROM teams WHERE id = ?", teamId);
  if (!team) throw notFound();
  if (team.kind === "group" && (input.ageClassCode || input.level || input.helperPlan || input.autoSquad || input.gameAllPlayers || input.homeTemplateId || input.awayTemplateId)) {
    throw badRequest(t`Groups only have chat and special events.`, "group_not_supported");
  }
  if (input.trainingGroup && team.kind !== "group") throw badRequest(t`Only groups can be training groups.`, "group_only");
  // Groups may include parents (a youth group across teams); a group of approved people (e.g. youth referees) stays without
  if (team.kind === "group" && team.auto_skill != null && input.parentsEnabled) {
    throw badRequest(t`The members of this group are determined automatically.`, "auto_members");
  }
  if (input.ageClassCode && input.ageClassCode !== team.age_class_code) {
    // The children's limits hang on the class: a code that does not exist would lift them
    const known = await first(c.env.DB, "SELECT 1 AS ok FROM age_classes WHERE code = ? AND season_id = (SELECT id FROM seasons WHERE is_current = 1)", input.ageClassCode);
    if (!known) throw badRequest(t`This age group does not exist.`, "unknown_age_class");
  }
  const limitsBefore = await teamLimits(c.env.DB, teamId);
  let child: { account: number | null; respond: number | null; chat: string | null; help: number | null } | null = null;
  if (input.childLimits !== undefined) {
    const classLimits = await ageClassChildLimits(c.env.DB, team);
    if (!classLimits) throw badRequest(t`Adult teams and groups have no limits for children.`, "not_youth");
    // null: the whole team restriction goes, the age class applies again
    const wanted = input.childLimits ?? { account: null, respond: null, chat: null, help: null };
    const current = teamChildLimits(team);
    // A field left out keeps the team's value; true or "write" means no restriction of its own
    const next = {
      account: wanted.account === undefined ? current.account : (wanted.account ?? undefined),
      respond: wanted.respond === undefined ? current.respond : (wanted.respond ?? undefined),
      chat: wanted.chat === undefined ? current.chat : (wanted.chat ?? undefined),
      help: wanted.help === undefined ? current.help : (wanted.help ?? undefined),
    };
    const set = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)) as Partial<ChildLimits>;
    if (input.childLimits && loosens(set, classLimits)) throw badRequest(t`The age class already allows less. A team can only restrict further.`, "loosens");
    const restricts = next.account === false || next.respond === false || next.help === false || (next.chat !== undefined && next.chat !== "write");
    if (restricts && team.parents_enabled !== 1) throw badRequest(t`Parents are not involved in this team, so nobody could respond for the children.`, "no_parents");
    child = {
      account: next.account === false ? 0 : null,
      respond: next.respond === false ? 0 : null,
      chat: next.chat && next.chat !== "write" ? next.chat : null,
      help: next.help === false ? 0 : null,
    };
  }
  for (const tid of [input.homeTemplateId, input.awayTemplateId]) {
    if (tid != null && !(await first(c.env.DB, "SELECT 1 AS ok FROM duty_templates WHERE id = ?", tid))) throw badRequest(t`This template does not exist.`);
  }
  try {
    await run(
      c.env.DB,
      `UPDATE teams SET name = ?, age_class_code = ?, gender = ?, level = ?, decline_hours_training = ?, decline_hours_game = ?, max_squad = ?,
         auto_squad = ?, parents_enabled = ?, helper_plan = ?, show_responses = ?, game_all_players = ?, training_group = ?,
         home_template_id = ?, away_template_id = ? WHERE id = ?`,
      input.name ?? team.name,
      input.ageClassCode ?? team.age_class_code,
      input.gender ?? team.gender,
      input.level ?? team.level,
      input.declineHoursTraining ?? team.decline_hours_training,
      input.declineHoursGame ?? team.decline_hours_game,
      input.maxSquad ?? team.max_squad,
      input.autoSquad === undefined ? team.auto_squad : input.autoSquad ? 1 : 0,
      input.parentsEnabled === undefined ? team.parents_enabled : input.parentsEnabled ? 1 : 0,
      input.helperPlan === undefined ? team.helper_plan : input.helperPlan ? 1 : 0,
      input.showResponses === undefined ? team.show_responses : input.showResponses ? 1 : 0,
      input.gameAllPlayers === undefined ? team.game_all_players : input.gameAllPlayers ? 1 : 0,
      input.trainingGroup === undefined ? team.training_group : input.trainingGroup ? 1 : 0,
      input.homeTemplateId === undefined ? team.home_template_id : input.homeTemplateId,
      input.awayTemplateId === undefined ? team.away_template_id : input.awayTemplateId,
      teamId,
    );
  } catch (err) {
    if (err instanceof Error && /UNIQUE/.test(err.message)) throw conflict(t`A team with this name already exists.`);
    throw err;
  }
  if (child) {
    await run(
      c.env.DB,
      "UPDATE teams SET child_account = ?, child_respond = ?, child_chat = ?, child_help = ? WHERE id = ?",
      child.account,
      child.respond,
      child.chat,
      child.help,
      teamId,
    );
  }
  // The team's own limits or another age class: what children may do changed
  if (child || input.ageClassCode) {
    const before = limitsBefore;
    const after = await teamLimits(c.env.DB, teamId);
    // Without own access: player links of the team stop working
    if (before.account && !after.account) {
      await run(c.env.DB, "UPDATE invites SET revoked_at = ? WHERE kind = 'player' AND team_id = ? AND revoked_at IS NULL", utcIso(), teamId);
    }
    if (before.chat !== after.chat) {
      const players = await all<{ person_id: number }>(c.env.DB, "SELECT person_id FROM team_memberships WHERE team_id = ? AND role IN ('player', 'helper')", teamId);
      c.executionCtx.waitUntil(closeChildConnections(c.env, teamId, players.map((p) => p.person_id)));
    }
  }
  if (input.parentsEnabled === false && team.parents_enabled === 1) {
    // From now on without parents: parent links invalid, disconnect open parent connections in the chat
    await run(c.env.DB, "UPDATE invites SET revoked_at = ? WHERE kind = 'parent' AND team_id = ? AND revoked_at IS NULL", utcIso(), teamId);
    c.executionCtx.waitUntil(closeParentConnections(c.env, teamId));
  }
  if (input.autoSquad) await syncAutoSquads(c.env.DB, [teamId]);
  // New template: upcoming games without entries get their duties anew
  if (
    (input.homeTemplateId !== undefined && input.homeTemplateId !== team.home_template_id) ||
    (input.awayTemplateId !== undefined && input.awayTemplateId !== team.away_template_id)
  ) {
    await resetTeamDuties(c.env.DB, teamId, nowLocal());
  }
  return c.json({ ok: true });
});

teamRoutes.delete("/teams/:id", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const teamId = intParam(c, "id");
  // Groups can be deleted with their assignments; the persons remain
  const { kind } = await teamKind(c.env.DB, teamId);
  const members = await first<{ n: number }>(c.env.DB, "SELECT count(*) AS n FROM team_memberships WHERE team_id = ?", teamId);
  if (kind === "team" && (members?.n ?? 0) > 0) throw conflict(t`The team still has members. Please remove all of them first.`);
  if (!(await endChat(c.env, teamId))) throw new ApiError(503, "chat_unavailable", t`The chat could not be deleted right now. Please try again in a moment.`);
  await c.env.DB.batch([
    auditStmt(c.env.DB, actor, "team_deleted", { teamId, detail: { group: kind === "group" } }),
    stmt(
      c.env.DB,
      `DELETE FROM events WHERE id IN (SELECT event_id FROM event_teams WHERE team_id = ?)
         AND NOT EXISTS (SELECT 1 FROM event_teams o WHERE o.event_id = events.id AND o.team_id <> ?)`,
      teamId,
      teamId,
    ),
    stmt(c.env.DB, "DELETE FROM teams WHERE id = ?", teamId),
  ]);
  // Again: whoever was connected could write until the team was gone
  await endChat(c.env, teamId);
  return c.json({ ok: true });
});

// Squad -----------------------------------------------------------------------

const newPlayerSchema = z.object({
  firstName: nameField,
  lastName: nameField.nullable().optional(),
  birthYear: birthYearField.optional(),
});

teamRoutes.post("/teams/:id/players", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  await requireTeam(c.env.DB, teamId);
  const input = parse(newPlayerSchema, await readJson(c.req.raw));
  const person = await first<{ id: number }>(
    c.env.DB,
    "INSERT INTO persons (first_name, last_name, birth_year) VALUES (?, ?, ?) RETURNING id",
    input.firstName,
    input.lastName ?? null,
    input.birthYear ?? null,
  );
  await run(c.env.DB, "INSERT INTO team_memberships (person_id, team_id, role) VALUES (?, ?, 'player')", person!.id, teamId);
  await clubMemberStmt(c.env.DB, [person!.id], teamId).run();
  await audit(c.env.DB, actor, "member_added", { personId: person!.id, teamId, detail: { role: "player", created: true } });
  return c.json({ id: person!.id }, 201);
});

const staffSchema = z.object({ firstName: nameField, lastName: nameField.nullable().optional() });

/**
 * Coaches add team staff (physio, manager): a new person who sees everything of the team and gets
 * its changes, but does not take part. Access via a personal link from the squad overview.
 */
teamRoutes.post("/teams/:id/staff", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  await requireTeam(c.env.DB, teamId);
  const input = parse(staffSchema, await readJson(c.req.raw));
  const person = await first<{ id: number }>(
    c.env.DB,
    "INSERT INTO persons (first_name, last_name) VALUES (?, ?) RETURNING id",
    input.firstName,
    input.lastName ?? null,
  );
  await run(c.env.DB, "INSERT INTO team_memberships (person_id, team_id, role) VALUES (?, ?, 'staff')", person!.id, teamId);
  await audit(c.env.DB, actor, "member_added", { personId: person!.id, teamId, detail: { role: "staff", created: true } });
  return c.json({ id: person!.id }, 201);
});

const importSchema = z.object({
  players: z.array(newPlayerSchema).min(1).max(80),
  /** false: only the preview, nothing is created */
  commit: z.boolean().default(false),
});

/**
 * Player list of a coach (from a spreadsheet): new players are created. Names already in the team
 * are skipped; players of a team the coach may take players from are pointed out (taken in via
 * "existing player", so their history stays), nothing else is revealed about other persons.
 */
teamRoutes.post("/teams/:id/players/import", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  await requireTeam(c.env.DB, teamId);
  const { players, commit } = parse(importSchema, await readJson(c.req.raw));
  const key = (first: string, last: string | null | undefined) => `${first.trim().toLowerCase()}|${(last ?? "").trim().toLowerCase()}`;
  const own = new Set(
    (
      await all<{ first_name: string; last_name: string | null }>(
        c.env.DB,
        `SELECT p.first_name, p.last_name FROM team_memberships tm JOIN persons p ON p.id = tm.person_id
          WHERE tm.team_id = ? AND tm.role = 'player' AND p.is_former = 0`,
        teamId,
      )
    ).map((r) => key(r.first_name, r.last_name)),
  );
  const elsewhere = new Map<string, string>();
  for (const r of await teamCandidates(c.env.DB, teamId, "player")) {
    const k = key(r.first_name, r.last_name);
    elsewhere.set(k, elsewhere.has(k) ? `${elsewhere.get(k)}, ${r.team_name}` : r.team_name);
  }
  const seen = new Set<string>();
  const rows = players.map((p) => {
    const k = key(p.firstName, p.lastName);
    const status = own.has(k) || seen.has(k) ? ("in_team" as const) : elsewhere.has(k) ? ("other_team" as const) : ("new" as const);
    seen.add(k);
    return { firstName: p.firstName, lastName: p.lastName ?? null, birthYear: p.birthYear ?? null, status, teams: elsewhere.get(k) ?? null };
  });
  let created = 0;
  if (commit) {
    for (const r of rows.filter((x) => x.status === "new")) {
      const person = await first<{ id: number }>(
        c.env.DB,
        "INSERT INTO persons (first_name, last_name, birth_year) VALUES (?, ?, ?) RETURNING id",
        r.firstName,
        r.lastName,
        r.birthYear,
      );
      await c.env.DB.batch([
        stmt(c.env.DB, "INSERT INTO team_memberships (person_id, team_id, role) VALUES (?, ?, 'player')", person!.id, teamId),
        clubMemberStmt(c.env.DB, [person!.id], teamId),
      ]);
      created++;
    }
    if (created) {
      await syncAutoSquads(c.env.DB, [teamId]);
      await audit(c.env.DB, actor, "member_added", { teamId, detail: { role: "player", imported: created } });
    }
  }
  return c.json({ rows, created });
});

const memberSchema = z.object({ personId: z.number().int().positive(), role: z.enum(["player", "coach", "staff"]) });

/** Admins assign existing persons as players, coaches or staff. */
teamRoutes.post("/teams/:id/members", async (c) => {
  const actor = requireActor(c);
  requireAdmin(actor);
  const teamId = intParam(c, "id");
  const input = parse(memberSchema, await readJson(c.req.raw));
  if (input.role === "staff") await requireTeam(c.env.DB, teamId);
  // Automatic groups: members follow the role, admins assign the leads by hand
  if (input.role !== "coach" && (await teamKind(c.env.DB, teamId)).autoSkill != null) throw badRequest(t`The members of this group are determined automatically.`, "auto_members");
  const person = await first(c.env.DB, "SELECT 1 AS ok FROM persons WHERE id = ? AND is_former = 0", input.personId);
  if (!person) throw notFound(t`This person does not exist.`);
  const added = await run(
    c.env.DB,
    "INSERT OR IGNORE INTO team_memberships (person_id, team_id, role) VALUES (?, ?, ?)",
    input.personId,
    teamId,
    input.role,
  );
  if (added.meta.changes) await audit(c.env.DB, actor, "member_added", { personId: input.personId, teamId, detail: { role: input.role } });
  await clubMemberStmt(c.env.DB, [input.personId], teamId).run();
  // An open chat of this team (e.g. as a parent) reconnects with the new role
  c.executionCtx.waitUntil(revalidateChatAccess(c.env, { personIds: [input.personId], teamIds: [teamId] }));
  return c.json({ ok: true }, 201);
});

/**
 * No longer in the team: also out of its published squads ahead, which the automatic squad does not touch when a coach
 * set them by hand. Not where the person plays in another way: for another team of the game or as an accepted stand-in.
 */
async function leaveSquads(db: D1Database, teamId: number, personId: number): Promise<void> {
  const games = `SELECT e.id, ?1 FROM events e JOIN event_teams own ON own.event_id = e.id AND own.team_id = ?2
      WHERE e.kind = 'game' AND e.starts_at > ?3
        AND NOT EXISTS (SELECT 1 FROM event_teams et JOIN team_memberships tm ON tm.team_id = et.team_id
                         WHERE et.event_id = e.id AND tm.person_id = ?1 AND tm.role IN ('player', 'helper'))
        AND NOT EXISTS (SELECT 1 FROM help_requests h WHERE h.event_id = e.id AND h.person_id = ?1 AND h.status = 'accepted')`;
  const params = [personId, teamId, nowLocal()];
  await db.batch([
    stmt(db, `DELETE FROM responses WHERE (event_id, person_id) IN (${games})`, ...params),
    ...moduleParticipantsDropped(db, { select: games, params }),
    stmt(db, `DELETE FROM nominations WHERE (event_id, person_id) IN (${games})`, ...params),
  ]);
}

teamRoutes.delete("/teams/:id/members/:personId", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  const personId = intParam(c, "personId");
  const { role } = parse(z.object({ role: z.enum(["player", "coach", "helper", "staff"]).default("player") }), { role: c.req.query("role") });
  if (role === "coach") requireAdmin(actor);
  else requireCoach(actor, teamId);
  if (role !== "coach" && (await teamKind(c.env.DB, teamId)).autoSkill != null) throw badRequest(t`The members of this group are determined automatically.`, "auto_members");
  const res = await c.env.DB.batch([
    stmt(c.env.DB, "DELETE FROM team_memberships WHERE team_id = ? AND person_id = ? AND role = ?", teamId, personId, role),
    // Only when the membership existed (the statement before removed it)
    auditStmt(c.env.DB, actor, "member_removed", { personId, teamId, detail: { role } }, { ifChanged: true }),
    stmt(
      c.env.DB,
      `DELETE FROM core_squad WHERE team_id = ? AND person_id = ?
         AND NOT EXISTS (SELECT 1 FROM team_memberships WHERE team_id = ? AND person_id = ? AND role IN ('player', 'helper'))`,
      teamId,
      personId,
      teamId,
      personId,
    ),
  ]);
  if (!res[0]!.meta.changes) throw notFound(t`This assignment does not exist.`);
  if (role === "player" || role === "helper") await leaveSquads(c.env.DB, teamId, personId);
  await syncAutoSquads(c.env.DB, [teamId]);
  // The person and the parents who read along through them lose (or change) access to this chat
  c.executionCtx.waitUntil(revalidateChatAccess(c.env, { personIds: [personId], teamIds: [teamId], withGuardians: true }));
  return c.json({ ok: true });
});

const CORE_MAX = 40;
const coreSchema = z.object({ personIds: z.array(z.number().int().positive()).max(CORE_MAX) });

teamRoutes.put("/teams/:id/core-squad", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  await requireTeam(c.env.DB, teamId);
  const { personIds } = parse(coreSchema, await readJson(c.req.raw));
  const valid = await all<{ person_id: number }>(
    c.env.DB,
    `SELECT person_id FROM team_memberships WHERE team_id = ? AND role IN ('player', 'helper')
       AND person_id IN (SELECT value FROM json_each(?))`,
    teamId,
    list(personIds),
  );
  if (valid.length !== new Set(personIds).size) throw badRequest(t`The core squad may only contain players of this team.`);
  await c.env.DB.batch([
    stmt(c.env.DB, "DELETE FROM core_squad WHERE team_id = ?", teamId),
    ...[...new Set(personIds)].map((id) => stmt(c.env.DB, "INSERT INTO core_squad (team_id, person_id) VALUES (?, ?)", teamId, id)),
  ]);
  await syncAutoSquads(c.env.DB, [teamId]);
  return c.json({ ok: true });
});

/** One person in or out of the core squad (the switches on the team page: two in quick succession must not undo each other). */
teamRoutes.post("/teams/:id/core-squad/:personId", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  const personId = intParam(c, "personId");
  requireCoach(actor, teamId);
  await requireTeam(c.env.DB, teamId);
  const { core } = parse(z.object({ core: z.boolean() }), await readJson(c.req.raw));
  if (core) {
    const member = await first(c.env.DB, "SELECT 1 AS ok FROM team_memberships WHERE team_id = ? AND person_id = ? AND role IN ('player', 'helper')", teamId, personId);
    if (!member) throw badRequest(t`The core squad may only contain players of this team.`);
    const size = await first<{ n: number }>(c.env.DB, "SELECT count(*) AS n FROM core_squad WHERE team_id = ? AND person_id <> ?", teamId, personId);
    if ((size?.n ?? 0) >= CORE_MAX) throw badRequest(t`At most ${CORE_MAX} players in the core squad.`);
    await run(c.env.DB, "INSERT OR IGNORE INTO core_squad (team_id, person_id) VALUES (?, ?)", teamId, personId);
  } else await run(c.env.DB, "DELETE FROM core_squad WHERE team_id = ? AND person_id = ?", teamId, personId);
  await syncAutoSquads(c.env.DB, [teamId]);
  return c.json({ ok: true });
});

// Permanent stand-ins -------------------------------------------------------------

teamRoutes.get("/teams/:id/helper-candidates", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  const rows = await helpCandidates(c.env.DB, teamId);
  return c.json({
    candidates: rows.map((r) => ({
      person: { id: r.person_id, firstName: r.first_name, lastName: r.last_name },
      team: { id: r.team_ids[0]!, name: r.team_name },
      teams: r.teams,
      isActive: r.is_active === 1,
    })),
  });
});

// Additionally take in players from another team (e.g. wC2 → also wC1) ---------------

teamRoutes.get("/teams/:id/player-candidates", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  const rows = await teamCandidates(c.env.DB, teamId, "player");
  return c.json({
    candidates: rows.map((r) => ({
      person: { id: r.person_id, firstName: r.first_name, lastName: r.last_name },
      teams: r.teams,
      isActive: r.is_active === 1,
    })),
  });
});

teamRoutes.post("/teams/:id/players/existing", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  await requireTeam(c.env.DB, teamId);
  const { personId } = parse(z.object({ personId: z.number().int().positive() }), await readJson(c.req.raw));
  const candidate = (await teamCandidates(c.env.DB, teamId, "player")).find((r) => r.person_id === personId);
  if (!candidate) throw badRequest(t`Players of other teams of the same or the next younger age class can be taken in.`);
  const team = await first<{ name: string }>(c.env.DB, "SELECT name FROM teams WHERE id = ?", teamId);
  await c.env.DB.batch([
    // A permanent stand-in of this team becomes a player
    stmt(c.env.DB, "DELETE FROM team_memberships WHERE team_id = ? AND person_id = ? AND role = 'helper'", teamId, personId),
    stmt(c.env.DB, "INSERT OR IGNORE INTO team_memberships (person_id, team_id, role) VALUES (?, ?, 'player')", personId, teamId),
    clubMemberStmt(c.env.DB, [personId], teamId),
    auditStmt(c.env.DB, actor, "member_added", { personId, teamId, detail: { role: "player" } }),
  ]);
  await syncAutoSquads(c.env.DB, [teamId]);
  c.executionCtx.waitUntil(revalidateChatAccess(c.env, { personIds: [personId], teamIds: [teamId], withGuardians: true }));
  const playerName = candidate.first_name;
  const teamName = team?.name;
  const by = actor.firstName;
  c.executionCtx.waitUntil(
    notifyCoaches(
      c.env,
      candidate.team_ids,
      () => ({
        title: t`Squad`,
        body: teamName
          ? t`${playerName} now also plays in the ${teamName} (added by ${by}).`
          : t`${playerName} now also plays in the other team (added by ${by}).`,
        url: `/team/${teamId}`,
      }),
      { exclude: [actor.accountId] },
    ),
  );
  return c.json({ ok: true }, 201);
});

const helperSchema = z.object({ personId: z.number().int().positive(), trainings: z.boolean().default(false) });

teamRoutes.post("/teams/:id/helpers", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  await requireTeam(c.env.DB, teamId);
  const input = parse(helperSchema, await readJson(c.req.raw));
  const ok = (await helpCandidates(c.env.DB, teamId)).some((r) => r.person_id === input.personId);
  if (!ok) throw badRequest(t`Stand-ins come from a lower-ranked team of the same age class or the next younger youth team.`);
  await run(
    c.env.DB,
    `INSERT INTO team_memberships (person_id, team_id, role, helper_trainings) VALUES (?, ?, 'helper', ?)
     ON CONFLICT(person_id, team_id, role) DO UPDATE SET helper_trainings = excluded.helper_trainings`,
    input.personId,
    teamId,
    input.trainings ? 1 : 0,
  );
  await audit(c.env.DB, actor, "member_added", { personId: input.personId, teamId, detail: { role: "helper" } });
  c.executionCtx.waitUntil(revalidateChatAccess(c.env, { personIds: [input.personId], teamIds: [teamId], withGuardians: true }));
  return c.json({ ok: true }, 201);
});

teamRoutes.patch("/teams/:id/helpers/:personId", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  const { trainings } = parse(z.object({ trainings: z.boolean() }), await readJson(c.req.raw));
  const res = await run(
    c.env.DB,
    "UPDATE team_memberships SET helper_trainings = ? WHERE team_id = ? AND person_id = ? AND role = 'helper'",
    trainings ? 1 : 0,
    teamId,
    intParam(c, "personId"),
  );
  if (!res.meta.changes) throw notFound();
  return c.json({ ok: true });
});

// Invitation links ----------------------------------------------------------------

teamRoutes.post("/teams/:id/invites", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  await requireTeam(c.env.DB, teamId);
  const { kind, personId } = parse(
    z.object({ kind: z.enum(["player", "parent"]), personId: z.number().int().positive().optional() }),
    await readJson(c.req.raw),
  );
  if (kind === "parent") {
    const team = await first<{ parents_enabled: number }>(c.env.DB, "SELECT parents_enabled FROM teams WHERE id = ?", teamId);
    if (team?.parents_enabled !== 1) throw conflict(t`Parents are not involved in this team. An admin can change that.`);
  }
  if (personId != null) {
    // A parent link for one child: only for a player of this team, whose parents may still link (rule 20)
    if (kind !== "parent") throw badRequest(t`Only a parent link can be made for one player.`);
    const player = await first<{ first_name: string }>(
      c.env.DB,
      `SELECT p.first_name FROM team_memberships tm JOIN persons p ON p.id = tm.person_id
        WHERE tm.team_id = ? AND tm.person_id = ? AND tm.role = 'player' AND p.is_former = 0`,
      teamId,
      personId,
    );
    if (!player) throw notFound(t`This person does not belong to this team.`);
    await assertManagesPerson(c.env.DB, actor, { id: personId, firstName: player.first_name });
    await assertGuardianCapacity(c.env.DB, [personId], null);
  }
  if (kind === "player" && !(await teamLimits(c.env.DB, teamId)).account) throw conflict(NO_CHILD_ACCOUNT(), "no_child_account");
  // Group links switched off by an admin: personal links and the parent link for one child stay
  if (personId == null && !(await groupLinksOn(c.env.DB))) {
    throw conflict(t`Group invitation links are switched off for this club. Please use personal links or the parent link for one child.`, "group_links_off");
  }
  const invite = await createInvite(c.env, { kind, teamId, personId, createdBy: actor.personId });
  return c.json(
    { id: invite.id, url: inviteUrl(relyingParty(c.env, c.req.raw).origin, invite.token), expiresAt: invite.expiresAt },
    201,
  );
});

/** Is the waiting join a parent's (true) or a player's (false)? 404 when it has been decided already. */
async function requestKind(db: D1Database, teamId: number, personId: number): Promise<boolean> {
  const row = await first<{ n: number; parent: number | null }>(
    db,
    "SELECT count(*) AS n, max(child_id IS NOT NULL) AS parent FROM join_requests WHERE team_id = ? AND person_id = ?",
    teamId,
    personId,
  );
  if (!row?.n) throw new ApiError(404, "request_gone", t`This request has already been decided.`);
  return row.parent === 1;
}

/** A coach of the team (or an admin) approves a join through the team's group link that waits (worker/domain/join-requests.ts). */
teamRoutes.post("/teams/:id/join-requests/:personId/approve", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  const personId = intParam(c, "personId");
  const parent = await requestKind(c.env.DB, teamId, personId);
  await approveJoin(c.env, teamId, personId);
  await audit(c.env.DB, actor, "join_approved", { personId, teamId, detail: parent ? { parent: true } : {} });
  return c.json({ ok: true });
});

/** Declines it: the parent is not linked, an access that came with the join is removed. */
teamRoutes.post("/teams/:id/join-requests/:personId/decline", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  const personId = intParam(c, "personId");
  const parent = await requestKind(c.env.DB, teamId, personId);
  // Written first: a new parent's person is gone after declining
  await audit(c.env.DB, actor, "join_declined", { personId, teamId, detail: parent ? { parent: true } : {} });
  await declineJoin(c.env.DB, teamId, personId);
  return c.json({ ok: true });
});

teamRoutes.delete("/invites/:id", async (c) => {
  const actor = requireActor(c);
  const invite = await first<{ id: number; team_id: number | null; person_id: number | null }>(
    c.env.DB,
    "SELECT id, team_id, person_id FROM invites WHERE id = ?",
    intParam(c, "id"),
  );
  if (!invite) throw notFound();
  if (invite.team_id != null) requireCoach(actor, invite.team_id);
  else requireAdmin(actor);
  await run(c.env.DB, "UPDATE invites SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", utcIso(), invite.id);
  return c.json({ ok: true });
});

export { nameField, birthYearField };

/** Team → events: this team's upcoming special events and games created by hand. */
teamRoutes.get("/teams/:id/extra-events", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  return c.json({ events: await listExtraEvents(c.env.DB, actor, { teamId }) });
});

/** Team → player: where the person takes part in the next two weeks in other teams and groups (without reasons). */
teamRoutes.get("/teams/:id/players/:personId/elsewhere", async (c) => {
  const actor = requireActor(c);
  const teamId = intParam(c, "id");
  requireCoach(actor, teamId);
  const personId = intParam(c, "personId");
  if (!(await first(c.env.DB, "SELECT 1 AS ok FROM team_memberships WHERE person_id = ? AND team_id = ? AND role = 'player'", personId, teamId))) {
    throw notFound(t`This person does not play in this team.`);
  }
  const today = todayLocal();
  return c.json({
    entries: await elsewhereFor(c.env.DB, { personIds: [personId], from: `${today}T00:00`, to: `${addDays(today, 15)}T00:00`, excludeTeamIds: [teamId] }),
  });
});
