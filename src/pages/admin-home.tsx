// Start page of the administration: search, what is still missing ("To do"), four large targets for every day and
// everything else in a few groups, folded to one line each (docs/dev/design.md, Administration).
import { plural, select, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { AdminOverview, PersonRef } from "../../shared/types";
import { legalLinksMissing } from "../../shared/club";
import { useClub, useVenue } from "../club";
import { downloadExport } from "../export";
import { personName } from "../format";
import { Icon, type IconName } from "../icons";
import { useActiveModules } from "../modules";
import { matches, SearchField } from "../search";
import { useMe } from "../session";
import { useQuery } from "../store";
import { Empty, ErrorBox, Spinner, useDocumentTitle } from "../ui";
import { UpdateHint, useUpdateHint } from "../update-hint";
import { AdminOnly } from "./admin";
import { fixtureSyncTitle, useFixtureSources } from "./fixture-sync";

/** `words`: more to find it by, not shown. */
type Item = { href: string; icon: IconName; title: string; sub: string; words?: string; download?: boolean; dot?: boolean };

/** Groups opened on this page: still open when coming back from one of their entries. */
const opened = new Set<string>();

export function AdminPage() {
  useDocumentTitle(t`Administration`);
  const me = useMe();
  const club = useClub();
  const [search, setSearch] = useState("");
  const teams = useQuery<{ teams: { id: number; name: string; kind: "team" | "group"; players: number; coaches: number }[] }>("/teams");
  const overview = useQuery<AdminOverview>("/admin/overview", { refreshMs: 10_000 });
  const groups = useGroups();
  const all = teams.data?.teams ?? [];
  const teamCount = all.filter((x) => x.kind === "team").length;
  const groupCount = all.length - teamCount;
  const coaching = new Set(me.memberships.filter((m) => m.role === "coach").map((m) => m.id));
  const own = all.filter((x) => coaching.has(x.id));
  const daily: Item[] = [
    {
      href: "/verwaltung/mannschaften",
      icon: "users",
      title: t`Teams`,
      sub: !teams.data ? "" : groupCount ? `${teamCount} · ${plural(groupCount, { one: "# group", other: "# groups" })}` : String(teamCount),
    },
    { href: "/verwaltung/personen", icon: "user", title: t`People`, sub: overview.data ? String(overview.data.people) : "" },
    { href: "/verwaltung/sondertermine", icon: "calendar", title: t`Events`, sub: t`Of all teams` },
    { href: "/verwaltung/mitteilungen", icon: "mail", title: t`Send a message`, sub: t`To the club or to teams` },
  ];
  // Found by the search, but without a line of their own: they are part of another page
  const parts: Item[] = [
    { href: "/verwaltung/gruppen", icon: "users", title: t`Groups`, sub: t`Only chat and special events, e.g. coaching team` },
    { href: "/verwaltung/termin-neu", icon: "plus", title: t`Create special event`, sub: t`For one or more teams or the whole club` },
    { href: "/verwaltung/verein", icon: "link", title: t`Group invitation links`, sub: t`Switch team links on or off for the whole club` },
  ];
  return (
    <AdminOnly>
      <main class="page">
        <header class="hero">
          <div class="kicker">
            <Trans>Administration</Trans>
          </div>
          <h1>{club.name}</h1>
        </header>
        <div class="content">
          <SearchField label={t`Search the administration`} placeholder={t`Person, team or setting`} value={search} onInput={setSearch} />
          {teams.error ? <ErrorBox error={teams.error} /> : null}
          {search.trim().length > 1 ? (
            <Results search={search} teams={all} entries={[...daily, ...parts, ...groups.flatMap((g) => g.items)]} />
          ) : (
            <>
              <Todo teamsWithoutCoach={all.filter((x) => x.kind === "team" && !x.coaches).length} overview={overview.data} />
              <ul class="tiles">
                {daily.map((i) => (
                  <li key={i.href}>
                    <a class="tile" href={i.href}>
                      <Icon name={i.icon} size={24} />
                      <span class="title">{i.title}</span>
                      <span class="sub">{i.sub}</span>
                    </a>
                  </li>
                ))}
              </ul>
              {own.length ? (
                <section class="stack-sm" aria-label={t`My teams`}>
                  <h2 class="section-title">
                    <Trans>My teams</Trans>
                  </h2>
                  <ul class="list">
                    {own.map((team) => (
                      <TeamRow key={team.id} team={team} />
                    ))}
                  </ul>
                </section>
              ) : null}
              <section class="stack-sm" aria-label={t`Settings`}>
                <h2 class="section-title">
                  <Trans>Settings</Trans>
                </h2>
                <div class="list">
                  {groups.map((g) => (
                    <Group key={g.id} group={g} />
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
      </main>
    </AdminOnly>
  );
}

interface MenuGroup {
  id: string;
  title: string;
  items: Item[];
}

/** Everything that is not needed every day. New entries of modules come with their module (adminMenu). */
function useGroups(): MenuGroup[] {
  const me = useMe();
  const venue = useVenue();
  const modules = useActiveModules();
  const fixtureSources = useFixtureSources();
  return [
    {
      id: "club",
      title: t({ message: "Club", context: "administration group" }),
      items: [
        { href: "/verwaltung/verein", icon: "shield", title: t`Club`, sub: t`Name, colours, logo, region, legal notice and privacy` },
        { href: "/verwaltung/mail", icon: "mail", title: t`E-mail`, sub: t`How the app sends e-mails` },
        { href: "/chat?alle", icon: "chat", title: t`All chats`, sub: t`Team chats in which you are not a coach or parent` },
        { href: "/verwaltung/einrichtung", icon: "check", title: t`Setup wizard`, sub: t`Go through the setup step by step again` },
      ],
    },
    {
      id: "season",
      title: t`Season`,
      items: [
        { href: "/verwaltung/altersklassen", icon: "star", title: t`Age groups`, sub: t`Birth years of the current season`, words: t`Children in the app` },
        { href: "/verwaltung/ferien", icon: "sun", title: t`Holidays`, sub: t`Edit periods (e.g. carnival)`, words: t`Public holidays` },
        {
          href: "/verwaltung/orte",
          icon: "pin",
          title: t`Training venues`,
          sub: select(venue, { hall: "Club halls and other locations", pitch: "Club pitches and other locations", other: "Club venues and other locations" }),
        },
        ...(fixtureSources.length
          ? [{ href: "/verwaltung/spielplan", icon: "link" as IconName, title: fixtureSyncTitle(fixtureSources), sub: t`Game schedule sync and reminder` }]
          : []),
        { href: "/verwaltung/saisonwechsel", icon: "calendar", title: t`Season change`, sub: t`Once a year, with preview` },
      ],
    },
    {
      id: "modules",
      title: t`Modules`,
      items: [
        { href: "/verwaltung/module", icon: "settings", title: t`Switch modules on and off`, sub: t`What each module does and stores`, dot: !!me.news?.newModules.length },
        // Pages of the switched-on modules (modules/<id>/app, adminMenu)
        ...modules.flatMap((m) => m.adminMenu?.() ?? []),
      ],
    },
    {
      id: "data",
      title: t`Data and technology`,
      items: [
        { href: "/verwaltung/import", icon: "share", title: t`Import / restore`, sub: t`Teams, coaches and players from Excel or CSV lists, or a Kabine backup` },
        { href: "/api/admin/export", icon: "download", title: t`Export`, sub: t`All data as a JSON file, for backup`, download: true },
        { href: "/verwaltung/updates", icon: "refresh", title: t`Updates and maintenance`, sub: t`Installed version, new versions, maintenance mode`, dot: !!me.update },
        { href: "/verwaltung/protokoll", icon: "clock", title: t`Protocol`, sub: t`Who did what: access, leaving, admin rights, members, schedules, cancellations` },
      ],
    },
  ];
}

function Group({ group: g }: { group: MenuGroup }) {
  const dot = g.items.some((i) => i.dot);
  return (
    <details
      class="menu-group"
      open={opened.has(g.id)}
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open) opened.add(g.id);
        else opened.delete(g.id);
      }}
    >
      <summary class="list-row">
        <span class="main">
          <span class="title">{g.title}</span>
          <span class="sub one-line">{g.items.map((i) => i.title).join(", ")}</span>
        </span>
        {dot ? <NewDot /> : null}
        <Icon name="chevron" size={18} />
      </summary>
      <ul>
        {g.items.map((i) => (
          <EntryRow key={i.href} item={i} />
        ))}
      </ul>
    </details>
  );
}

function NewDot() {
  return (
    <>
      <span class="dot" aria-hidden="true" />
      <span class="sr-only">
        <Trans>(new)</Trans>
      </span>
    </>
  );
}

function EntryRow({ item: i }: { item: Item }) {
  const content = (
    <>
      <Icon name={i.icon} size={22} />
      <span class="main">
        <span class="title">{i.title}</span>
        <span class="sub">{i.sub}</span>
      </span>
      {i.dot ? <NewDot /> : null}
      <Icon name="chevron" size={18} />
    </>
  );
  return (
    <li>
      {i.download ? (
        // Button instead of link: the router would intercept the link, the privacy notice comes first
        <button type="button" class="list-row" onClick={() => void downloadExport()}>
          {content}
        </button>
      ) : (
        <a class="list-row" href={i.href}>
          {content}
        </a>
      )}
    </li>
  );
}

function TeamRow({ team }: { team: { id: number; name: string; kind: "team" | "group"; players: number; coaches: number } }) {
  const players = team.players;
  const coaches = team.coaches;
  return (
    <li>
      <a class="list-row" href={`/team/${team.id}`}>
        <span class={`team-badge row-badge ${team.kind === "group" ? "group" : ""}`}>{team.name}</span>
        <span class="main">
          <span class="sub">
            {team.kind === "group"
              ? plural(players, { one: "# member", other: "# members" })
              : `${plural(players, { one: "# player", other: "# players" })} · ${plural(coaches, { one: "# coach", other: "# coaches" })}`}
          </span>
        </span>
        <Icon name="chevron" size={18} />
      </a>
    </li>
  );
}

/** Real gaps only; without any the section is not there. */
function Todo({ teamsWithoutCoach, overview }: { teamsWithoutCoach: number; overview: AdminOverview | undefined }) {
  const me = useMe();
  const club = useClub();
  const update = useUpdateHint(me.update);
  const mainTeams = overview?.openMainTeams ?? 0;
  const items: ComponentChildren[] = [];
  const row = (href: string, icon: IconName, title: string, sub?: string, urgent = false) =>
    items.push(
      <li key={href} role={urgent ? "alert" : undefined}>
        <a class={`list-row ${urgent ? "todo-urgent" : ""}`} href={href}>
          <Icon name={icon} size={22} />
          <span class="main">
            <span class="title">{title}</span>
            {sub ? <span class="sub">{sub}</span> : null}
          </span>
          <Icon name="chevron" size={18} />
        </a>
      </li>,
    );
  if (!club.setupDone) row("/verwaltung/einrichtung", "info", t`Setup not finished`, t`Continue the setup wizard`);
  if (update) {
    items.push(
      <li key="update">
        <UpdateHint {...update} />
      </li>,
    );
  }
  if (legalLinksMissing(club))
    row("/verwaltung/verein", "alert", t`Legal notice or privacy policy missing`, t`Your club is the provider of this app and should link both.`, true);
  if (teamsWithoutCoach)
    row("/verwaltung/mannschaften?ohne=trainer", "whistle", plural(teamsWithoutCoach, { one: "# team without a coach", other: "# teams without a coach" }));
  if (mainTeams)
    row(
      "/verwaltung/personen",
      "user",
      plural(mainTeams, { one: "# player without a main team", other: "# players without a main team" }),
      t`They play in several teams; until then only admins look after their access.`,
    );
  if (overview?.holidaysMissing) row("/verwaltung/ferien", "sun", t`School holidays not loaded yet`, t`Holiday plans of the teams build on them.`);
  if (!items.length) return null;
  return (
    <section class="todo stack-sm" aria-label={t`To do`}>
      <h2 class="section-title">
        <Trans>To do</Trans>
      </h2>
      <ul class="list">{items}</ul>
    </section>
  );
}

const MAX_PEOPLE = 20;

/** Teams, settings and people that match; the list of people is only loaded once somebody searches. */
function Results({ search, teams, entries }: { search: string; teams: { id: number; name: string; kind: "team" | "group"; players: number; coaches: number }[]; entries: Item[] }) {
  const persons = useQuery<{ persons: { person: PersonRef; teams: { name: string }[]; children: string | null }[] }>("/admin/persons");
  const foundTeams = teams.filter((x) => matches(x.name, search));
  // What has it in its name comes before what only mentions it
  const inTitle = (i: Item) => (matches(i.title, search) ? 0 : 1);
  const foundEntries = entries.filter((i) => matches(`${i.title} ${i.sub} ${i.words ?? ""}`, search)).sort((a, b) => inTitle(a) - inTitle(b));
  const foundPeople = (persons.data?.persons ?? []).filter((p) => matches(personName(p.person), search));
  const more = foundPeople.length - MAX_PEOPLE;
  return (
    <>
      {foundTeams.length ? (
        <section class="stack-sm" aria-label={t`Teams and groups`}>
          <h2 class="section-title">
            <Trans>Teams and groups</Trans>
          </h2>
          <ul class="list">
            {foundTeams.map((x) => (
              <TeamRow key={x.id} team={x} />
            ))}
          </ul>
        </section>
      ) : null}
      {foundPeople.length ? (
        <section class="stack-sm" aria-label={t`People`}>
          <h2 class="section-title">
            <Trans>People</Trans>
          </h2>
          <ul class="list">
            {foundPeople.slice(0, MAX_PEOPLE).map((p) => {
              const children = p.children;
              return (
                <li key={p.person.id}>
                  <a class="list-row" href={`/verwaltung/personen?person=${p.person.id}`}>
                    <span class="main">
                      <span class="title">{personName(p.person)}</span>
                      <span class="sub">{[...p.teams.map((x) => x.name), children ? t`Parent of ${children}` : ""].filter(Boolean).join(" · ") || t`No team`}</span>
                    </span>
                    <Icon name="chevron" size={18} />
                  </a>
                </li>
              );
            })}
          </ul>
          {more > 0 ? <p class="small muted">{plural(more, { one: "# more person. Type more of the name.", other: "# more people. Type more of the name." })}</p> : null}
        </section>
      ) : null}
      {foundEntries.length ? (
        <section class="stack-sm" aria-label={t`Settings`}>
          <h2 class="section-title">
            <Trans>Settings</Trans>
          </h2>
          <ul class="list">
            {foundEntries.map((i) => (
              <EntryRow key={`${i.href}${i.title}`} item={i} />
            ))}
          </ul>
        </section>
      ) : null}
      {persons.error ? <ErrorBox error={persons.error} onRetry={persons.reload} /> : null}
      {!persons.data && !persons.error ? <Spinner /> : null}
      {persons.data && !foundTeams.length && !foundPeople.length && !foundEntries.length ? <Empty title={t`Nothing found`} /> : null}
    </>
  );
}
