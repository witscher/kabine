# Turnier

Ein Turnier bei einem Sondertermin: ein Haken beim Anlegen des Termins oder *Turnier daraus machen* bei einem vorhandenen. Es gibt zwei Arten:

- **Vereinsintern**, zum Beispiel das Weihnachtsturnier aller Jugendmannschaften: Die Leute checken ein, die App lost die Teams aus.
- **Mit anderen Vereinen:** Der Organisator trägt die Mannschaften mit Namen ein, ohne Spieler. Es gibt keinen Check-in, und der Spielplan lässt sich schon Tage vorher erstellen, denn Gäste ohne App haben nur den Ausdruck.

Der Organisator gibt an, wie viele Spielfelder es gibt, wann das erste Spiel beginnt und, falls nötig, bis wann die Halle frei sein muss. Ein vereinsinternes Turnier wird am Turniertag mit einem Tipp gestartet, und alle checken auf dem eigenen Handy ein. Die App schlägt dann bis zu drei Turniere vor, die zu Leuten, Feldern und Zeit passen, lost ausgeglichene Teams aus und zeigt Spielplan, Ergebnisse und Tabellen. Solange das Turnier läuft, steht es bei allen Beteiligten auf der Startseite. Die [englische Fassung](README.md) enthält auch die technischen Einzelheiten.

- **Für wen:** Spielerinnen und Spieler der eingeladenen Mannschaften, ihre Eltern und die Organisatoren: Trainer dieser Mannschaften, Admins und wer den Termin angelegt hat oder dort als Organisator eingetragen ist.
- **Turnierformen:** jeder gegen jeden (einmal, mit Rückspiel oder mit Finale), zwei Gruppen mit Finale, mit Spielen um jeden Platz oder mit Halbfinale, vier Gruppen mit Halbfinale. 2 bis 16 Teams auf bis zu 6 Feldern. Anzahl der Teams und Spieldauer lassen sich anpassen.
- **Wer mitspielt:** alle eingeladenen Mannschaften oder nur die angekreuzten, etwa die Jugend, wenn der ganze Verein eingeladen ist. Die übrigen können in der App zuschauen, checken aber nicht ein und bekommen keine Nachricht. Mit Coaches coachen nur die Trainer der Mannschaften, die mitspielen.
- **Teamgröße:** was man am liebsten hätte und wie weit es gehen darf, wenn die Zeit knapp ist (Handball: am liebsten 8 bis 9 Spieler, höchstens 11). Danach richten sich die Vorschläge. Ändern lässt sie sich beim Einrichten und direkt vor dem Auslosen.
- **Mit anderen Vereinen:** bis zu 16 Mannschaften, die eigenen mit einem Tipp. Die App schlägt Turnierformen vor und lost die Gruppen aus, der Organisator kann Mannschaften zwischen den Gruppen tauschen. Sobald der Spielplan steht, sehen ihn alle, die den Termin sehen; Spieler der eigenen Mannschaft sehen, wann sie als Nächstes spielen. Nachrichten werden nicht verschickt.
- **Probelauf** (vereinsintern)**:** Bis der Termin beginnt, können die Organisatoren das ganze Turnier durchspielen: Leute einchecken (auch alle auf einmal), auslosen, Ergebnisse eintragen. Niemand sonst sieht etwas davon, und niemand bekommt eine Nachricht. Ab dem Beginn des Termins gilt nichts davon mehr; gelöscht wird es, wenn der Probelauf endet oder das Turnier startet. Nur die Einstellungen bleiben.
- **Wertung:** Punkte für Sieg, Unentschieden und Niederlage, zuerst Tordifferenz oder direkter Vergleich und auf Wunsch eine Grenze für hohe Siege. Pro Turnier einstellbar, auch noch während es läuft.
- **Teams:** ausgelost, Altersklassen sowie Mädchen und Jungen (aus weiblichen und männlichen Mannschaften) gleichmäßig verteilt. Die Organisatoren sehen zuerst einen Entwurf, können tauschen und den Teams Namen geben. Bei mehreren Gruppen steckt die Gruppe im Namen: A1, A2, B1. Wer später kommt, landet in einem der kleinsten Teams.
- **Coaches:** Auf Wunsch bekommt jedes Team einen Coach. Trainer der eingeladenen Mannschaften, die einchecken, sind dann von selbst Coach, bekommen ein Team zugelost und spielen nicht mit. Vor dem Auslosen können die Organisatoren auch jemand anderen coachen lassen (auch Gäste), danach den Coach eines Teams bestimmen.
- **Auf Papier:** Stehen die Teams fest, erstellen die Organisatoren ein PDF in DIN A4 mit dem Spielplan samt Feldern für die Ergebnisse und den Teams mit allen Namen, nach Gruppen, zum Drucken oder Verschicken. Bei Turnieren mit anderen Vereinen zeigt der zweite Teil die Spiele jeder Mannschaft und der dritte die Tabellen, leer zum Ausfüllen oder mit den bisherigen Ergebnissen. Es entsteht auf ihrem Gerät.
- **Gäste:** Organisatoren tragen Leute, die nicht in der App sind, mit dem Vornamen ein.
- **Speichert:** wer eingecheckt hat, in welchem Turnierteam, ob als Spieler oder Coach, und wer die Person eingecheckt hat; bei Gästen Vor- und Nachname und Altersklasse. Tabellen `tournaments` (Einstellungen, Teamnamen, Spielplan, Ergebnisse; keine Personennamen) und `tournament_entries`.
- **Wer es sieht:** alle, die den Termin sehen, mit Namen so, wie der Verein sie anzeigt (*Verwaltung → Verein*). Den Entwurf der Teams sehen nur die Organisatoren.
- **Gelöscht:** Namen, Check-ins und Teams sieben Tage nach dem Termin; der Rest mit dem Termin, spätestens beim Saisonwechsel.
- **Benachrichtigungen:** Thema *Turnier: Check-in offen, dein Team*: beim Start an alle Eingeladenen, die nicht abgesagt haben, und sobald die Teams feststehen an alle Eingecheckten (und ihre Eltern), mit Team und erstem Spiel.

Das Turnier endet, wenn ein Organisator es beendet, spätestens um 4 Uhr am nächsten Morgen.
