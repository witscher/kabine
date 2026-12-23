import { t } from "@lingui/core/macro";
import { defineModule } from "../../shared/module-api";

export default defineModule({
  id: "tournament",
  kind: "feature",
  // New modules start as beta: switched off until a club turns them on, marked "Beta" in the settings
  status: "beta",
  defaultOn: false,
  // Every API route of the module must match one of these (test/modules-contract.test.ts)
  paths: [/^\/api\/tournament\//],
  label: () => t`Tournament`,
  description: () =>
    t`An in-house tournament at a special event: everyone checks in on the spot, the app suggests a format that fits the people, fields and time, draws the teams and shows schedule, results and tables. While it runs, it stands on the start page.`,
  privacy: () => ({
    stores: t`Who was there, in which tournament team they played and who checked them in; first and last name of guests an organiser adds, with their age class. The schedule and the results contain no names.`,
    visibleTo: t`Everyone who sees the event: the invited players, their parents, coaches and organisers.`,
    deleted: t`Names, check-ins and teams seven days after the event, the results with the event, at the latest at the season change.`,
  }),
  notificationTopics: [{ id: "tournament", label: () => t`Tournament: check-in is open, your team` }],
});
