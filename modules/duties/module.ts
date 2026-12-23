import { t } from "@lingui/core/macro";
import { defineModule } from "../../shared/module-api";

export default defineModule({
  id: "duties",
  kind: "feature",
  status: "stable",
  defaultOn: true,
  paths: [/^\/api\/(duties|duty-|admin\/duty-|admin\/skill-|admin\/qualifications|skill-link\/|profile\/duty-prefs)/],
  label: () => t`Helper duties`,
  description: () => t`Parents or players sign up for duties at games and special events (cake, timekeeping, washing shirts).`,
  privacy: () => ({
    stores: t`Who takes on which duty at which game or event, optional notes (e.g. which cake), duty preferences, who is approved for a duty that needs prior knowledge (e.g. youth referee), and the info for helpers of an event (a free text by its coaches or organisers).`,
    visibleTo: t`The helpers of the team see who takes on which duty by name as the club shows it; coaches and admins in full. The personal calendar link only contains your own duties and those of your children. Approvals: admins, the person and their parents; coaches when they enter someone. Info for helpers: whoever sees the event's helper plan.`,
    deleted: t`Duties at the season change; future duties when someone leaves the club. Approvals when an admin takes them back or the person leaves the club. Info for helpers with its event, at the latest at the season change.`,
  }),
});
