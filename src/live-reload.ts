// Live channels: screens that several people look at and change at the same time (helper plan, tournament).
import { useEffect, useRef } from "preact/hooks";

/**
 * Reload on every change of a live channel (worker/duties/hub.ts), debounced; fallback: every 5 minutes. `spread`: wait
 * up to this many milliseconds, a different time on every phone, so a full sports hall does not ask at the same moment.
 */
export function useLiveReload(path: string | null, reload: () => void, { poll = true, spread = 0 }: { poll?: boolean; spread?: number } = {}) {
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  useEffect(() => {
    if (path == null) return;
    let ws: WebSocket | null = null;
    let alive = true;
    let retry = 0;
    let timer: number | undefined;
    let debounce: number | undefined;
    let ping: number | undefined;
    const connect = () => {
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${path}`);
      ws.onopen = () => {
        retry = 0;
        ping = window.setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send("ping"), 40_000);
      };
      ws.onmessage = (ev) => {
        if (typeof ev.data !== "string" || ev.data === "pong") return;
        if (JSON.parse(ev.data).type === "changed") {
          window.clearTimeout(debounce);
          debounce = window.setTimeout(() => reloadRef.current(), 300 + Math.random() * spread);
        }
      };
      ws.onclose = () => {
        window.clearInterval(ping);
        if (!alive) return;
        timer = window.setTimeout(connect, [1000, 2000, 5000, 10000, 30000][Math.min(retry++, 4)]);
      };
    };
    connect();
    // Only as a fallback in case a live message gets lost: changes come through the connection
    const pollTimer = poll ? window.setInterval(() => document.visibilityState === "visible" && reloadRef.current(), 5 * 60_000) : undefined;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      reloadRef.current();
      if (ws?.readyState === WebSocket.CLOSED) {
        window.clearTimeout(timer);
        connect();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.clearTimeout(debounce);
      window.clearInterval(ping);
      window.clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", onVisible);
      ws?.close();
    };
  }, [path, poll, spread]);
}
