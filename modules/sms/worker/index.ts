// Worker part of the SMS module: provider settings, phone numbers, sign-in codes by SMS, and the text
// channel the core uses for codes and helper plan reminders (worker/domain/texts.ts).
import { stmt } from "../../../worker/lib/db";
import { defineWorkerModule } from "../../../worker/module-api";
import manifest from "../module";
import { smsRoutes } from "./routes";
import { sendSmsTo, smsAvailable } from "./settings";

export default defineWorkerModule({
  manifest,
  routes: smsRoutes,
  texts: { available: smsAvailable, send: sendSmsTo },
  // The mobile number goes when someone leaves the club (the account is only disabled)
  personLeaves: (db, personId) => [
    stmt(db, "UPDATE accounts SET phone = NULL, phone_verified_at = NULL WHERE person_id = ?", personId),
    stmt(db, "UPDATE notification_channels SET sms = 0 WHERE account_id IN (SELECT id FROM accounts WHERE person_id = ?)", personId),
  ],
});
