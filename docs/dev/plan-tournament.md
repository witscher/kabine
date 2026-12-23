# Plan: Modul „Turnier“ für Sonderveranstaltungen

Stand: 22.12.2026, nach v1.0.4. Noch nichts gebaut. Grundlage: der Vorschlag vom 22.12.2026 in `upstream-tasks.md` und die Turnierregeln der ursprünglichen Vereins-App, die bei einem echten Turnier im Einsatz waren. Offene Entscheidungen heißen **F1–F3** (Abschnitt 9), alles andere ist als Vorschlag entschieden und begründet.

## 1. Worum es geht

Ein vereinsinternes Turnier an einem Tag: Kinder oder Erwachsene kommen, checken ein, werden zufällig und ausgewogen auf Mannschaften verteilt, spielen einen ausgelosten Spielplan, am Ende gibt es Tabellen, Finale und Sieger. Alles in der App, an einer Sonderveranstaltung.

Nicht gemeint: Turniere mit fremden Vereinen und festen Mannschaften. Dafür gibt es weiter „Spiel anlegen“.

**Vom Maintainer entschieden:**

- Das Turnier gehört zu einer Sonderveranstaltung. Keine eigene Seite, keine eigene Anmeldung.
- Wer teilnimmt, checkt sich selbst ein. Organisatoren können ebenfalls einchecken.
- Solange das Turnier läuft, zeigt die Startseite das Turnier statt der Termine. Admins und Organisatoren starten und beenden es.

## 2. Ablauf

| Phase | Was Organisatoren tun | Was die anderen sehen |
| --- | --- | --- |
| **Vorbereitung** | Auf der Terminseite „Turnier einrichten“: Beginn, Spielzeit, Pause, Form (F3) | Hinweis „Mit Turnier“ am Termin |
| **Check-in** | „Turnier starten“; Liste der Eingecheckten, Gäste eintragen, Mannschaften auslosen, ansehen, tauschen, neu auslosen | Startseite: großer Knopf „Ich bin da“ (Eltern: je Kind einer), danach „Du bist dabei, die Mannschaften folgen“ |
| **Spiele** | „Mannschaften bestätigen“: Spielplan entsteht; Ergebnisse eintragen, Restplan verschieben | Eigene Mannschaft, nächstes Spiel, Ergebnisse, Tabellen, ganzer Plan |
| **Beendet** | „Turnier beenden“ | Startseite wieder normal; Sieger, Ergebnisse und Tabellen bleiben auf der Terminseite |

- Vorläufige Mannschaften sehen nur Organisatoren, damit niemand einem Kind eine falsche nennt.
- Wer nach dem Bestätigen eincheckt, kommt sofort in eine der kleinsten Mannschaften; sonst ändert sich nichts.
- Starten geht nur am Tag der Veranstaltung und nicht, wenn sie abgesagt ist. Eine Absage beendet ein laufendes Turnier.
- Vergisst jemand das Beenden, endet das Turnier um 4 Uhr am nächsten Morgen. Das entscheidet die Uhrzeit beim Lesen, nicht der stündliche Cron, damit niemand hängen bleibt.
- „Zurücksetzen“ in drei Stufen mit zweiter Bestätigung: Ergebnisse; dazu Mannschaften und Plan; dazu die Check-ins.

## 3. Wer darf was

| Rolle | Rechte |
| --- | --- |
| Admin, Ersteller und Organisatoren der Veranstaltung | alles |
| Check-in-Helfer | einchecken, Gäste eintragen, bestätigte Mannschaften und Plan sehen, sonst nichts |
| Coach einer Turniermannschaft | sieht die eigene Mannschaft zuerst, eigene Spiele sind markiert |
| Spieler, Eltern | sich selbst und die eigenen Kinder ein- und bis zur Auslosung auschecken |

- **Trainer der eingeladenen Mannschaften sind automatisch Check-in-Helfer.** Organisatoren können es ihnen nehmen. So hat es sich beim echten Turnier bewährt, und sonst muss vor Ort jemand Rollen verteilen.
- Was Helfer dürfen, ist auf dem Server eine feste Liste. Neue Funktionen sind für sie damit zuerst gesperrt.
- Selbst einchecken darf, wer für die Person zu- und absagen darf (`requireActFor`, einschließlich der Grenzen für Kinder). Wer abgesagt hat, wird von Organisatoren oder Helfern eingecheckt.

## 4. Startseite im Turniermodus

- **Für wen:** eingeladene Spieler, ihre Eltern, Trainer der eingeladenen Mannschaften, Organisatoren, Helfer und Admins. Alle anderen behalten ihre normale Startseite.
- **Immer sichtbar:** „Zu den Terminen“ und auf der Terminliste „Zurück zum Turnier“. Am selben Tag kann ein Training oder Spiel einer anderen Mannschaft sein.
- **Neuer Hook `homeTakeover`** in `src/module-api.ts`: eine Komponente und die Frage „gilt das für mich?“. Das vorhandene `takeover` von `homeList` tauscht nur die Auswahl der Liste, nicht die Seite.
- **Kein zusätzlicher Server-Hook nötig.** Die Startseite lädt schon `/api/events`, und der vorhandene Hook `eventPage` liefert dort Daten je Modul mit. Kommt darin ein laufendes Turnier zurück, zeigt die Seite das Turnier. Dadurch blitzen die Termine auch nicht kurz auf. Kosten je Aufruf: eine Abfrage auf einen Teilindex, der fast immer leer ist.
- Das Einschalten sitzt als Knopf auf der Terminseite (Hook `eventSection`), nicht im Formular. So braucht das Formular keinen neuen Hook, und bestehende Veranstaltungen lassen sich nachrüsten.

## 5. Regeln (aus der Vereins-App übernommen)

Reine Funktionen in `modules/tournament/shared/`, ohne Datenbank, mit Tests:

- **Auslosen:** zufällig; Größe und Altersklassen unterscheiden sich zwischen den Mannschaften um höchstens eine Person, danach werden Mädchen und Jungen durch Tauschen ausgeglichen. Das Geschlecht kommt aus der Mannschaft im Verein, bleibt bei gemischten unbekannt und wird nie abgefragt.
- **Tauschen:** Wenn zwei nicht zusammen spielen sollen, wählt die App den Tauschpartner zufällig aus derselben Altersklasse. Aussuchen geht absichtlich nicht, damit niemand Freunde zusammensteckt.
- **Spielplan:** jeder gegen jeden in der Gruppe, möglichst niemand zweimal direkt hintereinander, danach das Finale der Gruppenersten.
- **Tabelle:** Punkte, Tordifferenz, Tore, direkter Vergleich, Los.

**Anpassungen für Kabine:** Altersklassen kommen aus der Saison des Vereins statt fest E bis B. Punkte für einen Sieg (Handball 2, Fußball 3) und übliche Spielzeit kommen aus dem Sportprofil. Die Zahl der Mannschaften schlägt die App aus den Eingecheckten vor. Das Modul gibt es zuerst für Handball, Fußball und „andere Sportart“; Sätze (Volleyball) brauchen eine eigene Tabelle und kommen später. Die Startanimation der Vereins-App wird nicht übernommen.

## 6. Technik

**Tabellen** (eine Migration, nur neue Tabellen, damit die vorige Version weiterläuft):

| Tabelle | Inhalt |
| --- | --- |
| `tournaments` | je Veranstaltung eine Zeile: Phase, Beginn, Ende, Einstellungen, Mannschaften, Spiele und Ergebnisse als JSON, `version` |
| `tournament_entries` | je eingecheckter Person oder Gast eine Zeile: Person oder Vor- und Nachname, Altersklasse, Turniermannschaft, von wem eingecheckt |
| `tournament_roles` | Helfer (auch entzogen) und Coach je Mannschaft |

- **Zwei Geräte gleichzeitig:** Änderungen am Turnier gelten nur, wenn `version` noch stimmt, sonst liest der Server neu und versucht es noch einmal. Check-ins sind eigene Zeilen und kommen sich nicht in die Quere.
- **Live ohne neue Durable-Object-Klasse.** `DutyHub` speichert nichts und meldet nur „etwas hat sich geändert“. Derselbe Code trägt auch Turniere, unter eigenen Namen je Veranstaltung. Kein Verein muss seine `wrangler.jsonc` ändern, und weil die Klasse gleich bleibt, gibt es nach einem Update auch keine alten Methoden. Nötig ist nur, `dutyHubStub` auf beliebige Kanalnamen zu erweitern.
- **Zwei Kanäle:** Check-ins gehen nur an Organisatoren und Helfer, alles andere an alle. Die Handys laden mit zufälliger Verzögerung bis zu 3 Sekunden nach.
- **Last:** Abfragen alle 3 Sekunden wären bei 150 Handys in drei Stunden etwa 540.000 Anfragen; der kostenlose Workers-Tarif erlaubt 100.000 am Tag. Mit Live-Kanal sind es bei rund 35 Änderungen für alle etwa 5.000 bis 10.000 (*Schätzung*, vor der Freigabe mit einem Lasttest prüfen).
- **Offline:** Das Handy zeigt den letzten Stand. Einchecken und Ergebnisse brauchen Netz.
- **Ausdrucke** (Spielplan, Mannschaften, Namensliste): Druckansicht der App statt der Bibliothek `pdf-lib`, also ohne neue Abhängigkeit. Zuerst auf iPhone und Android prüfen, ob das Drucken aus der installierten App klappt.

## 7. Nachrichten und Datenschutz

- **Push beim Start:** „Check-in ist offen“ an alle Eingeladenen, die nicht abgesagt haben, unter Profil → Benachrichtigungen abschaltbar. Keine weiteren Nachrichten, die Startseite ist live.
- **Neue Daten über Kinder:** wer da war, in welcher Turniermannschaft, Namen von Gästen. Gründe von Absagen erscheinen nirgends.
- **Löschen:** Namen von Gästen, Check-ins und Zuteilungen 7 Tage nach dem Ende. Ergebnisse und Tabellen ohne Namen bleiben bis zum Saisonwechsel.
- **Statistik:** Ein Check-in ändert keine Statistik. Sonderveranstaltungen zählen dort ohnehin nicht (`worker/domain/stats.ts`).
- Im selben Schritt anzupassen: `privacy()`, `docs/privacy.md` und `.de.md`, Export, `personLeaves`, Saisonwechsel, `docs/dev/security.md` und je nach F1 die Namensregel in `AGENTS.md`.

**Antwortarten:** erlaubt bei normaler Zu- und Absage, freiwilliger Teilnahme und „ohne Teilnahme“. Nicht bei „Anmeldung je Familie“, weil es dort keine einzelnen Spieler gibt.

## 8. Schritte

Jeder Schritt ist für sich fertig, getestet und benutzbar.

1. **Kern:** Hook `homeTakeover`, Kanalnamen für den Live-Kanal. Eigener Pull Request, wie `AGENTS.md` es verlangt.
2. **Grundlage:** Modul (Beta, aus), Tabellen, einrichten, starten, beenden, Check-in, Turniermodus der Startseite, Push, Datenschutztexte.
3. **Spielbetrieb:** auslosen, tauschen, bestätigen, Spielplan, Ergebnisse, Tabellen, Finale, Nachzügler, verschieben, zurücksetzen.
4. **Vor Ort:** Helfer, Coaches, Gäste, Filter und Zahlen je Mannschaft, Ausdrucke.
5. **Freigabe:** Turnier mit erfundenen Namen in der Demo, Browser-Test mit allen Rollen, Lasttest, Probelauf auf der Testinstallation, danach Release.

**Wichtigste Tests:** Rechte jeder Rolle für jede Aktion; niemand außer Organisatoren sieht vorläufige Mannschaften; zwei Geräte gleichzeitig; Nachzügler; Absage während des Turniers; Ende um 4 Uhr über die Zeitumstellung; Löschen nach 7 Tagen; Auslosung über viele zufällige Läufe.

**Risiken:** Ein Update während des Turniers lässt die App kurz pausieren, deshalb warnt der Update-Knopf, solange ein Turnier läuft. Ohne Netz in der Halle hilft nur der Ausdruck.

## 9. Offene Entscheidungen

- **F1 Namen in der eigenen Mannschaft:** Dürfen Spieler und Eltern sehen, wer mit ihnen in der Turniermannschaft ist? *Vorschlag: ja, so, wie der Verein Namen anzeigt (`worker/domain/names.ts`), nur die eigene Mannschaft und erst nach dem Bestätigen.* Sonst müssen Trainer vor Ort alle Namen vorlesen. Es wäre eine neue Ausnahme von der Namensregel.
- **F2 Code vor Ort:** Soll zum Einchecken ein Code nötig sein, der in der Halle aushängt? *Vorschlag: nein.* Der Check-in ist erst ab dem Start offen, und Organisatoren können Haken entfernen. Lässt sich später ergänzen.
- **F3 Turnierform:** *Vorschlag: zwei Formen auf einem Spielfeld:* „zwei Gruppen und Finale“ und, für wenige Mannschaften, „jeder gegen jeden“. Mehrere Spielfelder und Platzierungsspiele später.
