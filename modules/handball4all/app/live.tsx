// handball4all links of a game: live ticker while it is played, afterwards the game report, in the same window. Only when
// tapped does the app fetch the team's fixture list once (from the device, without cookies and
// referrer), read the game's ticker key or report number from it and open the page.
// No regular polling, nothing is stored (club decision, 11.10.2026).
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import type { GameRef } from "../../../shared/types";
import { Icon } from "../../../src/icons";
import { toast } from "../../../src/ui";

const TICKER_URL = "https://spo.handball4all.de/service/ticker/index.html?token=";
const REPORT_URL = "https://spo.handball4all.de/misc/sboPublicReports.php?sGID=";
type H4aGame = Record<string, unknown>;

/** Find the game's entry anywhere in the fixture list JSON. */
export function findGame(data: unknown, gameId: string): H4aGame | null {
  const seen = new Set<unknown>();
  const walk = (v: unknown): H4aGame | null => {
    if (!v || typeof v !== "object" || seen.has(v)) return null;
    seen.add(v);
    const o = v as H4aGame;
    if ("gID" in o && String(o.gID) === gameId) return o;
    for (const x of Object.values(o)) {
      const g = walk(x);
      if (g) return g;
    }
    return null;
  };
  return walk(data);
}

/** Ticker key (gToken) of the game. */
export function tickerUrl(g: H4aGame | null): string | null {
  const token = g?.gToken;
  return typeof token === "string" && /^[0-9a-f]{16,64}$/i.test(token) ? TICKER_URL + encodeURIComponent(token) : null;
}

/** Game report (sGID) once published; before that sGID is 0. */
export function reportUrl(g: H4aGame | null): string | null {
  const id = String(g?.sGID ?? "");
  return /^[1-9][0-9]{0,11}$/.test(id) ? REPORT_URL + id : null;
}

/** Fetch the team's fixture list once (from the device, without cookies and referrer) and return the game's entry. */
async function fetchGame(event: GameRef): Promise<H4aGame | null> {
  const source = event.game?.source;
  if (!source?.scheduleUrl || source.connector !== "handball4all") return null;
  try {
    const res = await fetch(source.scheduleUrl, { credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" });
    return res.ok ? findGame(await res.json(), source.externalId) : null;
  } catch {
    return null;
  }
}

/**
 * Leave for handball4all in the same window, through a link with rel=noreferrer, so handball4all sees no referrer from
 * the app. No new window: in the installed app on Android a window opened beforehand stays blank (about:blank), and
 * after the fetch browsers block a new window as a pop-up. The installed app shows the external page in its own view
 * with a close button; in a browser tab "back" returns to the app.
 */
function leaveTo(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** On tap fetch the fixture list once, then go to the page on handball4all; without a target only the note. */
function useH4aLink(resolve: (g: H4aGame | null) => { url: string | null; note: string | null }) {
  const [busy, setBusy] = useState(false);
  const open = async (event: GameRef) => {
    setBusy(true);
    try {
      const { url, note } = resolve(await fetchGame(event));
      if (note) toast(note);
      if (!url) return;
      // With a note, wait a moment so it can be read
      if (note) await new Promise((r) => setTimeout(r, 2500));
      leaveTo(url);
    } finally {
      setBusy(false);
    }
  };
  return { busy, open };
}

/** Button to the live ticker: fetches the ticker key on tap and opens the ticker page. */
export function LiveTickerLink({ event }: { event: GameRef }) {
  const { busy, open } = useH4aLink((g) => {
    const url = tickerUrl(g);
    return url
      ? { url, note: null }
      : { url: event.game?.table?.url ?? null, note: t`There is no live ticker for this game (yet). You will be taken to the team's page on handball4all.` };
  });
  return (
    <button type="button" class="btn btn-primary" onClick={() => open(event)} disabled={busy}>
      <Icon name="link" size={18} />
      <Trans>Live ticker on handball4all</Trans>
    </button>
  );
}

/** Button to the game report; handball4all publishes it about 20 to 30 minutes after the final whistle. */
export function GameReportLink({ event }: { event: GameRef }) {
  const { busy, open } = useH4aLink((g) => {
    const url = reportUrl(g);
    return url ? { url, note: null } : { url: null, note: t`The game report has not been published yet. handball4all usually puts it online 20 to 30 minutes after the final whistle. Please try again later.` };
  });
  return (
    <button type="button" class="btn" onClick={() => open(event)} disabled={busy}>
      <Icon name="link" size={18} />
      <Trans>Game report on handball4all</Trans>
    </button>
  );
}
