// Hint at the top of the administration when kabine.dev has a newer release (Me.update, worker/domain/releases.ts), a
// row under "To do". Closed per version on this device; a security release cannot be closed.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import type { AvailableUpdate } from "../shared/releases";
import { Icon } from "./icons";

const CLOSED = "kabine-hint-update";

function closedVersion(): string | null {
  try {
    return localStorage.getItem(CLOSED);
  } catch {
    return null;
  }
}

/** The release to point out, null when there is none or the admin closed its hint. */
export function useUpdateHint(update: AvailableUpdate | null): { update: AvailableUpdate; close: () => void } | null {
  const [closed, setClosed] = useState(closedVersion);
  if (!update || (!update.security && closed === update.version)) return null;
  const version = update.version;
  const close = () => {
    try {
      localStorage.setItem(CLOSED, version);
    } catch {
      // Private mode: the hint comes back next time
    }
    setClosed(version);
  };
  return { update, close };
}

export function UpdateHint({ update, close }: { update: AvailableUpdate; close: () => void }) {
  const version = update.version;
  return (
    <div class="todo-update" role={update.security ? "alert" : "status"}>
      <a class={`list-row ${update.security ? "todo-urgent" : ""}`} href="/verwaltung/updates" aria-label={t`Show update`}>
        <Icon name={update.security ? "alert" : "refresh"} size={22} />
        <span class="main">
          <span class="title">{update.security ? t`Security update: Kabine ${version}.` : t`Kabine ${version} is available.`}</span>
          <span class="sub">
            {update.security ? <Trans>It fixes a security problem; please install it soon.</Trans> : <Trans>Install it when it suits the club.</Trans>}
          </span>
        </span>
        {update.security ? <Icon name="chevron" size={18} /> : null}
      </a>
      {update.security ? null : (
        <button type="button" class="icon-btn" aria-label={t`Hide hint`} onClick={close}>
          <Icon name="x" size={18} />
        </button>
      )}
    </div>
  );
}
