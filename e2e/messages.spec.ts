// Messages (Profile → Messages): the creator of an order writes to everyone who ordered, an admin to a team.
// Independent of app.spec.ts: its own invented people, team and sessions, written straight into the local database.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { type Browser, type BrowserContext, expect, type Page, test } from "@playwright/test";

test.describe.configure({ mode: "serial" });

const ADMIN = 801;
const CREATOR = 802;
const NELE = 803;
const PETRA = 804;
const ROLF = 805;
const RITA = 806;
const TEAM = 81;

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
  // No one-time push prompt in this test
  await context.addInitScript(() => localStorage.setItem("kabine-push-asked", "1"));
  const page = await context.newPage();
  // The session cookie as the server sets it at sign-in (localhost counts as secure)
  await page.goto("/datenschutz");
  await page.evaluate((cookie) => {
    (globalThis as unknown as { document: { cookie: string } }).document.cookie = cookie;
  }, `__Host-kabine_session=${tokens.get(personId)!}; Path=/; Secure; SameSite=Lax`);
  return { context, page };
}

/** A write through the app, from its own origin like the app itself. */
async function call(page: Page, method: string, path: string, body: unknown): Promise<any> {
  return page.evaluate(
    async ([m, p, b]) => {
      const res = await fetch(`/api${p}`, { method: m as string, headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
      return res.json();
    },
    [method, path, body] as const,
  );
}

let admin: User;
let creator: User;
let petra: User;
let rolf: User;

test.beforeAll(async ({ browser }) => {
  const now = new Date();
  const expires = new Date(now.getTime() + 7 * 86_400_000).toISOString();
  const statements = [
    `INSERT INTO persons (id, first_name, last_name, is_admin, admin_email) VALUES (${ADMIN}, 'Mara', 'Messe', 1, 'mara@example.org')`,
    `INSERT INTO persons (id, first_name, last_name) VALUES (${CREATOR}, 'Carla', 'Creator'), (${PETRA}, 'Petra', 'Post'), (${ROLF}, 'Rolf', 'Rand')`,
    `INSERT INTO persons (id, first_name, last_name, birth_year) VALUES (${NELE}, 'Nele', 'Post', 2013), (${RITA}, 'Rita', 'Rand', 2013)`,
    `INSERT INTO teams (id, name, age_class_code, gender) VALUES (${TEAM}, 'wM', 'wC', 'f')`,
    `INSERT INTO team_memberships (person_id, team_id, role) VALUES (${CREATOR}, ${TEAM}, 'coach'), (${NELE}, ${TEAM}, 'player'), (${RITA}, ${TEAM}, 'player')`,
    `INSERT INTO guardianships (guardian_id, child_id) VALUES (${PETRA}, ${NELE}), (${ROLF}, ${RITA})`,
  ];
  for (const id of [ADMIN, CREATOR, PETRA, ROLF]) {
    const token = randomBytes(32).toString("base64url");
    tokens.set(id, token);
    const hash = createHash("sha256").update(token).digest("hex");
    statements.push(`INSERT INTO accounts (id, person_id, webauthn_user_id) VALUES (${id}, ${id}, 'e2e-messages-${id}')`);
    statements.push(
      `INSERT INTO sessions (id, account_id, created_at, expires_at, extended_at, device_label) VALUES ('${hash}', ${id}, '${now.toISOString()}', '${expires}', '${now.toISOString()}', 'E2E')`,
    );
  }
  sql(statements.join("; "));
  admin = await as(browser, ADMIN);
  creator = await as(browser, CREATOR);
  petra = await as(browser, PETRA);
  rolf = await as(browser, ROLF);
  await admin.page.goto("/profil");
  await call(admin.page, "PUT", "/admin/club", { modules: { polls: true } });
});

test.afterAll(async () => {
  for (const u of [admin, creator, petra, rolf]) await u?.context.close();
});

test("Wer die Bestellung angelegt hat, schreibt allen, die bestellt haben", async () => {
  await creator.page.goto("/profil");
  const ends = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const { id } = await call(creator.page, "POST", "/polls", {
    teamId: TEAM,
    kind: "order",
    title: "Vereinsmützen",
    options: [{ label: "Mütze", priceCents: 1200 }],
    whoPlayers: true,
    endsAt: `${ends}T20:00`,
  });
  await petra.page.goto("/profil");
  const detail: any = await petra.page.evaluate(async (pollId) => (await fetch(`/api/polls/${pollId}`)).json(), id);
  await call(petra.page, "PUT", `/polls/${id}/ballot`, { unitId: NELE, answers: [{ optionId: detail.options[0].id, value: 1 }] });

  const page = creator.page;
  await page.goto(`/umfragen/${id}`);
  const card = page.getByRole("region", { name: "Mitteilung an die Teilnehmenden" });
  await card.getByLabel("Mitteilung").fill("Die Mützen liegen ab Samstag in der Halle.");
  await card.getByRole("button", { name: "Senden" }).click();
  await page.getByRole("dialog", { name: "Mitteilung senden?" }).getByRole("button", { name: "Senden" }).click();
  await expect(page.getByText("An eine Person gesendet.")).toBeVisible();
  await expect(card.getByText("0 von 1 gelesen")).toBeVisible();

  // Petra: dot on the Profile tab, the row with the number, the message; then it is read
  await petra.page.goto("/");
  await expect(petra.page.getByRole("link", { name: /Profil.*\(ungelesen\)/ })).toBeVisible();
  await petra.page.goto("/profil");
  await expect(petra.page.getByRole("link", { name: /Mitteilungen.*1 ungelesen/ })).toBeVisible();
  await petra.page.getByRole("link", { name: /Mitteilungen/ }).click();
  await expect(petra.page.getByText("Carla C. · Vereinsmützen")).toBeVisible();
  await expect(petra.page.getByText("Die Mützen liegen ab Samstag in der Halle.")).toBeVisible();
  await expect(petra.page.getByRole("textbox")).toHaveCount(0);
  await petra.page.screenshot({ path: process.env.E2E_SHOT ?? "test-results/messages.png" });

  await page.reload();
  await expect(card.getByText("1 von 1 gelesen")).toBeVisible();
  // Rolf did not order: nothing for him
  await rolf.page.goto("/mitteilungen");
  await expect(rolf.page.getByText("Keine Mitteilungen")).toBeVisible();
});

test("Admin schreibt einer Mannschaft: Mitglieder und Eltern bekommen es", async () => {
  const { page } = admin;
  await page.goto("/verwaltung");
  await page.getByRole("link", { name: /^Mitteilung senden/ }).click();
  await page.getByRole("switch", { name: /Ganzer Verein/ }).click();
  await page.getByRole("group", { name: "Mannschaften und Gruppen" }).getByRole("button", { name: "wM" }).click();
  await page.getByLabel("Mitteilung").fill("Hallenwechsel ab Montag");
  await page.getByRole("button", { name: "Senden" }).click();
  await page.getByRole("dialog", { name: "Mitteilung senden?" }).getByRole("button", { name: "Senden" }).click();
  // Carla, Petra and Rolf (the children have no access)
  await expect(page.getByText("An 3 Personen gesendet.")).toBeVisible();
  await expect(page.getByText("0 von 3 gelesen")).toBeVisible();

  await rolf.page.goto("/mitteilungen");
  await expect(rolf.page.getByText("Mara M. · wM")).toBeVisible();
  await expect(rolf.page.getByText("Hallenwechsel ab Montag")).toBeVisible();
});
