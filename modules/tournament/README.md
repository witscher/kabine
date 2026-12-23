# Tournament

A tournament at a special event: a switch when creating the event, or *Make this a tournament* on an existing one. There are two kinds:

- **Within the club**, such as the Christmas tournament of all youth teams: people check in, the app draws the teams.
- **With other clubs:** the organiser enters the teams by name, without players. No check-in, and the schedule can be made days before, because guests without the app only have the printout.

The organiser says how many fields there are, when the first game starts and, if there is a limit, when the hall must be free. On the day an in-house tournament is started with one tap and people check in on their own phones. The app then suggests up to three tournaments that fit the people, fields and time, draws even teams and shows schedule, results and tables. While it runs, it stands on the start page of everyone who takes part.

- **For whom:** players of the invited teams, their parents, and the organisers: coaches of these teams, admins, whoever created the event or is named as its organiser.
- **Formats:** everyone against everyone (once, twice or with a final), two groups with a final, with games for every place or with semi-finals, four groups with semi-finals. 2 to 16 teams on up to 6 fields. The organiser can change the number of teams and the length of the games.
- **Who plays:** all invited teams, or only the chosen ones, e.g. the youth when the whole club is invited. The others can watch in the app but do not check in and get no message. With coaches, only those of the teams that play coach.
- **Team size:** what one wants and how far it may go if time is short (handball: ideally 8 to 9 players, at most 11). The suggestions follow it; it can be changed when setting up and right before the draw.
- **With other clubs:** up to 16 teams, the own ones with a tap. The app suggests formats, draws the groups, and the organiser can move teams between groups. As soon as the schedule is made, everyone who sees the event sees it; players of the own team see when they play next. No messages are sent.
- **Trial run** (within the club)**:** until the event begins the organisers can play the whole tournament through: check people in (also everyone at once), draw teams, enter results. Nobody else sees any of it and nobody gets a message. Once the event begins none of it counts any more; it is deleted when the trial run ends or the tournament starts. Only the settings stay.
- **Scoring:** points for win, draw and loss, goal difference or direct comparison first, and an optional limit for high wins. Set per tournament, also changeable while it runs.
- **Teams:** drawn at random, with ages and (from girls' and boys' teams) girls and boys spread evenly. Organisers see the draft first, can swap people and name the teams. With several groups the names say the group: A1, A2, B1. Whoever comes late joins one of the smallest teams.
- **Coaches:** if switched on for the tournament, every team gets a coach. Coaches of the invited teams who check in are coaches by themselves, are given a team by lot and do not play. Before the draw organisers can also let somebody else coach (a guest too), after it choose the coach of a team.
- **On paper:** once the teams are confirmed organisers make an A4 PDF of the schedule, with boxes for the results, and of the teams with their people, by group, to print or send. With other clubs the second part shows the games of every team, the third the tables, empty to fill in or with the results so far. It is made on their device.
- **Guests:** organisers add people who are not in the app, by first name.
- **Stores:** who checked in, in which tournament team, whether they play or coach, and who checked them in; for guests first and last name and age class. Tables `tournaments` (settings, teams' names, schedule, results; no names of people) and `tournament_entries`.
- **Who sees it:** everyone who sees the event, with names as the club shows them (*Administration → Club*). Drafts of the teams only the organisers.
- **Deleted:** names, check-ins and teams seven days after the event; the rest with the event, at the latest at the season change.
- **Notifications:** topic *Tournament: check-in is open, your team*: at the start to everyone invited who has not declined, and once the teams are confirmed to everyone who checked in (and their parents), with their team and first game.

The tournament ends when an organiser ends it, at the latest at 4 am the next morning.

## Code

| File | What |
| --- | --- |
| `module.ts`, `types.ts` | manifest, API shapes |
| `shared/plan.ts` | formats and the schedule: which games, when, on which field (no chance, no database) |
| `shared/rules.ts` | tables, who plays in the later games, the winner |
| `shared/suggest.ts`, `shared/sports.ts` | suggestions; usual team sizes and game lengths per sport |
| `shared/draw.ts` | drawing and swapping |
| `worker/domain.ts` | who may do what, the view, changes guarded by a version, home, clean-up |
| `worker/routes.ts` | `/api/tournament/:id/...`; live updates over the channel `tournament:<event>` (`worker/duties/hub.ts`) |
| `app/print.ts` | the PDF, with the writer in `src/pdf.ts` |
| `app/parts.tsx` | the few questions, also in the form for a new special event (hook `newSpecialEvent`) |
| `app/card.tsx` | the card on the event page |
| `app/pages.tsx` | the tournament, as page `/turnier/:id` and on home (hook `homeTakeover`) |
| `test/` | `rules.test.ts` (every format), `tournament.test.ts` (API); in the browser `e2e/tournament.spec.ts` |

Decisions: `docs/dev/decisions.md`, Tournament.
