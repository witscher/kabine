# Turnier

Ein vereinsinternes Turnier bei einem Sondertermin, zum Beispiel das Weihnachtsturnier aller Jugendmannschaften: ein Haken beim Anlegen des Termins oder *Turnier daraus machen* bei einem vorhandenen. Der Organisator gibt an, wie viele Spielfelder es gibt, wann das erste Spiel beginnt und, falls nötig, bis wann die Halle frei sein muss. Am Turniertag wird mit einem Tipp gestartet, und alle checken auf dem eigenen Handy ein. Die App schlägt dann bis zu drei Turniere vor, die zu Leuten, Feldern und Zeit passen, lost ausgeglichene Teams aus und zeigt Spielplan, Ergebnisse und Tabellen. Solange das Turnier läuft, steht es bei allen Beteiligten auf der Startseite. Die [englische Fassung](README.md) enthält auch die technischen Einzelheiten.

- **Für wen:** Spielerinnen und Spieler der eingeladenen Mannschaften, ihre Eltern und die Organisatoren: Trainer dieser Mannschaften, Admins und wer den Termin angelegt hat oder dort als Organisator eingetragen ist.
- **Turnierformen:** jeder gegen jeden (einmal, mit Rückspiel oder mit Finale), zwei Gruppen mit Finale, mit Spielen um jeden Platz oder mit Halbfinale, vier Gruppen mit Halbfinale. 2 bis 16 Teams auf bis zu 6 Feldern. Anzahl der Teams und Spieldauer lassen sich anpassen.
- **Probelauf:** Bis der Termin beginnt, können die Organisatoren das ganze Turnier durchspielen: Leute einchecken (auch alle auf einmal), auslosen, Ergebnisse eintragen. Niemand sonst sieht etwas davon, und niemand bekommt eine Nachricht. Ab dem Beginn des Termins gilt nichts davon mehr; gelöscht wird es, wenn der Probelauf endet oder das Turnier startet. Nur die Einstellungen bleiben.
- **Wertung:** Punkte für Sieg, Unentschieden und Niederlage, zuerst Tordifferenz oder direkter Vergleich und auf Wunsch eine Grenze für hohe Siege. Pro Turnier einstellbar, auch noch während es läuft.
- **Teams:** ausgelost, Altersklassen sowie Mädchen und Jungen (aus weiblichen und männlichen Mannschaften) gleichmäßig verteilt. Die Organisatoren sehen zuerst einen Entwurf, können tauschen und den Teams Namen geben. Wer später kommt, landet in einem der kleinsten Teams.
- **Gäste:** Organisatoren tragen Leute, die nicht in der App sind, mit dem Vornamen ein.
- **Speichert:** wer eingecheckt hat, in welchem Turnierteam, und wer die Person eingecheckt hat; bei Gästen Vor- und Nachname und Altersklasse. Tabellen `tournaments` (Einstellungen, Teamnamen, Spielplan, Ergebnisse; keine Personennamen) und `tournament_entries`.
- **Wer es sieht:** alle, die den Termin sehen, mit Namen so, wie der Verein sie anzeigt (*Verwaltung → Verein*). Den Entwurf der Teams sehen nur die Organisatoren.
- **Gelöscht:** Namen, Check-ins und Teams sieben Tage nach dem Termin; der Rest mit dem Termin, spätestens beim Saisonwechsel.
- **Benachrichtigungen:** Thema *Turnier: Check-in offen, dein Team*: beim Start an alle Eingeladenen, die nicht abgesagt haben, und sobald die Teams feststehen an alle Eingecheckten (und ihre Eltern), mit Team und erstem Spiel.

Das Turnier endet, wenn ein Organisator es beendet, spätestens um 4 Uhr am nächsten Morgen.
