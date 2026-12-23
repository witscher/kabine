// Worker part of the tournament module: the API (routes), the running tournament for home (eventPage), the card on the
// event page (eventDetail), clean-up of names (cron).
import { defineWorkerModule } from "../../../worker/module-api";
import { stmt } from "../../../worker/lib/db";
import { eventTeams } from "../../../worker/domain/events";
import manifest from "../module";
import { atEvent, deleteOldNames, runningFor } from "./domain";
import { routes } from "./routes";

export default defineWorkerModule({
  manifest,
  routes,
  // Whatever is selected on home: the tournament stands in for the whole page
  eventPage: (db, actor, q) => (q.past ? Promise.resolve(null) : runningFor(db, actor)),
  eventDetail: (db, actor, event, ctx) =>
    atEvent(
      db,
      actor,
      event,
      eventTeams(event, ctx).map((tm) => tm.id),
    ),
  cron: (env, now) => deleteOldNames(env.DB, now),
  personLeaves: (db, personId) => [stmt(db, "DELETE FROM tournament_entries WHERE person_id = ?", personId)],
  exportTables: ["tournaments", "tournament_entries"],
  // Events go with the season and take their tournaments along; this also covers special events that stay, but not the
  // schedule of one that is still ahead
  seasonChange: (db) => [stmt(db, "DELETE FROM tournaments WHERE phase <> 'setup' AND rehearsal = 0 AND event_id IN (SELECT id FROM events WHERE starts_at < date('now'))")],
});
