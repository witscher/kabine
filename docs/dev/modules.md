# Modules and extension points

Kabine has a small core (events, responses, squads, chat, push) and **modules** a club switches on or off under *Administration → Modules*. A module lives in one folder, `modules/<id>/`. While it is off, it disappears from the app and its API paths answer 404. Contributions are welcome as pull requests: start with [CONTRIBUTING.md](../../CONTRIBUTING.md).

## A module folder

```
modules/carpools/
  module.ts          manifest: id, kind, status, default, dependency, sports, API paths, texts, privacy
  types.ts           API shapes shared by worker and app (optional)
  shared/*.ts        more code used by worker and app, or by the app and the tests (optional, no DOM, no worker APIs)
  worker/index.ts    worker part: routes and hooks (optional)
  worker/*.ts        the module's own worker code
  app/index.tsx      app part: pages and the places it shows up in core screens (optional)
  app/*.tsx, *.css   the module's own app code and styles
  test/*.test.ts     tests (Vitest in the Workers pool)
  README.md          what it does, for whom, what it stores
  README.de.md       the same for clubs in German (without the code details)
```

Both READMEs become the module's page on kabine.dev (`/en/docs/modules/<id>/`, `/docs/module/<id>/`, the id in kebab case; `site/src/docs.mjs`), with a line on where to switch it on taken from the manifest. A section `## Code` stays on GitHub. The app links to these pages with `moduleDocsUrl` (`shared/site-docs.ts`); `test/site-docs.test.ts` checks that every module has both files.

`modules/index.ts` lists the manifests, one line per module. A module may import from a module it `requires`, never from others. The worker and app parts are found by the build (`import.meta.glob`), so nothing else in the core needs to change. Code in `worker/` may only import from the worker, `shared/` and the module itself; code in `app/` only from `src/`, `shared/` and the module itself.

### Manifest (`module.ts`, [`shared/module-api.ts`](../../shared/module-api.ts))

| Field | Meaning |
| --- | --- |
| `id` | Key in the club profile, camelCase. Never rename it: clubs have it stored. |
| `kind` | `feature`, `fixtures` (game schedules from an association's system) or `provider` (a paid service outside Cloudflare). Sources of kind `fixtures` exclude each other per team: the club may switch on several, they form their own group in the settings, and each team picks one (or none). |
| `status` | `stable`, or `beta`: off by default and marked “Beta” in the settings. New modules start as `beta`. |
| `defaultOn`, `requires`, `sports` | State for a new club, a module it needs, the sports it is made for. For a club of another sport the module is not offered and counts as off, whatever is stored (`moduleOn` in `shared/modules.ts`). |
| `paths` | Regular expressions of its API paths. The core answers 404 for them while the module is off. |
| `label()`, `description()` | Switch text in administration (Lingui, English with German translation). |
| `privacy()` | What it stores about people, who sees it, when it is deleted; shown on every installation's privacy page. `null` if it stores no personal data. |
| `notificationTopics` | Topics people can switch off under *Profile → Notifications*; `self: true` for topics about the account itself, not offered per child. |

### Worker part (`worker/index.ts`, [`worker/module-api.ts`](../../worker/module-api.ts))

| Hook | Called | Runs while off |
| --- | --- | --- |
| `routes` | Hono routes, mounted under `/api` | no (404) |
| `cron(env, now)` | every hour (`worker/cron.ts`) | no |
| `eventSummaries` | event lists, data lands in `event.modules[<id>]` | no |
| `eventDetail` | event page, data lands in `event.modules[<id>]` | no |
| `eventPage` | a page of the event list on home, data lands in `page.modules[<id>]` (rows of its own, see `homeList`) | no |
| `eventChanged` | an event was cancelled, restored or moved (start or venue), after the core told its teams | no |
| `calendarItems` | entries in a personal calendar feed (`worker/domain/calendar.ts`, `CalendarItem`) | no |
| `follows` | teams an account follows without belonging to them (fans), for other modules: `moduleFollowedTeams`, `moduleFollowers` in `worker/modules.ts` | no |
| `mascot` | pictures of the club's mascot by slot (result faces, home game day): carried to the app in the club profile, read with `useMascotImage(slot)` from `src/modules.ts`, in the worker with `moduleMascot` | no |
| `participantsLeft` | someone declined or was removed from the squad | no |
| `participantsDropped` | SQL cleanup in the core's batch (automatic squads, withdrawn stand-ins) | yes |
| `personLeaves` | SQL cleanup when someone leaves the club | yes |
| `exportTables` | the module's tables in the admin's data export | yes |
| `exportExcluded` | tables left out of the export on purpose (short-lived data, pictures) | yes |
| `seasonChange` | SQL cleanup in the season change batch | yes |
| `badgeCount` | adds to the number on the app icon (one cheap query, runs for every push) | no |
| `fixtures` | a fixture connector (kind `fixtures`, [connectors.md](connectors.md)) | no |
| `texts` | text messages (SMS) for sign-in codes and reminders (`worker/domain/texts.ts`) | no |

Services of the core a module calls (also in `worker/module-api.ts`):

| Service | What |
| --- | --- |
| `sendMessage`, `messageSender` | a one-way message to accounts the module chooses (the creator of a poll to everyone who voted): shown under *Profile → Messages*, pushed, counted on the app icon until read, deleted after 90 days; fails with `no_recipients` when nobody is left. The module keeps which of its objects a message belongs to in a table of its own (`message_id REFERENCES messages (id) ON DELETE CASCADE`) |
| `sentMessages` | those messages with read counts, never names (`src/messages.tsx` has the form and the list for the app) |

### App part (`app/index.tsx`, [`src/module-api.ts`](../../src/module-api.ts))

| Hook | Shows |
| --- | --- |
| `routes` | own pages (lazy with `lazyPage` from `src/update.tsx`) |
| `tab` | a tab in the bottom navigation |
| `adminMenu` | entries under *Administration* |
| `profileMenu` | entries on the profile page: `place: "actions"` at the top with the messages (the person's own polls), else with what one looks at ("Fan of …") |
| `homeCards` | cards at the very top of the start page for something that waits for the person |
| `eventsTabDot` | the dot on the Events tab while such a card is there |
| `eventCardLine` | a line on event cards on the start page |
| `homeList` | buttons after the team buttons on home, query parameters for the page, rows sorted into the list, a view of its own (`takeover`), a large card in time order with the card of the next event (`card`, which can cover rows of other modules); a plain function with the data of the worker hook `eventPage` |
| `homeTakeover` | stands in for the whole start page while something is going on right now that concerns the person (the tournament on its day), decided from the data of the worker hook `eventPage`; "To the events" leads to the list, with a card back on top |
| `newSpecialEvent` | a switch at the top of the form for a new special event (in-house tournament), with its own fields; saved once the event exists |
| `calendarOptions` | rows under *Profile → My events* (the personal calendar), saved by the module |
| `eventSection` | a section on the event page; with `eventSectionFirst` at the top, if the event is what the module made of it |
| `gameLinks` | links of a fixture module for a game (live ticker, game report) on the "In progress" card, the event page and pages of modules (a `GameRef`) |
| `teamStats` | a view of its own on a team's statistics page next to Training and Games (the helper duties show helpers per family) |
| `myStats` | a card per person and team on "My statistics" (the helper duties show the family's duties) |
| `auditTexts` | sentences for the module's own entries in *Administration → Protocol*, by action code; the worker writes them with `audit()` from `worker/domain/audit.ts`, codes prefixed with the module id (`duties.grant`) |

[`modules/carpools/`](../../modules/carpools/) uses all of the event hooks and is the reference module.

Explanations of a module's settings go behind an info button (docs/dev/design.md, Info buttons): keep the texts in the module folder as functions returning a `HelpText` (`modules/duties/app/help.ts`) and pass them to `SwitchRow info={…}` or `InfoButton topic={…}`. No registry is needed.

## The modules

<!-- Every module of modules/index.ts needs a row; test/modules-contract.test.ts checks it. -->

| Id | Switch | Default | Code |
| --- | --- | --- | --- |
| `duties` | Helper duties | on | `modules/duties/` (duty rules and live channel stay in the core, see its README) |
| `carpools` | Carpools | on | `modules/carpools/` |
| `handball4all` | Game schedule from handball4all | on | `modules/handball4all/` (fixture connector, see [connectors.md](connectors.md)) |
| `sms` | SMS | off | `modules/sms/` (text channel for the core, see its README) |
| `handballnet` | Game schedule from handball.net | on | `modules/handballnet/` (fixture connector, syncs weekly by itself) |
| `polls` | Polls | off (beta) | `modules/polls/` |
| `fans` | Fans | off (beta) | `modules/fans/` |
| `gameday` | Home game day | off (beta) | `modules/gameday/` |
| `mascot` | Club mascot | off (beta) | `modules/mascot/` (pictures for other code through the hook `mascot`) |
| `sams` | Game schedule from SAMS | off (beta) | `modules/sams/` (fixture connector for volleyball, fetched by the server, syncs weekly by itself) |
| `tournament` | Tournament | off (beta) | `modules/tournament/` |

## Adding a module

1. `npm run new -- module <folder> --label "Name" --label-de "Name"` creates the folder from `templates/module/` (manifest with `status: "beta"`, `defaultOn: false`, a route, a page, a test, a README), registers it in `modules/index.ts` and adds a row below. Connectors: `npm run new -- connector <folder> --vendor "Name" --domain example.org`.
2. Put routes and hooks in `worker/index.ts` (`defineWorkerModule`), screens in `app/index.tsx` (`defineAppModule`). Every route path must match the manifest's `paths`; the contract test checks that and that each route answers 404 while the module is off.
3. Check permissions on the server with the helpers in `worker/auth/actor.ts` (`requireCoach`, `isCoachOf`, `actsFor`, `requireAdmin`). Names and decline reasons only go to coaches and admins of the team.
4. Schema changes are a new file in `migrations/` that runs safely for every club. List the module's tables in `exportTables` and clean them up in `personLeaves` (and `participantsDropped` if they hang on participants).
5. Texts through Lingui, then `npm run i18n` and the German translation (see [translation.md](translation.md)).
6. Tests in `test/`, invented names only. `test/modules-contract.test.ts` runs for every module.
7. A row in the table above and a `README.md` and `README.de.md` in the folder.

`npm run check` must pass.

## Other extension points

- **Sport:** one file in `sports/`, see [sports.md](sports.md).
- **SMS provider:** `modules/sms/worker/provider.ts`, see `modules/sms/README.md`.
- **Fixture connector** for another league system (handball360, nuLiga, SAMS, …): a module of kind `fixtures`, see [connectors.md](connectors.md). Only through permitted access (official API, public export or the association's permission).
- **Language:** see [translation.md](translation.md).
