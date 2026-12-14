// An access that came through a team's group link once the team was set up waits for a coach
// (worker/domain/join-requests.ts). Until then the app shows only this screen: who is signed in, the language
// and signing out. The server lets nothing else through either (worker/app.ts).
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useEffect } from "preact/hooks";
import { clubName } from "./club";
import { joinNames, personName } from "./format";
import { Icon } from "./icons";
import { LanguageSwitch } from "./language-switch";
import { useSession } from "./session";
import { Button, TopBar, useDocumentTitle } from "./ui";

export function WaitingPage() {
  useDocumentTitle(t`Waiting for approval`);
  const { me, refresh, logout } = useSession();
  // Approved meanwhile: the app opens by itself
  useEffect(() => {
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);
  if (!me?.waiting) return null;
  const teams = joinNames(me.waiting.teams);
  const name = personName(me.person);
  return (
    <main class="page no-tabs">
      <TopBar title={t`Almost there`} kicker={clubName()} />
      <div class="content">
        <section class="card card-pad stack-sm" aria-label={t`Waiting for approval`}>
          <div class="row-gap">
            <span class="logo-mark" style={{ width: "44px", height: "44px" }} aria-hidden="true">
              <Icon name="clock" size={24} />
            </span>
            <h2>
              <Trans>Your coach confirms your access</Trans>
            </h2>
          </div>
          <p>
            <Trans>That is usually quick. As soon as a coach of {teams} has confirmed it, you see your events here.</Trans>
          </p>
          <Button variant="primary" block icon="refresh" onClick={() => void refresh()}>
            <Trans>Check again</Trans>
          </Button>
        </section>
        <section class="card card-pad stack-sm" aria-label={t`Profile`}>
          <p class="small muted">
            <Trans>Signed in as {name}</Trans>
          </p>
          <LanguageSwitch />
          <Button variant="ghost" icon="logout" onClick={() => void logout()}>
            <Trans>Sign out</Trans>
          </Button>
        </section>
      </div>
    </main>
  );
}
