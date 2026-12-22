# SAMS

Spielpläne der deutschen Volleyballverbände, die ihre Ligen in SAMS führen: die DVV-Ligen und die meisten Landesverbände (Baden, Württemberg, Hessen, Rheinland-Pfalz, Saarland, Sachsen, Sachsen-Anhalt, Thüringen, Schleswig-Holstein, Niedersachsen und Bremen, Berlin, NRW). Nicht Bayern, dessen Verband ein eigenes Portal hat. Ein Trainer fügt den Link zum Kalender oder zur Seite der Mannschaft auf der Website des Verbands ein, danach kommen die Spiele und Hallen der Mannschaft von selbst in Kabine. Beta, standardmäßig ausgeschaltet.

- **Zugang:** der öffentliche Kalender-Export, den jede Mannschaftsseite eines SAMS-Verbandsportals anbietet (*ics export*, `https://<Portal>/iCal/team/matches.ical?teamId=<id>&calenderType=ics`), gedacht für Kalender-Apps, ohne Anmeldung. Alle Portale (`www.vlw-online.de`, `<verband>.sams-server.de`, …) liefern für eine Mannschafts-ID denselben Kalender. Der CSV-Export braucht eine Sitzung und wird nicht genutzt, die HTML-Seiten auch nicht.
- **Der Server des Vereins ruft ab** (`fetchFrom: "worker"`): Der Kalender sendet keinen CORS-Header, Browser dürfen ihn deshalb nicht lesen. Der Server ruft nur bei `<verband>.sams-server.de` ab (`dvv.sams-server.de`, wenn der Link ein anderes Portal nennt), nie bei der Adresse eines eingefügten Links.
- **Daten:** je Spiel die ID (eine UUID), Datum und Beginn (Ortszeit), Heim und Gast, Halle mit Adresse. Der Kalender hat **keine Ergebnisse, kein Schiedsgericht und keine Tabelle**: Ergebnisse bleiben leer, die Vorlage „Schiedsgericht“ wendet ein Trainer von Hand an. Spiele ohne Uhrzeit (00:00) werden übersprungen, abgesagte weggelassen, Kabine sagt sie dann ab. Keine personenbezogenen Daten.
- **Beispiele:** `samples/schedule.json` ist ein erfundener Kalender (als JSON-Text) im Format von SAMS (im Dezember 2026 mit einem echten Mannschaftskalender verglichen), `samples/links.json` ein Kalenderlink eines Verbands bei sams-server.de, einer eines Portals mit eigener Domain und eine Mannschaftsseite.

Offen: Ob eine Mannschaft ihre ID in der nächsten Saison behält, ist noch nicht bekannt. Eine Mannschaft in Liga und Pokal hat je Wettbewerb eine ID; Kabine verknüpft eine davon (die Liga).

## Link der Mannschaft

Ein Trainer der Mannschaft oder ein Admin kopiert den Link einmal:

1. Auf der Website des Verbands (z. B. *Spielbetrieb* → die Liga → *Mannschaften*) die Mannschaft und ihre *Spiele* öffnen.
2. Unter den Spielen den Link hinter *ics export* (oder *iCal export*) kopieren, oder die Adresse der Mannschaftsseite aus der Adresszeile. Sie sehen so aus (die Zahlen hier sind erfunden):

   - `https://vlw.sams-server.de/iCal/team/matches.ical?teamId=99901&calenderType=ics`
   - `webcal://www.vlw-online.de/iCal/team/matches.ical?teamId=99901&calenderType=ical`
   - `https://www.vlw-online.de/cms/home/…/frauen.xhtml?…&LeaguePresenter.teamListView.teamId=99901`

   Es zählt die Zahl nach `teamId=`.
3. In Kabine *Team → Einstellungen → Spielplan* öffnen, den Link bei *Link zum Kalender der Mannschaft bei SAMS* einfügen (sind mehrere Quellen eingeschaltet, zuerst *SAMS* wählen), *Spielplan verknüpfen* und dann *Jetzt abgleichen* tippen.

## Wie der Abgleich läuft

- **Der Server des Vereins ruft ab, die App eines Trainers stößt es an.** Auf Knopfdruck (*Jetzt abgleichen*) und von selbst einmal pro Woche, wenn ein Trainer der Mannschaft die App öffnet und der letzte Abgleich 7 Tage her ist, solange die Mannschaft noch Spiele vor sich hat. Der Server hat keinen eigenen Zeitplan.
- **Der Knopf:** Trainer höchstens einmal pro Stunde und Mannschaft, Admins höchstens alle 10 Minuten pro Mannschaft. Mehrere Trainer lösen einen Abruf aus, nicht jeder einen.
- **Wenn es scheitert,** steht der Fehler unter *Mannschaft → Einstellungen* und *Verwaltung → Spielpläne*, und der nächste App-Start eines Trainers versucht es erneut.

**Wie wenig:** eine Anfrage pro Mannschaft und Woche in der Saison, bei einem Verein mit 20 Mannschaften etwa 20 Anfragen pro Woche. Eine Kalender-App, die denselben Kalender abonniert, ruft ihn mehrmals am Tag ab.

## Code

| Datei | Was |
| --- | --- |
| `module.ts` | Manifest |
| `worker/connector.ts` | Links, Abruf, Lesen des Kalenders |
| `worker/index.ts` | meldet den Connector an |
| `samples/` | Links und ein erfundener Kalender für test/fixtures-contract.test.ts |
| `test/sams.test.ts` | Links, Lesen, Abruf durch den Server |
