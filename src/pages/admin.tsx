import { plural, select, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLocation } from "preact-iso";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ChildLimits, LocationRef, PersonRef, SentMessage } from "../../shared/types";
import { ChildLimitControls, FULL_LIMITS } from "../child-limits";
import { api, errorMessage } from "../api";
import { clubName, useModule, useVenue } from "../club";
import { MessageForm, SentMessages } from "../messages";
import { daysBetween, fullDate, isoToLocalDate, personName, todayLocal } from "../format";
import { AllEvents } from "../all-events";
import { TeamGroupTabs } from "../team-group-tabs";
import { AdminAvatar, PersonAvatar } from "../avatar";
import { Icon } from "../icons";
import { matches, plain, SearchField } from "../search";
import { useMe, useSession } from "../session";
import { invalidate, useQuery } from "../store";
import { Button, confirmDialog, copyText, Empty, ErrorBox, Field, InfoButton, Notice, Segmented, shareLink, Sheet, Spinner, SwitchRow, TextField, toast, TopBar, useDocumentTitle } from "../ui";
import { childParentMessage, QrLink } from "./team";
import { roleLabel } from "./group";
import { loadRegionHolidays } from "../holidays";

export function AdminOnly({ children }: { children: preact.ComponentChildren }) {
  const me = useMe();
  if (!me.isAdmin) {
    return (
      <main class="page">
        <TopBar title={t`Administration`} back="/" />
        <div class="content">
          <Notice kind="warn">
            <Trans>This area is for admins only.</Trans>
          </Notice>
        </div>
      </main>
    );
  }
  return <>{children}</>;
}

const teamNumber = (level: number) => t`Team ${level}`;

/** "12 players · 2 coaches" */
function memberCounts(players: number, coaches: number): string {
  return `${plural(players, { one: "# player", other: "# players" })} · ${plural(coaches, { one: "# coach", other: "# coaches" })}`;
}

// Messages ----------------------------------------------------------------------------

/** One-way messages to the whole club or to teams and groups (worker/routes/messages.ts); no replies. */
export function AdminMessagesPage() {
  useDocumentTitle(t({ message: "Messages", context: "one-way notices" }));
  const teams = useQuery<{ teams: { id: number; name: string; kind: "team" | "group" }[] }>("/teams");
  const sent = useQuery<{ messages: SentMessage[] }>("/admin/messages");
  const [all, setAll] = useState(true);
  const [teamIds, setTeamIds] = useState<number[]>([]);
  const list = teams.data?.teams ?? [];
  const count = teamIds.length;
  return (
    <AdminOnly>
      <main class="page">
        <TopBar title={t({ message: "Messages", context: "one-way notices" })} kicker={t`Administration`} back="/verwaltung" />
        <div class="content">
          <p class="muted">
            <Trans>
              Appears under Profile → Messages with your name, and everyone gets a push. Messages cannot be answered and are deleted after 90 days.
              For conversations, use the team chats.
            </Trans>
          </p>
          <ul class="list">
            <li>
              <SwitchRow label={t`Whole club`} sub={t`Everyone with access to the app`} checked={all} onChange={setAll} />
            </li>
          </ul>
          {!all ? (
            <div class="field" role="group" aria-label={t`Teams and groups`}>
              <span class="field-label">
                <Trans>Teams and groups</Trans>
              </span>
              <span class="field-hint">
                <Trans>Members, and their parents where parents are involved</Trans>
              </span>
              <div class="chips">
                {list.map((team) => (
                  <button
                    type="button"
                    class={`chip ${teamIds.includes(team.id) ? "selected" : ""}`}
                    aria-pressed={teamIds.includes(team.id) ? "true" : "false"}
                    onClick={() => setTeamIds(teamIds.includes(team.id) ? teamIds.filter((x) => x !== team.id) : [...teamIds, team.id])}
                  >
                    {team.name}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <MessageForm
            hint={t`e.g. invitation to the end-of-season party on …`}
            disabled={!all && !count}
            confirm={
              all
                ? t`Everyone in the club gets the message and a push.`
                : plural(count, {
                    one: "The members of the team and their parents get the message and a push.",
                    other: "The members of # teams and their parents get the message and a push.",
                  })
            }
            send={(text) => api.post<{ recipients: number }>("/admin/messages", { teamIds: all ? [] : teamIds, text })}
            onSent={() => void sent.reload()}
          />
          {sent.error ? <ErrorBox error={sent.error} /> : null}
          {sent.data?.messages.length ? (
            <section class="stack-sm" aria-label={t`Sent`}>
              <h2 class="section-title">
                <Trans>Sent</Trans>
              </h2>
              <SentMessages messages={sent.data.messages} showSender />
            </section>
          ) : null}
        </div>
      </main>
    </AdminOnly>
  );
}

// Teams -------------------------------------------------------------------------------

interface AgeClass {
  code: string;
  name: string;
  rank: number;
  isYouth: boolean;
  birthYearMin: number | null;
  birthYearMax: number | null;
  /** How long a game blocks the hall (helper duty blocks, "in progress" card). */
  gameMinutes: number;
  /** Duty types every home game of the class gets, e.g. a youth referee (age_class_duties). */
  requiredDuties: number[];
  /** What players of this youth class may do themselves (children in the app). */
  childLimits: ChildLimits;
}

type TeamGender = "f" | "m" | "x";

interface AdminPerson {
  person: PersonRef;
  birthYear: number | null;
  isActive: boolean;
  isAdmin: boolean;
  adminEmail: string | null;
  hasAccount: boolean;
  /** The access has an e-mail address for sign-in */
  hasEmail: boolean;
  /** Duty types an admin approved the person for (e.g. youth referee) */
  skillGrants: number[];
  isClubMember: boolean;
  /** Last activity of the account (local date), null = never used or no account. */
  lastSeenOn: string | null;
  teams: { id: number; name: string; role: string; isGroup: boolean; parentsEnabled: boolean; isMain: boolean }[];
  children: string | null;
  /** Teams of the children (parents). */
  childTeams: string[];
  childIds: number[];
  parentIds: number[];
}

type RoleFilter = "all" | "player" | "coach" | "parent" | "none";
type ActivityFilter = "" | "stale" | "never";
type SortOrder = "name" | "activity";

/** After this many days without activity an account counts as abandoned in the filter. */
const STALE_DAYS = 60;

function daysSinceSeen(p: AdminPerson): number | null {
  return p.lastSeenOn ? daysBetween(p.lastSeenOn, todayLocal()) : null;
}

/** "active today", "active 12 days ago", "access never used", "no access" */
export function activityLabel(p: Pick<AdminPerson, "hasAccount" | "lastSeenOn">): string {
  if (!p.hasAccount) return t`no access`;
  if (!p.lastSeenOn) return t`Access never used`;
  const days = daysBetween(p.lastSeenOn, todayLocal());
  if (days <= 0) return t`active today`;
  if (days === 1) return t`active yesterday`;
  if (days < 45) return t`active ${days} days ago`;
  const months = Math.round(days / 30);
  if (days < 365) return t`active ${months} months ago`;
  return t`active over a year ago`;
}

/** Like activityLabel without "active", for "Last active: <date> (<ago>)". */
function lastSeenAgo(lastSeenOn: string): string {
  const days = daysBetween(lastSeenOn, todayLocal());
  if (days <= 0) return t`today`;
  if (days === 1) return t`yesterday`;
  if (days < 45) return t`${days} days ago`;
  const months = Math.round(days / 30);
  if (days < 365) return t`${months} months ago`;
  return t`over a year ago`;
}

/** Sort order "Last active": never-used accounts, then longest inactive, people without an account at the end. */
function activityRank(p: AdminPerson): number {
  if (!p.hasAccount) return -1;
  const days = daysSinceSeen(p);
  return days == null ? Number.MAX_SAFE_INTEGER : days;
}

/** Neither team nor child nor admin nor an approval (e.g. youth referee): candidates for cleaning up. */
function withoutRole(p: AdminPerson): boolean {
  return !p.teams.length && !p.childIds.length && !p.isAdmin && !p.skillGrants.length;
}
const NONE = "__none__";

interface TeamListItem {
  id: number;
  name: string;
  kind: "team" | "group";
  ageClassCode: string;
  gender: TeamGender;
  level: number;
  parentsEnabled: boolean;
  players: number;
  coaches: number;
  /** Full names, for admins */
  coachNames: string[] | null;
}

export function AdminTeamsPage() {
  useDocumentTitle(t`Teams`);
  const { refresh } = useSession();
  const { query } = useLocation();
  const teams = useQuery<{ teams: TeamListItem[] }>("/teams");
  const ages = useQuery<{ ageClasses: AgeClass[] }>("/age-classes");
  const [edit, setEdit] = useState<{
    id?: number;
    name: string;
    ageClassCode: string;
    gender: TeamGender;
    level: number;
    parentsEnabled: boolean;
    wasEnabled?: boolean;
  } | null>(null);
  const genderLabel = (g: TeamGender) => (g === "f" ? t`female` : g === "m" ? t`male` : t`mixed`);
  const ageOf = (code: string) => ages.data?.ageClasses.find((a) => a.code === code);
  const isYouth = (code: string) => ageOf(code)?.isYouth ?? true;
  const [menuFor, setMenuFor] = useState<TeamListItem | null>(null);
  const [coachesFor, setCoachesFor] = useState<{ id: number; name: string } | null>(null);
  // "To do" on the start page of the administration links here
  const [onlyMissing, setOnlyMissing] = useState(query.ohne === "trainer");
  const list = (teams.data?.teams ?? []).filter((x) => x.kind === "team");
  const missing = list.filter((x) => !x.coaches).length;
  // Oldest classes first, within a class by name
  const shown = list
    .filter((x) => !onlyMissing || !missing || !x.coaches)
    .sort((x, y) => (ageOf(y.ageClassCode)?.rank ?? 0) - (ageOf(x.ageClassCode)?.rank ?? 0) || x.name.localeCompare(y.name));
  const sections = [
    { title: t({ message: "Adults", context: "teams" }), teams: shown.filter((x) => !isYouth(x.ageClassCode)) },
    { title: t({ message: "Youth", context: "teams" }), teams: shown.filter((x) => isYouth(x.ageClassCode)) },
  ].filter((x) => x.teams.length);
  const openEdit = (team: TeamListItem) =>
    setEdit({
      id: team.id,
      name: team.name,
      ageClassCode: team.ageClassCode,
      gender: team.gender,
      level: team.level,
      parentsEnabled: team.parentsEnabled,
      wasEnabled: team.parentsEnabled,
    });

  const teamRow = (team: TeamListItem) => {
    const name = team.name;
    const players = team.players;
    const coaches = team.coachNames?.join(", ");
    return (
      <li key={team.id} class="row-menu">
        <a class="list-row" href={`/team/${team.id}`}>
          <span class="team-badge row-badge">{team.name}</span>
          <span class="main">
            <span class="title">{plural(players, { one: "# player", other: "# players" })}</span>
            <span class="sub">
              {[ageOf(team.ageClassCode)?.name ?? team.ageClassCode, team.parentsEnabled || !isYouth(team.ageClassCode) ? "" : t`without parents`].filter(Boolean).join(" · ")}
            </span>
            {coaches ? <span class="sub">{t`Coaches: ${coaches}`}</span> : null}
          </span>
        </a>
        {team.coaches ? null : (
          <button type="button" class="badge-btn" aria-label={t`${name} has no coach: add one`} onClick={() => setCoachesFor({ id: team.id, name: team.name })}>
            <span class="badge warn">
              <Trans>No coach</Trans>
            </span>
          </button>
        )}
        <button type="button" class="icon-btn" aria-label={t`Coaches and details of ${name}`} onClick={() => setMenuFor(team)}>
          <Icon name="more" size={22} />
        </button>
      </li>
    );
  };

  return (
    <AdminOnly>
      <main class="page">
        <TopBar
          title={t`Teams`}
          kicker={t`Administration`}
          back="/verwaltung"
          actions={
            <button
              type="button"
              class="icon-btn"
              aria-label={t`Create team`}
              onClick={() => {
                const code = ages.data?.ageClasses[0]?.code ?? "";
                setEdit({ name: "", ageClassCode: code, gender: "x", level: 1, parentsEnabled: isYouth(code) });
              }}
            >
              <Icon name="plus" size={24} stroke={2.2} />
            </button>
          }
        />
        <div class="content">
          <TeamGroupTabs active="teams" />
          {teams.error ? <ErrorBox error={teams.error} /> : null}
          {!teams.data && !teams.error ? <Spinner /> : null}
          {missing ? (
            <div class="filter-row">
              <button type="button" aria-pressed={onlyMissing ? "true" : "false"} onClick={() => setOnlyMissing(!onlyMissing)}>
                {t`Without a coach (${missing})`}
              </button>
            </div>
          ) : null}
          {teams.data && !list.length ? (
            <Empty title={t`No teams yet`} icon="users">
              <Trans>Create the first one with the plus sign at the top.</Trans>
            </Empty>
          ) : null}
          {sections.map((x) => (
            <section class="stack-sm" aria-label={x.title} key={x.title}>
              <h2 class="section-title">{x.title}</h2>
              <ul class="list">{x.teams.map(teamRow)}</ul>
            </section>
          ))}
        </div>
        {menuFor ? (
          <Sheet open onClose={() => setMenuFor(null)} title={menuFor.name}>
            <p class="muted">
              {ageOf(menuFor.ageClassCode)?.name ?? menuFor.ageClassCode} · {genderLabel(menuFor.gender)} · {teamNumber(menuFor.level)} ·{" "}
              {memberCounts(menuFor.players, menuFor.coaches)}
            </p>
            <ul class="list outlined">
              <li>
                <button
                  type="button"
                  class="list-row"
                  onClick={() => {
                    setCoachesFor({ id: menuFor.id, name: menuFor.name });
                    setMenuFor(null);
                  }}
                >
                  <Icon name="whistle" size={22} />
                  <span class="main">
                    <span class="title">
                      <Trans context="short">Coaches</Trans>
                    </span>
                    <span class="sub">{menuFor.coachNames?.join(", ") || t`No coach assigned yet.`}</span>
                  </span>
                  <Icon name="chevron" size={18} />
                </button>
              </li>
              <li>
                <button
                  type="button"
                  class="list-row"
                  onClick={() => {
                    openEdit(menuFor);
                    setMenuFor(null);
                  }}
                >
                  <Icon name="edit" size={22} />
                  <span class="main">
                    <span class="title">
                      <Trans>Edit team</Trans>
                    </span>
                    <span class="sub">
                      <Trans>Name, age group, gender, parents; delete the team</Trans>
                    </span>
                  </span>
                  <Icon name="chevron" size={18} />
                </button>
              </li>
              <li>
                <a class="list-row" href={`/team/${menuFor.id}`}>
                  <Icon name="users" size={22} />
                  <span class="main">
                    <span class="title">
                      <Trans>Open team</Trans>
                    </span>
                    <span class="sub">
                      <Trans>Squad, training plans, invitations, settings</Trans>
                    </span>
                  </span>
                  <Icon name="chevron" size={18} />
                </a>
              </li>
            </ul>
          </Sheet>
        ) : null}
        {edit ? (
          <Sheet open onClose={() => setEdit(null)} title={edit.id ? t`Edit team` : t`New team`}>
            <TextField label={t`Name`} value={edit.name} onInput={(v) => setEdit({ ...edit, name: v })} maxLength={30} hint={t`e.g. wC1, wC2, Damen 2`} />
            <Field label={t`Age group`}>
              {(id) => (
                <select
                  id={id}
                  class="select"
                  value={edit.ageClassCode}
                  onChange={(e) => {
                    const code = (e.target as HTMLSelectElement).value;
                    // New teams: youth with parents, adults without
                    setEdit({ ...edit, ageClassCode: code, parentsEnabled: edit.id ? edit.parentsEnabled : isYouth(code) });
                  }}
                >
                  {(ages.data?.ageClasses ?? []).map((a) => (
                    <option value={a.code}>
                      {a.name} ({a.code})
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t`Gender`}>
              {(id) => (
                <select id={id} class="select" value={edit.gender} onChange={(e) => setEdit({ ...edit, gender: (e.target as HTMLSelectElement).value as TeamGender })}>
                  {(["f", "m", "x"] as const).map((g) => (
                    <option value={g}>{genderLabel(g)}</option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t`Team number`}>
              {(id) => (
                <select id={id} class="select" value={edit.level} onChange={(e) => setEdit({ ...edit, level: Number((e.target as HTMLSelectElement).value) })}>
                  {[1, 2, 3, 4].map((level) => (
                    <option value={level}>{teamNumber(level)}</option>
                  ))}
                </select>
              )}
            </Field>
            <SwitchRow
              label={t`Include parents`}
              info="parentsEnabled"
              checked={edit.parentsEnabled}
              onChange={(v) => setEdit({ ...edit, parentsEnabled: v })}
            />
            <Button
              variant="primary"
              size="lg"
              block
              disabled={!edit.name.trim() || !edit.ageClassCode}
              onClick={async () => {
                const body = { name: edit.name.trim(), ageClassCode: edit.ageClassCode, gender: edit.gender, level: edit.level, parentsEnabled: edit.parentsEnabled };
                if (edit.id && edit.wasEnabled && !edit.parentsEnabled) {
                  const ok = await confirmDialog({
                    title: t`Continue without parents?`,
                    message: t`Parents will then no longer see this team's events and chat and can no longer respond for their child. Open parent links become invalid. The links between parents and children are kept and apply again if you turn parents on later.`,
                    confirmLabel: t`Without parents`,
                  });
                  if (!ok) return;
                }
                if (edit.id) await api.patch(`/teams/${edit.id}`, body);
                else await api.post("/teams", body);
                toast(t`Saved.`);
                setEdit(null);
                invalidate("/teams");
                await refresh();
              }}
            >
              <Trans>Save</Trans>
            </Button>
            {edit.id ? (
              <Button
                variant="ghost"
                icon="trash"
                onClick={async () => {
                  if (!(await confirmDialog({ title: t`Delete team?`, message: t`Only possible when nobody is assigned any more.`, confirmLabel: t`Delete`, danger: true })))
                    return;
                  await api.del(`/teams/${edit.id}`);
                  setEdit(null);
                  invalidate("/teams");
                  await refresh();
                }}
              >
                <Trans>Delete team</Trans>
              </Button>
            ) : null}
          </Sheet>
        ) : null}
        {coachesFor ? <CoachesSheet team={coachesFor} onClose={() => setCoachesFor(null)} /> : null}
      </main>
    </AdminOnly>
  );
}

/** How far inviting a new coach got; after an error it goes on from there instead of creating the person twice. */
interface CoachInvite {
  personId: number;
  name: string;
  isCoach: boolean;
  link: AccessLink | null;
  /** What went wrong with the step that comes next */
  error: string | null;
}

/** Coaches of a team: invite somebody new in one step, or make somebody of the club a coach. */
function CoachesSheet({ team, onClose }: { team: { id: number; name: string }; onClose: () => void }) {
  const { refresh } = useSession();
  const persons = useQuery<{ persons: AdminPerson[] }>("/admin/persons");
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [invite, setInvite] = useState<CoachInvite | null>(null);
  const all = persons.data?.persons ?? [];
  const isCoach = (p: AdminPerson) => p.teams.some((m) => m.id === team.id && m.role === "coach");
  const coaches = all.filter(isCoach);
  const typed = `${first} ${last}`.trim();
  // The two fields are the search as well: whoever is in the club already should not be created again
  const found = plain(typed).length > 1 ? all.filter((p) => !isCoach(p) && matches(p.person.firstName, first) && matches(p.person.lastName ?? "", last)) : [];
  const same = all.filter((p) => plain(personName(p.person)) === plain(typed));
  const update = async () => {
    invalidate("/admin/persons", "/admin/overview", "/teams");
    await persons.reload();
    await refresh();
  };
  const teamName = team.name;

  /** Creates the person, makes them coach and creates the link, each with its own route; goes on where it stopped. */
  const run = async (from: CoachInvite | null) => {
    let state = from;
    const name = state?.name ?? typed;
    try {
      if (!state) {
        const { id } = await api.post<{ id: number }>("/admin/persons", { firstName: first.trim(), lastName: last.trim() || null });
        state = { personId: id, name, isCoach: false, link: null, error: null };
      }
      if (!state.isCoach) {
        await api.post(`/teams/${team.id}/members`, { personId: state.personId, role: "coach" });
        state = { ...state, isCoach: true, error: null };
      }
      const link = await api.post<AccessLink>(`/persons/${state.personId}/personal-link`, {});
      state = { ...state, link, error: null };
    } catch (err) {
      // Nothing created yet: the fields stay as they are, the button shows the error
      if (!state) throw err;
      state = { ...state, error: errorMessage(err) };
    } finally {
      if (state) setInvite(state);
      await update();
    }
    setFirst("");
    setLast("");
  };

  if (invite) {
    const name = invite.name;
    const error = invite.error ?? "";
    return (
      <Sheet open onClose={onClose} title={t`Coaches of ${teamName}`}>
        {invite.link ? (
          <>
            <p>
              <Trans>
                <strong>{name}</strong> is a coach of {teamName}. Send this link to {name} personally; it sets up the access to the app.
              </Trans>
            </p>
            <AccessLinkBox link={invite.link} />
          </>
        ) : (
          <>
            <Notice kind="warn">
              {invite.isCoach
                ? t`${name} is a coach of ${teamName}. Only the access link is missing: ${error}`
                : t`${name} is created, but not a coach of ${teamName} yet: ${error}`}
            </Notice>
            <Button variant="primary" size="lg" block onClick={() => run(invite)}>
              {invite.isCoach ? t`Create access link again` : t`Continue`}
            </Button>
          </>
        )}
        <Button onClick={() => setInvite(null)}>
          <Trans>Back to the coaches</Trans>
        </Button>
      </Sheet>
    );
  }

  return (
    <Sheet open onClose={onClose} title={t`Coaches of ${teamName}`}>
      {persons.error ? <ErrorBox error={persons.error} onRetry={persons.reload} /> : !persons.data ? <Spinner /> : null}
      {coaches.length ? (
        <ul class="list outlined">
          {coaches.map((c) => {
            const name = personName(c.person);
            return (
              <li key={c.person.id} class="list-row">
                <span class="main">
                  <span class="title">{name}</span>
                  <span class="sub">{c.hasAccount ? t`has access` : t`no access yet`}</span>
                </span>
                {c.hasAccount ? null : (
                  <Button size="sm" icon="link" onClick={() => run({ personId: c.person.id, name, isCoach: true, link: null, error: null })}>
                    <Trans>Access link</Trans>
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await api.del(`/teams/${team.id}/members/${c.person.id}?role=coach`);
                    await update();
                  }}
                >
                  <Trans>Remove</Trans>
                </Button>
              </li>
            );
          })}
        </ul>
      ) : persons.data ? (
        <p class="muted">
          <Trans>No coach assigned yet.</Trans>
        </p>
      ) : null}
      <section class="stack-sm" aria-label={t`Add coach`}>
        <strong>
          <Trans>Add coach</Trans>
        </strong>
        <div class="grid-2">
          <TextField label={t`First name`} value={first} onInput={setFirst} maxLength={50} />
          <TextField label={t`Last name`} value={last} onInput={setLast} maxLength={50} />
        </div>
        {same.length ? (
          <Notice kind="yellow" icon="alert">
            {same.every(isCoach)
              ? t`${typed} is already a coach of ${teamName}.`
              : t`${typed} is already in the club. Make this person a coach instead of creating a second one.`}
          </Notice>
        ) : null}
        {found.length ? (
          <ul class="list outlined" aria-label={t`Already in the club`} style={{ maxHeight: "32vh", overflowY: "auto" }}>
            {found.slice(0, 30).map((p) => {
              const children = p.children;
              return (
                <li key={p.person.id} class="list-row">
                  <span class="main">
                    <span class="title">{personName(p.person)}</span>
                    <span class="sub">
                      {p.teams.map((m) => `${m.name} (${roleLabel(m.role, m.isGroup)})`).join(", ") || (children ? t`Parent of ${children}` : t`no team`)}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    onClick={async () => {
                      await api.post(`/teams/${team.id}/members`, { personId: p.person.id, role: "coach" });
                      const firstName = p.person.firstName;
                      toast(t`${firstName} is now a coach of ${teamName}.`);
                      setFirst("");
                      setLast("");
                      await update();
                    }}
                  >
                    <Trans>Make coach</Trans>
                  </Button>
                </li>
              );
            })}
          </ul>
        ) : null}
        <Button variant={same.length ? "secondary" : "primary"} size="lg" block disabled={!first.trim() || !persons.data} onClick={() => run(null)}>
          {same.length ? t`Someone else: invite as a new coach` : t`Invite as a new coach`}
        </Button>
        <p class="small muted">
          <Trans>Creates the person, makes them a coach of {teamName} and shows the access link to share.</Trans>
        </p>
      </section>
    </Sheet>
  );
}

interface AccessLink {
  url: string;
  expiresAt: string;
}

/** A personal access link to show and share (POST /persons/:id/personal-link). */
function AccessLinkBox({ link }: { link: AccessLink }) {
  const validUntil = fullDate(isoToLocalDate(link.expiresAt));
  return (
    <div class="stack-sm">
      <QrLink url={link.url} />
      <div class="url-box">{link.url}</div>
      <div class="btn-row">
        <Button
          variant="primary"
          icon="share"
          onClick={() => {
            const club = clubName();
            return shareLink(club, t`Your personal access to the ${club} app`, link.url);
          }}
        >
          <Trans>Share</Trans>
        </Button>
        <Button icon="copy" onClick={() => copyText(link.url)}>
          <Trans>Copy</Trans>
        </Button>
      </div>
      <p class="small muted">
        <Trans>Valid until {validUntil}, can only be used once.</Trans>
      </p>
    </div>
  );
}

// People ------------------------------------------------------------------------------

export function AdminPersonsPage() {
  useDocumentTitle(t`People`);
  const me = useMe();
  const { data, error, reload } = useQuery<{ persons: AdminPerson[] }>("/admin/persons");
  const [filter, setFilter] = useState("");
  const [team, setTeam] = useState("");
  const [year, setYear] = useState("");
  const [role, setRole] = useState<RoleFilter>("all");
  const [noAccess, setNoAccess] = useState(false);
  const [activity, setActivity] = useState<ActivityFilter>("");
  const [sort, setSort] = useState<SortOrder>("name");
  const [moreOpen, setMoreOpen] = useState(false);
  // From the search on the start page of the administration
  const { query } = useLocation();
  const [selectedId, setSelectedId] = useState<number | null>(Number(query.person) || null);
  const [createOpen, setCreateOpen] = useState(false);
  const persons = data?.persons ?? [];
  const selected = persons.find((p) => p.person.id === selectedId) ?? null;
  const teamNames = useMemo(() => [...new Set(persons.flatMap((p) => p.teams.map((m) => m.name)))].sort((a, b) => a.localeCompare(b, "de")), [data]);
  const years = useMemo(() => [...new Set(persons.map((p) => p.birthYear).filter((y): y is number => y != null))].sort((a, b) => b - a), [data]);
  const list = useMemo(
    () =>
      persons.filter((p) => {
        if (filter && !matches(personName(p.person), filter)) return false;
        if (year && (year === NONE ? p.birthYear != null : String(p.birthYear) !== year)) return false;
        // With team: members and parents of members
        const inTeam = (m: { name: string; role: string }) => !team || m.name === team;
        if (team === NONE) {
          if (p.teams.length || p.childTeams.length) return false;
        } else if (team && !p.teams.some(inTeam) && !p.childTeams.includes(team)) return false;
        if (role === "player" && !p.teams.some((m) => inTeam(m) && (m.role === "player" || m.role === "helper"))) return false;
        if (role === "coach" && !p.teams.some((m) => inTeam(m) && m.role === "coach")) return false;
        if (role === "parent" && !(team ? p.childTeams.includes(team) : p.childTeams.length || p.children)) return false;
        if (role === "none" && !withoutRole(p)) return false;
        if (activity === "stale" && !(p.hasAccount && (daysSinceSeen(p) ?? Infinity) > STALE_DAYS)) return false;
        if (activity === "never" && !(p.hasAccount && !p.lastSeenOn)) return false;
        if (noAccess && p.hasAccount) return false;
        return true;
      }).sort((a, b) => (sort === "activity" ? activityRank(b) - activityRank(a) : 0)),
    [data, filter, team, year, role, noAccess, activity, sort],
  );
  const noRoleCount = persons.filter(withoutRole).length;
  const staleDays = STALE_DAYS;
  const shown = list.length;
  const total = persons.length;
  const moreCount = [team, year, activity, role === "none", sort !== "name"].filter(Boolean).length;
  const filtered = !!(filter || team || year || activity || noAccess || role !== "all");
  const reset = () => {
    setFilter("");
    setTeam("");
    setYear("");
    setRole("all");
    setNoAccess(false);
    setActivity("");
  };
  const chip = (label: string, on: boolean, toggle: () => void) => (
    <button type="button" aria-pressed={on ? "true" : "false"} onClick={toggle}>
      {label}
    </button>
  );
  return (
    <AdminOnly>
      <main class="page">
        <TopBar
          title={t`People`}
          kicker={t`Administration`}
          back="/verwaltung"
          actions={
            <button type="button" class="icon-btn" aria-label={t`Add person`} onClick={() => setCreateOpen(true)}>
              <Icon name="plus" size={24} stroke={2.2} />
            </button>
          }
        />
        <div class="content">
          <OpenMainTeams onChanged={reload} />
          <div class="list-controls">
            <SearchField label={t`Search`} placeholder={data ? plural(total, { one: "Search name (# person)", other: "Search name (# people)" }) : t`Name`} value={filter} onInput={setFilter} />
            <div class="filter-row" role="group" aria-label={t`Filter people`}>
              {chip(t`All`, role === "all" && !noAccess, () => {
                setRole("all");
                setNoAccess(false);
              })}
              {chip(t({ message: "Players", context: "short" }), role === "player", () => setRole(role === "player" ? "all" : "player"))}
              {chip(t({ message: "Coaches", context: "short" }), role === "coach", () => setRole(role === "coach" ? "all" : "coach"))}
              {chip(t`Parents`, role === "parent", () => setRole(role === "parent" ? "all" : "parent"))}
              {/* Goes with the others: players without access */}
              {chip(t`Without access`, noAccess, () => setNoAccess(!noAccess))}
            </div>
            <div class="row-gap" style={{ justifyContent: "space-between" }}>
              <span class="small muted">
                {!data ? "" : shown === total ? plural(total, { one: "# person", other: "# people" }) : t`${shown} of ${total} people`}
                {filtered ? (
                  <>
                    {" · "}
                    <button type="button" class="link-button" onClick={reset}>
                      <Trans>Reset filters</Trans>
                    </button>
                  </>
                ) : null}
              </span>
              <button type="button" class="link-btn small" aria-expanded={moreOpen ? "true" : "false"} onClick={() => setMoreOpen(!moreOpen)}>
                {moreCount ? t`More filters (${moreCount})` : t`More filters`}
              </button>
            </div>
            {moreOpen ? (
              <div class="card card-body">
                <div class="grid-2">
                  <Field label={t({ message: "Team", context: "filter" })}>
                    {(id) => (
                      <select id={id} class="select" value={team} onChange={(e) => setTeam((e.target as HTMLSelectElement).value)}>
                        <option value="">{t`All`}</option>
                        {teamNames.map((n) => (
                          <option value={n}>{n}</option>
                        ))}
                        <option value={NONE}>{t`Without team`}</option>
                      </select>
                    )}
                  </Field>
                  <Field label={t`Year of birth`}>
                    {(id) => (
                      <select id={id} class="select" value={year} onChange={(e) => setYear((e.target as HTMLSelectElement).value)}>
                        <option value="">{t`All`}</option>
                        {years.map((y) => (
                          <option value={String(y)}>{y}</option>
                        ))}
                        <option value={NONE}>{t`Not specified`}</option>
                      </select>
                    )}
                  </Field>
                  <Field label={t`Activity`}>
                    {(id) => (
                      <select id={id} class="select" value={activity} onChange={(e) => setActivity((e.target as HTMLSelectElement).value as ActivityFilter)}>
                        <option value="">{t`All`}</option>
                        <option value="stale">{t`Not active for over ${staleDays} days`}</option>
                        <option value="never">{t`Access never used`}</option>
                      </select>
                    )}
                  </Field>
                  <Field label={t`Sort by`}>
                    {(id) => (
                      <select id={id} class="select" value={sort} onChange={(e) => setSort((e.target as HTMLSelectElement).value as SortOrder)}>
                        <option value="name">{t`Name`}</option>
                        <option value="activity">{t`Last active`}</option>
                      </select>
                    )}
                  </Field>
                </div>
                <SwitchRow
                  label={data ? t`No role (${noRoleCount})` : t`No role`}
                  sub={t`Neither team nor child, admin or approval: candidates for tidying up`}
                  checked={role === "none"}
                  onChange={(on) => setRole(on ? "none" : "all")}
                />
              </div>
            ) : null}
          </div>
          {error ? <ErrorBox error={error} onRetry={reload} /> : null}
          {!data && !error ? <Spinner /> : null}
          <ul class="list">
            {list.map((p) => {
              const birthYear = p.birthYear;
              const children = p.children;
              return (
                <li>
                  <button type="button" class="list-row" onClick={() => setSelectedId(p.person.id)}>
                    <PersonAvatar personId={p.person.id} name={p.person.firstName} />
                    <span class="main">
                      <span class="title">
                        {personName(p.person)}{" "}
                        {p.isAdmin ? (
                          <span class="badge">
                            <Trans>Admin</Trans>
                          </span>
                        ) : null}{" "}
                        {!p.isActive ? (
                          <span class="badge muted">
                            <Trans>Inactive</Trans>
                          </span>
                        ) : null}
                      </span>
                      <span class="sub">
                        {[
                          // Without a team the year of birth helps to place the person
                          !p.teams.length && birthYear ? t`b. ${birthYear}` : "",
                          ...p.teams.map((m) => `${m.name} ${m.role === "coach" ? t`(coach)` : m.role === "helper" ? t`(stand-in)` : ""}`.trim()),
                          children ? t`Parent of ${children}` : "",
                          activityLabel(p),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <Icon name="chevron" size={18} />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        {selected ? (
          <PersonAdminSheet p={selected} all={persons} selfId={me.person.id} onClose={() => setSelectedId(null)} onChanged={reload} />
        ) : null}
        {createOpen ? <CreatePersonSheet onClose={() => setCreateOpen(false)} onDone={reload} /> : null}
      </main>
    </AdminOnly>
  );
}

function CreatePersonSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  return (
    <Sheet open onClose={onClose} title={t`Add person`}>
      <p class="muted">
        <Trans>
          For example new admins. You invite new coaches directly in <a href="/verwaltung/mannschaften">their team</a>, coaches add players in the squad.
        </Trans>
      </p>
      <TextField label={t`First name`} value={first} onInput={setFirst} maxLength={50} />
      <TextField label={t`Last name`} value={last} onInput={setLast} maxLength={50} />
      <Button
        variant="primary"
        size="lg"
        block
        disabled={!first.trim()}
        onClick={async () => {
          await api.post("/admin/persons", { firstName: first.trim(), lastName: last.trim() || null });
          toast(t`Person created.`);
          invalidate("/admin/overview");
          onClose();
          onDone();
        }}
      >
        <Trans>Create</Trans>
      </Button>
    </Sheet>
  );
}

/** Assign or remove parents and children of a person (corrections by admins). */
function FamilySection({ p, all, onChanged }: { p: AdminPerson; all: AdminPerson[]; onChanged: () => void }) {
  const [picking, setPicking] = useState<"child" | "parent" | null>(null);
  const [search, setSearch] = useState("");
  const byId = new Map(all.map((x) => [x.person.id, x]));
  const describe = (x: AdminPerson) => {
    const birthYear = x.birthYear;
    return [x.teams.map((m) => m.name).join(", "), birthYear ? t`b. ${birthYear}` : ""].filter(Boolean).join(" · ");
  };

  const link = async (guardianId: number, childId: number) => {
    await api.post("/admin/guardianships", { guardianId, childId });
    setPicking(null);
    setSearch("");
    toast(t`Assigned.`);
    onChanged();
  };
  const unlink = async (guardianId: number, childId: number) => {
    const g = byId.get(guardianId);
    const c = byId.get(childId);
    const parent = g ? personName(g.person) : t`The parent`;
    const child = c ? c.person.firstName : t`the child`;
    const ok = await confirmDialog({
      title: t`Remove link?`,
      message: t`${parent} can then no longer act for ${child}. Both people are kept.`,
      confirmLabel: t`Unlink`,
      danger: true,
    });
    if (!ok) return;
    await api.del(`/admin/guardianships/${guardianId}/${childId}`);
    onChanged();
  };

  const candidates = all
    .filter((x) => x.person.id !== p.person.id && !p.childIds.includes(x.person.id) && !p.parentIds.includes(x.person.id))
    .filter((x) => !search || personName(x.person).toLowerCase().includes(search.toLowerCase()))
    // For children show players first
    .sort((a, b) => (picking === "child" ? Number(b.teams.some((m) => m.role === "player")) - Number(a.teams.some((m) => m.role === "player")) : 0))
    .slice(0, 30);

  const row = (x: AdminPerson | undefined, onRemove: () => Promise<void>) =>
    x ? (
      <li class="list-row">
        <span class="main">
          <span class="title">{personName(x.person)}</span>
          <span class="sub">{describe(x) || t`no team`}</span>
        </span>
        <Button size="sm" variant="ghost" onClick={onRemove}>
          <Trans>Unlink</Trans>
        </Button>
      </li>
    ) : null;

  return (
    <section class="stack-sm">
      <strong>
        <Trans>Family</Trans>
      </strong>
      {p.childIds.length ? (
        <>
          <span class="small muted">
            <Trans>Children</Trans>
          </span>
          <ul class="list">{p.childIds.map((id) => row(byId.get(id), () => unlink(p.person.id, id)))}</ul>
        </>
      ) : null}
      {p.parentIds.length ? (
        <>
          <span class="small muted">
            <Trans>Parents</Trans>
          </span>
          <ul class="list">{p.parentIds.map((id) => row(byId.get(id), () => unlink(id, p.person.id)))}</ul>
        </>
      ) : null}
      {picking ? (
        <div class="stack-sm">
          <TextField label={picking === "child" ? t`Search child` : t`Search parent`} value={search} onInput={setSearch} placeholder={t`Name`} />
          <ul class="list">
            {candidates.map((x) => (
              <li>
                <button
                  type="button"
                  class="list-row"
                  onClick={() => void (picking === "child" ? link(p.person.id, x.person.id) : link(x.person.id, p.person.id)).catch((err) => toast(errorMessage(err), "error"))}
                >
                  <span class="main">
                    <span class="title">{personName(x.person)}</span>
                    <span class="sub">{describe(x) || t`no team`}</span>
                  </span>
                  <Icon name="plus" size={18} />
                </button>
              </li>
            ))}
          </ul>
          <Button variant="ghost" onClick={() => setPicking(null)}>
            <Trans>Cancel</Trans>
          </Button>
        </div>
      ) : (
        <div class="btn-row">
          <Button size="sm" icon="plus" onClick={() => setPicking("child")}>
            <Trans>Assign child</Trans>
          </Button>
          <Button size="sm" icon="plus" onClick={() => setPicking("parent")}>
            <Trans>Assign parent</Trans>
          </Button>
        </div>
      )}
      <p class="small muted">
        <Trans>Parents see their children's events, respond for them and are in the team chat, provided the team includes parents.</Trans>
      </p>
    </section>
  );
}

/** One switch per duty type an admin approves (e.g. youth referee), only with helper duties on. */
function ApprovalSwitches({ p, onChanged }: { p: AdminPerson; onChanged: () => void }) {
  const dutiesOn = useModule("duties");
  const types = useQuery<{ types: { id: number; name: string; needsSkill: boolean; skillGrant: "self" | "admin"; archived: boolean }[] }>(dutiesOn ? "/duty-types" : null);
  const approvals = (types.data?.types ?? []).filter((dt) => dt.needsSkill && dt.skillGrant === "admin" && !dt.archived);
  return (
    <>
      {approvals.map((dt) => (
        <SwitchRow
          label={dt.name}
          info="skillGrant"
          checked={p.skillGrants.includes(dt.id)}
          onChange={async (on) => {
            if (on) await api.put(`/admin/skill-grants/${p.person.id}/${dt.id}`);
            else await api.del(`/admin/skill-grants/${p.person.id}/${dt.id}`);
            onChanged();
          }}
        />
      ))}
    </>
  );
}

/** Assign a person to teams or remove them (admins). */
function TeamsSection({ p, onChanged }: { p: AdminPerson; onChanged: () => void }) {
  const teams = useQuery<{ teams: { id: number; name: string; kind: "team" | "group"; autoSkill: { id: number } | null }[] }>("/teams");
  const [teamId, setTeamId] = useState("");
  const [role, setRole] = useState<"player" | "coach">("player");
  const [busy, setBusy] = useState(false);
  const all = teams.data?.teams ?? [];
  const idOf = new Map(all.map((x) => [x.name, x.id]));
  // Groups with automatic members (e.g. youth referees) cannot be assigned by hand as members
  const free = all.filter((x) => (!x.autoSkill || role === "coach") && !p.teams.some((m) => m.name === x.name && m.role === role));
  const selected = all.find((x) => x.id === Number(teamId || free[0]?.id));
  const selectedIsGroup = selected?.kind === "group";
  const roleName = roleLabel(role, selectedIsGroup);
  const teamRole = roleLabel(role, false);

  const done = () => {
    invalidate("/teams");
    onChanged();
  };
  const add = async () => {
    const id = Number(teamId || free[0]?.id);
    if (!id) return;
    setBusy(true);
    try {
      await api.post(`/teams/${id}/members`, { personId: p.person.id, role });
      const firstName = p.person.firstName;
      const teamName = all.find((x) => x.id === id)?.name ?? t`the team`;
      toast(t`${firstName} is now ${roleName} in ${teamName}.`);
      setTeamId("");
      done();
    } finally {
      setBusy(false);
    }
  };
  // Plays in several teams: one is the main team, whose coaches look after the access and the parents
  const several = p.teams.filter((m) => m.role === "player" && !m.isGroup).length > 1;
  const makeMain = async (id: number, teamName: string) => {
    await api.put("/admin/main-teams", { choices: [{ personId: p.person.id, teamId: id }] });
    const firstName = p.person.firstName;
    toast(t`${teamName} is now ${firstName}'s main team.`);
    invalidate("/admin/main-teams");
    done();
  };
  const remove = async (name: string, r: string, isGroup: boolean) => {
    const id = idOf.get(name);
    if (!id) return;
    const fullName = personName(p.person);
    const memberRole = roleLabel(r, isGroup);
    const ok = await confirmDialog({
      title: t`Remove from ${name}?`,
      message: t`${fullName} will then no longer be ${memberRole} in ${name}. The person is kept.`,
      confirmLabel: t`Remove`,
      danger: true,
    });
    if (!ok) return;
    await api.del(`/teams/${id}/members/${p.person.id}?role=${r}`);
    done();
  };

  return (
    <section class="stack-sm">
      <strong>
        <Trans>Teams and groups</Trans>
      </strong>
      {p.teams.length ? (
        <ul class="list">
          {p.teams.map((m) => (
            <li class="list-row">
              <span class="main">
                <span class="title">{m.name}</span>
                <span class="sub">
                  {m.isGroup ? `${t`Group`} · ${roleLabel(m.role, true)}` : roleLabel(m.role, false)}
                  {several && m.isMain ? ` · ${t`Main team`}` : ""}
                </span>
              </span>
              {several && !m.isMain && m.role === "player" && !m.isGroup ? (
                <Button size="sm" variant="ghost" onClick={() => makeMain(m.id, m.name)}>
                  <Trans>Make main team</Trans>
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => remove(m.name, m.role, m.isGroup)}>
                <Trans>Remove</Trans>
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p class="small muted">
          <Trans>Not assigned to any team yet.</Trans>
        </p>
      )}
      {teams.error ? <ErrorBox error={teams.error} /> : null}
      {all.length ? (
        <>
          <Segmented
            label={t`Role`}
            value={role}
            onChange={setRole}
            options={[
              { value: "player", label: t`Player / member` },
              { value: "coach", label: t`Coach / in charge` },
            ]}
          />
          {free.length ? (
            <>
              <Field label={t`Team or group`}>
                {(id) => (
                  <select id={id} class="select" value={teamId || String(free[0]!.id)} onChange={(e) => setTeamId((e.target as HTMLSelectElement).value)}>
                    {free.map((x) => {
                      const name = x.name;
                      return <option value={x.id}>{x.kind === "group" ? t`${name} (group)` : name}</option>;
                    })}
                  </select>
                )}
              </Field>
              <Button icon="plus" disabled={busy} onClick={add}>
                <Trans>Assign as {roleName}</Trans>
              </Button>
            </>
          ) : (
            <p class="small muted">
              <Trans>Already {teamRole} everywhere.</Trans>
            </p>
          )}
        </>
      ) : null}
      <p class="small muted">
        <Trans>Coaches add stand-ins in their own team.</Trans>
      </p>
      {several ? (
        <p class="small muted">
          <Trans>The coaches of the main team look after the access, the parents and leaving the club. The associations' rules on who may play where are not checked.</Trans>
        </p>
      ) : null}
    </section>
  );
}

interface OpenMainTeam {
  person: PersonRef;
  birthYear: number | null;
  teams: { id: number; name: string }[];
  suggestedTeamId: number;
}

/** Administration → People: players of several teams whose main team is still open, with suggestions to confirm. */
function OpenMainTeams({ onChanged }: { onChanged: () => void }) {
  const { data, reload } = useQuery<{ open: OpenMainTeam[] }>("/admin/main-teams");
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<Record<number, number>>({});
  const list = data?.open ?? [];
  const count = list.length;
  if (!count) return null;
  const chosen = (x: OpenMainTeam) => (x.teams.some((m) => m.id === choices[x.person.id]) ? choices[x.person.id]! : x.suggestedTeamId);
  return (
    <>
      <Notice kind="warn">
        <p style={{ marginBottom: "10px" }}>
          {plural(count, { one: "# player plays in several teams without a main team.", other: "# players play in several teams without a main team." })}{" "}
          <Trans>Until then only admins look after their access and parents.</Trans>
        </p>
        <Button size="sm" onClick={() => setOpen(true)}>
          <Trans>Choose main teams</Trans>
        </Button>
      </Notice>
      {open ? (
        <Sheet open onClose={() => setOpen(false)} title={t`Choose main teams`}>
          <p class="small muted">
            <Trans>The coaches of the main team look after the access, the parents and leaving the club. The other teams stay as they are.</Trans>
          </p>
          {list.map((x) => {
            const name = personName(x.person);
            const year = x.birthYear;
            return (
              <Field key={x.person.id} label={name} hint={year ? t`Born ${year}` : undefined}>
                {(id) => (
                  <select
                    id={id}
                    class="select"
                    value={String(chosen(x))}
                    onChange={(e) => {
                      const teamId = Number((e.target as HTMLSelectElement).value);
                      setChoices((c) => ({ ...c, [x.person.id]: teamId }));
                    }}
                  >
                    {x.teams.map((m) => (
                      <option value={String(m.id)}>{m.name}</option>
                    ))}
                  </select>
                )}
              </Field>
            );
          })}
          <Button
            variant="primary"
            size="lg"
            block
            onClick={async () => {
              const all = list.map((x) => ({ personId: x.person.id, teamId: chosen(x) }));
              // The server takes 500 at a time
              for (let i = 0; i < all.length; i += 500) await api.put("/admin/main-teams", { choices: all.slice(i, i + 500) });
              toast(t`Main teams saved.`);
              setOpen(false);
              invalidate("/teams");
              await reload();
              onChanged();
            }}
          >
            <Trans>Save</Trans>
          </Button>
        </Sheet>
      ) : null}
    </>
  );
}

/** Correct or complete a person's details (only first name, last name, year of birth). */
function PersonDataSection({ p, onChanged }: { p: AdminPerson; onChanged: () => void }) {
  const [firstName, setFirstName] = useState(p.person.firstName);
  const [lastName, setLastName] = useState(p.person.lastName ?? "");
  const [birthYear, setBirthYear] = useState(p.birthYear ? String(p.birthYear) : "");
  const [busy, setBusy] = useState(false);
  const year = birthYear.trim() ? Number(birthYear.trim()) : null;
  const yearInvalid = year != null && (!Number.isInteger(year) || year < 1930 || year > new Date().getFullYear());
  const changed = firstName.trim() !== p.person.firstName || (lastName.trim() || null) !== (p.person.lastName ?? null) || year !== p.birthYear;
  return (
    <section class="stack-sm">
      <strong>
        <Trans context="person">Details</Trans>
      </strong>
      <div class="grid-2">
        <TextField label={t`First name`} value={firstName} onInput={setFirstName} maxLength={50} />
        <TextField label={t`Last name`} value={lastName} onInput={setLastName} maxLength={50} />
      </div>
      <TextField
        label={t`Year of birth`}
        value={birthYear}
        onInput={setBirthYear}
        inputMode="numeric"
        maxLength={4}
        placeholder={t`e.g. 2015`}
        error={yearInvalid ? t`Please enter a year such as 2015.` : null}
      />
      {/* Text fields: the button appears once something changed (docs/dev/design.md, Saving) */}
      {changed ? (
      <Button
        variant="primary"
        disabled={busy || !firstName.trim() || yearInvalid}
        onClick={async () => {
          setBusy(true);
          try {
            await api.patch(`/persons/${p.person.id}`, { firstName: firstName.trim(), lastName: lastName.trim() || null, birthYear: year });
            toast(t`Details saved.`);
            onChanged();
          } finally {
            setBusy(false);
          }
        }}
      >
        <Trans>Save details</Trans>
      </Button>
      ) : null}
    </section>
  );
}

/** Delete permanently, with an overview of the consequences and name confirmation. */
function DeletePersonSection({ p, all, onDeleted }: { p: AdminPerson; all: AdminPerson[]; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const name = personName(p.person);
  // Parents without another child and without their own role are deleted too (as on the server)
  const orphanParents = p.parentIds
    .map((id) => all.find((x) => x.person.id === id))
    .filter((x): x is AdminPerson => !!x && !x.isAdmin && !x.teams.length && x.childIds.length === 1 && !x.parentIds.length);
  const teamNames = p.teams.map((m) => m.name).join(", ");
  const parentNames = orphanParents.map((x) => personName(x.person)).join(", ");
  const effects = [
    p.hasAccount ? t`the access with all devices and notifications` : "",
    p.teams.length ? t`the assignment to ${teamNames}` : "",
    t`all responses and nominations`,
    p.childIds.length ? t`the link to the children` : "",
    p.parentIds.length ? t`the link to the parents` : "",
    orphanParents.length ? t`${parentNames} (parent without another child)` : "",
    t`the profile picture`,
  ].filter(Boolean);
  return (
    <section class="stack-sm">
      <strong>
        <Trans>Delete</Trans>
      </strong>
      {!open ? (
        <Button variant="danger" icon="trash" onClick={() => setOpen(true)}>
          <Trans>Delete person permanently</Trans>
        </Button>
      ) : (
        <div class="stack-sm">
          <p class="small">
            <Trans>This cannot be undone. This deletes {name} and:</Trans>
          </p>
          <ul class="small" style={{ margin: 0, paddingLeft: "20px" }}>
            {effects.map((e) => (
              <li>{e}</li>
            ))}
          </ul>
          <p class="small muted">
            <Trans>
              Chat messages remain and appear as “Deleted person”. If someone is only leaving the club, it is better to remove them via leaving the club in the team.
            </Trans>
          </p>
          <TextField label={t`Type “${name}” to confirm`} value={typed} onInput={setTyped} />
          <div class="btn-row">
            <Button
              variant="danger-solid"
              icon="trash"
              disabled={busy || typed.trim() !== name}
              onClick={async () => {
                setBusy(true);
                try {
                  await api.del(`/admin/persons/${p.person.id}`);
                  toast(t`${name} has been deleted.`);
                  onDeleted();
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Trans>Delete for good</Trans>
            </Button>
            <Button variant="ghost" onClick={() => { setOpen(false); setTyped(""); }}>
              <Trans>Cancel</Trans>
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

function PersonAdminSheet({ p, all, selfId, onClose, onChanged }: { p: AdminPerson; all: AdminPerson[]; selfId: number; onClose: () => void; onChanged: () => void }) {
  const [email, setEmail] = useState(p.adminEmail ?? "");
  const [link, setLink] = useState<AccessLink | null>(null);
  const [clearEmail, setClearEmail] = useState(false);
  const children = p.children;
  const firstName = p.person.firstName;
  const fullName = personName(p.person);
  let lastSeen = activityLabel(p);
  if (p.lastSeenOn && p.hasAccount) {
    const date = fullDate(p.lastSeenOn);
    const ago = lastSeenAgo(p.lastSeenOn);
    lastSeen = t`Last active: ${date} (${ago})`;
  }
  return (
    <Sheet open onClose={onClose} title={personName(p.person)}>
      <p class="muted">
        {p.teams.map((m) => `${m.name} (${roleLabel(m.role, m.isGroup)})`).join(", ") || t`No team`}
        {children ? ` · ${t`Parent of ${children}`}` : ""}
      </p>
      <p class="small muted">{lastSeen}</p>
      <PersonDataSection key={p.person.id} p={p} onChanged={onChanged} />
      <TeamsSection p={p} onChanged={onChanged} />
      <section class="stack-sm">
        <strong>
          <Trans>Access</Trans>
        </strong>
        <p class="small muted">
          {p.hasAccount ? t`Has access.` : t`Has no access yet.`}{" "}
          <Trans>A personal one-time link sets up a new passkey and signs out the previous devices.</Trans>
        </p>
        {p.hasEmail ? (
          <SwitchRow
            label={t`Also remove the e-mail address for sign-in`}
            sub={t`For example when it may not be the person's own. A mobile number for sign-in codes is removed too. A new address can be entered when the link is opened.`}
            checked={clearEmail}
            onChange={(on) => {
              setClearEmail(on);
              // The link shown was created with the other choice
              setLink(null);
            }}
          />
        ) : null}
        <Button
          icon="link"
          onClick={async () => {
            setLink(await api.post<AccessLink>(`/persons/${p.person.id}/personal-link`, p.hasEmail && clearEmail ? { clearEmail: true } : {}));
          }}
        >
          <Trans>Create personal link</Trans>
        </Button>
        {link ? <AccessLinkBox link={link} /> : null}
      </section>
      <ChildParentLinkSection p={p} />
      <AdminAvatar personId={p.person.id} name={personName(p.person)} />
      <section class="stack-sm" aria-label={t`Roles in the club`}>
      <strong>
        <Trans>Roles in the club</Trans>
      </strong>
      <ApprovalSwitches p={p} onChanged={onChanged} />
      <SwitchRow
        label={t`Full club member`}
        info="clubMember"
        checked={p.isClubMember}
        onChange={async (on) => {
          if (on) await api.put(`/admin/club-members/${p.person.id}`);
          else await api.del(`/admin/club-members/${p.person.id}`);
          onChanged();
        }}
      />
      </section>
      <FamilySection p={p} all={all} onChanged={onChanged} />
      <section class="stack-sm">
        <strong>
          <Trans>Admin</Trans>
        </strong>
        {p.isAdmin ? (
          <>
            <p class="small muted">
              {t`Admin`}
              {p.adminEmail ? ` · ${p.adminEmail}` : ""}
            </p>
            {p.person.id !== selfId ? (
              <Button
                variant="danger"
                onClick={async () => {
                  if (
                    !(await confirmDialog({
                      title: t`Revoke admin rights?`,
                      message: t`${fullName} will then no longer be an admin.`,
                      confirmLabel: t`Revoke`,
                      danger: true,
                    }))
                  )
                    return;
                  await api.patch(`/admin/persons/${p.person.id}`, { isAdmin: false });
                  onClose();
                  onChanged();
                }}
              >
                <Trans>Revoke admin rights</Trans>
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <TextField
              label={t`E-mail (admins only)`}
              type="email"
              value={email}
              onInput={setEmail}
              hint={t`Only serves to identify the admin. Everyone sets the address for signing in themselves in their profile.`}
            />
            <Button
              onClick={async () => {
                await api.patch(`/admin/persons/${p.person.id}`, { isAdmin: true, adminEmail: email.trim() || null });
                toast(t`${firstName} is now an admin.`);
                onClose();
                onChanged();
              }}
            >
              <Trans>Make admin</Trans>
            </Button>
          </>
        )}
      </section>
      {p.person.id !== selfId ? <DeletePersonSection p={p} all={all} onDeleted={() => { onClose(); onChanged(); }} /> : null}
    </Sheet>
  );
}

/**
 * Parent link for one child (docs/operation.md, invitations): the same link coaches create in the team, here for
 * admins in the person sheet. Needs the person as a player of a team with parents; at most two parents per child.
 */
function ChildParentLinkSection({ p }: { p: AdminPerson }) {
  const [link, setLink] = useState<{ url: string; expiresAt: string; teamName: string } | null>(null);
  const firstName = p.person.firstName;
  const playing = p.teams.filter((m) => m.role === "player" && !m.isGroup);
  const eligible = playing.filter((m) => m.parentsEnabled);
  let hint: string | null = null;
  if (p.parentIds.length >= 2) hint = playing.length ? t`${firstName} already has two parents in the app.` : null;
  else if (!playing.length) hint = p.teams.length || p.childIds.length || p.isAdmin ? null : t`For a parent link, first add ${firstName} as a player to a team (Teams above).`;
  else if (!eligible.length) hint = t`Parents are switched off in the team of ${firstName}. Switch them on under Administration → Teams for a parent link.`;
  if (!hint && (!eligible.length || p.parentIds.length >= 2)) return null;
  const validUntil = link ? fullDate(isoToLocalDate(link.expiresAt)) : "";
  return (
    <section class="stack-sm" aria-label={t`Parent link`}>
      <strong>
        <Trans>Parent link</Trans>
      </strong>
      {hint ? (
        <p class="small muted">{hint}</p>
      ) : (
        <>
          <p class="small muted">
            <Trans>A link for the parents of {firstName} only, to send to them directly instead of the team's parent link.</Trans>
          </p>
          <div class="btn-row">
            {eligible.map((m) => {
              const team = m.name;
              return (
                <Button
                  key={m.id}
                  icon="link"
                  onClick={async () => {
                    const res = await api.post<{ url: string; expiresAt: string }>(`/teams/${m.id}/invites`, { kind: "parent", personId: p.person.id });
                    setLink({ ...res, teamName: m.name });
                  }}
                >
                  {eligible.length > 1 ? t`Parent link for ${firstName} (${team})` : t`Parent link for ${firstName}`}
                </Button>
              );
            })}
          </div>
        </>
      )}
      {link ? (
        <div class="stack-sm">
          <QrLink url={link.url} />
          <div class="url-box">{link.url}</div>
          <div class="btn-row">
            <Button
              variant="primary"
              icon="share"
              onClick={() => shareLink(t`Parent link for ${firstName}`, childParentMessage(firstName, link.teamName, link.url, validUntil), "")}
            >
              <Trans>Share with text</Trans>
            </Button>
            <Button icon="copy" onClick={() => copyText(childParentMessage(firstName, link.teamName, link.url, validUntil), t`Text with link copied.`)}>
              <Trans>Copy text</Trans>
            </Button>
          </div>
          <p class="small muted">
            <Trans>Link for the parents of {firstName}, valid until {validUntil}. It links only {firstName}; each parent sets up their own access with it. Please send it to the parents directly.</Trans>
          </p>
        </div>
      ) : null}
    </section>
  );
}

// Age groups ---------------------------------------------------------------------------

export function AdminAgeClassesPage() {
  const { query } = useLocation();
  const seasonId = query.season;
  useDocumentTitle(t`Age groups`);
  const path = seasonId ? `/seasons/${seasonId}/age-classes` : "/age-classes";
  const { data, error, reload } = useQuery<{ season?: { name: string } | null; ageClasses: AgeClass[] }>(path);
  const [rows, setRows] = useState<AgeClass[] | null>(null);
  // The rows as taken from the server: anything else is not saved yet
  const [saved, setSaved] = useState("");
  // Duties taken by approved people from all teams (e.g. youth referee): a switch each in the sheet of a class
  const dutiesOn = useModule("duties");
  const dutyTypes = useQuery<{ types: { id: number; name: string; whoQualified: boolean; archived: boolean }[] }>(dutiesOn ? "/duty-types" : null);
  const requiredChoices = (dutyTypes.data?.types ?? []).filter((dt) => dt.whoQualified && !dt.archived);
  // Take the saved rows once per page and after saving: a refetch (e.g. on returning to the app) must not undo unsaved edits
  const seededFor = useRef<string | null>(null);
  useEffect(() => {
    if (!data || seededFor.current === path) return;
    seededFor.current = path;
    // The code as saved: renaming it takes the teams of the class along
    const seeded = data.ageClasses.map((a) => ({ ...a, was: a.code }));
    setRows(seeded);
    setSaved(JSON.stringify(seeded));
  }, [data, path]);

  const update = (i: number, patch: Partial<AgeClass>) => setRows((r) => r!.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const [openRow, setOpenRow] = useState<number | null>(null);
  const changed = !!rows && JSON.stringify(rows) !== saved;

  return (
    <AdminOnly>
      <main class="page">
        <TopBar
          title={t`Age groups`}
          kicker={seasonId ? t`Next season` : (data?.season?.name ?? t`Current season`)}
          back={seasonId ? "/verwaltung/saisonwechsel" : "/verwaltung"}
        />
        <div class="content">
          <Notice>
            <Trans>
              The association sets the birth years per season. Please check them against the competition rules. “Rank” orders the classes from young to old and
              determines which is the next higher youth class.
            </Trans>
          </Notice>
          {error ? <ErrorBox error={error} onRetry={reload} /> : null}
          {!rows ? <Spinner /> : null}
          {rows ? (
            <ul class="list" aria-label={t`Age groups`}>
              {rows.map((r, i) => {
                const minutes = r.gameMinutes;
                return (
                  <li key={i}>
                    <button type="button" class="list-row" onClick={() => setOpenRow(i)}>
                      <span class="team-badge row-badge">{r.code || "?"}</span>
                      <span class="main">
                        <span class="title">{r.name || t`New class`}</span>
                        <span class="sub">{[bornLabel(r), t`${minutes} min. game`].filter(Boolean).join(" · ")}</span>
                        {r.isYouth && !(r.childLimits ?? FULL_LIMITS).account ? (
                          <span class="sub">
                            <Trans>Children without own access</Trans>
                          </span>
                        ) : null}
                      </span>
                      <Icon name="chevron" size={18} />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {rows && openRow != null && rows[openRow] ? (
            <AgeClassSheet
              value={rows[openRow]}
              duties={requiredChoices}
              onChange={(patch) => update(openRow, patch)}
              onRemove={() => {
                setRows(rows.filter((_, j) => j !== openRow));
                setOpenRow(null);
              }}
              onClose={() => setOpenRow(null)}
            />
          ) : null}
          {rows ? (
            <>
              <Button
                icon="plus"
                onClick={() => {
                  setRows([...rows, { code: "", name: "", rank: 1, isYouth: true, birthYearMin: null, birthYearMax: null, gameMinutes: 90, requiredDuties: [], childLimits: FULL_LIMITS }]);
                  setOpenRow(rows.length);
                }}
              >
                <Trans>Add age group</Trans>
              </Button>
              {!seasonId ? (
                <Button
                  variant="ghost"
                  icon="refresh"
                  onClick={async () => {
                    const ok = await confirmDialog({
                      title: t`Use the sport's age groups?`,
                      message: t`Replaces the rows above with the age groups of the club's sport for this season. Nothing is saved until you tap Save.`,
                      confirmLabel: t`Use them`,
                    });
                    if (!ok) return;
                    setRows((await api.get<{ ageClasses: AgeClass[] }>("/age-classes/from-profile")).ageClasses);
                  }}
                >
                  <Trans>Age groups of the sport</Trans>
                </Button>
              ) : null}
              {/* The sheets only change the list; it is saved as a whole */}
              <div class={`save-bar ${changed ? "open" : ""}`}>
                {changed ? (
                  <span class="small">
                    <Trans>Changes are not saved yet.</Trans>
                  </span>
                ) : null}
                <Button
                  variant="primary"
                  size="lg"
                  block
                  onClick={async () => {
                    const res = await api.put<{ teamsWithoutParents?: string[] }>(path, { ageClasses: rows.map((r) => ({ ...r, code: r.code.trim(), name: r.name.trim() })) });
                    toast(t`Age groups saved.`);
                    const teams = res?.teamsWithoutParents?.join(", ");
                    if (teams) toast(t`No own access for children, but parents are not involved in: ${teams}. Only coaches can respond there.`, "error");
                    seededFor.current = null;
                    invalidate(path, "/teams");
                  }}
                >
                  <Trans>Save</Trans>
                </Button>
              </div>
            </>
          ) : null}
        </div>
      </main>
    </AdminOnly>
  );
}

/** "born 2014 to 2015", "born 2007 or earlier" */
function bornLabel(r: AgeClass): string {
  const from = r.birthYearMin;
  const to = r.birthYearMax;
  if (from != null && to != null) return from === to ? t`born ${from}` : t`born ${from} to ${to}`;
  if (from != null) return t`born ${from} or later`;
  return to != null ? t`born ${to} or earlier` : "";
}

/** All fields of one age group and what its children may do themselves. */
function AgeClassSheet(props: {
  value: AgeClass;
  duties: { id: number; name: string }[];
  onChange: (patch: Partial<AgeClass>) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { value: r, onChange } = props;
  const name = r.name || r.code;
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  return (
    <Sheet open onClose={props.onClose} title={name || t`New class`}>
      <TextField label={t`Name`} value={r.name} onInput={(v) => onChange({ name: v })} maxLength={60} />
      <div class="grid-2">
        <TextField label={t({ message: "Code", context: "age group" })} value={r.code} onInput={(v) => onChange({ code: v })} maxLength={10} />
        <TextField label={t`Rank`} value={String(r.rank)} inputMode="numeric" onInput={(v) => onChange({ rank: Number(v) || 0 })} hint={t`From young to old`} />
        <TextField label={t`Oldest year of birth`} value={String(r.birthYearMin ?? "")} inputMode="numeric" onInput={(v) => onChange({ birthYearMin: num(v) })} />
        <TextField label={t`Youngest year of birth`} value={String(r.birthYearMax ?? "")} inputMode="numeric" onInput={(v) => onChange({ birthYearMax: num(v) })} />
      </div>
      <Field label={t`Game duration in minutes`}>
        {(id) => (
          <input
            id={id}
            class="input"
            inputMode="numeric"
            value={r.gameMinutes}
            // Only when leaving the field: an empty one while typing would jump back to 90
            onChange={(e) => onChange({ gameMinutes: Number((e.target as HTMLInputElement).value) || 90 })}
          />
        )}
      </Field>
      <SwitchRow label={t`Youth`} checked={r.isYouth} onChange={(on) => onChange({ isYouth: on })} />
      {props.duties.map((dt) => {
        const duty = dt.name;
        return (
          <SwitchRow
            key={dt.id}
            label={t`${duty} at home games of ${name}`}
            checked={r.requiredDuties.includes(dt.id)}
            onChange={(on) => onChange({ requiredDuties: on ? [...r.requiredDuties, dt.id] : r.requiredDuties.filter((id) => id !== dt.id) })}
          />
        );
      })}
      {r.isYouth ? (
        <section class="stack-sm" aria-label={t`Children in the app`}>
          <strong class="row-gap">
            <Trans>Children in the app</Trans>
            <InfoButton topic="childLimits" />
          </strong>
          <ChildLimitControls name={name} value={r.childLimits ?? FULL_LIMITS} onChange={(childLimits) => onChange({ childLimits })} />
          <p class="small muted">
            <Trans>Respond: accept and decline themselves. Stand-in requests: answer requests of other teams themselves.</Trans>
          </p>
        </section>
      ) : null}
      <Button variant="primary" size="lg" block onClick={props.onClose}>
        <Trans>Done</Trans>
      </Button>
      <Button variant="ghost" icon="trash" onClick={props.onRemove}>
        {t`Remove ${name}`}
      </Button>
    </Sheet>
  );
}

// Holidays ------------------------------------------------------------------------------

interface HolidayPeriod {
  id: number;
  name: string;
  startsOn: string;
  endsOn: string;
  imported: boolean;
  /** Linked holiday plans that follow changes */
  plans: number;
}

const dayCount = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

export function AdminHolidaysPage() {
  useDocumentTitle(t`Holidays`);
  const { data, error, reload } = useQuery<{ periods: HolidayPeriod[]; publicHolidays?: { day: string; name: string }[]; source: string }>("/holidays");
  const [editing, setEditing] = useState<HolidayPeriod | "new" | null>(null);
  const today = todayLocal();
  const source = data?.source ?? "OpenHolidays API";
  return (
    <AdminOnly>
      <main class="page">
        <TopBar title={t`Holidays`} kicker={t`Administration`} back="/verwaltung" />
        <div class="content">
          {error ? <ErrorBox error={error} onRetry={reload} /> : null}
          <p class="muted">
            <Trans>
              Named holiday periods. Each one can be changed or deleted. Team holiday plans linked to a period follow its changes. School holidays and
              public holidays of the club's region are loaded at the season change and when the region is set (source: {source}).
            </Trans>
          </p>
          <div class="row-gap">
            <Button icon="plus" onClick={() => setEditing("new")}>
              <Trans>Add period</Trans>
            </Button>
            <Button
              icon="refresh"
              onClick={async () => {
                if (
                  data?.periods.some((p) => p.imported) &&
                  !(await confirmDialog({
                    title: t`Load holidays of the region again?`,
                    message: t`Imported periods are replaced for the current season. Periods you entered and periods with a holiday plan stay.`,
                    confirmLabel: t`Load`,
                  }))
                )
                  return;
                if (await loadRegionHolidays()) await reload();
              }}
            >
              <Trans>Load holidays of the region</Trans>
            </Button>
          </div>
          <section class="stack-sm" aria-label={t`Holiday periods`}>
            {!data && !error ? <Spinner /> : null}
            {data && !data.periods.length ? (
              <Empty title={t`No holidays`}>
                <Trans>Load the holidays of the club's region, or add periods yourself.</Trans>
              </Empty>
            ) : null}
            <ul class="list">
              {(data?.periods ?? []).map((p) => {
                const days = dayCount(p.startsOn, p.endsOn);
                const plans = p.plans;
                return (
                  <li>
                    <button type="button" class="list-row" style={{ opacity: p.endsOn < today ? 0.6 : 1 }} onClick={() => setEditing(p)}>
                      <Icon name="sun" size={20} />
                      <span class="main">
                        <span class="title">{p.name}</span>
                        <span class="sub">
                          {fullDate(p.startsOn)} – {fullDate(p.endsOn)} · {plural(days, { one: "# day", other: "# days" })}
                          {plans ? ` · ${plural(plans, { one: "# holiday plan", other: "# holiday plans" })}` : ""}
                        </span>
                      </span>
                      <Icon name="chevron" size={18} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
          {data?.publicHolidays?.length ? (
            <section class="stack-sm" aria-label={t`Public holidays`}>
              <h2 class="section-title">
                <Trans>Public holidays</Trans>
              </h2>
              <p class="small muted">
                <Trans>No trainings are created on these days. Remove a day if your teams train on it after all.</Trans>
              </p>
              <ul class="list">
                {data.publicHolidays.map((h) => {
                  const name = h.name;
                  return (
                    <li class="list-row">
                      <Icon name="calendar" size={20} />
                      <span class="main">
                        <span class="title">{h.name}</span>
                        <span class="sub">{fullDate(h.day)}</span>
                      </span>
                      <button
                        type="button"
                        class="icon-btn"
                        aria-label={t`Remove public holiday ${name}`}
                        onClick={async (e) => {
                          // Busy until done: a double tap would remove it twice
                          const button = e.currentTarget as HTMLButtonElement;
                          button.disabled = true;
                          try {
                            await api.del(`/public-holidays/${h.day}`);
                            invalidate("/holidays", "/events");
                            await reload();
                          } catch (err) {
                            toast(errorMessage(err), "error");
                          } finally {
                            button.disabled = false;
                          }
                        }}
                      >
                        <Icon name="trash" size={18} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </div>
        {editing ? (
          <HolidaySheet
            period={editing === "new" ? null : editing}
            onClose={() => setEditing(null)}
            onDone={async () => {
              setEditing(null);
              invalidate("/holidays", "/events");
              await reload();
            }}
          />
        ) : null}
      </main>
    </AdminOnly>
  );
}

function HolidaySheet({ period, onClose, onDone }: { period: HolidayPeriod | null; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(period?.name ?? "");
  const [from, setFrom] = useState(period?.startsOn ?? "");
  const [to, setTo] = useState(period?.endsOn ?? "");
  const valid = name.trim() && from && to && from <= to;
  const plans = period?.plans ?? 0;
  return (
    <Sheet open onClose={onClose} title={period ? period.name : t`New holiday period`}>
      <TextField label={t`Name`} value={name} onInput={setName} maxLength={60} placeholder={t`e.g. carnival holidays`} />
      <div class="grid-2">
        <Field label={t`From`}>{(id) => <input id={id} class="input" type="date" value={from} onInput={(e) => setFrom((e.target as HTMLInputElement).value)} />}</Field>
        <Field label={t`To`}>{(id) => <input id={id} class="input" type="date" value={to} onInput={(e) => setTo((e.target as HTMLInputElement).value)} />}</Field>
      </div>
      {from && to && from > to ? (
        <p class="small warn-text">
          <Trans>The end must be after the start.</Trans>
        </p>
      ) : null}
      {plans ? (
        <p class="small muted">
          {plural(plans, {
            one: "One holiday plan is linked to this period and takes over new dates automatically.",
            other: "# holiday plans are linked to this period and take over new dates automatically.",
          })}
        </p>
      ) : null}
      <Button
        variant="primary"
        size="lg"
        block
        disabled={!valid}
        onClick={async () => {
          const body = { name: name.trim(), startsOn: from, endsOn: to };
          if (period) await api.patch(`/holidays/${period.id}`, body);
          else await api.post("/holidays", body);
          toast(period ? t`Saved. Trainings have been adjusted.` : t`Holiday period created.`);
          onDone();
        }}
      >
        <Trans>Save</Trans>
      </Button>
      {period ? (
        <Button
          variant="danger"
          block
          onClick={async () => {
            const periodName = period.name;
            const ok = await confirmDialog({
              title: t`Delete ${periodName}?`,
              message: period.plans ? t`Linked holiday plans keep their dates but no longer follow changes.` : t`The period is removed from the list.`,
              confirmLabel: t`Delete`,
              danger: true,
            });
            if (!ok) return;
            await api.del(`/holidays/${period.id}`);
            toast(t`Holiday period deleted.`);
            onDone();
          }}
        >
          <Trans>Delete</Trans>
        </Button>
      ) : null}
    </Sheet>
  );
}

// Venues ------------------------------------------------------------------------------

export function AdminLocationsPage() {
  useDocumentTitle(t`Training venues`);
  const { data, error, reload } = useQuery<{ locations: (LocationRef & { inUse: boolean })[] }>("/locations?all=1");
  const [edit, setEdit] = useState<(LocationRef & { inUse: boolean }) | null>(null);
  const [adding, setAdding] = useState(false);
  const venue = useVenue();
  const groups: { kind: LocationRef["kind"]; title: string }[] = [
    { kind: "hall", title: select(venue, { hall: "Club halls", pitch: "Club pitches", other: "Club venues" }) },
    { kind: "custom", title: t`Other training venues` },
    { kind: "external", title: select(venue, { hall: "Opponents' halls (from the fixture list)", pitch: "Opponents' pitches (from the fixture list)", other: "Opponents' venues (from the fixture list)" }) },
  ];
  return (
    <AdminOnly>
      <main class="page">
        <TopBar title={t`Training venues`} kicker={t`Administration`} back="/verwaltung" />
        <div class="content">
          {error ? <ErrorBox error={error} onRetry={reload} /> : null}
          {!data && !error ? <Spinner /> : null}
          <p class="muted">
            {select(venue, {
              hall: "The club's halls and other places where teams train. Coaches choose them in their training plans.",
              pitch: "The club's pitches and other places where teams train. Coaches choose them in their training plans.",
              other: "The club's venues and other places where teams train. Coaches choose them in their training plans.",
            })}
          </p>
          <Button icon="plus" onClick={() => setAdding(true)}>
            <Trans>Add venue</Trans>
          </Button>
          {data && !data.locations.length ? (
            <Empty title={t`No training venues yet`}>
              {select(venue, {
                hall: "Add the club's halls first, with address, so everyone finds them.",
                pitch: "Add the club's pitches first, with address, so everyone finds them.",
                other: "Add the club's venues first, with address, so everyone finds them.",
              })}
            </Empty>
          ) : null}
          {groups.map((g) => {
            const items = (data?.locations ?? []).filter((l) => l.kind === g.kind);
            if (!items.length) return null;
            return (
              <section class="stack-sm" aria-label={g.title}>
                <h2 class="section-title">{g.title}</h2>
                <ul class="list">
                  {items.map((l) => (
                    <li>
                      <button type="button" class="list-row" onClick={() => setEdit(l)}>
                        <Icon name="pin" size={20} />
                        <span class="main">
                          <span class="title">{l.name}</span>
                          <span class="sub">{l.address ?? t`Address missing`}</span>
                        </span>
                        <Icon name="edit" size={18} />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
        {edit ? <LocationSheet loc={edit} onClose={() => setEdit(null)} onDone={reload} /> : null}
        {adding ? <NewLocationSheet onClose={() => setAdding(false)} onDone={reload} /> : null}
      </main>
    </AdminOnly>
  );
}

/** A new venue: the club's own hall or pitch, or another place (outdoor pitch, school gym of another club). */
function NewLocationSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const venue = useVenue();
  const [kind, setKind] = useState<"hall" | "custom">("hall");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [mapUrl, setMapUrl] = useState("");
  return (
    <Sheet open onClose={onClose} title={t`Add venue`}>
      <Segmented
        label={t`Kind of venue`}
        value={kind}
        options={[
          { value: "hall", label: select(venue, { hall: "Club hall", pitch: "Club pitch", other: "Club venue" }) },
          { value: "custom", label: t`Other venue` },
        ]}
        onChange={setKind}
      />
      <TextField label={t`Name`} value={name} onInput={setName} maxLength={80} placeholder={select(venue, { hall: "e.g. Sports hall at the school centre", pitch: "e.g. Main pitch", other: "e.g. Club grounds" })} />
      <TextField label={t`Address`} value={address} onInput={setAddress} maxLength={200} />
      <TextField label={t`Map link (optional)`} value={mapUrl} onInput={setMapUrl} type="url" hint={t`https link, e.g. to OpenStreetMap`} />
      <Button
        variant="primary"
        size="lg"
        block
        disabled={!name.trim()}
        onClick={async () => {
          await api.post("/locations", { kind, name: name.trim(), address: address.trim() || null, mapUrl: mapUrl.trim() || null });
          invalidate("/locations");
          toast(t`Venue added.`);
          onClose();
          onDone();
        }}
      >
        <Trans>Add venue</Trans>
      </Button>
    </Sheet>
  );
}

function LocationSheet({ loc, onClose, onDone }: { loc: LocationRef & { inUse: boolean }; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(loc.name);
  const [address, setAddress] = useState(loc.address ?? "");
  const [mapUrl, setMapUrl] = useState(loc.mapUrl ?? "");
  return (
    <Sheet open onClose={onClose} title={t`Edit venue`}>
      <TextField label={t`Name`} value={name} onInput={setName} maxLength={80} />
      <TextField label={t`Address`} value={address} onInput={setAddress} maxLength={200} />
      <TextField label={t`Map link (optional)`} value={mapUrl} onInput={setMapUrl} type="url" hint={t`https link, e.g. to OpenStreetMap`} />
      <Button
        variant="primary"
        size="lg"
        block
        onClick={async () => {
          await api.patch(`/locations/${loc.id}`, { name: name.trim(), address: address.trim() || null, mapUrl: mapUrl.trim() || null });
          invalidate("/locations", "/events");
          toast(t`Saved.`);
          onClose();
          onDone();
        }}
      >
        <Trans>Save</Trans>
      </Button>
      {loc.kind !== "hall" ? (
        <Button
          variant="ghost"
          icon="trash"
          disabled={loc.inUse}
          onClick={async () => {
            await api.del(`/locations/${loc.id}`);
            invalidate("/locations");
            onClose();
            onDone();
          }}
        >
          {loc.inUse ? t`Used in a plan` : t`Delete venue`}
        </Button>
      ) : null}
    </Sheet>
  );
}

/** Trainings, games and special events of all teams (src/all-events.tsx). */
export function AdminEventsPage() {
  useDocumentTitle(t`Events`);
  return (
    <AdminOnly>
      <main class="page">
        <TopBar
          title={t`Events`}
          kicker={t`Administration`}
          back="/verwaltung"
          actions={
            <a class="icon-btn" href="/verwaltung/termin-neu" aria-label={t`Create special event`}>
              <Icon name="plus" size={24} stroke={2.2} />
            </a>
          }
        />
        <div class="content">
          <AllEvents />
          <p class="small muted">
            <Trans>Tap an event to edit, cancel or delete it. You create games by hand in the team (Team → Create event).</Trans>
          </p>
        </div>
      </main>
    </AdminOnly>
  );
}
