// What this browser remembers for the account signed in here, and forgetting it: at sign-out, when the session ended,
// and when somebody else signed in without a sign-out in between (a passkey or a personal link on a family tablet).

/** Number of the account signed in last on this device. */
const ACCOUNT = "kabine-account";
/** Unfinished list import of the setup wizard (src/list-import.tsx): holds names of children. */
export const IMPORT_DRAFT = "kabine.listImport";
export const IMPORT_DRAFT_DAYS = 7;
/** The teams and kinds chosen on the start page (src/pages/home.tsx). */
export const HOME_LIST = "kabine-home-list";
/** Account this device registered its push subscription for (src/push.ts). */
export const PUSH_REGISTERED = "kabine-push-registered";

/** Sent when the data of an account is forgotten, for what a module keeps in memory. */
export const FORGOTTEN = "kabine:account-forgotten";

export function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private window or full storage: works without
  }
}

/** Was another account, or one that is signed out now, the last one here? `null`: nobody signed in. */
export function accountChanged(accountId: number | null): boolean {
  const last = read(ACCOUNT);
  return last !== null && last !== String(accountId);
}

export function rememberAccount(accountId: number): void {
  write(ACCOUNT, String(accountId));
}

export function forgetAccount(): void {
  for (const key of [ACCOUNT, HOME_LIST, IMPORT_DRAFT, PUSH_REGISTERED]) write(key, null);
  window.dispatchEvent(new CustomEvent(FORGOTTEN));
}

/** An import nobody finished goes after a week, also when nobody opens the import page again. */
export function dropOldImportDraft(now = Date.now()): void {
  const raw = read(IMPORT_DRAFT);
  if (!raw) return;
  try {
    const { savedAt } = JSON.parse(raw) as { savedAt?: number };
    if (savedAt != null && now - savedAt > IMPORT_DRAFT_DAYS * 86_400_000) write(IMPORT_DRAFT, null);
  } catch {
    write(IMPORT_DRAFT, null);
  }
}
