# SAMS

Game schedules of the German volleyball associations that run their leagues in SAMS: the DVV leagues and most regional associations (Baden, Württemberg, Hesse, Rhineland-Palatinate, Saarland, Saxony, Saxony-Anhalt, Thuringia, Schleswig-Holstein, Lower Saxony and Bremen, Berlin, NRW). Not Bavaria, whose association runs its own portal. A coach pastes the link of the team's calendar or page on the association's website, and from then on the team's games and halls come into Kabine by themselves. Beta, switched off by default.

- **Access:** the public calendar export that every team page of an SAMS association portal offers (*ics export*, `https://<portal>/iCal/team/matches.ical?teamId=<id>&calenderType=ics`), meant for calendar apps, without sign-in. All portals (`www.vlw-online.de`, `<association>.sams-server.de`, …) serve the same calendar for a team id. The CSV export needs a session and is not used, nor are the HTML pages.
- **Fetched by the club's server** (`fetchFrom: "worker"`): the calendar sends no CORS header, so browsers may not read it. The server only fetches from `<association>.sams-server.de` (`dvv.sams-server.de` when the link names another portal), never from the host of a pasted link.
- **Data:** per game the id (a UUID), date and start (local time), home and guest, hall with address. The calendar has **no results, no referee teams and no league table**: results stay empty, a coach applies the template "Referee team" by hand. Games without a time (00:00) are skipped, cancelled ones left out, so Kabine cancels them. No personal data.
- **Samples:** `samples/schedule.json` is an invented calendar (as a JSON string) in the format of SAMS (checked against a real team calendar in December 2026), `samples/links.json` a calendar link of an association host, of a portal with its own domain, and a team page.

Open: whether a team keeps its id in the next season is not known yet. A team in a league and a cup has one id per competition; Kabine links one of them (the league).

## Linking a team

A coach of the team or an admin copies the link once:

1. On the association's website (e.g. *Spielbetrieb* → the league → *Teams*), open the team and its *Matches*.
2. Below the games, copy the link behind *ics export* (or *iCal export*), or the address of the team's page from the address bar. They look like this (the numbers here are invented):

   - `https://vlw.sams-server.de/iCal/team/matches.ical?teamId=99901&calenderType=ics`
   - `webcal://www.vlw-online.de/iCal/team/matches.ical?teamId=99901&calenderType=ical`
   - `https://www.vlw-online.de/cms/home/…/frauen.xhtml?…&LeaguePresenter.teamListView.teamId=99901`

   What counts is the number after `teamId=`.
3. In Kabine open *Team → Settings → Game schedule*, paste it into *Link to the team's calendar at SAMS* (with several sources switched on, choose *SAMS* first), tap *Link schedule* and then *Sync now*.

## How the sync works

- **The club's server fetches, a coach's app triggers it.** At the press of *Sync now*, and by itself once a week when a coach of the team opens the app and the last sync is 7 days old, while the team has games ahead. The server has no timer of its own.
- **The button:** coaches at most once an hour per team, admins at most every 10 minutes per team. Several coaches cause one fetch, not one each.
- **If it fails,** the error shows under *Team → Settings* and *Administration → Game schedules*, and the next app start of a coach tries again.

**How little:** one request per team and week in the season, for a club with 20 teams about 20 requests a week. A calendar app that subscribes to the same calendar fetches it several times a day.

## Code

| File | What |
| --- | --- |
| `module.ts` | manifest |
| `worker/connector.ts` | links, request, parsing of the calendar |
| `worker/index.ts` | registers the connector |
| `samples/` | links and an invented calendar for test/fixtures-contract.test.ts |
| `test/sams.test.ts` | links, parsing, the server fetch |
