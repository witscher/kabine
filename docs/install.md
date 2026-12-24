# Installing Kabine

Kabine runs in your club's own Cloudflare account. Nobody else hosts your data, and for a small club Cloudflare's free plan is enough (larger clubs: 5 US dollars a month, see [Costs and limits](#costs-and-limits)). Installing is done in 5 minutes, setting up afterwards takes about 20 minutes. You need no technical knowledge: just follow the steps in order.

## What you need

- A **Cloudflare account** for the club (free). Create it with a club e-mail address, not a private one, so it survives a change of board.
- A **GitHub account**. The deploy button puts a copy of Kabine there, and updates arrive as pull requests in that copy.
- Ideally a **domain in Cloudflare**, for example `app.your-club.org`. Passkeys are bound to the address of the app, so choose the final address before you invite people. A `*.workers.dev` address works for trying Kabine out.
- Ideally an **Excel list of all players** with first name, last name, birth year and team. The setup wizard reads it and creates teams and players at once; that saves the most time.

## 1. Deploy

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/witscher/kabine)

The button creates a copy of the repository in your GitHub account and the Cloudflare resources the app needs: the Worker, a D1 database, a KV namespace, a queue for push notifications and two Durable Objects (team chat, live helper plan).

It asks for one secret, `ADMIN_BOOTSTRAP_TOKEN`. Choose a password of at least 16 characters and keep it until the first admin has signed in. Everything else the app creates itself on first start: the key for signed links and the key pair for push notifications. They are stored in the database and never leave it with the data export. If you prefer to manage them yourself, set `APP_SECRET`, `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` as secrets of the Worker (`npm run secrets:generate` creates a set).

The copy does not include the update workflow; step 6 adds it.

In the Worker's settings under *Build*, check that the deploy command is `npm run deploy`. It applies the database migrations before uploading the new version. With a plain `npx wrangler deploy` the database stays on the old schema.

In the same place, on the tab *Previews Base*, switch off *Builds for Preview branches* and save. Kabine needs no previews: a preview would need its own database, KV namespace and queue (a `previews` block in `wrangler.jsonc`), and new code against the club's real database without its migrations would be risky. Left on, every update pull request shows a failed check "Workers Builds" (`npx wrangler preview` stops with "needs a `previews` block"), although the deploy after merging works.

**Data in Europe:** when the button creates the D1 database, choose the EU jurisdiction for it. This can only be set when the database is created, not changed later. If your privacy policy promises the EU, check it under *Storage & Databases → D1 → kabine* after the deploy. The team chat already lives in the EU jurisdiction. (Installing by hand: `npx wrangler d1 create kabine --jurisdiction eu`.)

## 2. Add your domain

Do this before anyone signs in. In the Cloudflare dashboard open *Workers & Pages → kabine → Settings → Domains & Routes → Add → Custom domain* and enter a subdomain of the club, for example `app.your-club.org`. Cloudflare creates the DNS record and the certificate.

The club's domain has to be managed in the same Cloudflare account (its DNS at Cloudflare). If it is managed elsewhere, ask whoever runs the club's domain to move its DNS to Cloudflare (free), or register a new domain for the app in Cloudflare.

From now on, use only this address. Passkeys created under the `workers.dev` address do not work on the club domain; the setup page warns when it is opened there.

## 3. First admin

Open `https://app.your-club.org`. A new installation goes straight to its setup: enter the setup password you chose when deploying (`ADMIN_BOOTSTRAP_TOKEN`), then your name and e-mail address, and create a passkey (Face ID, fingerprint or the screen lock of your device). The password works once. (The direct link `https://app.your-club.org/einrichtung#<password>` does the same without typing.)

The build log of the deploy ends with these steps as well.

The setup wizard opens right after:

1. Language and region: the club's language, country and state (for school holidays and public holidays), time zone.
2. Club: name, short name, abbreviation, colours and logo.
3. Sport and season: brings age groups, playing times and helper duties of the sport.
4. Functions: helper duties (with youth referees and other duties an admin approves), carpools, handball4all, handball.net, SAMS (volleyball), SMS. What each module does and stores is in the [module documentation](https://kabine.dev/en/docs/#modules).
5. E-mail (optional): the club's SMTP server, or Cloudflare Email Sending with the Workers Paid plan (see below). Off by default.
6. First teams: by hand, or imported from the club's lists. Excel files (.xlsx, also several sheets), CSV or a pasted table; only first name, last name, birth year, team and role are read, in the browser. The same person in several lists becomes one; birth years that disagree and similar names come up as questions. Teams, coaches and players are created only after everything is checked and corrected. The same import is under *Administration → Import / restore* later.
7. First people: coaches and further admins, each with a personal link.
8. Privacy: how people see each other's names (first name only, with initial, or in full), after how many days chat messages are deleted, links to the club's legal notice and privacy policy, contact for questions.

The club is the provider of its installation and the controller for its data, not the Kabine project. Enter both links before inviting people: they appear under every screen, in the page itself (without JavaScript too) and under every e-mail. As long as one is missing, admins see a warning under *Administration*. Never link the legal pages of kabine.dev; they cover only the project website and the demo. [privacy.md](privacy.md) has a template for the section about the app.

Everything can be changed later under *Administration*. "Continue later" leaves the wizard; it reopens under *Administration → Setup wizard*.

## 4. E-mail (optional, recommended)

Kabine sends e-mails for sign-in codes on new devices, access links and helper plan reminders. Without e-mail, people sign in with passkeys and the links coaches hand out; the sign-in page only offers "Code by e-mail" once sending is set up.

E-mail is off until the club sets it up.

- **SMTP:** the club's mail server, with TLS on port 465 or STARTTLS on port 587. The password is stored encrypted. Works on the free Cloudflare plan.
- **Cloudflare Email Sending:** needs the [Workers Paid plan](https://developers.cloudflare.com/email-service/platform/pricing/) (on the free plan it only sends to verified addresses of your own account). Set up the domain for sending in Cloudflare (*Email → Email Sending*), add `"send_email": [{ "name": "EMAIL" }]` to `wrangler.jsonc` in your copy and deploy again. Then choose *Cloudflare* in the wizard and enter the sender address, for example `no-reply@your-club.org`.

The wizard sends a test mail.

## 5. Invite people

An admin invites coaches under *Administration → Teams* (⋯ next to the team → *Coaches*): first and last name are enough, and the app shows a personal link to send to the coach. Coaches then add their players (one by one or as a list from a spreadsheet), create training plans and share the invitation links for players and parents in the team's group chat. The invitations tab shows who cannot be reached yet.

Push notifications work on Android and desktop browsers right away. On an iPhone, the app must be added to the home screen first (Safari → Share → *Add to Home Screen*); the app explains this to everyone.

## 6. Updates

New Kabine versions arrive as a pull request in your copy on GitHub; you decide when to install them. The deploy button does not copy the update workflow (GitHub does not let it create workflow files), so add it once, right after the installation:

1. In your copy on GitHub: *Add file → Create new file*, name it `.github/workflows/update.yml`, paste the content of [the update workflow](https://github.com/witscher/kabine/blob/main/.github/workflows/update.yml) and commit it.
2. *Settings → Actions → General*: under *Workflow permissions* tick **Allow GitHub Actions to create and approve pull requests** and save.
3. *Actions → Kabine updates → Run workflow*: it looks for a release right away. If your copy is already on the latest release, it does nothing.

From then on the workflow looks for a new release every Monday and opens a pull request "Update Kabine to vX.Y.Z". It says whether the release changes the database or the Cloudflare configuration (`wrangler.jsonc`). Merging it deploys the new version; if the release changes the database, the app shows "being updated" for about a minute and the deploy notes a restore point first (`docs/operation.md`, Updates). If GitHub still does not let the workflow open the pull request, it opens an issue with a link to open it yourself. Admins also learn about a new version in the app: a hint in *Administration* and one push, with an *Install update* button that opens the pull request (`docs/operation.md`, Installing an update and Update notices).

A copy from before October 2026 needs a few steps once: `docs/operation.md`, Updating an older copy.

## Installing by hand

Without the button, with Node.js 22 or newer and a Cloudflare API token:

```sh
git clone https://github.com/witscher/kabine && cd kabine
npm ci
npx wrangler d1 create kabine --jurisdiction eu   # keeps the data in the EU; put the database_id into wrangler.jsonc
npx wrangler kv namespace create KV    # put the id into wrangler.jsonc
npx wrangler queues create kabine-push
npx wrangler secret put ADMIN_BOOTSTRAP_TOKEN
npm run deploy
```

Then continue with step 2.

## Costs and limits

Kabine itself is free. Cloudflare's free plan is enough for a small club, up to about 200 people with an access. Larger clubs, clubs that send notifications to many people at once and clubs that want Cloudflare Email Sending should take the paid plan (Workers Paid, 5 US dollars a month at the time of writing). On the free plan the allowances are per day: if one is used up, the app answers with errors until the next day. When the paid plan is worth it, how to check your own numbers and how to switch: [Running Kabine, Free or paid Cloudflare plan](operation.md#free-or-paid-cloudflare-plan).

SMS cost money per message with the provider (seven.io). The module is off by default.
