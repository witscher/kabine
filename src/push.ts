// Push on this device: supported, already set up, turn on. Used by the profile and by the one-time prompt on the home screen.
import { t } from "@lingui/core/macro";
import { api, ApiError } from "./api";
import { PUSH_REGISTERED, read, write } from "./device-data";
import { subscribeWithServer } from "./push-subscribe";
import { isStandalone } from "./session";

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * Can this browser do push? On the iPhone and iPad only the app installed on the Home Screen can; a browser tab there
 * has no Push API either (an iPad that reports itself as a Mac is caught by that). Not `isIos()`: its iPad guess also
 * matches a Mac browser with touch emulation.
 */
export function pushSupported(): boolean {
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) && !isStandalone()) return false;
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/**
 * Push already set up or refused on this device? Then there is nothing to ask. Allowed but without a subscription
 * (allowed once, the device never signed up with the server) still counts as open.
 */
export async function pushHandled(): Promise<boolean> {
  if (!pushSupported()) return true;
  if (Notification.permission === "denied") return true;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!(await reg?.pushManager.getSubscription());
}

/** System prompt (browsers show it only after a tap) and sign the device up with the server. */
export async function enablePush(vapidPublicKey: string | null): Promise<NotificationPermission> {
  if (!vapidPublicKey) throw new Error(t`Push is not set up on the server yet.`);
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission;
  const reg = await navigator.serviceWorker.ready;
  // Only on once the server has saved it; otherwise no subscription is left behind
  await subscribeWithServer(
    reg.pushManager,
    urlBase64ToUint8Array(vapidPublicKey),
    (sub) => api.post("/push/subscriptions", sub),
    (err) => err instanceof ApiError && err.code === "endpoint_taken",
  );
  // Registered for whoever is signed in; the next start checks it once
  write(PUSH_REGISTERED, null);
  return permission;
}

/**
 * Signing out ends the notifications on the server, the browser keeps its subscription. After the next sign-in it is
 * registered again, for whoever is signed in now; once per sign-in.
 */
export async function keepPushRegistered(accountId: number): Promise<void> {
  try {
    if (read(PUSH_REGISTERED) === String(accountId) || !pushSupported() || Notification.permission !== "granted") return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await api.post("/push/subscriptions", sub.toJSON());
    write(PUSH_REGISTERED, String(accountId));
  } catch {
    // Offline or not possible right now: the next start of the app tries again
  }
}
