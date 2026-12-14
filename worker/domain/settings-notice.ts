import { t } from "@lingui/core/macro";
// The owner hears about every change of the settings that decide where sign-in codes go (mail server, SMS
// provider), by e-mail. The mail goes out the way mails went before the change: if someone changed them through the
// owner's access, the notice still reaches the owner and not a server of their choice. Not during the first setup.
import { withLocale } from "../i18n";
import { first } from "../lib/db";
import { loadClub } from "./club";
import { mailer } from "./email-login";
import type { MailSettings } from "./mail";

export async function tellOwnerSettingsChanged(env: Env, what: "mail" | "sms", by: string, via?: MailSettings): Promise<void> {
  const club = await loadClub(env.DB);
  if (club.ownerPersonId == null || !club.setupDone) return;
  const owner = await first<{ email: string | null; locale: string | null }>(
    env.DB,
    `SELECT coalesce((SELECT a.email FROM accounts a WHERE a.person_id = p.id AND a.email IS NOT NULL AND a.email_verified_at IS NOT NULL
                       AND a.disabled_at IS NULL ORDER BY a.id LIMIT 1), p.admin_email) AS email,
            (SELECT a.locale FROM accounts a WHERE a.person_id = p.id ORDER BY a.id LIMIT 1) AS locale
       FROM persons p WHERE p.id = ? AND p.is_former = 0`,
    club.ownerPersonId,
  );
  if (!owner?.email) return;
  const name = club.name;
  const mail = withLocale(owner.locale, () => {
    const other = t`If that was not you, someone else is using your access: sign in, check the settings under Administration, and sign out the devices you do not know in your profile.`;
    return what === "mail"
      ? {
          subject: t`${name}: e-mail settings changed`,
          text: `${t`Hello,`}\n\n${t`${by} has just changed how the ${name} app sends e-mails. Sign-in codes go out this way.`}\n\n${other}\n`,
        }
      : {
          subject: t`${name}: SMS settings changed`,
          text: `${t`Hello,`}\n\n${t`${by} has just changed the SMS provider settings of the ${name} app. Sign-in codes by SMS go out this way.`}\n\n${other}\n`,
        };
  });
  try {
    await mailer.send(env, { to: owner.email, locale: owner.locale, ...mail }, via);
  } catch (err) {
    // Neither the address nor the server's answer (it may quote the address) goes into the log
    console.warn("Notice about changed sending settings not sent", err instanceof Error ? err.name : "error");
  }
}
