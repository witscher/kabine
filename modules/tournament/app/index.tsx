// App part of the tournament module: the switch in the form for a new special event, the card on the event page, the
// tournament itself as a page and, while it runs, in place of the start page.
import { t } from "@lingui/core/macro";
import { defineAppModule } from "../../../src/module-api";
import { lazyPage } from "../../../src/update";
import manifest from "../module";
import type { RunningTournament, TournamentAtEvent } from "../types";
import { TournamentCard } from "./card";
import { checkNew, NewTournament, saveNew } from "./parts";
import "./tournament.css";

const pages = () => import("./pages");
const HomeView = lazyPage(() => pages().then((m) => m.TournamentHome));

export default defineAppModule({
  manifest,
  routes: [{ path: "/turnier/:id", page: lazyPage(() => pages().then((m) => m.TournamentPage)) }],
  homeTakeover: {
    active: (data) => !!data,
    view: HomeView,
    back: (data) => ({ title: (data as RunningTournament).title, sub: t`The tournament is running. Back to it` }),
  },
  newSpecialEvent: { fields: NewTournament, check: checkNew, save: saveNew },
  eventSection: TournamentCard,
  eventSectionFirst: (data) => (data as TournamentAtEvent).phase !== null,
});
