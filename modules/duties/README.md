# Helper duties

Parents (or the players themselves) sign up for duties at home games, special events and club events: cake and bar, timekeeping, washing shirts. Coaches choose a duty plan per team, organisers of special events plan their own duties. Reminders go by push, e-mail or, with the SMS module, text message.

- **Stores:** who takes on which duty at which game or event, optional notes (e.g. which cake), duty preferences and "I can do this" skills, approvals by admins (e.g. youth referees, also for children) and the links that grant them (hashed), the duties every home game of an age group gets, which teams the helpers of a template line or time block come from (and, when teams take turns, which team is in charge and whether its chat was told), which reminders were sent, the info for helpers of an event (a free text by those who manage its duties, column `events.helper_notes`). Tables `duty_types`, `duty_templates`, `duty_template_items`, `event_duties`, `duties`, `skill_consents`, `skill_grants`, `skill_grant_links`, `age_class_duties`, `duty_notifications`.
- **Reads, besides:** the birth year of the person who would do a duty marked "adults only" (no new data).
- **Who sees it:** the helpers of the team see names as the club shows them (*Administration → Club*); coaches and admins in full. The personal calendar link only contains one's own duties and those of one's children. The info for helpers: whoever sees the event's helper plan.
- **Deleted:** at the season change; future duties and approvals when the person leaves the club (hook `personLeaves`); the info for helpers with its event, at the latest at the season change.
- **On the device:** which info for helpers was already shown (`kabine-helper-info-seen` in localStorage: event numbers and a short fingerprint of the text, not the text).

## Helpers tab

Without a selection the tab lists the events of all the person's teams together (`GET /api/duties?teamIds=1,2`, an event of several teams only once), each with its team badge; a tap on a team filters, a second tap clears it, as in the events list. The youth referee view is a list of its own. Top helpers only show for a single team. A link from an event (`/helfer?mannschaft=<team>&spiel=<event>`) selects that team and scrolls to the event.

## Duties and the duty plan

*Administration → Helper duties* has three tabs:

- **Duty plan** (`duty_templates`): which duties a game gets, with time, slots and **who helps**. Coaches choose a plan for home and away games in their team. Duties that age groups bring along (youth referees) are listed below as added automatically.
- **Duties** (`duty_types`): *what* there is to do: name, shift on site or task, note, prior knowledge, adults only, "helpers wanted".
- **Approvals**: who may take duties an admin approves.

A **task** is done outside the event: ready by its start, or after it. A **shift** has a start and an end.

Switches on a duty:

- **Send "helpers wanted"** (`notify_open`, on by default): off for duties where the message would reach too many people. When only one duty is wanted, the push names it ("Wipers wanted · Men 1").
- **Adults only** (`adults_only`): whoever is under 18 by birth year cannot sign up, is not assigned (400 `adults_only`) and gets no "helpers wanted". No birth year counts as adult; whoever does the duty counts (a parent for their child's team, the child when it helps out).

Admins can **merge** a duty into another of the same kind (`POST /api/admin/duty-types/:id/merge`): plan lines, blocks, entries, consents, approvals, approval links, required duties of age groups and automatic groups move, the source is deleted. Not for types taken by approved people from all teams.

## Who helps

Every line of a duty plan and every duty at an event says it in one sentence, for example "Parents of the team" or "Players of mE and wE, taking turns". It has three parts:

- **Which people** (`who`: parents, players, coaches, club members). Empty in the database means as before the update: the duty type's setting, or the players when certain teams help.
- **From which teams** (`helper_mode`, `helper_teams`): the event's own teams (`default`), certain teams (`teams`), or certain teams **taking turns** (`rotate`, duty plans only).
- **The coach assigns** (`assign_only`): nobody signs up themselves. Coaches, admins and organisers assign people under "Sign someone up", which then lists only people who fit (`?block=<id>`); others are refused (400 `not_in_who`). The person (and the parents of a child) is notified at once and may withdraw. No "helpers wanted", not counted as "helpers needed"; coaches still get the open places.

Players of children's teams are signed up by their involved parents, and the child is the person in the entry. In teams without parents the players take the parents' place. Coaches and admins of the event can always sign up themselves.

**Taking turns:** the team is next whose nearest turn at this duty is farthest away, a team that never had one first; it counts across all lists of the duty. The team is stored on the block (`rotate_team_id`): moved, cancelled or new games do not reshuffle. Managers change it per game within the list, and see a hint when the team has an event of its own at that time. A week before, the team gets one system message in its chat (`rotate_notified`, again after a change); no push to all parents.

The **Help out** list in the Helpers tab (`GET /api/duties/help-out`, `Me.helpOut`) shows upcoming events of other teams with such blocks that name one of the person's teams (taking turns: only when it is that team's turn); plan blocks of the next 60 days are generated for it. An entry through another team (or a duty the coach assigned) makes the other team's event visible to the person, without the participant list.

## Club events

Special events for the whole club (no team) can have tasks and shifts, set when creating the event or added later. Everyone sees all duties; signing up follows "who helps" across all teams (players of a team without parents count as "parents" themselves). Admins and the event's organisers manage them, not coaches of single teams. The Helpers tab shows them under **Whole club** (`GET /api/duties/club`, live channel `/api/duties/club/live`, `Me.clubDuties`), and together with the own teams when no chip is chosen. No "helpers wanted" (it would reach the whole club), reminders to those signed up as usual, "helpers needed" on the event card.

## Managing an event's duties

"Manage duties" (Helpers tab) and "Manage helper duties" (event page of a special event) open the same sheet (`src/duty-manage.tsx`, `GET /api/duties/events/:id/manage`): add duties one after the other, apply a duty plan, change time, slots and who helps, sign people up. Special events show **tasks** and **shifts on site** as two lists; a new one is open to everyone invited until changed. Entries show the block's time. A block can be deleted with its entries after a confirmation that says how many go with it; nobody is notified, as when removing a single entry.

## Info for helpers

Those who manage an event's duties (coaches of the team, admins, creator and organisers) write a text for the helpers at a game or special event at the top of "Manage duties" (meeting point, what to bring, where the key is; at most 1000 characters, `PUT /api/duties/events/:id/helper-notes`, empty removes it). It is stored silently, without a push. Whoever sees the event's helper plan reads it on the event card of the helper plan and on the event page (hook `eventDetail`); under "My duties" a small link "New info" (or "Info" once seen on this device) jumps to the event card. The reminder three days and one day before (push and mail) adds "There is info for helpers, check the app.", without the text.

## After the start

The Helpers tab lists upcoming events only. From the start on, the event page of a game or special event shows the section "Helpers" for good: every duty with the names (own entries bold), read-only, to whoever sees the helper plan of one of its teams (club events: everyone), the managers and whoever (or whose child) has an entry; nobody else gets the section (hook `eventDetail`, `worker/event-page.ts`). Managers add helpers there afterwards, until the season change: "Add helpers" opens the same sheet without duty plan, info for helpers, hiding and deleting the game. Signing up oneself stays closed after the start (400 `game_in_past`), as do the lists of approved people; signing up others (any person or a name, `onBehalfPersonId`/`manualName`) stays open for managers, without a notification. At games only for teams with a helper plan or where duties were set up.

## Qualifications

Duties that need prior knowledge are approved by the person (the app asks "Can you do this?" once when signing up; the answer is in the profile under "I can do this") or by an admin; duties approved by admins can be taken by the approved people from all teams, such as youth referees for the home games of the youngest age groups. See docs/dev/design.md, Qualifications. Routes in `worker/qualifications.ts` (approvals, links, the list per duty type), pages in `app/approvals.tsx` (*Administration → Helper duties → Approvals*, the link page `/freigabe`).

## Deleting a duty type

Admins delete a duty type only when it is used nowhere: in no duty plan, in no age group's required duties and in no time block of any event, past ones included, since those rows and the helpers' entries would go with it (`DELETE /api/admin/duty-types/:id`, 409 `duty_type_in_use` otherwise). Consents and admin approvals to it go with it. *Who takes it* can be changed later: a type taken from all teams that becomes a duty of the team loses its required age groups and fits into duty plans; the way back needs it out of all of them (409 `duty_type_in_template`). `GET /api/duty-types` tells admins where each type is used (`usage`).

## Part of the core

The helper plan shows up in many core screens: one's duties on event cards and in the calendar, "helpers needed" on the event page, the duty blocks of special events. These rules and the live channel therefore live in the core and work while the module is on:

| Core file | What |
| --- | --- |
| `worker/domain/duties.ts` | duty types, blocks, who may take or manage a duty ("who helps", club events, adults only), rotation, one's duties, helpers needed, `Me.helpOut` and `Me.clubDuties` |
| `worker/duties/hub.ts` | Durable Object `DutyHub`: live updates of the plan (binding in `wrangler.jsonc`) |
| `src/duties.tsx`, `src/duty-blocks.tsx`, `src/duty-manage.tsx` | duty chips on event cards, editing the blocks of an event and "helpers from", the "Manage duties" sheet (also on the event page) |
| `worker/routes/setup.ts` | duty types and templates of the sport profile (setup wizard) |

## Code

| File | What |
| --- | --- |
| `module.ts` | manifest |
| `worker/index.ts` | routes, reminders (cron), export tables |
| `worker/routes.ts` | `/api/duties/...`, `/api/duty-types`, `/api/duty-templates`, `/api/admin/duty-...`, `/api/profile/duty-prefs` |
| `worker/event-page.ts`, `app/event-section.tsx` | the event page: info for helpers, helpers from the start on (hooks `eventDetail`, `eventSection`) |
| `app/helper-info.ts` | which info for helpers this device has shown ("New info") |
| `worker/notify.ts` | reminders three days and one day before, "helpers wanted", "<duty> wanted" for approved people, "You are assigned", the chat message for teams taking turns |
| `worker/qualifications.ts` | approvals by admins, links, the list per duty type taken from all teams |
| `worker/stats.ts`, `app/stats.tsx`, `types.ts` | statistics: helpers per family with a reminder, the family's duties (hooks `teamStats`, `myStats`) |
| `app/index.tsx` | "Helpers" tab, admin entry |
| `app/helpers.tsx` | the helper plan |
| `app/admin.tsx` | duty plans, duties, approvals (three tabs) |
| `app/approvals.tsx` | Administration → Approvals, the link page |
| `test/` | API and reminder tests |
