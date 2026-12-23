// A tournament from setting it up to the winner, with two phones: the coach and a mother who only looks at home.
// Independent of the other files: its own invented people, team and sessions, written straight into the local database.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";

test.describe.configure({ mode: "serial" });

const ADMIN = 901;
const COACH = 902;
const MOTHER = 903;
const FIRST_KID = 910;
const TEAM = 91;
const ADULTS = 92;
const EVENT = 9101;
const KIDS = ["Alma", "Bela", "Carlo", "Dana", "Emil", "Fina", "Gero", "Hedi", "Ilja", "Jule", "Kira", "Levi", "Mats", "Yağmur", "Ole", "Paula", "Quirin", "Ronja", "Sina", "Till", "Uma", "Vito", "Wanda", "Yara"];

function sql(command: string) {
  execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--persist-to", ".wrangler/e2e-state", "--command", command], {
    stdio: "pipe",
    env: { ...process.env, CI: "1" },
  });
}

const tokens = new Map<number, string>();

interface User {
  context: BrowserContext;
  page: Page;
}

async function as(browser: Browser, personId: number): Promise<User> {
  const context = await browser.newContext();
  await context.addInitScript(() => localStorage.setItem("kabine-push-asked", "1"));
  const page = await context.newPage();
  await page.goto("/datenschutz");
  await page.evaluate((cookie) => {
    (globalThis as unknown as { document: { cookie: string } }).document.cookie = cookie;
  }, `__Host-kabine_session=${tokens.get(personId)!}; Path=/; Secure; SameSite=Lax`);
  return { context, page };
}

const shot = async (page: Page, name: string) => {
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/tournament-${name}.png`, fullPage: true });
};

let coach: User;
let mother: User;

test.beforeAll(async ({ browser }) => {
  const now = new Date();
  const expires = new Date(now.getTime() + 7 * 86_400_000).toISOString();
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(now);
  const statements = [
    `INSERT INTO persons (id, first_name, last_name, is_admin, admin_email) VALUES (${ADMIN}, 'Tilo', 'Turm', 1, 'tilo@example.org')`,
    `INSERT INTO persons (id, first_name, last_name) VALUES (${COACH}, 'Cora', 'Coach'), (${MOTHER}, 'Maren', 'Muster')`,
    `INSERT INTO persons (id, first_name, last_name, birth_year) VALUES ${KIDS.map((n, i) => `(${FIRST_KID + i}, '${n}', 'Muster', 2014)`).join(", ")}`,
    `INSERT INTO age_classes (season_id, code, name, rank, is_youth) SELECT id, 'xAdults', 'Aktive', 99, 0 FROM seasons WHERE is_current = 1`,
    `INSERT INTO teams (id, name, age_class_code, gender) VALUES (${TEAM}, 'xT', 'wD', 'x'), (${ADULTS}, 'xErw', 'xAdults', 'x')`,
    `INSERT INTO team_memberships (person_id, team_id, role) VALUES (${COACH}, ${TEAM}, 'coach'), (${COACH}, ${ADULTS}, 'coach'), ${KIDS.map((_, i) => `(${FIRST_KID + i}, ${TEAM}, 'player')`).join(", ")}`,
    `INSERT INTO guardianships (guardian_id, child_id) VALUES (${MOTHER}, ${FIRST_KID})`,
    // The whole day, so it is "today" whenever the test runs
    `INSERT INTO events (id, kind, title, starts_at, ends_at, optional_attendance) VALUES (${EVENT}, 'special', 'Weihnachtsturnier', '${today}T00:05', NULL, 1)`,
    `INSERT INTO event_teams (event_id, team_id) VALUES (${EVENT}, ${TEAM})`,
  ];
  for (const id of [ADMIN, COACH, MOTHER]) {
    const token = randomBytes(32).toString("base64url");
    tokens.set(id, token);
    const hash = createHash("sha256").update(token).digest("hex");
    statements.push(`INSERT INTO accounts (id, person_id, webauthn_user_id) VALUES (${id}, ${id}, 'e2e-tournament-${id}')`);
    statements.push(
      `INSERT INTO sessions (id, account_id, created_at, expires_at, extended_at, device_label) VALUES ('${hash}', ${id}, '${now.toISOString()}', '${expires}', '${now.toISOString()}', 'E2E')`,
    );
  }
  sql(statements.join("; "));
  const admin = await as(browser, ADMIN);
  await admin.page.goto("/profil");
  await admin.page.evaluate(() => fetch("/api/admin/club", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ modules: { tournament: true } }) }));
  await admin.context.close();
  coach = await as(browser, COACH);
  mother = await as(browser, MOTHER);
});

test.afterAll(async () => {
  for (const u of [coach, mother]) await u?.context.close();
});

test("Beim Anlegen eines Sondertermins genügt ein Haken", async () => {
  const { page } = coach;
  await page.goto(`/team/${TEAM}/termin-neu`);
  await page.getByLabel("Titel").fill("Osterturnier");
  await expect(page.getByRole("group", { name: "Spielfelder" })).toHaveCount(0);
  await page.getByRole("switch", { name: /Das ist ein Turnier/ }).click();
  await page.getByRole("group", { name: "Spielfelder" }).getByRole("button", { name: "Mehr" }).click();
  // First game and end follow the event until they are changed
  await page.getByLabel("Beginn", { exact: true }).fill("14:00");
  await expect(page.getByLabel("Erstes Spiel")).toHaveValue("14:00");
  await page.getByLabel("Erstes Spiel").fill("14:30");
  await page.getByLabel("Ende (optional)").fill("18:00");
  await expect(page.getByLabel("Feld frei bis")).toHaveValue("18:00");
  await shot(page, "0-new");
  await page.getByRole("button", { name: "Termin anlegen" }).click();
  await expect(page).toHaveURL(/\/termine\/\d+$/);
  const card = page.getByRole("region", { name: "Turnier" });
  await expect(card.getByText("Du startest das Turnier am Tag des Termins")).toBeVisible();
  await card.getByRole("button", { name: "Einstellungen ändern" }).click();
  const sheet = page.getByRole("dialog", { name: "Turnier einrichten" });
  await expect(sheet.getByRole("group", { name: "Spielfelder" })).toContainText("2");
  await expect(sheet.getByLabel("Erstes Spiel")).toHaveValue("14:30");
  await expect(sheet.getByLabel("Feld frei bis")).toHaveValue("18:00");
  await sheet.getByRole("button", { name: "Schließen" }).click();
});

test("Probelauf vor dem Termin: Trainer spielt alles durch, die Mutter merkt nichts davon", async () => {
  const { page } = coach;
  const url = page.url();
  const card = page.getByRole("region", { name: "Turnier" });
  // At the top, before the responses
  await expect(page.locator(".content section").first()).toHaveAttribute("aria-label", "Turnier");
  await shot(page, "0-trial-card");
  await card.getByRole("button", { name: "Probelauf" }).click();
  await expect(page).toHaveURL(/\/turnier\/\d+$/);
  const banner = page.getByRole("region", { name: "Probelauf" });
  await expect(banner).toContainText("niemand bekommt eine Nachricht");
  await page.getByRole("button", { name: "Alle Eingeladenen einchecken" }).click();
  await expect(page.getByText(`Check-in ist offen · ${KIDS.length} Leute sind da`)).toBeVisible();
  await shot(page, "0-trial-checkin");
  // Fields and times can still be tried out
  await page.getByRole("button", { name: "Turnier verwalten" }).click();
  await page.getByRole("button", { name: /^Einstellungen ändern/ }).click();
  const setup = page.getByRole("dialog", { name: "Turnier einrichten" });
  await setup.getByRole("group", { name: "Spielfelder" }).getByRole("button", { name: "Mehr" }).click();
  await setup.getByRole("switch", { name: /Jedes Team bekommt einen Coach/ }).click();
  await shot(page, "0-trial-setup");
  await setup.getByRole("button", { name: "Speichern" }).click();
  await expect(setup).toHaveCount(0);
  // Now the coach takes part as well
  await page.getByRole("button", { name: "Alle Eingeladenen einchecken" }).click();
  await expect(page.getByText("Du bist als Coach eingecheckt")).toBeVisible();
  await page.getByRole("button", { name: /^Yara/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Coacht ein Team, statt mitzuspielen" }).click();
  await expect(page.getByText("Coaches · 2")).toBeVisible();
  await shot(page, "0-trial-coaches");
  await page.getByRole("button", { name: "Teams auslosen" }).click();
  const draw = page.getByRole("dialog", { name: "Teams auslosen" });
  await expect(draw.getByText(/hätten? keinen Coach/)).toBeVisible();
  await shot(page, "0-trial-draw");
  await draw.getByRole("button", { name: "Teams auslosen" }).click();
  // A team without a coach gets one of its players
  const without = page.locator("section.card", { hasText: "Noch kein Coach" });
  await expect(without.first()).toBeVisible();
  const open = await without.count();
  await shot(page, "0-trial-draft");
  await without.first().getByRole("button", { name: /^Coach von .* bestimmen$/ }).click();
  await shot(page, "0-trial-choose");
  await page.getByRole("dialog", { name: /^Coach von / }).getByRole("list").last().getByRole("button").first().click();
  await page.getByRole("dialog", { name: /coacht/ }).getByRole("button", { name: "Coacht das Team" }).click();
  await expect(without).toHaveCount(open - 1);
  await page.getByRole("button", { name: "Spielplan erstellen" }).click();
  await expect(page.getByRole("group", { name: "Ansicht" })).toBeVisible();
  await expect(banner).toBeVisible();
  await shot(page, "0-trial-games");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Spielplan und Teams als PDF (A4)" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^Osterturnier-\d{4}-\d\d-\d\d\.pdf$/);
  const pdf = readFileSync(await download.path());
  if (process.env.E2E_SHOTS) await download.saveAs(`${process.env.E2E_SHOTS}/tournament.pdf`);
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  expect(pdf.toString("latin1")).toContain("/Type /Pages /Count 2");

  // For the mother it has not started, and home shows her the events
  await mother.page.goto("/");
  await expect(mother.page.getByRole("heading", { name: "Hallo Maren" })).toBeVisible();
  await mother.page.goto(new URL(page.url()).pathname);
  await expect(mother.page.getByText("Das Turnier hat noch nicht begonnen")).toBeVisible();

  await banner.getByRole("button", { name: "Probelauf beenden" }).click();
  await expect(page).toHaveURL(url);
  await expect(card.getByRole("button", { name: "Probelauf", exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Einstellungen ändern" }).click();
  await expect(page.getByRole("dialog", { name: "Turnier einrichten" }).getByRole("group", { name: "Spielfelder" })).toContainText("3");
});

test("Turnier einrichten und starten: drei Angaben genügen", async () => {
  const { page } = coach;
  await page.goto(`/termine/${EVENT}`);
  const card = page.getByRole("region", { name: "Turnier" });
  await card.getByRole("button", { name: "Turnier daraus machen" }).click();
  const sheet = page.getByRole("dialog", { name: "Turnier einrichten" });
  await expect(sheet.getByText("Sieg 2, Unentschieden 1, Niederlage 0 Punkte.")).toBeVisible();
  await shot(page, "1-setup");
  await sheet.getByText("Wertung").click();
  await sheet.getByRole("group", { name: "Punkte für einen Sieg" }).getByRole("button", { name: "Mehr" }).click();
  await shot(page, "1-setup-open");
  await sheet.getByRole("button", { name: "Speichern" }).click();
  await expect(card.getByText("Alles ist vorbereitet.")).toBeVisible();
  await shot(page, "2-card");
  // The mother sees it is coming, but cannot start it
  await mother.page.goto(`/termine/${EVENT}`);
  await expect(mother.page.getByText("Wer mitspielt, checkt am Turniertag hier in der App ein")).toBeVisible();
  await expect(mother.page.getByRole("button", { name: "Turnier starten" })).toHaveCount(0);

  await card.getByRole("button", { name: "Turnier starten" }).click();
  await expect(page).toHaveURL(new RegExp(`/turnier/${EVENT}$`));
  await expect(page.getByText("Check-in ist offen · 0 Leute sind da")).toBeVisible();
});

test("Das Turnier steht auf der Startseite, ein Tipp genügt zum Einchecken", async () => {
  const { page } = mother;
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Weihnachtsturnier" })).toBeVisible();
  await shot(page, "3-home");
  await page.getByRole("button", { name: /^Alma.* ist da$/ }).click();
  await expect(page.getByText(/^Alma.* ist eingecheckt$/)).toBeVisible();
  // To the events and back
  await page.getByRole("button", { name: "Zu den Terminen" }).click();
  await expect(page.getByRole("heading", { name: "Hallo Maren" })).toBeVisible();
  await shot(page, "4-events");
  await page.getByRole("button", { name: /Das Turnier läuft/ }).click();
  await expect(page.getByText(/^Alma.* ist eingecheckt$/)).toBeVisible();

  // Live on the coach's phone, who checks in the others and a guest
  await expect(coach.page.getByText("Check-in ist offen · 1 Person ist da")).toBeVisible();
  await coach.page.getByRole("button", { name: "Andere einchecken" }).click();
  const sheet = coach.page.getByRole("dialog", { name: "Andere einchecken" });
  await sheet.getByLabel("Name suchen").or(sheet.getByRole("textbox")).first().fill("bela");
  await sheet.getByRole("button", { name: /^Bela.* einchecken$/ }).click();
  await expect(sheet.getByText("Niemand gefunden.")).toBeVisible();
  await sheet.getByRole("textbox").first().fill("");
  await shot(coach.page, "5-people");
  await sheet.getByRole("button", { name: /Gast/ }).click();
  const guest = coach.page.getByRole("dialog", { name: "Gast hinzufügen" });
  await guest.getByLabel("Vorname").fill("Gustav");
  await guest.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(sheet).toBeVisible();
  await coach.page.evaluate(
    async ([event, first, count]) => {
      for (let i = 2; i < count; i++) {
        await fetch(`/api/tournament/${event}/entries`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ personId: first + i }) });
      }
    },
    [EVENT, FIRST_KID, KIDS.length] as const,
  );
  await expect(sheet.getByText("Alle Eingeladenen sind da.")).toBeVisible();
  await sheet.getByRole("button", { name: "Schließen" }).click();
  await expect(coach.page.getByText("Check-in ist offen · 25 Leute sind da")).toBeVisible();
  await shot(coach.page, "6-checkin");
});

test("Vorschläge, Auslosung, Tauschen; alle sehen ihr Team", async () => {
  const { page } = coach;
  await page.getByRole("button", { name: "Teams auslosen" }).click();
  const sheet = page.getByRole("dialog", { name: "Teams auslosen" });
  await expect(sheet.getByRole("radio")).toHaveCount(3);
  await shot(page, "7-suggestions");
  // Something else: six teams, two groups and one final
  await sheet.getByText("Selbst anpassen").click();
  const teams = sheet.getByRole("group", { name: "Anzahl Teams" });
  while ((await teams.locator(".stepper-value").innerText()).trim() !== "6") await teams.getByRole("button", { name: "Mehr" }).click();
  await sheet.getByRole("radio", { name: /Zwei Gruppen und ein Finale/ }).click();
  await shot(page, "8-adjust");
  await sheet.getByRole("button", { name: "Teams auslosen" }).click();

  await expect(page.getByRole("region", { name: "Entwurf" })).toBeVisible();
  await page.getByRole("button", { name: "A1 umbenennen" }).click();
  const rename = page.getByRole("dialog", { name: "Name des Teams" });
  await rename.getByRole("textbox").fill("Die Wölfe");
  await rename.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("region", { name: "Die Wölfe" })).toBeVisible();
  await shot(page, "9-draft");
  // Nobody else sees the draft
  await expect(mother.page.getByText("Die Wölfe")).toHaveCount(0);
  await page.getByRole("button", { name: "Allen zeigen und Spielplan erstellen" }).click();
  await expect(page.getByRole("list", { name: "Spiele" }).getByRole("listitem")).toHaveCount(7);
  // On the other phone by itself, within a few seconds
  await expect(mother.page.getByText(/Nächstes Spiel um/)).toBeVisible({ timeout: 15_000 });
  await shot(mother.page, "10-own-team");
});

test("Ergebnisse, Tabelle, Finale und Turniersieger", async () => {
  const { page } = coach;
  const games = page.getByRole("list", { name: "Spiele" });
  const enter = async (nth: number, home: string, guest: string) => {
    await games.getByRole("listitem").nth(nth).getByRole("button").click();
    const sheet = page.getByRole("dialog", { name: "Ergebnis" });
    await sheet.getByRole("textbox").first().fill(home);
    await sheet.getByRole("textbox").last().fill(guest);
    if (nth === 2) await shot(page, "11-result");
    await sheet.getByRole("button", { name: "Speichern" }).click();
    await expect(sheet).toHaveCount(0);
  };
  await expect(games.getByRole("listitem").last().getByRole("button")).toHaveCount(0);
  for (const [i, [home, guest]] of [["5", "3"], ["4", "4"], ["2", "6"], ["7", "1"], ["3", "2"], ["1", "4"]].entries()) await enter(i, home!, guest!);
  await page.getByRole("button", { name: "Tabelle" }).click();
  await expect(page.getByRole("region", { name: "Gruppe B" })).toBeVisible();
  await shot(page, "12-tables");
  await page.getByRole("group", { name: "Ansicht" }).getByRole("button", { name: "Spiele" }).click();

  // The final needs a winner
  await games.getByRole("listitem").last().getByRole("button").click();
  const sheet = page.getByRole("dialog", { name: "Ergebnis" });
  await sheet.getByRole("textbox").first().fill("5");
  await sheet.getByRole("textbox").last().fill("5");
  await expect(sheet.getByText(/braucht einen Sieger/)).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Speichern" })).toBeDisabled();
  await sheet.getByRole("textbox").last().fill("6");
  await sheet.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("region", { name: "Turniersieger" })).toBeVisible();
  await shot(page, "13-winner");
  await expect(mother.page.getByRole("region", { name: "Turniersieger" })).toBeVisible({ timeout: 15_000 });
  await mother.page.getByRole("group", { name: "Ansicht" }).getByRole("button", { name: "Teams" }).click();
  await shot(mother.page, "14-teams");

  await page.getByRole("button", { name: "Turnier verwalten" }).click();
  await shot(page, "15-menu");
  await page.getByRole("button", { name: /^Turnier beenden/ }).click();
  await page.getByRole("dialog", { name: "Turnier beenden?" }).getByRole("button", { name: "Turnier beenden" }).click();
  await expect(page.getByText("Das Turnier ist beendet.")).toBeVisible();
  // Home shows the events again, the event the winner
  await mother.page.goto("/");
  await expect(mother.page.getByRole("heading", { name: "Hallo Maren" })).toBeVisible();
  await mother.page.goto(`/termine/${EVENT}`);
  await expect(mother.page.getByText(/^Turniersieger: /)).toBeVisible();
  await shot(mother.page, "16-event");
});

test("Wer mitspielt und wie groß die Teams sein sollen, steht im Formular", async () => {
  const { page } = coach;
  await page.goto(`/team/${TEAM}/termin-neu`);
  await page.getByRole("switch", { name: /Das ist ein Turnier/ }).click();
  // One team invited: no question who plays
  await expect(page.getByText("Wer spielt mit?")).toHaveCount(0);
  await page.getByRole("button", { name: "xErw", exact: true }).click();
  const who = page.locator("details", { hasText: "Wer spielt mit?" });
  await expect(who).toContainText("Alle eingeladenen Mannschaften");
  await who.locator("summary").click();
  await who.getByRole("button", { name: "Nur die Jugend" }).click();
  await expect(who.getByRole("button", { name: "xErw" })).toHaveAttribute("aria-pressed", "false");
  await expect(who.locator("summary")).toContainText("xT");
  // The last one stays
  await who.getByRole("button", { name: "xT", exact: true }).click();
  await expect(who.getByRole("button", { name: "xT", exact: true })).toHaveAttribute("aria-pressed", "true");
  const size = page.locator("details", { hasText: "Spieler pro Team" });
  await expect(size).toContainText("Am liebsten 8 bis 9, höchstens 11");
  await size.locator("summary").click();
  await size.getByRole("group", { name: "Am liebsten ab" }).getByRole("button", { name: "Weniger" }).click();
  await expect(size).toContainText("Am liebsten 7 bis 9, höchstens 11");
  await shot(page, "20-form-inside");
});

test("Turnier mit anderen Vereinen: Mannschaften eintragen, Spielplan Tage vorher drucken", async () => {
  const { page } = coach;
  await page.goto(`/team/${TEAM}/termin-neu`);
  await page.getByLabel("Titel").fill("Stadtpokal");
  await page.getByLabel("Ende (optional)").fill("15:00");
  await page.getByRole("switch", { name: /Das ist ein Turnier/ }).click();
  await page.getByRole("button", { name: "Mit anderen Vereinen" }).click();
  const teams = page.getByRole("group", { name: "Mannschaften im Turnier" });
  await teams.getByRole("button", { name: /^\S+ xT hinzufügen$/ }).click();
  for (const name of ["HSG Musterstadt", "TV Beispielheim", "SG Nordhausen-Südtal 2", "Şimşek Spor", "TuS Neudorf", "VfL Waldrand", "SC Hafen"]) {
    await teams.getByLabel("Name der Mannschaft").fill(name);
    await page.keyboard.press("Enter");
  }
  await expect(teams.getByRole("listitem")).toHaveCount(8);
  await page.getByRole("group", { name: "Spielfelder" }).getByRole("button", { name: "Mehr" }).click();
  await shot(page, "21-form-named");
  await page.getByRole("button", { name: "Termin anlegen" }).click();
  await expect(page).toHaveURL(/\/termine\/\d+$/);
  const event = page.url();
  await shot(page, "22-card-named");
  await page.getByRole("link", { name: "Spielplan erstellen" }).click();
  await shot(page, "23-teams-named");
  await page.getByRole("button", { name: "Turnierform wählen" }).click();
  const sheet = page.getByRole("dialog", { name: "Turnierform und Spieldauer" });
  await sheet.getByRole("radio", { name: /Zwei Gruppen, Halbfinale und Finale/ }).click();
  await shot(page, "24-format-named");
  await sheet.getByRole("button", { name: "Diese Turnierform nehmen" }).click();
  // Into the other group
  const group = page.getByRole("region", { name: "Gruppe A" });
  const first = (await group.getByRole("button").first().textContent())!;
  await group.getByRole("button").first().click();
  await shot(page, "25-exchange");
  await page.getByRole("dialog", { name: first }).getByRole("list").getByRole("button").first().click();
  await expect(page.getByRole("region", { name: "Gruppe B" }).getByRole("button", { name: first })).toBeVisible();
  await shot(page, "26-draft-named");
  // Nobody else sees it yet
  await mother.page.goto(event);
  await expect(mother.page.getByText("Der Spielplan erscheint hier, sobald er feststeht.")).toBeVisible();
  await page.getByRole("button", { name: "Spielplan erstellen" }).click();
  await expect(page.getByRole("list", { name: "Spiele" }).getByRole("listitem")).toHaveCount(16);
  await shot(page, "27-games-named");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Als PDF drucken oder verschicken (A4)" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^Stadtpokal-/);
  if (process.env.E2E_SHOTS) await download.saveAs(`${process.env.E2E_SHOTS}/named.pdf`);
  expect(readFileSync(await download.path()).toString("latin1")).toContain("/Type /Pages /Count 3");
  await mother.page.goto(event);
  await mother.page.getByRole("link", { name: "Zum Spielplan" }).click();
  await expect(mother.page.getByText("Deine Mannschaft")).toBeVisible();
  await expect(mother.page.getByText(/Nächstes Spiel um/)).toBeVisible();
  await shot(mother.page, "28-mother-named");
});
