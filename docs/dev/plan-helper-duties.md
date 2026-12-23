# Plan: Helferdienste vereinfachen

Stand: 23.12.2026, geprüft an v1.0.4. Umgesetzt im Branch `feature/ui-simplify`, Ergebnis und Abweichungen in `decisions.md` („Who helps, in the duty plan“). Offene Entscheidungen heißen **F1–F3** (Abschnitt 8), alles andere ist als Vorschlag entschieden und begründet.

## 1. Worum es geht

Wer einen Dienst übernehmen darf, hängt heute von neun Stellen ab: Dienstart, Vorlage, Zeitblock, Einstellungen der Mannschaft, Altersklasse, Freigaben, „Das kann ich“ im Profil, Merkmal „Vollmitglied“, Sondertermin. Zwei davon beantworten dieselbe Frage zur Hälfte: Die Dienstart sagt, *wer* hilft, Vorlage und Zeitblock sagen, *aus welcher Mannschaft*. Ist „Helfer aus“ gesetzt, zählt „Wer hilft“ nicht mehr (`blockRoles` in `worker/domain/duties.ts`), ohne dass es irgendwo steht.

**Ziel:** Beide Fragen stehen zusammen im Dienstplan. Am Termin ändert man nur die Ausnahme. Sondertermine bekommen eine eigene, einfache Liste.

**Vom Maintainer entschieden:**

- Aufgaben sind Dienste außerhalb des Termins. Bei einer Aufgabe gibt man nur an, ob sie **zum Terminstart** fertig sein soll oder **nach dem Termin** gemacht wird. Kein eigenes Fälligkeitsdatum, keine Uhrzeit, keine Dauer.

## 2. Fälle, die gehen müssen

| Fall | Heute (nachgestellt) | Nach dem Umbau |
| --- | --- | --- |
| Theke, Zeitnehmer, Sekretär durch die Eltern der Mannschaft | geht | geht, Normalfall |
| Zeitnehmer und Sekretär aus anderen Jugendmannschaften | geht | geht |
| Mix: ein Elternteil und jemand aus einer anderen Jugend | geht mit zwei Zeilen | geht mit zwei Zeilen; mehrere Mannschaften auch in einer |
| Erste Mannschaft: Ordner reihum aus allen Erwachsenenmannschaften, Wischer reihum aus den Kindermannschaften | geht, nach Änderungen an der Vorlage ungerecht | geht, gerecht, mit Vorschau |
| Vereinsfest: Teig mitbringen, Kuchen backen, Waffeln backen, Theke | nur mit Umwegen, Trainer und Spieler können eigene Dienste nicht übernehmen | Aufgaben und Schichten, alle Eingeladenen |
| Vereinsinternes Turnier | wie jeder Sondertermin | dieselbe Seite wie beim Vereinsfest |

## 3. Begriffe und Regeln

| Begriff | Bedeutung |
| --- | --- |
| **Dienst** | was zu tun ist: Name, Schicht oder Aufgabe, Notiz erlaubt, Vorkenntnisse, nur Erwachsene, „Helfer gesucht“ schicken |
| **Schicht** (heute „Vor Ort“) | während des Termins, mit Beginn und Ende |
| **Aufgabe** | außerhalb des Termins: „zum Terminstart“ oder „nach dem Termin“ |
| **Dienstplan** (heute „Vorlage“) | welche Dienste ein Spiel bekommt, mit Plätzen und Zeiten, **und wer hilft** |

**Wer hilft** besteht aus drei Antworten:

1. **Welche Leute?** Eltern, Spieler, Trainer, Mitglieder (mehrere möglich)
2. **Aus welchen Mannschaften?** die gerade spielt, bestimmte (mehrere möglich), alle; bei bestimmten der Schalter „Abwechselnd“
3. **Wie kommen sie dazu?** tragen sich ein, oder der Trainer teilt ein

Darunter steht immer der fertige Satz, etwa „Spieler von mD, wD und mE, abwechselnd“. Denselben Satz zeigen Dienstplan, „Dienste verwalten“ und Zeitblock. „Wie Dienstart“ gibt es nicht mehr.

**Eltern und Spieler anderer Mannschaften** bleiben verschieden: Bei „Spieler“ macht das Kind den Dienst und die Eltern tragen es ein, bei „Eltern“ machen ihn die Eltern selbst. Eltern anderer Mannschaften sind neu.

**Aufgaben in den Daten:** Ein Zeitblock einer Aufgabe hat schon heute Beginn = Ende, entweder am Beginn oder am Ende des Termins (`blockFromItem`). „Zum Terminstart“ und „nach dem Termin“ sind also neue Beschriftungen für „Davor“ und „Danach“; es braucht dafür keine Migration. Auch die Erinnerungen drei Tage und einen Tag vor dem Termin passen für beide.

**Abwechselnd, neue Regel:** Dran ist die Mannschaft der Liste, deren nächstgelegener Einsatz in diesem Dienst (davor oder danach) am weitesten entfernt ist. Wer noch nie dran war, kommt zuerst; bei Gleichstand zählt die Reihenfolge der Liste. Einsätze zählen über alle Listen desselben Dienstes, abgesagte Spiele zählen nicht.

- *Grund:* `nextRotationTeam` nimmt heute die Mannschaft nach dem spätesten Block mit **genau gleicher** Liste, auch wenn das Spiel abgesagt ist. Nach dem Speichern einer Vorlage werden nur Spiele ohne Einträge neu erzeugt. Im Test war dadurch eine Mannschaft zweimal hintereinander Ordner, obwohl nur die Liste der Wischer geändert wurde.
- *Geprüft:* Simulation mit 20.000 zufälligen Spielplänen, je einmal frisch und einmal nach einer Listenänderung: nie zweimal hintereinander, bei frischen Plänen höchstens ein Einsatz Unterschied. Von Hand gesetzte Mannschaften und Spiele mit Einträgen bleiben stehen, dort kann es weiter vorkommen.
- Gewechselt wird je Heimspiel, nicht je Woche.

## 4. Seiten

- **Verwaltung → Helferdienste** mit drei Reitern:
  - **Dienstplan** (zuerst): je Zeile Dienst, Plätze, Zeit und der Satz, wer hilft. Darunter „Kommt automatisch dazu“ mit den Pflichtdiensten der Altersklassen (`age_class_duties`), heute nur unter Altersklassen.
  - **Dienste:** die Eigenschaften aus Abschnitt 3.
  - **Freigaben:** die heutige eigene Seite. `/verwaltung/freigaben` bleibt als Weiterleitung.
- **Dienst im Dienstplan bearbeiten:** eine Maske für „Wer hilft“. Bei „Abwechselnd“ mit Vorschau der nächsten Spiele. Neue Zeilen übernehmen die letzte Wahl für diesen Dienst.
- **Dienste verwalten am Spiel:** jeder Dienst mit Satz und Eingetragenen, Abweichungen vom Plan tragen „Nur hier“. Dieselbe Maske, ohne „Abwechselnd“; dort wählt man wie heute, wer diesmal dran ist.
- **Helfer am Sondertermin:** zwei Listen, **Aufgaben** und **Schichten vor Ort**.
  - Neue Aufgabe: Name, zum Terminstart oder nach dem Termin, Plätze, Notiz erlaubt.
  - Neue Schicht: Name, Beginn, Dauer, Plätze, nur Erwachsene.
  - Voreinstellung: alle Eingeladenen dürfen helfen (F1).
  - „Als Vorlage speichern“ für das nächste Mal.
- **Eintragen mit Vorkenntnissen:** Der Knopf heißt immer „Eintragen“. Beim ersten Mal fragt die App „Kannst du das?“ und speichert das Ja als `skill_consents`. Heute führt ein Link ins Profil, dort muss man eineinhalb Bildschirme weit suchen. Bei Diensten mit Freigabe durch einen Admin bleibt es beim Hinweis.

## 5. Technik

**Aufgaben am Sondertermin (ohne Migration)**

- `POST /duties/events/:id/blocks` und `dutyBlockStatements` in `worker/routes/events.ts` legen eigene Dienste fest mit `mode = 'onsite', who_parents = 1` an. Beide nehmen künftig Art, Notiz, nur Erwachsene und „wer hilft“ entgegen. Die Spalten gibt es alle in `duty_types`.
- Für Aufgaben schickt die App `when: "start" | "end"` statt Uhrzeiten; der Server rechnet die Zeit aus. Ohne Ende des Termins gilt wie heute Beginn plus zwei Stunden.
- `AddBlockSheet` in `src/duty-blocks.tsx` fragt heute auch bei vorhandenen Aufgaben-Dienstarten nach Beginn und Dauer. Das entfällt.
- Verschiebt sich nur das Ende eines Sondertermins, wandern Aufgaben „nach dem Termin“ mit. Heute verschiebt `PATCH /events/:id` alle Blöcke nur um die Änderung des Beginns.
- `task_when` bleibt `before`/`after`.

**Vorlagen für Sondertermine:** neue Tabelle `duty_event_plans` (Name, Dienste als JSON: Name, Art, Abstand zum Beginn, Dauer, Plätze, Eigenschaften, „wer hilft“). Die Spiel-Vorlagen passen dafür nicht: Sie kennen nur Minuten vor Beginn und nach Ende, keine zweite Schicht um 13 Uhr, und keine eigenen Dienste eines Termins. Speichern dürfen Admins, anwenden alle, die die Dienste eines Sondertermins verwalten.

**„Wer hilft“ in Dienstplan und Zeitblock:** eine Migration, nur neue Spalten in `duty_template_items` und `event_duties`: `who_parents`, `who_players`, `who_coaches`, `who_members`, `own_team`, `assign_only`. `helper_mode`, `helper_teams` und `rotate_team_id` bleiben.

| Bestand | Neue Werte |
| --- | --- |
| `helper_mode = 'default'` | „wer hilft“ und `assign_only` der Dienstart, `own_team = 1` |
| `teams`, `rotate` | nur Spieler, `own_team = 0`, `assign_only` der Dienstart |
| Vereinstermin | wie `default`, bezogen auf alle Mannschaften |
| Dienstart für Freigegebene aus allen Mannschaften (`who_referees`) | unverändert, nicht im Dienstplan |

- Die vorige Version läuft weiter: Sie liest die alten Spalten der Dienstart, die in dieser Version noch mitgeschrieben werden. Nach einem Zurückrollen gelten für neue Einstellungen dann die Werte der Dienstart. Die alten Spalten fallen erst in einer späteren Version weg (Abschnitt *Later* in `migrations/README.md`).
- `rolesFor`, `teamRolesFor`, `blockRoles` und `whoSql` lesen „wer hilft“ vom Block statt von der Dienstart. `teamRolesFor` und `whoSql` lassen bei anderen Mannschaften heute nur Spieler zu.
- Mitziehen: Dienstarten zusammenführen, Export und Wiederherstellung (Mannschafts-IDs in JSON, auch in `duty_event_plans`), Cache-Trigger, `seed/demo.sql`, Sportprofile, Einrichtungsassistent.

## 6. Datenschutz

Keine neuen Daten über Personen. Anzupassen sind `privacy()` und die READMEs des Moduls: „wer hilft“ steht dann am Dienstplan und am Zeitblock, dazu kommen die Vorlagen für Sondertermine (ohne Personen). `docs/privacy.md` und `.de.md` prüfen.

## 7. Schritte

Jeder Schritt ist für sich fertig, getestet und benutzbar. Vorher sollte die laufende Änderung „Namen und Chat“ eingecheckt sein: Sie ändert dieselben Dateien (`modules/duties/worker/routes.ts`, `worker/domain/duties.ts`).

1. **Gerechte Rotation.** Nur `nextRotationTeam` und seine Aufrufer. Fehlerbehebung, unabhängig vom Rest.
2. **Sondertermine:** Aufgaben und Schichten, eigene Dienste für alle Eingeladenen, danach Vorlagen. **Vor dem Turniermodul**, denn es nutzt dieselbe Seite.
3. **Klare Anzeige ohne neues Modell:** fertiger Satz statt „Wie Dienstart“, Hinweis an der Dienstart, wenn ein Plan sie außer Kraft setzt, „Kannst du das?“ beim Eintragen.
4. **Eine Seite Helferdienste** mit Freigaben und Pflichtdiensten.
5. **„Wer hilft“ im Dienstplan:** Migration, Regeln, neue Maske.
6. **Aufräumen** eine Version später: alte Spalten, „Wer hilft“ an der Dienstart.

**Wichtigste Tests**

- Rotation: neue Mannschaft in der Liste, abgesagtes Spiel in der Mitte, Spiele mit Einträgen bleiben, zwei Heimspiele an einem Tag, unterschiedliche Listen für denselben Dienst.
- Aufgaben: zum Terminstart und nach dem Termin, ohne Ende, Termin verschoben, nur das Ende verschoben, Anzeige im Kalender.
- Sondertermin: Mutter, Trainerin, Spieler mit und ohne eigenen Zugang können sich eintragen; „nur Erwachsene“ gilt; Fremde nicht.
- Migration: Für jede Kombination aus Abschnitt 5 dürfen vorher und nachher dieselben Personen dieselben Dienste übernehmen.
- Browser-Test mit den Fällen aus Abschnitt 2.

**Risiko:** Schritt 5 ändert, wer sich eintragen darf. Deshalb kommt er zuletzt, und der Vergleich vorher/nachher ist Pflicht.

**Für das Turniermodul:** `plan-tournament.md` nennt auch die Leute am Check-in „Helfer“. Besser „Check-in-Team“, damit „Helfer“ nur die Dienste meint.

## 8. Offene Entscheidungen

- **F1 Wer hilft bei Sonderterminen, wenn man nichts ändert?** *Vorschlag: alle Eingeladenen (Eltern, Spieler, Trainer).* Kinder mit eigenem Zugang könnten sich dann selbst eintragen; für die Theke gibt es „nur Erwachsene“. Betreuer gehören bisher zu keiner der vier Gruppen und sollten hier mitzählen.
- **F2 Dürfen Trainer den Dienstplan ihrer Mannschaft selbst anpassen?** Heute dürfen das nur Admins, und eine Änderung gilt für alle Mannschaften mit derselben Vorlage. *Vorschlag: später, als Kopie für die eigene Mannschaft.* Es ist eine neue Berechtigung und für den Umbau nicht nötig.
- **F3 Namen:** „Dienstplan“ statt „Vorlage“ und „Schicht“ statt „Vor Ort“? *Vorschlag: ja.*
