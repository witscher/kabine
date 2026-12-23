import { DurableObject } from "cloudflare:workers";

// Live updates of the helper plan: one object per team. Stores nothing, only
// broadcasts "something changed"; the clients then reload through the normal
// API. The worker checks permissions before /connect.

export class DutyHub extends DurableObject<Env> {
  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/connect") {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Expected websocket", { status: 426 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].send(JSON.stringify({ type: "hello" }));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (url.pathname === "/notify" && request.method === "POST") {
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.send(JSON.stringify({ type: "changed" }));
        } catch {
          // Connection already closed
        }
      }
      return Response.json({ ok: true });
    }
    return new Response("Not found", { status: 404 });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === "ping") ws.send("pong");
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      ws.close(code === 1005 ? 1000 : code, "bye");
    } catch {
      // already closed
    }
  }
}

/**
 * The object behind a live channel, by name. The object knows nothing about its channel, so modules use the same class
 * for theirs ("tournament:12"): a new class would need a migration in every club's wrangler.jsonc. In the EU like the
 * chat rooms; locally (workerd) without jurisdiction.
 */
export function liveHubStub(env: Env, name: string) {
  try {
    const eu = env.DUTY_HUB.jurisdiction("eu");
    return eu.get(eu.idFromName(name));
  } catch (err) {
    if (!(err instanceof Error && /not implemented in workerd/i.test(err.message))) throw err;
    return env.DUTY_HUB.get(env.DUTY_HUB.idFromName(name));
  }
}

export const dutyHubStub = (env: Env, teamId: number) => liveHubStub(env, `duties:${teamId}`);

/** Tell everyone connected to a channel to reload. */
export async function notifyLive(env: Env, name: string): Promise<void> {
  try {
    await liveHubStub(env, name).fetch("https://duties.internal/notify", { method: "POST" });
  } catch (err) {
    console.warn("Live channel", err);
  }
}

/** Live channel of the club events (as CLUB_KEY in worker/domain/duties.ts; team ids are > 0, lists of approved people < 0). */
const CLUB_KEY = 0;

/** Tell everyone who has the team's helper plan open to reload. */
export const notifyDutyChange = (env: Env, teamId: number): Promise<void> => notifyLive(env, `duties:${teamId}`);

/** All live channels of an event: its teams, for club events (no team) the club. */
export function notifyDutyHubs(env: Env, teamIds: readonly number[], waitUntil: (p: Promise<unknown>) => void): void {
  for (const t of teamIds.length ? teamIds : [CLUB_KEY]) waitUntil(notifyDutyChange(env, t));
}
