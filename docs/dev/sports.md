# Sports

A sport profile is plain data in `sports/<id>.ts`. It gives a new club sensible defaults in the setup wizard; admins adjust everything afterwards under *Administration*. Kabine has profiles for handball, football, volleyball and a generic "other sport". Adding one is a good first contribution.

## What a profile controls

| Field | Used for |
| --- | --- |
| `id` | Stored in the club profile. Lowercase, never renamed later. |
| `name` | The sport in the setup wizard, in every language of `shared/i18n.ts`. |
| `scoring` | How a game is scored: `unit` (`goals`, `sets` or `points`: the league table names its difference column after it; volleyball shows sets won and lost) and `closeMargin` (a loss by at most this many is close: the word and the mascot's face next to the result; handball 4, football 1, volleyball 1 set). |
| `seasonStart` | Default first day of a season (setup wizard, season change). |
| `venue` | Where the sport is played: `hall` (handball, basketball, volleyball), `pitch` (football) or `venue` for neutral wording. Texts that name the place (club venues, "hall unavailable", the venue column of the game table) pick their wording from it with ICU `select`; translators write each case. |
| `ageClasses` | Age classes of the federation: code, name per language, `rank` (young to old), `youth`, `ageFrom`/`ageTo` (ages reached in the calendar year the season starts in), `gameMinutes` (how long a game blocks the hall: helper duty blocks, "live" window), optional `requiredDuties` (duty codes every home game of the class gets, e.g. `["referee"]` for a youth referee, see docs/dev/design.md, Qualifications), optional `child` (what players of a youth class may do in the app themselves: `account`, `respond`, `chat`, `help`; `CHILD_VIA_PARENTS` for the youngest classes, where parents respond and chat; missing: everything allowed). |
| `dutyTypes` | Helper duties the club starts with: `onsite` at the game or a `task` around it, who may take it (`whoParents`, `whoPlayers`, `whoCoaches` of the game's team, e.g. volleyball players who referee themselves, or with `whoQualified` the people an admin approved for it from all teams, such as youth referees), whether a note is allowed (which cake) or prior knowledge is needed (timekeeper; `skillGrant: "admin"` when an admin approves it). `DUTY_KIOSK` and `DUTY_SHIRTS` in `shared/sport-api.ts` are shared by most sports. |
| `extraHomeTemplates` | Optional further templates with the age class codes whose teams get them as home template in the setup, e.g. `ADULTS_HOME_TEMPLATE` (only washing the shirts for the adults). With an empty list the template is only offered: volleyball's "Referee team", which a coach applies to a game where the team referees. |
| `teamShorts` | Optional short codes for team names in small labels (the ball of a game row in the event list): words at the start of a team name and their short form, in every language clubs name their teams in, e.g. `{ word: "Men", short: "M" }` turns "Men 1" into "M1". `ADULT_TEAM_SHORTS` in `shared/sport-api.ts` has the common adult teams. Names without a match keep their short form ("wD") or become initials ("Erste Mannschaft" → "EM"). |
| `homeTemplate`, `awayTemplate` | Duties every home or away game gets: duty code, number of slots, minutes before kick-off and after the end. |

Fixture connectors are not part of the profile: a connector module names the sports it serves in its manifest (`sports` in `modules/<name>/module.ts`).

## Adding a sport

```sh
npm run new -- sport basketball --name "Basketball" --name-de "Basketball"
```

This creates `sports/basketball.ts` from `templates/sport/sport.ts` and adds it to `sports/index.ts`. Then:

1. Fill in the age classes of the federation you know (say which one in the comment at the top, e.g. "Deutscher Basketball Bund"). Only the youngest class may be open downwards (`ageFrom: null`), only the oldest upwards; the ranges must follow each other without gaps.
2. Add the typical duties at a home game (scorers' table, 24-second clock, referees) and the templates.
3. Write the names in every language; they are part of the profile, not of the `.po` catalogs.
4. `npm run check`. `test/sports-contract.test.ts` tells you what is missing or inconsistent.

Example of an age class and a duty:

```ts
{ code: "U14", name: { en: "Under 14", de: "U14" }, rank: 2, youth: true, ageFrom: 12, ageTo: 13, gameMinutes: 90 },
{ code: "table", name: { en: "Scorers' table", de: "Kampfgericht" }, mode: "onsite", whoParents: true, needsSkill: true },
```

Sports differ between countries. If your federation's classes differ from an existing profile, say so in the pull request; a profile per country (`basketball-de`) is fine.
