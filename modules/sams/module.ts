import { t } from "@lingui/core/macro";
import { defineModule } from "../../shared/module-api";

export default defineModule({
  id: "sams",
  kind: "fixtures",
  vendor: "SAMS",
  // New connectors start as beta: switched off until a club turns them on, marked "Beta" in the settings
  status: "beta",
  defaultOn: false,
  sports: ["volleyball"],
  label: () => t`Game schedule from SAMS`,
  description: () => t`Coaches link their team's calendar from the volleyball association's website (SAMS), and the club's server syncs the games and halls once a week when a coach opens the app.`,
  // Game schedules carry teams, halls and results, no personal data
  privacy: () => null,
});
