// Signs this device's push subscription up with the server (src/push.ts). Without DOM types, so the worker's tests can
// run it (test/push-subscribe.test.ts).

export interface SubscriptionLike {
  toJSON(): unknown;
  unsubscribe(): Promise<boolean>;
}

export interface PushManagerLike {
  subscribe(options: { userVisibleOnly: boolean; applicationServerKey: Uint8Array<ArrayBuffer> }): Promise<SubscriptionLike>;
}

/**
 * Subscribes in the browser and saves the subscription on the server. Resolves only once the server has saved it; if
 * that fails, the browser's subscription is removed again and the error thrown, so the device does not count as "on"
 * (the profile and the one-time prompt read the browser's subscription) while the server sends it nothing.
 * `taken`: the server knows the endpoint for another account with other keys; a fresh subscription gets a new one.
 */
export async function subscribeWithServer(
  manager: PushManagerLike,
  key: Uint8Array<ArrayBuffer>,
  save: (subscription: unknown) => Promise<unknown>,
  taken: (err: unknown) => boolean,
): Promise<void> {
  const options = { userVisibleOnly: true, applicationServerKey: key };
  let sub = await manager.subscribe(options);
  try {
    try {
      await save(sub.toJSON());
    } catch (err) {
      if (!taken(err)) throw err;
      await sub.unsubscribe();
      sub = await manager.subscribe(options);
      await save(sub.toJSON());
    }
  } catch (err) {
    await sub.unsubscribe().catch(() => false);
    throw err;
  }
}
