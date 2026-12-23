# Plan: Modul „Turnier“ für Sonderveranstaltungen

Stand: 23.12.2026. In Arbeit im Branch `feature/tournament`. Grundlage: der Vorschlag vom 22.12.2026 in `upstream-tasks.md`, die Turnierregeln der ursprünglichen Vereins-App und die Antworten des Maintainers vom 23.12.2026 (Abschnitt 9). Leitsatz: Das Modul kann viel, fragt aber wenig.

## 1. Worum es geht

Ein vereinsinternes Turnier an einem Tag: Kinder oder Erwachsene kommen, checken ein, werden zufällig und ausgewogen auf Mannschaften verteilt, spielen einen ausgelosten Spielplan, am Ende gibt es Tabellen, Finale und Sieger. Alles in der App, an einer Sonderveranstaltung.

Ergänzt am 23.12.2026 (Maintainer): Turniere mit anderen Vereinen, bei denen der Organisator die Mannschaften von Hand einträgt, ohne Spieler. Siehe `decisions.md`, Tournament.

**Vom Maintainer entschieden:**

- Das Turnier gehört zu einer Sonderveranstaltung. Keine eigene Seite, keine eigene Anmeldung.
- Wer teilnimmt, checkt sich selbst ein. Organisatoren können ebenfalls einchecken.
- Solange das Turnier läuft, zeigt die Startseite das Turnier statt der Termine. Admins und Organisatoren starten und beenden es.

## 2. Ablauf

| Phase | Was Organisatoren tun | Was die anderen sehen |
| --- | --- | --- |
| **Vorbereitung** | Auf der Terminseite „Turnier einrichten“, drei Fragen: Wie viele Spielfelder? Wann beginnt das erste Spiel? Bis wann muss das Feld frei sein (optional)? Die Wertung steht als fertiger Satz darunter und lässt sich ändern | Hinweis am Termin |
| **Check-in** | „Turnier starten“; Leute und Gäste eintragen; Vorschlag wählen, Mannschaften ansehen, tauschen, neu auslosen | Startseite: großer Knopf „Ich bin da“ (Eltern: je Kind einer), wer schon da ist |
| **Spiele** | „Mannschaften bestätigen“: Spielplan entsteht; Ergebnisse eintragen, Restplan verschieben | Eigene Mannschaft, nächstes Spiel, Ergebnisse, Tabellen, alle Mannschaften |
| **Beendet** | „Turnier beenden“ | Startseite wieder normal; Sieger, Ergebnisse und Tabellen bleiben am Termin |

- Vorläufige Mannschaften sehen nur Organisatoren, damit niemand einem Kind eine falsche nennt.
- Wer nach dem Auslosen eincheckt, kommt sofort in eine der kleinsten Mannschaften; sonst ändert sich nichts.
- Starten geht nur am Tag der Veranstaltung und nicht, wenn sie abgesagt ist. Eine Absage beendet den Turniermodus.
- Vergisst jemand das Beenden, endet das Turnier um 4 Uhr am nächsten Morgen. Das entscheidet die Uhrzeit beim Lesen, nicht der stündliche Cron, damit niemand hängen bleibt.
- „Zurücksetzen“ in drei Stufen mit zweiter Bestätigung: Ergebnisse; dazu Mannschaften und Plan; dazu die Check-ins.

## 3. Wer darf was

| Rolle | Rechte |
| --- | --- |
| Admin, Trainer der eingeladenen Mannschaften, Ersteller und Organisatoren der Veranstaltung | alles |
| Spieler, Eltern | sich selbst und die eigenen Kinder ein- und bis zur Auslosung auschecken, alles ansehen |

- **Keine eigene Helferrolle.** Es sind dieselben Leute, die die Helferdienste der Veranstaltung verwalten (`mayManageDuties`). Wer vor Ort helfen soll, wird Organisator; das gibt es schon, und die Oberfläche bleibt klein.
- **Einchecken darf jeder für sich und die eigenen Kinder**, auch ein Kind selbst, wenn sonst die Eltern antworten: Es steht ja in der Halle. Auch wer abgesagt hatte, darf einchecken.

## 4. Startseite im Turniermodus

- **Für wen:** wer mitspielen kann (auch über die Kinder) und wer das Turnier leitet. Wer abgesagt hat und nicht eingecheckt ist, behält die normale Startseite, ebenso alle anderen.
- **Immer sichtbar:** „Zu den Terminen“ und auf der Terminliste „Zurück zum Turnier“. Am selben Tag kann ein Training oder Spiel einer anderen Mannschaft sein.
- **Neuer Hook `homeTakeover`** in `src/module-api.ts`: eine Komponente und die Frage „gilt das für mich?“. Das vorhandene `takeover` von `homeList` tauscht nur die Auswahl der Liste, nicht die Seite.
- **Kein zusätzlicher Server-Hook nötig.** Die Startseite lädt schon `/api/events`, und der vorhandene Hook `eventPage` liefert dort Daten je Modul mit. Kommt darin ein laufendes Turnier zurück, zeigt die Seite das Turnier. Dadurch blitzen die Termine auch nicht kurz auf. Kosten je Aufruf: eine Abfrage auf einen Teilindex, der fast immer leer ist.
- Das Einschalten sitzt als Knopf auf der Terminseite (Hook `eventSection`), nicht im Formular. So braucht das Formular keinen neuen Hook, und bestehende Veranstaltungen lassen sich nachrüsten.

## 5. Regeln

Reine Funktionen in `modules/tournament/shared/`, ohne Datenbank, mit Tests. App und Server rechnen damit gleich.

- **Turnierformen:** jeder gegen jeden (ein- oder zweimal), jeder gegen jeden mit Finale, zwei Gruppen mit Finale der Gruppensieger, zwei Gruppen mit Spielen um jeden Platz, zwei oder vier Gruppen mit Halbfinale, Spiel um Platz 3 und Finale. 2 bis 16 Mannschaften, 1 bis 6 Spielfelder.
- **Vorschläge:** Aus Eingecheckten, Spielfeldern und Zeit rechnet die App alle Kombinationen durch und zeigt die drei besten, jede mit Mannschaftsgröße, Zahl der Spiele, Spielzeit und Ende. Gut heißt: übliche Mannschaftsgröße der Sportart, drei bis sechs Spiele je Mannschaft, nicht zu kurze Spiele, fertig vor dem Ende der Hallenzeit. Wer anders will, wählt die Zahl der Mannschaften und die Spielzeit selbst.
- **Auslosen:** zufällig; Größe und Altersklassen unterscheiden sich zwischen den Mannschaften um höchstens eine Person, danach werden Mädchen und Jungen durch Tauschen ausgeglichen. Das Geschlecht kommt aus der Mannschaft im Verein, bleibt bei gemischten unbekannt und wird nie abgefragt.
- **Tauschen:** Wenn zwei nicht zusammen spielen sollen, wählt die App den Tauschpartner zufällig aus derselben Altersklasse. Aussuchen geht absichtlich nicht, damit niemand Freunde zusammensteckt.
- **Spielplan:** auf allen Feldern gleichzeitig, möglichst niemand zweimal direkt hintereinander, das Finale allein am Schluss.
- **Wertung je Turnier:** Punkte für Sieg, Unentschieden und Niederlage; bei Gleichstand zuerst Tordifferenz oder zuerst direkter Vergleich; auf Wunsch zählt je Spiel höchstens eine bestimmte Tordifferenz, damit hohe Siege gegen Kleine nichts bringen. Danach Tore, zuletzt das Los. Vorgaben aus der Sportart (Handball 2 Punkte, Fußball 3).
- **Alle Sportarten:** gespielt wird auf Zeit, auch beim Volleyball (Punkte statt Tore). Sätze gibt es nicht.

## 6. Technik

**Tabellen** (eine Migration, nur neue Tabellen, damit die vorige Version weiterläuft):

| Tabelle | Inhalt |
| --- | --- |
| `tournaments` | je Veranstaltung eine Zeile: Phase, Angaben und Wertung, gewählte Form mit Namen der Mannschaften, Spiele und Ergebnisse als JSON, `version` |
| `tournament_entries` | je eingecheckter Person oder Gast eine Zeile: Person oder Name, Altersklasse, Turniermannschaft, von wem eingecheckt |

- **Zwei Geräte gleichzeitig:** Änderungen am Turnier gelten nur, wenn `version` noch stimmt, sonst liest der Server neu und versucht es noch einmal. Check-ins sind eigene Zeilen und kommen sich nicht in die Quere.
- **Live ohne neue Durable-Object-Klasse.** `DutyHub` speichert nichts und meldet nur „etwas hat sich geändert“. Derselbe Code trägt auch Turniere, unter eigenen Namen je Veranstaltung. Kein Verein muss seine `wrangler.jsonc` ändern, und weil die Klasse gleich bleibt, gibt es nach einem Update auch keine alten Methoden. Nötig ist nur, `dutyHubStub` auf beliebige Kanalnamen zu erweitern.
- **Ein Kanal für alle:** Wer da ist, dürfen alle sehen. Organisatoren laden sofort nach, die anderen mit zufälliger Verzögerung von bis zu 8 Sekunden, damit viele Check-ins hintereinander nur ein Nachladen auslösen.
- **Last:** Abfragen alle 3 Sekunden wären bei 150 Handys in drei Stunden etwa 540.000 Anfragen; der kostenlose Workers-Tarif erlaubt 100.000 am Tag. Mit Live-Kanal sind es bei rund 35 Änderungen für alle etwa 5.000 bis 10.000 (*Schätzung*, vor der Freigabe mit einem Lasttest prüfen).
- **Offline:** Das Handy zeigt den letzten Stand. Einchecken und Ergebnisse brauchen Netz.
- **Ausdrucke** (Spielplan, Mannschaften, Namensliste): Druckansicht der App statt der Bibliothek `pdf-lib`, also ohne neue Abhängigkeit. Zuerst auf iPhone und Android prüfen, ob das Drucken aus der installierten App klappt.

## 7. Nachrichten und Datenschutz

- **Push beim Start:** „Check-in ist offen“ an alle Eingeladenen, die nicht abgesagt haben, unter Profil → Benachrichtigungen abschaltbar. Keine weiteren Nachrichten, die Startseite ist live.
- **Neue Daten über Kinder:** wer da war, in welcher Turniermannschaft, Namen von Gästen. Alle, die den Termin sehen, sehen das; Gründe von Absagen erscheinen nirgends.
- **Löschen:** Namen von Gästen, Check-ins und Zuteilungen 7 Tage nach dem Ende. Ergebnisse und Tabellen ohne Namen bleiben bis zum Saisonwechsel.
- **Statistik:** Ein Check-in ändert keine Statistik. Sonderveranstaltungen zählen dort ohnehin nicht (`worker/domain/stats.ts`).
- Im selben Schritt anzupassen: `privacy()`, `docs/privacy.md` und `.de.md`, Export, `personLeaves`, Saisonwechsel, `docs/dev/security.md` und die Namensregel in `AGENTS.md`.

**Antwortarten:** alle, auch „Anmeldung je Familie“: Eingecheckt wird die einzelne Person, die Antwort auf die Einladung spielt keine Rolle.

## 8. Schritte

1. **Kern:** Hook `homeTakeover`, Kanalnamen für den Live-Kanal, das Nachladen über die Live-Verbindung als gemeinsame Funktion.
2. **Turnier von Anfang bis Ende:** einrichten, starten, Check-in, Gäste, Vorschläge, auslosen, tauschen, bestätigen, Spielplan, Ergebnisse, Tabellen, Finale, Nachzügler, verschieben, zurücksetzen, beenden, Push, Löschen, Datenschutztexte.
3. **Später:** Ausdrucke (Spielplan, Mannschaften), Betreuer je Mannschaft, Turnier mit erfundenen Namen in der Demo, Lasttest mit 150 Handys.

**Wichtigste Tests:** Rechte jeder Rolle für jede Aktion; niemand außer Organisatoren sieht vorläufige Mannschaften; zwei Geräte gleichzeitig; Nachzügler; Absage während des Turniers; Ende um 4 Uhr; Löschen nach 7 Tagen; Auslosung und Spielpläne über alle Größen und Formen.

**Risiken:** Ein Update während des Turniers lässt die App kurz pausieren. Ohne Netz in der Halle zeigt das Handy den letzten Stand, eintragen geht dann nicht.

## 9. Entscheidungen des Maintainers (23.12.2026)

- **Namen:** Bei einem vereinsinternen Turnier darf jeder alle sehen, die mitmachen, auch die anderen Mannschaften. Wer mit wem spielt, ist Gesprächsthema und gehört zum Vereinsleben. Namen erscheinen so, wie der Verein sie anzeigt.
- **Code vor Ort:** nein. Einchecken geht ab dem Start durch einen Organisator. Wer sich aus der Ferne einträgt, fällt auf.
- **Turnierform:** möglichst viele Formen, aber die App fragt nur nach Spielfeldern und Zeit und schlägt dann vor. Die Wertung ist je Turnier einstellbar.
