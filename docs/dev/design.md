# Design decisions

The reasons behind behaviour that is not obvious from the code. Newer decisions about Kabine itself are in `docs/dev/decisions.md`.

## Sign-in and security

Sessions live in the cookie `__Host-kabine_session` (HttpOnly, Secure, SameSite=Lax). They slide for 30 days, end after 90 days at the latest, and are extended at most once a day. Unsafe requests with a foreign `Origin` are rejected as CSRF protection.

Passkeys are discoverable credentials (resident keys), so signing in needs no user name. Challenges stay in KV for five minutes.

An invitation token is an HMAC of a nonce with `APP_SECRET`. The database keeps only the nonce and a SHA-256 of the token, so a coach can show a valid link again while the database never holds it in plain text. Team links are valid for 14 days, personal one-time links for 7 days.

The first admin is set up once with a link containing `ADMIN_BOOTSTRAP_TOKEN`. On a fresh installation that page asks for the admin's name and e-mail address; after the first use the endpoint answers 410.

Fonts and icons ship with the app. The Content Security Policy allows connections only to the app itself, to WebSockets (chat and live helper plan) and to handball4all, whose schedule is fetched in the browser (see handball4all).

## Sign-in by e-mail

One mail contains both a code and a link. The link opens in the browser, but an installed app on the iPhone has its own cookies, so there one types the code. The link token sits after `#`, so mail scanners do not fetch and use it up.

Codes and tokens are stored only as hashes, are valid for 15 minutes, can be used once and allow five wrong attempts. At most five mails per address and 20 per IP address go out per hour. The answer to a code request does not reveal whether the address is known.

Only confirmed addresses can be used to sign in, otherwise a typo could give a stranger access. Several accesses may share an address; after the code one chooses which access to use.

The e-mail address is optional on the player, parent and personal links. Whoever uses a passkey does not need one, and a lost passkey is replaced through a personal link from the coach. It is required only for signing in by code and for admins. Joining by code creates no access until the code is entered, so a wrong address locks nobody out.

The last passkey may be removed if a confirmed address exists, and the address may be removed only if a passkey exists.

Mail is off until the club sets it up under administration: its own SMTP server, or Cloudflare Email Sending (Workers Paid plan, binding `EMAIL` added to `wrangler.jsonc` by the club). With the SMS module, the sign-in code can also go by text message to a confirmed mobile number.

## Events and responses

Events are stored as local wall-clock time `YYYY-MM-DDTHH:MM` in the club's time zone (club profile), technical timestamps as UTC ISO strings. A small time module (`worker/lib/time.ts`) converts deadlines with `Intl`, including daylight saving changes.

Trainings are generated 70 days ahead, at most once a day (hourly cron or the first request for events). Single events that were cancelled or moved are detached from their plan and never overwritten by it.

Inactive and away long-term are derived when reading, not stored as responses. Only real accepts and declines are stored, so changes to plans and absences stay consistent without follow-up work.

A reminder goes out 24 hours before the decline deadline to everyone without a response; for games only after the squad is published. Decline reasons are deleted 60 days after the event (cron at 3 am).

## Event list on home

The buttons at the top are the own teams and the children's teams (with parents involved). Each switches its team on and off and the list is the sum; all are on by default and a new team is on, because only the switched-off team ids are stored, per device in localStorage (`kabine-home-list`, with the kind chip). With everything off the list says "Nothing selected", and the line under the greeting always says what is shown. A module can add its own button after the teams (e.g. a star for followed teams) and its own rows, which only need a start time (`ListButton`, `ListRow` in `src/pages/home.tsx`). Under the period switch, always visible, the chips for the kind: all, training, games, other (special events). The server filters both (`GET /events?limit=…&teams=all|none|1,2&show=…`, `loadEventPage`), inside the batch query, so "More events" pages through the selection and a narrow selection does not read the whole season. Club-wide events stay as long as any team is on.

Game rows show the short title "SVM 2 – Opponent" (club abbreviation, the team level from the second team on, `shortGameTitle`) and the team inside a ball on the right (`src/game-ball.tsx`): filled yellow for an own team, outlined for other teams (for modules), grey and struck through when cancelled. A small mark on the ball, drawn as SVG so it sits centred, says what oneself (or the child) has to do: tick for accepted or nominated, red cross for declined, question mark for open or "squad follows", dash for inactive, away or not nominated; with several children or for coaches a count such as "2/3". The team in the ball is a short code from the sport profile (`teamShorts`, e.g. "Men 1" → "M1", "Alte Herren" → "AH"; short names such as "wD" stay, long ones become initials). Home games get a yellow "Home" tag before the title, the same on light and dark rows.

The large card of a game shows the short title, with the team as a label after the date, and has a dark body like the game rows (the head stays yellow, a dark head means "running"): `.game-card` redefines the colour variables on its body, so boxes, pills and tiles adapt; buttons get their own rules there. A tap anywhere on a large card (player and coach variant) opens the event; buttons, links, fields and open sheets keep their own action, selected text opens nothing, and keyboard and screen readers keep the date link (`useOpenOnClick`). The hint to decline in good time is only on the event page. Whatever in the list starts before the large card (an unconfirmed optional training in the morning) is shown above it (`splitAtCard` in `shared/home-list.ts`).

The location of an event (venue name in the event page's header, the address in the game info, the venue on the fans module's game page) is a button that opens a small sheet: the device's map first (Apple Maps on iPhone, iPad and Mac, the `geo:` chooser of all installed map apps on Android, OpenStreetMap elsewhere), then Google Maps, then "Copy address" with the venue's name before the address (halls often have no house number). Plain external links with the venue's name and address only; nothing is loaded from a map service inside the app. Without an address only a stored map link, without either the venue is plain text (`src/location.tsx`, `shared/location.ts`). Double tap does not zoom (`touch-action: manipulation` on `html`); pinch zoom stays.

Modules add buttons after the team buttons and rows of their own (`homeList`, docs/dev/modules.md). The fans module adds a star for the games of followed teams and, if the person turned it on, a button with the club's abbreviation for all games of the club, which stands in for the selection while it is on (team buttons look off, no chips). Fan games are dark game rows with the team in the outlined ball, linking to the game page instead of the event page; a fan game in progress is a taller dark tile with the slow light sweep of today's events (off with reduced motion), *Game in progress* with a pulsing dot and the live link below the row, because a button may not sit inside a link.

## Parents

Admins link parents and children directly under Administration → People, for example to correct a wrong link. Unlike unlinking by a coach, the parent person always stays, even without a remaining child, so a correction never deletes an access.

Whether parents are involved is a switch per team ("Include parents"). New youth teams start with parents, adult teams without. Without parents, parents do not see the team's events, do not respond for their child, are not in the chat and get no push messages for that team. Parental permissions do not apply there.

For an event, the teams that count are those of the event in which the child is a member. If the child stands in for another team, its own teams count. Where there is no team (permissions, notification settings), one team with parents is enough.

## Children in the app

What players of a youth age class may do themselves has three levels, and each can only restrict further: the age class (admins, *Administration → Age groups*: own access, respond, chat none/read/write, answer stand-in requests), the team (coaches, *Team → Settings*, e.g. a chat with parents only; a value looser than the age class is refused) and the parents' permissions per child within both. Adult classes and groups are never limited; coaches and admins neither. Without an own access a child can do nothing themselves either (no player link, older player links stop working, no personal link unless an admin makes one); the parents respond and are in the chat, chat push and badge skip the child. A child with an access through another team sees this team's events but cannot respond or chat there. For an event the teams of the event in which the player plays count, otherwise the event's teams; one that allows is enough. The team level is only offered with parents in the team; an admin who saves a class without own access gets a hint for teams without parents. The defaults come from the sport profile (youngest classes without own access); existing clubs kept everything allowed. `worker/domain/child-limits.ts`, `childLimitAllows` in `worker/auth/actor.ts`.

Switching parents off withdraws open parent links and disconnects parents who are in the chat at that moment. The links between parents and children stay and apply again when the team is switched back; old invitation links do not come back to life.

## Saving

One rule for every screen, so nobody has to guess whether something is saved:

- **Switches, choices (`Segmented`), selects and checkboxes on a settings screen save at once.** Their `onChange` returns the promise of the API call; `SwitchRow` and `Segmented` (or `useSaving` with `SavedNote` for other controls, `src/ui.tsx`) then lock the control while it saves, show "Saved" with a tick for two seconds, and on an error show the error and leave the control as it was. No extra "Saved." toast; a toast only when it says something more (who is notified, what happens to existing entries). A promise that resolves to `false` means the person cancelled, e.g. a confirmation.
- **Text and number fields have a button in the same card**, for that card only. It appears once something changed and names what it saves ("Save deadlines", "Save name"). Text fields are never saved on blur.
- **Creating or editing something in a sheet or form** (new event, edit event, new team, new training plan, duty type, the setup wizard) saves everything, switches included, with the main button at the end. There `onChange` only sets state, so no "Saved" appears.
- **Never** both in one card. Filters and tabs are not saving controls.

## Info buttons

Settings explain themselves behind a small "i" instead of in lines under the switch: the button opens a sheet with a plain-language explanation, an example where it helps, and "Got it" (`InfoButton` in `src/ui.tsx`, `SwitchRow` with `info`, `.info-btn`). All core texts live in one place, `src/help-texts.ts` (`HELP`, one entry per setting, built when the sheet opens so it follows the language); a new switch on a settings page gets its entry there. Modules keep their texts in their own folder (e.g. `modules/duties/app/help.ts`) and pass the object to `info` or `InfoButton`.

- A switch or heading with an info button has no sub text and no explanation paragraph any more; both together were redundant.
- Hints that depend on the state (e.g. whether a child already has an account) stay as they are, and so do sub texts of switches without an info button.
- Covered: team settings (decline deadlines, automatic squad, responses visible, helper plan, children in the app), groups (responses visible, include parents), administration (include parents, children in the app per age group, youth referee, full club member, sync reminder), profile (work as admin, calendar), duty types (prior knowledge).

## Coach buttons

Whatever only coaches and other leads (organisers, admins) can do is a coach button, in views that players and parents see too, so a coach sees at a glance what is theirs: a light tint of the club's main colour, a border in that colour and a whistle before the text (`variant="coach"` on `Button`, `<a class="btn btn-coach">` with `CoachMark`, `.btn-coach` in `src/styles.css`). Headings such as "For coaches" get the whistle too (`.coach-head`). The colour follows the club profile, so a club with a yellow main colour gets yellow coach buttons.

- **Where:** the event page (the card "Still to do", remind, undo cancellation, helper time block, add organiser), carpools (change for other drivers, assign people still looking, add driver/passenger, stacked because both no longer fit side by side on a phone), the helper plan ("Manage"), the events list (coach card, coach hints).
- **Not:** own actions (respond, "I'm driving"), pure coach and admin areas (team, administration) and sheets a coach button opens: there the mark would only be noise. Destructive actions (cancel, delete) stay red.

## Event page for coaches

Coaches open an event to see who comes. For them (`canManage`) the page starts with two numbers, who is in and who is missing (declined, absent, inactive), then the missing with their reason, then those in. A third number and "Remind" appear only when someone has not answered. The own response, information, "In charge" and modules follow below. Players and parents keep their order, and reasons still leave the API only to coaches.

- **One menu at the top right** changes the event, the same for trainings, games and special events (`eventActions` in `src/pages/event.tsx`). It lists only what is allowed: move (training), edit and delete (special events, games created by hand), cancel (all). Without anything to do there is no menu.
- **"Still to do" before a game** lists squad, meeting point and helper plan, each line leading there; when nothing is open it is called "Preparation". It uses only what the page has loaded, so coaches who do not help in the team see the helper plan without a number of free places.
- **Games created by hand** (`game.manual`, no `external_ref`) can change opponent, home or away, day, time and venue; the team is told and helper duties move along. Games from a schedule follow their source.

The team page has four equal shortcuts (event, training, invite, statistics) and then the roster or the events created by hand. Settings (gear) and invitations are views of their own (`?tab=einstellungen&bereich=…`, `?tab=einladungen`), the settings in sections, so the roster is on the first screen.

## App updates

Every build gets an identifier that is served as `/version.json`. The app asks for it when it returns from the background and every 10 minutes while it is visible.

If the app was in the background for at least 30 seconds, it loads the new version without asking. Otherwise a note "There is a new version of the app." with a button appears at the top, so nobody is interrupted while typing.

After a deployment the lazily loaded pages of the old version no longer exist. In that case the app reloads once (guarded against loops per version) or shows a page with a "Reload" button. The service worker answers such requests with 404 instead of the app page.

## Release notes in the app

After an update a card on the events list says what is new (`src/news.tsx`, `worker/domain/news.ts`), until it is marked as read; each account keeps the last version it saw (`accounts.changelog_seen`). Admins see the release notes of `shared/changelog.ts` and the modules they were not told about. Coaches learn about coach features the same way, not through a banner written by hand: an entry can carry `coaches` notes, optionally with an example (`example: "coach-buttons"` shows a coach button next to an ordinary one). Coaches see only versions with coach notes; admins see both. An account without a mark starts with everything seen, so a new club or a new coach gets no backlog; `202611071900_core_coach-news.sql` gave the accounts that existed before it the mark 0.6.0, so existing coaches see the coach notes of the next release.

Players and parents get no card; they find *Help → What's new* (`/hilfe/neu`, `src/pages/whats-new.tsx`). It lists the admin items marked `everyone(…)` in `shared/changelog.ts`, per release, newest first, only releases after the club's start (`startedOn` in the club profile: the day the setup wizard was completed; `202611200400_core_club-started-on.sql` gave existing installations the day of their first access). Unknown start: all releases. When the start is known, the list ends with the app's birth announcement (club short name, day, twinkling stars that stand still with reduced motion). Mark an item `everyone` when players or parents notice it, and write it so that they understand it.

## Offline

The service worker always tries the network first for API data (at most 6 seconds) and remembers the last answer. Without a network it returns that answer with the marker `x-kabine-offline`, and the app shows "You are offline. You are seeing the last loaded state." Sign-in, invitations, e-mail codes, the export and the connection check `/api/health` are never cached.

All files of the current version are listed in `/version.json` and cached after start, so pages that were never opened also work offline. Files of older versions are removed.

Returning to the app after at least a minute reloads the visible view. Pull to refresh from the very top is an own gesture, because native overscroll is off in app mode; it is not available in the chat or while a sheet is open.

The chat history comes over a WebSocket and not through the service worker, so the app keeps the last 100 messages per team itself and shows them until the connection is up. Writing does not work offline.

While offline the app checks `/api/health` every 15 seconds. Once the network is back it reloads everything visible and the session, and looks for a new version.

Only what the account may see anyway is stored, and only on the own device. Signing out or an expired session (401) deletes the stored data.

## Accept and decline

No response counts as accepted. This is not stored but computed when loading: no row in `responses` means accepted, except for inactive players, players away long-term and stand-ins. The rule applies at once to all existing events without a data migration, and new players in the squad are simply in.

Reminders still go only to those whose response is open, which leaves the stand-ins. The parental permission `may_accept` is called "Withdraw declines on their own", because that is all accepting means now.

## Whole team at games

Some youth coaches want every player at every game, to help and to ride along, while only some play. Per team (not for groups) the switch *Whole team at games* (`teams.game_all_players`, off by default) makes every active player of the team a participant of its games: they count as accepted and decline if they cannot come. The nomination only decides who plays.

- `Participant.nominated` (and `nominated` on the coach's participant list): nominated players first, then the team's players with `nominated: false`. Stand-ins and helpers take part only when nominated.
- Counts show before the squad is published; `game.allPlayers` and `game.nominatedCount` (nominated only) tell the app. Marks: "Squad follows" before the squad, then "Nominated" or "Not nominated" (`SquadPill`); the coach's accepted chips show the nominated players dark, the squad page shows declines of players who are not nominated.
- Carpools are open to all participants at once (`mayViewCarpool`).
- Notifications stay with the nominated players, against notification fatigue: game reminders, the short-notice decline push to coaches, and the new-event push.

## Automatic squad

Automatic nominations are real rows in `nominations` that the app keeps in sync: on changes to the core squad, to the setting, to the active status, when someone is removed from the team, after every schedule import and hourly in the cron. Visibility, overlap warnings and reminders then work without special cases.

Manual work wins. When a coach saves a squad by hand, the game is marked `squad_manual` and no longer synced; "Automatic again" lifts that. Switching the automatic squad off leaves squads already nominated in place. Accepted stand-in requests survive the sync.

Three days before the game, everyone nominated who has not declined gets a reminder. If a squad was just published by hand (with its own push), the reminder comes 24 hours later at the earliest.

The default squad size is 20. If the core squad is larger, the app does not cut it but shows the coach a note at the game.

## Mentions and badge count

In teams, only people who have already written in the chat and the coaches can be mentioned. A full member list of the team does not go to everyone, because otherwise only coaches and admins see names. The server checks the mentioned people against this list; one cannot mention oneself, and there are at most 10 mentions per message. Groups are different (see Groups).

`@alle` (the same word in every language, because it is part of the message text) is for moderators only (coaches of the team and admins) and is checked in the chat room. It is stored as a mention of person ID 0 and creates one reference per member in D1; children without read permission do not count for themselves, but for their parents. The push goes to the same people as chat pushes, filtered by their setting for mentions, and replaces the bundled chat push.

The message with its mentions lives in the Durable Object, and a reference in D1 (`chat_mentions`) feeds the badge. Deleted messages and cleared chats remove the references.

Mention pushes go out immediately under their own topic, "Mentions in the chat (@name)", so one can switch off normal chat pushes and keep mentions. If a single new message was already announced as a mention, the bundled chat push is skipped.

The number on the app icon counts unread mentions (read means the chat was shown up to that message), open stand-in requests, for oneself and one's children, and unread messages (Profile → Messages). Children's mentions count only in teams with parents. Every push carries the current number for the account and the service worker sets it; the app also asks `/api/badge` at start, on return and after reading.

## Messages

Information without state that fits no chat ("the caps can be picked up on Saturday") goes as a message: admins to the whole club (every active access) or to selected teams and groups (members, plus parents where parents are involved), under *Administration → Messages*; the creator of a poll (and admins) to everyone who voted in it, on the poll page. Push alone is not enough, because many accounts have none. A message appears under *Profile → Messages* (`/mitteilungen`) with the sender and what it is about ("Ada A. · Caps"), with a push to every recipient (no topic of its own, no e-mail) and counts on the app icon until the list was shown; the Profile tab has a dot and the row a number meanwhile. One-way on purpose: no replies and no direct messages, so there are no conversations between adults and minors. Recipients are fixed when it is sent; the sender is not among them and sees only "3 of 12 read", never names. Co-managing coaches of a poll do not write. Texts up to 1,000 characters; deleted after 90 days, not in the export. Kept off the home screen, which belongs to events. `worker/domain/messages.ts`, `src/messages.tsx`; modules send through `sendMessage` in `worker/module-api.ts`.

## Profile page

The profile has a fixed order, so people learn where an entry is; entries that exist only sometimes drop out in place: messages and the own polls first, the notification card with the install hint right below it (not on the iPhone, where the card already has it), children; then what one looks at (statistics, "Fan of …"), one-time settings (calendar, "I can do this", language), the profile picture, the admin/coach switch; last passkeys and devices, the name, help, privacy and sign out. Admins and coaches have no Help tab, so for them *Help and feedback* stays at the very top. Module entries say where they belong (`profileMenu`, `place: "actions"` for the top).

## Profile picture

Pictures are stored in D1 rather than R2. The browser crops them to 256 × 256 pixels, usually 10 to 30 KB (upper limit 150 KB). No further resource is needed, and deleting them at leaving or the season change goes with the other personal data. Each person has one approved and one waiting picture.

The format is WebP where the browser can produce it, otherwise JPEG (Safari does not produce WebP). The server detects the format from the first bytes, not from the declared type, and serves only these two formats with `nosniff`.

Only the birth year is known. Whoever turns 18 this year counts as an adult, and so does a person without a birth year. For minors the birth year must therefore be filled in.

Any linked parent can approve, even if the team runs without parents, because consent is a legal question and not one of team organisation. Admins can only remove pictures, not approve them.

The picture address contains its version, so the picture under it never changes and is cached privately for a year. The app loads the list of all pictures once and shares it between views.

## handball4all

handball4all is an optional module. The schedule is fetched only in the browser of a coach or admin, never by the server, because the interface blocks automated access. Because the interface is meant for fair use, it is fetched by a fixed rule: by itself on the device of a coach of the team after each game until its result is there (at most twice) and once a week, and by hand (Team → Settings → Game schedule → "Sync now") for games moved or cancelled at short notice, by coaches at most once an hour (`docs/dev/connectors.md`). The server hands out a job for 10 minutes, checks the result and stores it, with the league table from the same response. If the fetch fails, the browser releases the job at once.

Games are matched by their handball4all game ID. The own team is the name that appears in every game. Future games that are no longer in the schedule are cancelled. Fields that coaches maintain (meeting point, notes) are never overwritten by the import.

Match days are recognised by the placeholder "Spieltag …" as home or guest team, without a separate team type. The link needs the club's team ID in the league as usual, and handball4all then delivers all match days. A match day is a home match day if the host is the own team or it is played in one of the club's halls. Duties apply as for games.

Without the module, games are entered by hand or imported from a table (CSV).

## Push and chat

Web Push is an own implementation of VAPID (RFC 8292) and aes128gcm (RFC 8291) on Web Crypto, checked against the test vector of RFC 8291. Push jobs are created only for accounts with a registered device, and devices that answer 404 or 410 are deleted. The VAPID contact is the app's address, never a personal e-mail. Without `ORIGIN` the app remembers the address under which a device registered for push.

Many parents never turn push on and never open their profile. So the home screen asks once per device, in a sheet "Turn on notifications?" about 1.5 s after start (after the start animation, if it runs), when this device can do push, has not blocked it and has no subscription yet (also "allowed but not subscribed"), and the server has a VAPID key; never in the admin views. Its button calls the browser's permission prompt directly (browsers show it only after a tap) and subscribes. "Later" or closing never asks again on that device; the profile keeps the switch. The marker is `kabine-push-asked` in localStorage, nothing on the server. On the iPhone only the installed app can do push, so a Safari tab is never asked; the install hint covers it. `PushPrompt` in `src/howto.tsx`, shared helpers in `src/push.ts`.

Chat pushes are bundled: after the first message the chat room waits 20 seconds and then notifies everyone who is not connected and has not read yet.

Reactions are 👍 ❤️ 😂 😢 👋, one per person and message (a new one replaces the old one, the same one again takes it back), not on one's own messages. Whoever may write may react. Tapping shows the names; former members by name only for coaches. Reactions send no push and are stored in the chat room like the messages.

Until December 2026 admins could send a broadcast into team chats; messages (below) replace it. Old broadcasts still show as a highlighted card with the admin's name, keep their reactions and can be removed by coaches.

Only admins delete a person, never themselves, and confirm by typing the name. This deletes the person with access, memberships, responses, nominations, links and profile picture (ON DELETE CASCADE); parents without another child and without an own role go too. Their chat messages remain as "Deleted person" (also for coaches), their reactions are removed. The normal way out is leaving the club.

By default the chat list of an admin shows only chats in which the admin is a member, coach or parent. All others are under Administration → All chats and do not count for the unread dot. Reading and moderating stay allowed in every chat.

Names in the chat are "Kim M.", with "Coach", "Staff", "Stand-in" or "Parent of …". The gender of a person is not stored. People who left appear as "Former player" to everyone except coaches.


**Unread messages.** The chat list shows the number of unread messages (dark circle in the club colours, "99+" above 99) and below the title in bold "3 new messages · 20 min. ago"; parents keep "as parent of …" as a second line. Rooms with unread messages come first, the newest on top. The count needs no query of its own: messages are numbered per room, so it is the last message id minus the last read one (`unreadCount` in `GET /api/chat/rooms`); deleted and system messages count too. In the chat a divider "New messages" sits above the first unread message from others as of opening the chat (the room sends `lastReadId` with its greeting), and the chat opens there instead of at the end. Someone who never opened the chat gets no divider. Reason: the yellow "new" pill got lost between the yellow team badges and read like "new chat".
## Season and defaults

Age groups come from the sport profile (`sports/<id>.ts`) with ages relative to the start year of the season. They have no gender; a team has an age group, a gender (female, male, mixed) and a level. The playing time and whether home games need a youth referee are properties of the age group. Admins can change the age groups of a season.

Defaults: decline deadline 6 hours, squad at most 20 (see Automatic squad), muting in the chat until lifted. Everything can be changed per team or in the app.

## Helper plan

The helper plan is an optional module and is switched on per team. The "Helpers" tab lists the teams with a helper plan.

Parents, coaches and admins help; players themselves only in teams without parents. In children's teams the parents help, older youths without parent access sign up themselves. Since duty types exist, this is decided per duty type (see Helper duties).

Admins see all teams with a helper plan in the "Helpers" tab. A switch "Own teams / All teams" first shows only their own (as coach, player or parent); under all teams their own come first. The switch appears only if both exist. As with the chats: everyday work first, the overview on request.

The red marker "Helpers needed" in the event overview follows the same rules as the notification "Helpers wanted" (recipients, allowed duties, "I can do this"), but for all upcoming games in the list, not only three days before. Coaches and admins do not get it, they have the management view and the open slots. If the family already has a duty at the game, there is no red marker, so each game shows at most one hint.

Admins who coach a team or have a child in it get the open slots notification only for those teams, even if none of them uses the helper plan. Only admins without any team get it for all teams with a helper plan.

Simultaneous sign-ups are atomic (`INSERT … SELECT … WHERE count < slots`); the second one gets "Sorry, this place has already been taken." (`slot_taken`).

One Durable Object per team (`DutyHub`) only broadcasts "reload" and stores nothing. As a fallback the page polls every 5 minutes while it is visible.

The calendar is a subscription link (webcal) with a personal key instead of a native calendar integration, which would need Google or Apple accounts; an .ics download exists too. Only the hash of the key is stored. Under Profile → My events one ticks training, games and helper duties. The feed is computed with the account's actor, so visibility and parent rules apply exactly as in the app.

Calendar titles group several children by status ("Kim and Alex nominated", "Kim accepted, Alex declined"), so no title is ambiguous. Special events count under training. The meeting point is a separate calendar entry, so parents see when to meet without losing the start time.

The e-mail address of an access may be used for helper plan mails, but only if the person switches it on per topic in the profile (default off). Mails go out with the display name "<club> helper plan". Many parents do not use push, which is why mail is offered. With the SMS module, reminders can also go by text message.

Parent links connect at most two parents per child, admins can link more. This protects against links that are passed on.

## Helper duties

The data model has duty types (`duty_types`), templates (`duty_templates`, `duty_template_items`) and time blocks per event (`event_duties`). Sign-ups (`duties`) belong to a block. A special duty is a duty type with an `event_id`. The sport profile brings the default duty types.

"Who helps" is set per line of a duty plan and per duty at an event (`who`, `assign_only`); the duty type only keeps the value from before as the fallback for rows without one. "Parents" means the parents, or the players themselves in teams without parents. Coaches and admins may always sign up.

"Needs prior knowledge" is a property of the duty type; the consent is given per access (`skill_consents`): the app asks "Can you do this?" once at the first sign-up, and the profile shows it under "I can do this". It is off by default, so nobody becomes timekeeper without being asked. Timekeeper and scorer are the same qualification: the profile has one switch that sets both consents (recognised by the duty type's `code`); internally they stay two.

Templates ("duty plans" in the app) exist only for the whole club. Admins maintain them, coaches choose one per team for home and away games (empty means the default). Times are relative to start and end, so the same template fits games of every age group and special events. Changing or switching a template recreates the blocks of upcoming games without sign-ups; games with sign-ups stay as they are, so nobody is silently removed.

Games get their blocks on demand (`ensureEventDuties`) instead of at import, so sync, games entered by hand and template changes take the same path. `events.duties_generated` remembers what was already created (1 = template, 2 = youth referee), so removed blocks do not come back. `events.duties_anchor` keeps the start time at creation: if a game is moved, all blocks move by the same difference.

A task is a block with start equal to end, a moment before or after the event. There are no minutes, only "Ready by the start" and "After the event", because the exact time does not matter. In the calendar a task lasts 15 minutes.

There is no choice between "myself" and "for my child". The person signing up is always the helper, and a child in the team is linked automatically (the first one if there are several). The choice was hard to understand and its only effect was whether the other parent saw the duty. The exception is the youth referee duty ("Who referees?"), where the child referees itself.

Coaches and admins can sign up any active person of the club, regardless of "Who helps" and prior knowledge (for example an A youth player as timekeeper). The search (`?q=`, from 2 characters, at most 20 results) returns only short name and teams, and only to coaches and admins. The youth referee duty stays bound to the role.

Whoever creates a special event (`events.created_by`) always manages its helper duties, also in the view of a team they do not coach. Coaches, admins and the creator add further organisers (`event_organizers`). Organisers manage only the helper duties (blocks, slots, times, signing people up and off), not the event, the participants or decline reasons. They see the event even without a team, then only with the event information, and they get the open slots notification.

"Full club member" is a hidden attribute that only admins see and set (person detail). It is a link in `club_members`, not a field on the person. Everyone who is assigned as player or coach of a team becomes a member automatically; assigning again sets it again after it was switched off, the season change does not. It matters in two places: only a full member with access can become an organiser, and duty types can have "Who helps: members" (full members who belong to the team, including parents).

Coaches may create a duty type for a single special event. It disappears with its last block and does not show in the club-wide list, so the admins' list stays clean.

The duty type says *what*, the template line and the time block say *from where* ("Helpers from", `helper_mode`/`helper_teams`): as the duty type ("who helps" relative to the event's team), certain teams, or taking turns (templates only). That way a club has one duty type "Stewards" instead of one per helping team. With certain teams the chosen people of those teams sign up (parents, players, coaches); players of children's teams through their involved parents, and then the child is the person in the entry (as for approved children), so the parents are reminded too. Taking turns stores the team per block (`rotate_team_id`) instead of computing it, so moved or new games do not shuffle what teams already planned; the next game goes to the team whose nearest turn at this duty is farthest away, across all lists of the duty. Managers change the team per game and see when it has an event of its own; there is no automatic skip, because a team with a game at 10:00 can still wipe at 14:00. The team in charge is told once in its chat a week before, not every parent by push. Such duties make the other team's event visible to the person doing it, without the participant list (`relatesSql`).

Three switches: *the coach assigns* on the plan line or duty (nobody signs up themselves; the coach's choice is limited to "who helps" so it stays the same rule as signing up), and on the duty type *send "helpers wanted"* (a duty for four youth teams would message every parent before every adult game), *adults only* (the birth year is the only age Kabine knows; one counts as adult in the year of the 18th birthday, no birth year counts as adult, and the person who does the duty counts).

Club events (special events without a team, `club_wide`) can have helper duties. "Who helps" then applies across all teams (no groups), admins and organisers manage, and there is no "helpers wanted", because it would reach everyone in the club. They have a live channel of their own (`DutyHub` key 0; teams are > 0, lists of approved people < 0).

## Qualifications

Some duties need prior knowledge. A duty type with "Needs prior knowledge" says who approves it (`duty_types.skill_grant`):

- **The person** (`self`): they switch it on in the profile under "I can do this" (`skill_consents`, per account), e.g. timekeeper.
- **An admin** (`admin`): only people an admin approved may take it (`skill_grants`, per person, so children without an account can be approved and their parents act for them), e.g. tournament management. Admins approve in the person sheet under "Roles in the club" (one switch per such duty type), on *Administration → Approvals* or with a link. The profile lists one's own and one's children's approvals as information only. People without the approval do not see such a duty in the Helpers tab at all, unless they manage the event or already have an entry in it (e.g. after the approval was taken back). Switching a type from "the person" to "an admin" makes earlier consents count no longer.

`mayTake` checks this for the person who will do the duty: in a team the one signing up, in a list across teams the approved person (oneself or a child). Coaches and admins entering someone else keep ignoring prior knowledge.

**Taken by approved people from all teams** (`who_referees`, `whoQualified` in the code): a duty type approved by an admin can be taken by everyone approved for it, regardless of their team, for example youth referees for the home games of the youngest age groups. This replaces the youth referee role and module of releases before 0.8.0; installations from before 0.8.0 have the duty type "Youth referee" this way. Other sports get referees, scorers or licensed timekeepers the same way, without a module of their own.

Admins can change *Who takes it* later. Turned into a duty of the team, the type loses its required age groups (time blocks already created and the approvals stay) and fits into templates; back to all teams only once no template has it (409 `duty_type_in_template`). New installations get the youth referee as a duty of the team with an admin approval and in no template: each team chooses its home game template, and the profile's further templates (`extraHomeTemplates`, e.g. "Home game adults" with only the shirts) show how. The setup gives them to the teams of their age groups, when the duty profile is applied and when the wizard ends. A club that wants one youth referee list across teams creates such a type with *Approved, all teams*.

- **Required per age group** (`age_class_duties`): home games of the ticked age groups get one block of such a duty each, regardless of the team's helper plan (`ensureEventDuties`, bit 2 of `duties_generated`), from 15 minutes before throw-off to the end of the game. The sport profile sets them (`requiredDuties` per age class), admins tick them under *Administration → Age groups*; the season change copies them.
- **A list per duty type** in the Helpers tab (`GET /duties/qualified/:typeId`, live channel with the negative type id): all upcoming games with such a block, for the approved people (oneself or a child), coaches and admins. Who does the duty is the person in the entry (for a child also `child_id`, so the parents see and are reminded of it).
- **Links** (`skill_grant_links`, `/freigabe#token`, links of the old `/kihasl#token` page keep working): many uses, 30 days, revocable, only the hash is stored. A link creates no person and no access; it only approves people who are already signed in, for themselves or their own child where parents are in charge. It must not open the app to strangers.
- **"<duty> wanted"** three days before to the approved people or their parents who have not signed up yet (topic `duty_referee_open`).
- **A group of all approved people** (`teams.auto_skill`, see Groups).

The migration `202611092330_core_qualifications.sql` turned the youth referee role (`referees`), its links, the age group flag `youth_referee` and the group with `auto_members = 'referees'` into the new tables; a club that had switched the youth referee module off got the duty type archived. The old tables stay for the previous release and are dropped later (`migrations/README.md`). A restore from an export of an older version takes them over the same way (`adoptLegacyQualifications`).

## Players in two teams

One of the teams is the main team (`team_memberships.is_main`): its coaches and admins look after the access, the parents and leaving the club (security.md, rule 21; reasons in decisions.md, Main team). The squad list names it for players whose main team is another one, the player page explains it. Admins change it under *Administration → People → person → Teams and groups*.

When a coach adds a player from another team, the candidates are players of other teams of the same age group (any level) and of the next younger age group with a matching gender, as for stand-ins but without the level restriction. Older players are not offered, so nobody is moved down by mistake. The player's current coaches are informed.

If two games overlap, both squads stay and nothing decides automatically. The nomination shows all overlapping games with team and time. The reminder three days before goes to each person only once per time window (±3 hours).

At the season change the youth teams are formed anew by birth year, with the first team as suggestion; second teams are formed by the admin afterwards. Adult teams stay complete. A person can be assigned to up to three teams.

In the participant list of a joint event, a person is assigned to one team in a fixed order by name (D1 before D2) and labelled with all teams involved.

## Holidays

Holidays are named periods that admins create, change and delete freely, imported ones included. The earlier logic of adding and removing single days was hard to understand.

School holidays and public holidays of the club's country and region (club profile) come from OpenHolidays once per season at the season change, for the whole new season, and replace the list. If the source is not available, the list stays unchanged and can be filled in by hand. There is no regular import, so manual changes are not overwritten. No trainings are generated on public holidays.

Holiday plans are linked to a period (`training_plans.holiday_period_id`) and follow its changes. Own dates in the plan detach it; deleting the period leaves the plan with its dates.

## Admin views

Admins can see the app from another perspective for testing. These views are reached only through the address; the app has no link or hint to them: `?playerview=1` (first own child by first name), `?parentview=1` (oneself without admin and coach rights), `?trainerview=1` (coach of the first own coached team, else of the first child's team; if one coaches it oneself, it is oneself with write access, otherwise the coach with the smallest ID), `?refereeview=1` (oneself without admin and coach rights, approved for every duty taken from all teams such as youth referee, with write access).

The flag sets the cookie `kabine_view` and disappears from the address. The server reads the cookie only for admins and builds the actor from it; for everyone else it has no effect. A red bar names the view and ends it ("End" deletes the cookie).

Player and coach views load the real person, because event visibility is computed in SQL from real team memberships; a simulated role would see nothing.

Views of another person are read only: unsafe API calls end with `view_read_only`, and in the chat one only reads along. Nothing happens in the name of a child or coach. The parent and referee views are oneself with other rights and may write.

The account stays one's own in every view: chat read markers, push devices and settings of the viewed person stay untouched.

## Protected owner access

If another admin account is taken over, it must not take the access of the person who runs the installation. The owner is the person who set up the installation with the setup link. This is stored in the club profile and only the owner can hand the role to another admin (`PUT /api/admin/club/owner`).

For everyone else these actions on the owner are blocked: removing admin rights or changing the admin address, deleting the person, removing the access, leaving the club, creating a personal link, marking as former at the season change. The answer is 403 `owner_protected`. A personal link for the owner can only be redeemed if the owner created it.

What the owner does to themselves stays allowed. Other admins can still change name, teams and similar details, which do not touch the access.

## Attendance after an event

After the start coaches record per participant *present*, *late*, *excused* or *unexcused* (`PUT /events/:id/attendance/:personId`). The entries live in their own table `attendance_marks` (event, person, status, who, when) instead of a new status in `responses`: the player's yes/no stays as it was, the coach's entry wins. There is no reason and no free text.

Without an entry the response counts (`defaultMark` in `shared/attendance.ts`): accepted is present; declined, away long-term and inactive are excused; who did not respond stays open and is listed first as "Still to record". An entry equal to that default is not stored, so the table holds only the differences, for example "declined but came anyway". *Unexcused* is possible only for someone who did not decline; optional participants are only *present*, *late* or *not there*.

*Late* is somebody who was there, but not on time. It counts as present everywhere (`wasThere` in `shared/attendance.ts`) and has its own number in the statistics. In the database it is an addition to present (`attendance_marks.delayed`, `attendance.delayed`), in the API the mark `delayed`; `late` was taken by declines after the deadline. Shown in yellow, not in red like an absence.

The list shows only the name and the state. A tap on a name opens a dialog with the choices and what each means; choosing saves and closes. Buttons in every row were hit by accident while scrolling. No toast after saving: the row shows the result, and a toast would cover the next names. From the dialog, "More about …" leads to the person's other actions (response, inactive).

Coaches record until the end of the day after the event (local time), admins (not in coach mode) the whole season. The attendance record (`attendance`) follows a later entry: present stays present, excused becomes declined, unexcused stays unexcused; an optional participant gets a row only if present, and a short-notice decline is not late if the person came.

Coaches and admins see all entries; the person and their parents see their own entry at their response where it differs from it ("Was there", "Came late", "Excused", "Missed without excuse"). Other players do not get the participant list anyway.

*Unexcused* tells the parents at once: linked parents who are in charge in one of the event's teams (`guardianAccounts` in `worker/domain/notify.ts`) get a push "Mia is missing from training … had said yes, but according to Tina did not arrive", with a link to the event. Not the child itself, not switchable off (it is about safety: parents notice quickly that their child did not arrive), once per event and child (`duty_notifications` kind `unexcused_parents`), also when the coach takes the entry back and sets it again. The attendance list tells the coach.

Past events count who was really there (`EventCounts.present`: accepted or recorded *present* or *late*, without *excused* and *unexcused*): the event page shows "Were there" instead of "Taking part", and the events list shows coaches the number present (people icon) instead of the acceptances.

Entries belong to the events and are deleted with them at the season change. The admin export contains the table. The former table `unexcused_absences` was copied into it and is dropped in a later release (`migrations/README.md`); the old route `PUT /events/:id/unexcused/:personId` stays for app versions still cached on devices.

The event overview has a switch "Upcoming / Past" for everyone. Past events are those visible up to now, newest first; events older than the current season are gone after the season change. Only coaches and admins get the number of marks.

The team labels at the top of the event overview are filters (one team; tapping again lifts it), remembered for the browser session. They appear from two teams on.

## Backup

Restoring uses D1 Time Travel instead of own weekly backups.

The admin export is the backup to keep independently of Cloudflare, once per season. It contains all tables with club data, the chats, the e-mail addresses of the accesses and the profile pictures; credentials stay out. A test makes sure every table is exported or deliberately excluded. Before each download the admin confirms a notice: for backup only, not to be passed on, the copy on one's own computer to be deleted after 30 days at the latest, and the club's managers to be told at once about unauthorised access. Every export is logged as `admin_export` with person and account ID and time in the Worker logs (not visible in the app).

## Attendance and statistics

Who was expected is computed from the current state. For statistics every event is therefore recorded once after its start (`attendance`, marker `events.attendance_recorded_at`), hourly in the cron, at most 150 events per run. Cancelled events are not recorded.

"Absent without excuse" also changes the recorded entry. Other changes after the start, such as responses, do not exist.

At the season change all open events are recorded first and then condensed per person and team name into `season_stats` (training and game totals, present, absent without excuse, late declines, duties, duties taken from all teams such as youth referee). Late counts declines after the deadline. Of the events present, `season_stats.delayed` says how many late. Totals count only events at which the person was expected (not inactive, not away long-term). Only these figures stay over the years; they are deleted with the person.

Record and figures are part of the admin export. The record says for games whether someone was nominated (`attendance.nominated`; with "whole team at games" players who are not nominated take part too).

## Statistics

Built on the attendance record. Two fixed ranges: the last 4 weeks (28 days including today) and the season (from the current season's start, with "data since" while the app is younger).

- **Team** (*Team → Statistics*, `/team/:id/statistik`, coaches of the team and admins, `GET /teams/:id/stats?range=4w|season`): training participation is present / expected, counting only events where the person was expected; away long-term and inactive never count as missing, and whoever was only that in the whole range is listed under "not counted". Whoever came late counts as present, with the number next to it. Late declines and unexcused in red, ranking by participation (switchable to names). A table per training and game, newest first (8 rows, then 20 more each), with how many were really there (stand-ins from other teams included), of how many expected, missing, unexcused and late. Games: an appearance is nominated and present; "present, not nominated" counts separately. Tapping a player opens a sheet with the single events (`GET /teams/:id/stats/persons/:personId`, filter "all / only missed", 15 at a time), never reasons.
- **Helpers** (helper duties module, view through the app hook `teamStats`): duties at the team's events (not those of approved people from all teams), done and already signed up, grouped by family: a player with their parents, siblings with a shared parent are one family (union-find in `teamFamilies`). A duty belongs to the family of its linked child, else of the person, else to "others"; stand-ins' families only with a switch; medals for the top 3. The coach button "Remind these families" sends families without a duty a push (topic `duty_open`, so mail too if chosen) with the share of families that helped already, without names: once a day per team (`duty_notifications` kind `stats_remind`) and only while places are open (`POST /duties/teams/:id/stats/remind`).
- **Own** (*Profile → My statistics*, `/profil/statistik`, `GET /stats/me`): for players and, per child, for parents in charge: present (of which late), missed, of which late or unexcused, for training and games, plus the family's helper duties with the next one (app hook `myStats`, `GET /duties/stats/me`). No comparison with others.

## Live ticker

The app fetches no scores from handball4all and polls nothing. Only when someone taps "Live ticker on handball4all" does the device fetch the team's schedule once (without cookies, without referrer), read the game's ticker key from it and open the handball4all ticker page in the same window. Nothing is stored, neither in D1 nor in a Durable Object. It leaves through a link with `rel=noreferrer`, so handball4all sees no referrer of the app. No new window: a window opened at the tap (before the fetch, as browsers require) stayed blank in the installed app on Android, and one opened after the fetch is blocked as a pop-up. The installed app shows the page in its own view with a close button; in a browser tab "back" returns to the app. Without a key, the team's page opens. One fetch per tap puts no more load on handball4all than a visit to their site and does not endanger the schedule sync.

From the start of the game the event overview shows a "Game in progress" card at the top, and the game shows the "Live ticker on handball4all" button for the playing time of the age group (`game_minutes`). If several teams play, the longest time applies. Without polling the app does not know the real end of the game, so it uses this fixed time. This applies only to teams with a handball4all link.

Afterwards, up to 7 days after the start, the game shows "Game report on handball4all". It works like the ticker: one fetch of the schedule on tap, the report number taken from it, opened in the same window without referrer. handball4all publishes the report about 20 to 30 minutes after the end; until then the app shows a note instead. Nothing is stored.

## Meeting point before the game

Each game has "Meeting point & info": the meeting point as text with quick choices (the club's halls and the venue of the game), the time always entered individually.

The large cards in the event overview show "Meet at 08:45 · Main hall". Coaches see a hint there as long as both are missing.

For games in the next three days without a meeting time, the team's coaches get a push from 8 am, once per game and team (idempotent through `duty_notifications`, kind `meeting`). The time is what matters, because the place is usually the same.

## Special events and own games

There are two kinds. Games without handball4all (friendlies, tournaments) stay games with squad, meeting point, helper duties and game statistics. Special events (photo shoot, party) invite everyone in the team, like a training.

Team → Create event first asks "Game" or "Special event". A new game ends after the playing time of the age group and notifies the players of the team (parents by the usual rules). Administration → Events → + asks the same; there the team of the game is chosen, and a special event can apply to several teams or the whole club.

A special event has an edit sheet with title, date, time, place and info (instead of "Move"). The place is one of the venues or free text for this event only (`src/place-field.tsx`), also for games created by hand. If date, time or place change, everyone is notified; title and info alone are saved silently. Trainings keep "Move". How those invited respond is one question with three answers, and registration per family is a box under "response required" (`src/special-attendance.tsx`), because the modes exclude each other. With "response required" everyone is open until they say yes or no (one tap, no reason); the coach sees yes, no and open by name and can remind. "Respond by" sits below it and always shows, like the box: choosing a day takes that answer.

Administration → Events (`/verwaltung/sondertermine`, `GET /api/admin/events`) lists the trainings, games and special events of all teams by day, upcoming or past, 30 at a time, with filters by team, venue and kind. Admins without a team see the same list on their start page.

The start page of the administration shows, from top to bottom: a search over people, teams and settings; "To do" with real gaps only (setup, update, legal links, teams without a coach, players without a main team, school holidays), hidden when there are none; four tiles for every day; the admin's own teams; and everything else in four groups folded to one line. Pages of modules (`adminMenu`) appear in the group "Modules" and in the search.

In the team, the tab "Events" next to "Squad" lists the upcoming special events and own games of this team.

## Parents set up the child's access

Linked parents create a personal one-time link (7 days) under Profile → Child, for the first access or a new passkey, only in teams with parents. Not for children who are coaches or admins themselves.

A link from the parents does not block existing passkeys; the old one keeps working until the child sets up the new one. Blocking stays with coaches and admins.

## Admin/coach switch

Admins who also coach mostly work as coaches. In the profile they switch "Work as admin" off and see the app like a coach. Admins who are parents (with or without a coach role) get the same switch; without a coach role they then see the app like other parents.

The choice is stored on the account (`accounts.coach_mode`) and applies on all devices. In coach mode the server builds the actor without admin rights, and the admin views are off too. The way back is only the switch, which checks the person in the database, not the actor. The owner protection is not affected. Coach mode only takes effect while the person coaches a team or has a linked child (`loadActor`): an admin who lost their last coach role or child in coach mode would otherwise have no switch to come back.

## Responses visible to the team

Each team has the switch "Responses visible to everyone" (Team → Settings, coaches and admins), off by default. Youth teams usually keep it off, so that declines by others do not cause a domino effect; adult teams often want to see who is coming.

When it is on, players and involved parents who take part in the event themselves or through their child see "Kim M." and the status (accepted, declined, open, absent) for trainings and special events. Decline reasons never. For joint events only if all teams involved have the switch on. Games and club-wide events are excluded; a second switch for games is planned. Team staff always see names and status, never reasons (see `docs/dev/decisions.md`).

## Sharing invitation links

"Share with text" and "Copy text" send a ready text with the player or parent link: what the app is, that the link is meant once per person and only for oneself, a hint for those who already have an access (parents open the link on the device with the app and sign in first), how to install the app, and the expiry date. This prevents duplicate accesses and wrong choices.

## Groups

For circles without training and games (coaching team, youth referees) there are groups: only chat and special events with responses, reminders, push and calendar. No training, no games, no squad, no helper plan, no age group. Parents only if an admin includes them ("Include parents", off by default), for example for a youth group across teams: then linked parents see its special events for their children, respond for them and are in the chat, as in teams; there are no parent invitation links for groups, parents are linked through the child's team. A group of approved people always stays without parents. In the UI the members are "Members" and "Leads" (internally `player` and `coach`).

A group is a row in `teams` with `kind = 'group'`. Chat, push, unread counters, `@alle` and special events work unchanged. Team features reject groups with `group_not_supported` (`requireTeam`).

A group can have automatic members (`teams.auto_skill`): everyone an admin approved for a duty type, e.g. all youth referees, without parents. They are synced on every approval change and nightly in the cron and cannot be assigned by hand. Admins assign the leads by hand as in any group; before 0.8.0 all admins were leads of the youth referee group automatically, so an admin could not leave it (not even in coach mode). Existing leads stay.

At the season change groups do not appear in the assignment; their members and leads stay. The chat is cleared as for teams.

In groups, @ suggests all members and leads, also those who never wrote. In teams it stays with coaches and people who have written (protection of the children).

Admins create groups under Administration → Groups; there and on every group page the difference to a team is explained. Admins assign the members; leads create special events and moderate the chat.

## Last activity

Admins find orphaned accesses under Administration → People: "active today", "active 12 days ago", "Access never used", "no access", the filter "Not active for over 60 days" and the sort order "Last active".

This is not a personal field but a technical date on the access (`accounts.last_seen_on`), to the day only (local date), visible only to admins. It is set at sign-in and at the at most daily extension of the session, so it costs no extra writes per page view.

## Maintenance mode

During larger actions (migrations, data changes) only admins get into the app, so nobody writes into a half-converted state. Admins see a red banner.

The switch is a command (`npm run maintenance:on` / `maintenance:off`), not part of the app, because it belongs to deployments. The value lives in KV instead of D1 so it applies regardless of the database schema; KV caches it for 30 seconds per location, so it takes effect after about a minute at most.

Cron runs pause, so no reminders go out from a half-finished state; the next run catches up. The push queue keeps running for the admins' actions.

Everyone else sees a fixed notice. The page checks every 20 seconds and returns by itself. The notice page has no sign-in button; admins sign in beforehand.

## Carpools

Carpools are an optional module for away games (`kind = 'game'`, `is_home = 0`), without fixed assignment: drivers offer free seats, passengers book themselves or wait.

As an exception to the name rule, nominated players, their responsible parents, coaches and admins see drivers and people looking for a lift as "Kim M." with the number of seats, also in the chat note the day before. Without names nobody can arrange pick-up and meeting place. Team members who are not nominated see nothing. Players and parents see carpools only after the squad is published.

Nominated players (stand-ins too) who have not declined and are active can look for a lift, and so can the coaches of the teams involved. Coaches can also drive. There is one request per person and game with 0 to 2 companions (for players, their parents), so 1 to 3 seats. Only the number is stored, not the names of companions.

There is one offer per person and game, with 1 to 8 free seats besides the driver's own passengers. The offer belongs to the person, not to the access, so coaches can enter parents without the app. Whoever drives does not look for a lift for themselves or their child, and the other way round (`409 carpool_family`).

Booking is atomic through a conditional `UPDATE`: whoever books first gets the seat, otherwise `409 carpool_full`. The driver gets a push "Kim M. + 1 is riding with you". A new request while seats are free sends no push, because the free seats are offered right away.

Drivers can reduce seats, take passengers out or withdraw the offer. Going below the bookings requires choosing whom they no longer take (`409 carpool_overbooked`). Those taken out are looking again and get a push; the same offer is not announced to them as free again.

When an offer is new, gets more seats or seats become free, everyone waiting whose need fits gets a push, at most once per pair of offer and request (`duty_notifications`, kind `carpool-match`). IDs use `AUTOINCREMENT`, so a new offer never inherits the mark of a deleted one.

Coaches of the teams involved and admins can do everything for others: drivers (nominated players, their responsible parents, coaches), requests, bookings, taking people out. Many teams still arrange lifts in a messenger group while parents are being set up. Pushes go to the people concerned with "(entered by Alex)", not to the coach.

Whoever declines or is taken out of the squad by the coach loses the request; a booked driver gets a push and free seats go to those waiting. The automatic squad, a withdrawn stand-in and leaving the club delete silently.

On the calendar day before the game, from 10 am and from 6 pm, each team gets one system message in the chat with the names of those still looking, only if someone is looking, at most 300 characters. System messages do not trigger chat pushes.

Carpools have their own topic under Profile → Notifications.

The large game card in the event overview (not the small rows) shows "Carpools (taken/offered)" as soon as the game has an entry, plus "· n are still looking" for those without a seat. It is shown only to those involved, as in the detail view.

If a family member drives (parents, children, siblings), the whole family counts as covered: nobody in the family is offered a request, and the server rejects one (`carpool_family`). This also holds when a minor player offers the seats. There is at most one request per family; other family members ride along as companions. Companions are offered with the parents' names ("Kim M.", only for the own family and for coaches), but still only the number is stored.

## Database read load

D1 bills every row a query touches, not only those returned, and the free plan has a daily limit per account. A few queries caused most of the reads, so they were rebuilt.

The event list first collects the events that could be visible at all: teams of the person and their children (any role), nominations, stand-in requests, duties, organised, self-created and club-wide events. Only then does it apply the unchanged visibility check. The preselection is a superset, so the result stays the same; it uses the same people as the check and not the roles on the actor, because the admin views remove coach roles there. `MATERIALIZED` and `CROSS JOIN` are needed, otherwise SQLite walks all events in the range again. There are two groups because D1 allows at most five parts per `UNION` (`CANDIDATES_CTE` in `worker/domain/events.ts`).

Indexes cover event kind with start (special events in the helper plan), creator, club-wide events, duties by person and event and by child, and the events of a team. There is no `ANALYZE`, so the query plans are the same locally and in production.

A comparison test (`test/visibility.test.ts`) checks for many roles, ranges and filters that the fast query returns exactly the same events as checking every event. A second test (`test/query-plans.test.ts`) records the statements actually run by the event list, the helper plan and one's own duties, and checks their query plans: no scan of all events (`SCAN events`) and no range over `events_starts`. Rows read cannot be measured locally, Miniflare always reports 0.

The "Helpers" tab polls only every 5 minutes; changes arrive at once over the live connection anyway.

The event overview loads 20 events per section, and "More events" loads 20 more each time. Upcoming has no date limit (the season change deletes old events), past is newest first. The server filters relevance and team, so 20 are always 20 matching ones. The team filter applies after visibility, not through `teamId`, otherwise admins would see all events of the team. The preselection is sorted by date and limited before the check, so the visibility check runs only for the next events. A page never ends in the middle of a day. The next own event for the large card (at most 70 days ahead) and open stand-in requests come separately, so the page for coaches without own events does not grow to 70 days again. The loaded list is kept when opening an event and coming back, and stays in place while loading more. Offline the app filters the last loaded list itself. Without `limit`, `/events` answers as before (range, older app versions). See `worker/domain/event-page.ts`.

Data that rarely changes stays in memory per Worker instance (`worker/lib/cache.ts`): teams with their age group, the limits of age groups (read on every request), all player and stand-in memberships with names, all parent links, and the club-wide duty types. Before, every event list read the memberships and parent links of its teams again, a quarter to a third of all rows read. The cache works with version numbers, not with an expiry time: triggers in D1 bump `cache_versions` on every change (`ref`, `roster`, `duties`, migration `202611191400_core_cache-versions.sql`), also on changes made directly in D1, and every use reads the versions along (one small query, mostly in the same batch) and loads again only when one differs. So no instance ever shows an old state; the random start value keeps a database set up anew from matching an old cached state. Cached values are frozen. Sessions and permissions are still checked fresh on every request. Not Durable Objects or KV as a cache: a second copy of the data to maintain, or up to 60 seconds late. The helper duties of games (`ensureEventDuties`) remember per version `duties` which games needed nothing and skip the query until something changes. Since triggers write rows, `meta.changes` of D1 counts them too: count the rows of a statement with `RETURNING` (only "changed or not" is safe with `meta.changes`).

`npm run d1:stats` (or `-- 7d`, `--env demo`) reads D1 insights: queries, rows read per day against the free plan, and the queries that read most.

## Protocol

*Administration → Protocol* (`/verwaltung/protokoll`, admins only) lists who did what to whom and when, for actions with a large effect: access removed, personal link (with "previous devices signed out" when an access exists, and whether it also removes the e-mail address), a personal link used on an existing access (written by the app, with the new e-mail address shortened to "li…@example.org" if one was set), leaving the club, person deleted, admin rights granted or taken, members added or removed (stand-ins and coaches too, a list import as one entry), set inactive and active, parent link set or removed, game schedule linked or removed, a schedule sync with new, moved or cancelled games, event cancelled or the cancellation taken back, special event deleted, team or group deleted, season change, export. Everyday things (responses, squad, chat, helper duties) are not logged. It is the counterpart of the trust model (docs/dev/security.md): coaches act without asking, and what they did stays traceable.

Table `audit_log`: time, actor id and name, action, person id and name, team id and name, event id, a short JSON detail (≤ 300 characters, e.g. the role, counts, an event's title and start; never a cancel reason). Names are a snapshot, so entries about deleted people stay readable; on deletions the entry is written in the same batch before the delete (`auditStmt`, with `ifChanged` only when the statement before it changed a row). `audit()` never blocks the action it describes. `GET /admin/audit-log?before=<id>` pages 100 entries, newest first; the app groups them by day and writes one sentence per entry in the reader's language (`src/pages/audit.tsx`). Modules log their own actions with codes prefixed by the module id and give the sentences through the app hook `auditTexts` (the helper duties: approvals by an admin). The season change empties the table, then only the season change itself is in it; the export leaves it out.

