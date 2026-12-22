# Plan: Volleyball und Basketball als weitere Sportarten

Stand: 20.12.2026, nach v1.0.3. Volleyball samt Spielplänen aus SAMS ist mit v1.0.4 umgesetzt, Basketball noch nicht. Zweite Fassung nach einer gründlichen Recherche in den Ordnungen der Verbände (Abschnitt 6, Quellen). Vorschläge ohne Rückfrage sind begründet und als **offene Frage (F…)** markiert; die Liste steht am Ende. Belegte Aussagen nennen ihre Quelle, *Schätzung* heißt eigene Einschätzung ohne Verbandsquelle.

## Kurzfassung

- Kabine ist schon weitgehend sportneutral (Sportprofile in `sports/`, `venue: "hall"`, Altersklassen ohne Geschlecht, Spielzeit je Altersklasse, Spielplan-Quellen als Module mit `sports`). Vieles, was Volleyball und Basketball brauchen, gibt es schon: **Helfer aus anderen Mannschaften, auch im Wechsel** (`helper_mode` `teams`/`rotate`), Dienstvorlagen, die der Trainer an jedem Termin anwenden kann (auch auswärts), Qualifikationen mit Admin-Freigabe, eine Schiedsrichter-Gruppe (`auto_members = 'referees'`).
- **Die beiden Sportarten sind organisatorisch sehr verschieden:**
  - **Volleyball:** Die Mannschaft pfeift sich selbst. Unterhalb der obersten Landesligen stellt eine spielfreie Mannschaft am Spieltag das ganze Schiedsgericht (zwei Schiedsrichter, Schreiber, zwei Linienrichter), **auch auswärts**. Jugend und untere Ligen spielen fast nur Spieltage mit mehreren Spielen. Ergebnis in Sätzen, Tabelle nach Punkten, Siegen, Satz- und Ballquotient.
  - **Basketball:** Der Heimverein stellt das Kampfgericht (Anschreiber, Zeitnehmer, 24-Sekunden-Zeitnehmer). Bis U12 machen das die Eltern, **ab U14 andere Mannschaften des Vereins** nach einem Kampfgerichtsplan. Schiedsrichter je nach Landesverband vom Verband angesetzt oder vom Verein gestellt. Saison ab 1.8., Tabelle 2 Punkte je Sieg, 0 je Niederlage, −1 bei Spielverlust.
- Vor den Profilen braucht der Kern drei kleine PRs: neutrale Texte; **Ergebnis und Tabelle je Sportart** (Sätze/Punkte, Tabellenspalten, Unentschieden nur wo es sie gibt, kein Ergebnis bei Basketball-U8/U10); **Dienste aus dem Profil** (`whoPlayers`, benannte Gruppen wie „Schiedsgericht“ oder „Kampfgericht“).
- Spielpläne: **SAMS** (Volleyball) hat eine REST-API mit Schlüssel vom Verband, deckt aber **Bayern nicht ab** (eigenes BVV-Portal) und wird voraussichtlich im Mai 2028 durch „Volleyball360“ abgelöst. **basketball-bund.net** (TeamSL, alle Landesverbände) hat keine dokumentierte Schnittstelle, nur einen einmaligen iCal-Download. Zuerst bei den Verbänden anfragen; bis dahin CSV-Import, optional ein allgemeiner iCal-Import.
- Aufwand grob: **etwa 6 PR-Tage** für Kern-Vorarbeiten, beide Profile und Website; mit den optionalen Schritten etwa 11; jeder Connector nach Zusage 2–3 dazu (Abschnitt 5).

## 1. Die Profile

Kabines Modell (`shared/sport-api.ts`): `ageFrom`/`ageTo` = Alter, das im **Kalenderjahr des Saisonbeginns** erreicht wird; Klassen lückenlos, nur die jüngste nach unten und die älteste nach oben offen. Werte für 2026/27 (Startjahr 2026). Ü-Klassen bleiben wie bei Handball Mannschaften der Klasse „Aktive“. `gameMinutes` ist die Zeit, die ein Spiel die Halle blockiert (Kalender, Helferblöcke, „läuft gerade“); bei Spieltagen setzt der Trainer ein Ende.

### 1.1 Volleyball (`sports/volleyball.ts`, Deutscher Volleyball-Verband)

**Altersklassen.** Stichtag 01.01. (DVV-JSO 1.1). 2026/27: U20 ab Jg. 2008, U18 2010, U16 2012, U15 2013, U14 2014, U13 2015, U12 2016 – identisch in BVV, NWVV und VLW. U20/U18/U16 umfassen zwei Jahrgänge, U14 bis U12 je einen.

| Code | de / en | ageFrom–ageTo | Jg. 2026/27 | Spielform | gameMinutes | child |
| --- | --- | --- | --- | --- | --- | --- |
| U12 | U12 / Under 12 | –10 | 2016 und jünger | 2:2 (WVV) oder 3:3 (BVV, NWVV, VLW), Turnier | 60 | `CHILD_VIA_PARENTS` |
| U13 | U13 / Under 13 | 11 | 2015 | 3:3, Turnier | 60 | – |
| U14 | U14 / Under 14 | 12 | 2014 | 4:4, Turnier | 60 | – |
| U16 | U16 / Under 16 | 13–14 | 2012–2013 | 6:6 | 75 | – |
| U18 | U18 / Under 18 | 15–16 | 2010–2011 | 6:6 | 75 | – |
| U20 | U20 / Under 20 | 17–18 | 2008–2009 | 6:6 | 75 | – |
| Adults | Aktive / Adults | 19– | 2007 und älter | 6:6, drei Gewinnsätze | 120 | – |

- **Unterschiede der Landesverbände** (im Kommentar des Profils nennen): BVV hat zusätzlich U15 (spielt wie U14), VLW „U15 Midi“ und „U17 Midi“ (4:4), WVV „U16midi“; WVV und NWVV haben keine U15. Im VLW gilt für U20-Bezirksstaffeln der Stichtag 01.01.2007. Ein Admin legt solche Klassen bei Bedarf an (**F10**).
- **Mixed in der Jugend:** WVV erlaubt es in U12–U14, VLW lässt gemischte Mannschaften im Jungenwettbewerb zu, NWVV verbietet sie. Kabine bildet das über das Geschlecht „g“ ab.
- **Sätze:** Jugend zwei Gewinnsätze (dritter Satz bis 15), Erwachsene drei. Spieldauer *Schätzung*: 3:0 etwa 60–75 Minuten, 3:2 110–130, Jugend 40–60, U12-Spiele 15–25. Verbandsangaben: WVV plant Folgespiele frühestens 2,5 Stunden nach Beginn des ersten (WVV-DB 2), BVV und NWVV rechnen eine Stunde je Turnierspiel plus bis 45 Minuten Pause.
- **Spieltage:** WVV Ober-/Verbandsliga Einzelspiele, darunter Doppelspiele, Dreierbegegnungen nur auf Kreisebene (WVV-SpO 5.4); BVV ab Landesliga abwärts Dreierbegegnungen (VSPO 4.5); NWVV Doppelspieltage und Dreierturniere als Regel. Jugend fast nur Spieltage in Turnierform, danach Meisterschaftsturniere Januar–Mai. Anfangszeiten Sa 12/14–16, So 10–13. Eine 9er-Staffel hat 16 Spiele je Mannschaft, als Spieltage etwa 8–11 Termine, davon 3–5 zu Hause (*Schätzung*).

**Schiedsgericht – der Kern des Volleyballprofils.** Besetzung: 1. und 2. Schiedsrichter, Schreiber, zwei Linienrichter, 30 Minuten vor Beginn da (WVV-SpO 8.7/8.8, NWVV-SpO 9.3/9.4). Wer es stellt:

| Ebene | WVV (NRW) | BVV (Bayern) | NWVV (Niedersachsen/Bremen) |
| --- | --- | --- | --- |
| Dreierbegegnung | spielfreie Mannschaft (8.8 a) | spielfreie Mannschaft (SRO 2.2.3) | spielfreie Mannschaft (SpO 9.3.2) |
| Doppelspiel | erstgenannte Mannschaft des 2. Spiels pfeift das 1., Heimmannschaft das 2. (8.8 b) | – | wie Dreier |
| Einzelspiel bis Verbandsliga | Ausrichter lädt neutrale Schiedsrichter ein, stellt selbst nur den Schreiber, ohne Linienrichter (8.8 c) | Ausrichter stellt Schreiber und Linienrichter, Verband setzt Schiedsrichter an | Staffelleiter legt es im Spielplan fest |
| Oberste Landesligen | zentraler Einsatz, je Mannschaft ein Pflichtschiedsrichter mit B-Lizenz | 2 Pflichtschiedsrichter je Mannschaft | zentral |
| Jugend | alle Mannschaften stellen Schiedsgerichte, im Kleinfeld (U12–U14) ein Betreuer dabei (VJSpO § 5 (4)) | mindestens ein Schiedsrichter und ein Anschreiber, Plan vom Wettkampfleiter | komplettes Schiedsgericht laut Spielplan |

- Das Schiedsgericht ist also eine **Pflicht der Mannschaft**, die meist aus den eigenen Spielern besteht, in der Jugend mit Trainer oder Betreuer. Eltern pfeifen selten, weil die Schiedsrichter eine Lizenz brauchen. Eine Pflicht, Schiedsrichter zu *melden*, gibt es nur in Ligen mit zentralem Einsatz; darunter braucht eine Mannschaft faktisch mindestens zwei Lizenzinhaber.
- **Lizenzen:** Jugend, D, C, BK, B. Jugend-Lizenz ab 9 (BVV), 10–11 (VLW) oder 12 Jahren (WVV), D ab etwa 14–15, zwei Jahre gültig mit Fortbildung. In Bayern pfeifen Jugend-Schiedsrichter nur die eigene oder jüngere Altersklassen. **Für den Schreiber gibt es keine Lizenz**, nur eine Einweisung in SAMS Score (BVV-SRO 2.2.1); die Heimmannschaft stellt Laptop oder Tablet (VLW).
- **Strafen** bei fehlendem oder unzureichendem Schiedsgericht 10–50 € je Position, bei Wiederholung Rückstufung (WVV-SpO 12.1.8, 8.5; BVV-VSPO Anlage).
- Weitere Pflichten des Ausrichters: Halle eine Stunde vorher offen, Netz 15 Minuten vor Beginn fertig (BVV 8.6), in Bayern ein Wettkampfleiter und ein volljähriger Betreuer je Jugendmannschaft.

**Dienste:**

| Code | de / en | mode | wer | Vorkenntnis | Gruppe |
| --- | --- | --- | --- | --- | --- |
| `referee` | Schiedsrichter / Referee | onsite | Spieler, Trainer und Eltern der Mannschaft (`whoPlayers`, `whoCoaches`, `whoParents`) | ja, selbst angegeben (Lizenz) | Schiedsgericht |
| `scorer` | Schreiber / Scorer | onsite | Spieler und Eltern | ja, selbst (Einweisung SAMS Score) | Schiedsgericht |
| `linesman` | Linienrichter / Line judge | onsite | Spieler | – | Schiedsgericht |
| `setup` | Auf- und Abbau / Set-up | onsite | Spieler und Eltern | – | – |
| `kiosk` | `DUTY_KIOSK` | onsite | Eltern | – | – |
| `shirts` | `DUTY_SHIRTS` | task | Eltern | – | – |

`referee` ist hier **kein** `whoQualified`-Dienst wie der Jugendschiedsrichter im Handball (freigegebene Personen aller Mannschaften), sondern ein Dienst der eigenen Mannschaft. Anzeigetafel, Wischer und Ballholer sind unterhalb der Oberliga keine eigenen Dienste (*Schätzung*; die Tafel bedient meist der Schreiber).

**Vorlagen:**
- **Heimspiel** (Jugend): `kiosk` 2 (30/30), `setup` 2 (60/30), `scorer` 1 (30/0), `shirts` 1.
- **Heimspiel Erwachsene** (`extraHomeTemplates`, Aktive): `setup` 1 (60/30), `scorer` 1 (30/0), `shirts` 1, ohne Theke.
- **Schiedsgericht** (zusätzliche Vorlage, ohne Standard): `referee` 2, `scorer` 1, `linesman` 2, je 30/0. Der Trainer wendet sie an jedem Termin an, an dem seine Mannschaft pfeift, **zu Hause oder auswärts**; das geht heute schon (`/duties/events/:id/apply-template`). Automatisch erst mit SAMS (das Schiedsgericht steht dort je Spiel im Spielplan) oder K10.
- **Auswärts:** `shirts` 1.

**Kader:** höchstens 14 im Spielbericht (ab 13 ein Libero, bei 14 zwei), mindestens 6 zum Antreten (WVV-SpO 6.3.3, 7.2.1; BVV 12.11); Kleinfeld je Spiel U14 bis 8, U13/U12 bis 6. Jugendliche spielen oft in zwei Altersklassen und zusätzlich bei den Erwachsenen (WVV-VJSpO § 4 (2)).

**Saison:** Spieljahr 1.7.–30.6. (WVV-SpO 3.1, BVV 8.1, NWVV 3.1); Pflichtspiele ab drei Wochen nach den Sommerferien bis Mitte Mai, Weihnachts- und Osterferien spielfrei. `seasonStart: { month: 7, day: 1 }`. Beach-Volleyball im Sommer hat eigene Ordnungen und Zweierteams; für Kabine sind das normale Trainings und Turniere, kein Profilbedarf.

**Ergebnis und Tabelle:** Erwachsene 3-Punkte-Regel (3:0/3:1 = 3, 3:2 = 2, 2:3 = 1), nur Pluspunkte; Reihenfolge Punkte → Siege → Satzquotient → Ballpunktquotient → direkter Vergleich (WVV 5.10.3/5.10.4, BVV 11.2, NWVV 5.2.1). **In der Jugend uneinheitlich:** WVV 2 Punkte je Sieg, BVV 2 Punkte und Satzdifferenz, NWVV 3/2/1/0. Kabine rechnet also nie selbst Punkte, sondern übernimmt die Tabelle aus der Quelle. Unentschieden im Großfeld nie, im Kleinfeld möglich (WVV-U12: zwei feste Sätze). Satzergebnisse (25:21, 23:25 …) gehören zur Ergebnismeldung und stehen auf den Verbandsseiten.
`scoring: { unit: "sets", closeMargin: 1 }`: 2:3 und 1:2 gelten als knapp.

**teamShorts:** `ADULT_TEAM_SHORTS` plus „Mixed“ → „MX“, „Hobby“ → „HB“, „Senioren“/„Seniorinnen“ → „S“. Freizeit-/Mixed-Runden sind verbreitet und von den Verbänden organisiert (VLW-Mixed-Spielrunde Oktober–März, BVV-Freizeitsportordnung, NWVV-Hobbyrunden), oft abends unter der Woche; sie laufen als Mannschaften der Aktiven mit Geschlecht „g“.

### 1.2 Basketball (`sports/basketball.ts`, Deutscher Basketball Bund)

**Altersklassen.** DBB-JSO § 2: U‑X heißt „nicht älter als X−1 Jahre“ am 31.12. des Kalenderjahres, in dem die Saison beginnt. Ligen spielen Doppeljahrgänge in geraden Klassen (BVRP 7.1, BVSH 1.3, BBW C, Kreis Aachen 7.2). **Basketball-U18 ist ein Jahrgang älter als Volleyball-U18**; die Profile dürfen sich nicht gegenseitig kopieren.

| Code | de / en | ageFrom–ageTo | Jg. 2026/27 | Spielform | gameMinutes | child |
| --- | --- | --- | --- | --- | --- | --- |
| U8 | U8 (Minis) / Under 8 | –7 | 2019 und jünger | 3:3, 8×4 min, ohne Spielstand | 60 | `CHILD_VIA_PARENTS` |
| U10 | U10 (Minis) / Under 10 | 8–9 | 2017–2018 | 4:4, 8×5 min, ohne Spielstand | 75 | `CHILD_VIA_PARENTS` |
| U12 | U12 (Minis) / Under 12 | 10–11 | 2015–2016 | 4:4, 8×5 min | 90 | – |
| U14 | U14 / Under 14 | 12–13 | 2013–2014 | 5:5, 4×10 min | 120 | – |
| U16 | U16 / Under 16 | 14–15 | 2011–2012 | 5:5, 4×10 min | 120 | – |
| U18 | U18 / Under 18 | 16–17 | 2009–2010 | 5:5, 4×10 min | 120 | – |
| U20 | U20 / Under 20 | 18–19 | 2007–2008 | 5:5, 4×10 min | 120 | – |
| Adults | Aktive / Adults | 20– | 2006 und älter | 4×10 min gestoppt | 120 | – |

- **Minis** sind U12 und jünger (JSO § 1 (4)). Miniregeln 2024: jedes Kind spielt mindestens zwei Perioden und setzt zwei aus, Wechsel nur in den Pausen, keine Auszeiten, keine 24-Sekunden-Regel, Mann-Mann-Verteidigung. **Bei U8 und U10 wird der Spielstand nicht angezeigt, und es gibt keine Tabelle.**
- **Ungerade Klassen** gibt es je Landesverband: WBV führt U11–U17 als Jahrgänge, Oberbayern spielt U15, U13, U11 und U9 als eigene Ligen, die sich mit U16/U14 überschneiden. Kabines lückenloses Modell kann Überschneidungen nicht abbilden; deshalb nur gerade Klassen im Profil (**F10**).
- **U20** gibt es in BVRP, BVSH und BBV; der WBV schreibt auf Verbandsebene nur bis U18 aus. Senioren Ü35 = Jg. 1992 und älter, Ü40 = 1987 (WBV E.4), in Turnierform.
- **Geschlecht:** WBV U12/U14 „offen“ (U12o), Aachen U10–U14 gemischt, Bayern „m/g“, daneben weibliche Klassen. „Offen“ ist in Kabine „g“. Ordnungszahlen im Mannschaftsnamen sind Pflicht (DBB-SO § 10).
- **Spieldauer:** ab U14 4×10 Minuten gestoppt, Viertelpause 2, Halbzeit 10. Gekoppelte Spiele im 2-Stunden-Takt (WBV A.12.1.2), Sachsen plant 2:30 Stunden. Mini-Turniere mit drei Mannschaften und Spielen um 10, 11 und 12:30. **Spiele unter der Woche sind normal** (WBV Senioren Mo–Fr 19:30–20:30, Jugend 18:30–19:30). Ligen mit 10–12 Mannschaften, also 18–22 Spiele.

**Kampfgericht und Schiedsrichter.** Der Ausrichter (erstgenannter Verein) stellt das Kampfgericht; ohne Kampfgericht Spielverlust (DBB-SO § 33, § 38). Besetzung: Anschreiber, Zeitnehmer, 24-Sekunden-Zeitnehmer, laut BBV B.8 auch ein Anschreiber-Assistent; in der Praxis drei Personen.

- **Wer es macht:** bis U12 die Eltern der Heimmannschaft (Mini-Spielberichtsbogen, zwei bis drei Eltern); **ab U14 bis zu den Herren andere Mannschaften des Vereins** nach einem Kampfgerichtsplan (vier Vereinsseiten übereinstimmend). Kampfrichter dürfen keiner beteiligten Mannschaft angehören (BBW C.9.5, Aachen 13.1). Ein Mindestalter fand sich nirgends. Bei Mini-Turnieren stellt die erstgenannte Mannschaft das Kampfgericht auch in fremder Halle (WBV C.9.5.7).
- **24 Sekunden:** bei Minis nicht; in Jugend-Kreisklassen nicht überall (Oberbayern ab U13, Unterfranken nach Absprache), in WBV-Ligen vorgeschrieben.
- **Zeiten:** Anschreiber 30 Minuten vorher, die anderen 15 (BBV, BBW C.9.4, Sachsen); im WBV alle 15.
- **Spielbericht** meist digital (InGame-App von NBN23, Pflicht in WBV, BVRP, Aachen, Berlin), Minis auf Papier.
- **Schulung:** DBB-Online-Schulung Kampfrichter in WBV-Regionalligen Pflicht (mindestens 2, Jugendregionalliga 1, Zertifikat der laufenden Saison), Sachsen in allen Verbands-Seniorenligen ein lizenzierter Kampfrichter, Bayern freiwillig.
- **Schiedsrichter, drei Modelle:** (1) namentliche Ansetzung durch Verband oder Kreis (WBV-Ligen, Aachen ab U14); (2) der Heimverein stellt sie (Unterfranken-Jugend, BVRP-Bezirke, viele Oberbayern-Ligen; in Aachen U10/U12 stellt jeder Verein einen, also auch auswärts); (3) „Vereinsansetzung“ in Oberbayern: der Verein muss fremde Spiele mit zwei Schiedsrichtern besetzen. Der Heimverein zahlt bar (WBV 30–150 € je Schiedsrichter plus Fahrt), Vereine haben ein Schiedsrichter-Soll (WBV 150 € je fehlendem). Lizenzstufen E/D; bei Minis „Minispielbegleiter“, in Bayern „Mini-Begleitschein“. Das Wort „Jungschiedsrichter“ ist nicht üblich.
- Weitere Ausrichterpflichten: Körbe für Minis auf 2,60 m und Freiwurflinie markieren, Wischgerät bereithalten, zwei Bälle für den Gast. Thekendienst und Trikots waschen im Wechsel, Fahrgemeinschaften (Vereinsseiten).

**Dienste:**

| Code | de / en | mode | wer | Vorkenntnis | Gruppe |
| --- | --- | --- | --- | --- | --- |
| `scorer` | Anschreiber / Scorer | onsite | Eltern und Spieler | ja, selbst | Kampfgericht |
| `timekeeper` | Zeitnehmer / Timekeeper | onsite | Eltern und Spieler | ja, selbst | Kampfgericht |
| `shotclock` | 24-Sekunden-Zeitnehmer / Shot clock operator | onsite | Eltern und Spieler | ja, selbst | Kampfgericht |
| `referee` | Vereinsschiedsrichter / Club referee | onsite | freigegebene Personen aller Mannschaften (`whoQualified`) | ja, Admin | – |
| `setup` | Auf- und Abbau / Set-up | onsite | Eltern und Spieler | – | – |
| `kiosk` | `DUTY_KIOSK` | onsite | Eltern | – | – |
| `shirts` | `DUTY_SHIRTS` | task | Eltern | – | – |

Der Anschreiber-Assistent kommt nicht ins Profil (in der Praxis drei Personen); ein Verein legt ihn bei Bedarf an. Die Hilfe erklärt den Zeitnehmer als „Spieluhr und Anzeigetafel“.

**Vorlagen:**
- **Heimspiel** (U14–U20): `kiosk` 2 (30/30), `scorer` 1 (30/15), `timekeeper` 1 (15/0), `shotclock` 1 (15/0), `shirts` 1.
- **Heimspiel Minis** (`extraHomeTemplates`, U8–U12): `kiosk` 2, `scorer` 1, `timekeeper` 1, `setup` 1 (30/0), `shirts` 1.
- **Heimspiel Erwachsene** (`extraHomeTemplates`, Aktive): `scorer`, `timekeeper`, `shotclock`, `shirts` – keine Vorlage „nur Trikots“ wie im Handball, weil auch bei den Aktiven der Heimverein das Kampfgericht stellt.
- **Auswärts:** `shirts` 1.
- Kampfgericht durch andere Mannschaften: im Profil nicht vorbelegbar (beim Einrichten gibt es noch keine Mannschaften). Der Verein stellt an der Vorlagenzeile „Helfer aus: Mannschaften im Wechsel“ ein, das gibt es schon. K16 macht das einfacher.
- `referee` in keiner Vorlage und ohne `requiredDuties`, weil das Modell vom Landesverband abhängt; Vereine mit Modell 2 tragen ihn bei den Altersklassen ein, Einsätze ohne eigenes Spiel (Modell 3) laufen über die Schiedsrichter-Gruppe.

**Kader:** bis 12 Spieler je Spiel (BVRP 7.4); Minis mindestens 6, sonst Spielverlust (WBV C.9.5.5), Spielbeginn ab 4. Aushilfe bis fünfmal in der nächsthöheren Mannschaft (DBB-SO § 26).

**Saison:** „Wettbewerbe beginnen am 1.8. und enden am 31.7.“ (DBB-SO § 11 (1), Fassung 06/2026, im Original nachgelesen). Der 01.07. der JSO betrifft nur Vereinswechsel und Qualifikationen ab Mai. `seasonStart: { month: 8, day: 1 }`. WBV-Jugend 05.09.2026 bis 04.05.2027; Qualifikationsturniere im Mai/Juni laufen schon mit den neuen Jahrgängen. Ligen werden mitten in der Saison neu eingeteilt (BVSH nach dem 06.12., Oberbayern, WBV U12). 3x3 im Sommer wie Turniere.

**Ergebnis und Tabelle:** Sieg 2 Wertungspunkte, Niederlage 0, Spielverlust **−1** und 0:20 Körbe (DBB-SO § 40, im Original nachgelesen); Punkte können also negativ werden. Reihenfolge: Punkte, weniger Spiele, direkter Vergleich, Korbdifferenz (§ 42). Unentschieden nur bei Minis, wenn kein Sieger nötig ist (Miniregeln; BVSH U10/U11 ohne Verlängerung).
`scoring: { unit: "points", closeMargin: 9 }`: „einstellig“ gilt als knapp (**F5**).

**teamShorts:** `ADULT_TEAM_SHORTS` plus „Senioren“/„Seniorinnen“ → „S“.

## 2. Was sich im Kern ändern muss

Schon sportneutral und **ohne Änderung nutzbar**: Altersklassen mit Jahrgängen und Spielzeit, Geschlecht `w/m/g`, `venue: "hall"`, Kinderrechte je Altersklasse, Qualifikationen mit Admin-Freigabe, Pflichtdienste je Altersklasse, Spieltag-Platzhalter, CSV-Import, Module mit `sports`, Saisonbeginn je Profil, **Helfer aus anderen Mannschaften und im Wechsel** (`helper_mode`, Migration `202611200200_duties_helper-sources.sql`), **Vorlage an einem einzelnen Termin anwenden** (auch auswärts), Dienstblöcke je Termin ändern, Schiedsrichter-Gruppe für Einsätze ohne eigenes Spiel.

| # | Stelle | Heute | Problem | Vorschlag |
| --- | --- | --- | --- | --- |
| K1 | `shared/result.ts` (`outcome`), `src/result.tsx` | „knappe Niederlage“ bis 4 Tore, Unentschieden möglich | Volleyball zählt Sätze, Basketball Punkte; Unentschieden nur im Kleinfeld bzw. bei Minis | Profilfeld `scoring: { unit: "goals" \| "sets" \| "points", closeMargin }`; `outcome()` bekommt `closeMargin`. Ein Unentschieden wird nie abgewiesen. Handball 4, Fußball 1, Volleyball 1, Basketball 9. |
| K2 | `src/league-table.tsx`, `LeagueTableRow` | Spalten Spiele, S/U/N, Tore, „Diff.“, Punkte „x:y“ | Volleyball: Siege, Sätze x:y, Bälle x:y, Punkte; Basketball: Siege/Niederlagen, Körbe, Differenz, Punkte (auch negativ) | Spalten aus `scoring.unit`: Unentschieden-Spalte nur, wenn eine Zeile eins hat; Kopf „Tore/Sätze/Körbe“ per ICU `select`; optionale Felder `ballsFor`/`ballsAgainst` (JSON, keine Migration); Punkte immer aus der Quelle, nie selbst gerechnet; negative Punkte zulassen. |
| K3 | `src/pages/profile.tsx:659` | feste Code-Liste `timekeeper/scorer/zeitnehmer/sekretaer` für den Schalter „Das kann ich“ | Basketball hat drei Kampfgerichtsdienste, Volleyball ein „Schiedsgericht“ mit Schiedsrichter, Schreiber, Linienrichter | `skillGroups: [{ code, name }]` im Profil und `skillGroup` am Dienst-Template; der Server liefert die Gruppe aus dem Profil (Abgleich über den Code), die alte Liste bleibt als Rückfall. Keine Migration. |
| K4 | `DutyTypeTemplate` (`shared/sport-api.ts`) | nur `whoParents` und `whoQualified` | Volleyball: Spieler und Trainer der Mannschaft pfeifen selbst | `whoPlayers`, `whoCoaches` im Template; Setup übernimmt sie (die Spalten gibt es in der DB schon). Betrifft Minderjährige: angeboten nur innerhalb der Kinderrechte `help` (**F13**). |
| K5 | Texte „ohne handball4all“ | `worker/routes/teams.ts:939`, `src/pages/team.tsx:246`, `src/pages/admin.tsx:2089–2099`, `src/pages/special.tsx:81`, `src/faq.tsx:364–369`, `src/pages/season.tsx:121` | Bei Volleyball heißt die Quelle SAMS oder es gibt keine | Neutral („ohne Spielplan-Quelle“) oder Name der eingeschalteten Quelle. |
| K6 | Beispiele in Texten | `src/pages/club-settings.tsx:138`, `shared/club.ts:10–12`, `src/faq.tsx:219`, `modules/duties/app/help.ts:8`, `modules/duties/app/helpers.tsx:481`, `modules/duties/app/admin.tsx:573` („throw-off“) | Wirken falsch | Neutral oder per `select`; „Anwurf“ → „Spielbeginn“. |
| K7 | Ball-Symbol `src/icons.tsx:73` | ein Ball mit Nähten | Basketball sieht anders aus | Profilfeld `ball`, eigene SVGs (**F7**, optional). |
| K8 | `src/pages/setup-wizard.tsx:150`, `shared/club.ts:98` | Vorauswahl `handball` | Bei vier Sportarten keine sinnvolle Vorauswahl | Pflichtfeld ohne Vorauswahl (**F8**). |
| K9 | `worker/domain/duties.ts:16` `REFEREE_CODE` | Sonderfall Jugendschiedsrichter über den Code `referee` | Volleyball nutzt `referee` als Dienst der eigenen Mannschaft, nicht `whoQualified` | Sonderbehandlung an `whoQualified` knüpfen statt an den Code, oder Volleyball bekommt den Code `umpire`; beim Umsetzen prüfen, was `notify.ts:258` damit macht. |
| K10 | Spieltage mit mehreren eigenen Spielen | jedes Spiel ein Termin | Volleyball-Jugend und untere Ligen spielen fast nur Spieltage (zwei Spiele plus Schiedsgericht), Basketball-Minis Turniere; zwei Termine am selben Tag heißen doppelte Zusage | Erste Stufe: Trainer legt den Spieltag als einen Termin an. Danach Spiele derselben Mannschaft am selben Tag und Ort zu einem Termin zusammenfassen (**F4**). Für Volleyball wichtiger als gedacht. |
| K11 | Ergebnis je Altersklasse | jedes Spiel kann ein Ergebnis haben | Basketball-U8/U10 ohne Spielstand und Tabelle | Altersklassen-Feld `scores: false`: kein Ergebnis, keine Tabelle, kein „knapp verloren“. |
| K12 | Kaderhinweise | keine Grenzen | Volleyball höchstens 14 (Kleinfeld 8/6), Basketball 12, Minis mindestens 6 | Optional `squad: { min, max }` je Altersklasse, nur als Hinweis bei der Nominierung. |
| K13 | Satzergebnisse | `homeGoals`/`guestGoals` | Volleyballer erwarten 25:21, 23:25 … | Später, mit SAMS: optionale Satzliste am Ergebnis (Migration). |
| K14 | Qualifikation mit Ablauf | Freigabe ohne Datum | Lizenzen gelten zwei Jahre, Kampfrichter-Zertifikat je Saison | Später: optionales „gültig bis“ an der Freigabe (Migration, Kernbereich). |
| K15 | Saisonwechsel | Startdatum aus dem Profil | Basketball startet am 1.8., Qualifikationen im Mai/Juni laufen schon mit den neuen Jahrgängen | Prüfen, dass Admins die neue Saison früher vorbereiten können; sonst nur Text. |
| K16 | „Kampfgericht aus anderen Mannschaften“ einrichten | Vorlagenzeile → „Helfer aus“ → Mannschaften auswählen | Für Basketball der Normalfall ab U14; viele Klicks | Eine Auswahl „alle Mannschaften ab Altersklasse … außer der spielenden“ für `rotate`, oder ein Hinweis im Einrichtungsassistenten. Klein. |

**Muss sich nicht ändern:** `genderPrefix` ergibt „wU14“, „mU16“, „gU12“, wie im Basketball und Volleyball üblich. `LeagueTableRow.pointsMinus` ist schon nullable. Module `fans`, `gameday`, `mascot`, `duties` haben außer den Texten in K6 keine Handball-Annahmen. Tests und E2E bleiben beim Handballprofil; neue Tests prüfen die Profile und K1–K4 mit einem Volleyball- bzw. Basketballverein.

**Eine Sportart pro Installation:** Viele Volleyball- und Basketballabteilungen gehören zu Mehrspartenvereinen. Vorschlag: eine Installation je Abteilung; Sportart je Mannschaft ist ein großer Umbau und kommt erst bei Bedarf (**F1**).

## 3. Spielplan-Anbindungen

Regel (`AGENTS.md`, `docs/dev/connectors.md`): nur offizielle API, öffentlicher Export oder schriftliche Erlaubnis; kein Auslesen von HTML-Seiten. Bis dahin CSV-Import (`shared/game-csv.ts`). Recherche ohne automatisierte Abrufe der Schnittstellen.

### 3.1 Volleyball: SAMS

- **Verbreitung:** Die REST-API-Seite des SAMS-Wikis listet die Volleyball-Bundesliga, die DVV-Ligen und zwölf Landesverbände (SHVV, VVRP, Baden, SSVB, NWVV, TVV, VLW, HVV, SVV, VVB, VVSA, WVV). **Bayern fehlt**: der BVV führt Spielbetrieb und Ergebnisse im eigenen Portal (bvv.volley.de), nur der elektronische Spielbericht läuft über SamsScore. Ebenfalls nicht in der Liste: Hamburg, Brandenburg, Mecklenburg-Vorpommern.
- **REST-API** seit SAMS 1.15.0 (Mai 2025): Schlüssel je Nutzer auf Antrag beim Verband, Header `X-API-KEY`, 5 Anfragen/s und ein Tageslimit, Swagger ohne Schlüssel; Nutzungsbedingungen dort nicht genannt. SAMS kennt je Spiel die Mannschaft, die das Schiedsgericht stellt.
- **Export (geprüft 21.12.2026, von Hand an einer Mannschaft der Dritten Liga Süd Frauen):** Jede öffentliche Mannschaftsseite eines SAMS-Verbandsportals verlinkt *iCal export* und *ics export*: `https://<portal>/iCal/team/matches.ical?teamId=<id>&calenderType=ics`. Dieselbe teamId liefert dieselbe Datei auf `www.vlw-online.de`, `vlw.sams-server.de` und `shvv.sams-server.de` (eine SAMS-Instanz hinter allen Portalen). Abrufbar ohne Anmeldung und mit jedem User-Agent (CloudFront), `text/calendar`, **kein CORS-Header**: also `fetchFrom: "worker"`, nicht aus dem Browser. Inhalt je Spiel: `UID` (UUID des Spiels, stabil), `DTSTART`/`DTEND` mit `TZID=Europe/Berlin` (2 Stunden), `SUMMARY` „Heim vs. Gast, TT.MM.JJ, Ligakürzel“, `LOCATION` „Halle, Straße, PLZ Ort“. **Keine Ergebnisse, kein Schiedsgericht, keine Tabelle**, auch nicht bei schon gespielten Spielen. Der CSV-Export (`/servlet/league/PlayingScheduleCsvExport?teamId=…`) antwortet ohne Sitzung mit 202 und leerem Inhalt. Ergebnisse und Schiedsgericht gäbe es nur über die REST-API (Schlüssel) oder die HTML-Seiten (nicht erlaubt).
- **Ablösung:** Die DVV-Mitgliederversammlung hat im November 2026 „Volleyball360“ auf Basis von Clubee beschlossen; Umstellung laut NWVV für Mai 2028 geplant. Clubee nennt eine REST-API mit Schlüssel auf Anfrage in höheren Paketen, ohne öffentliche Dokumentation. Ob Bayern umsteigt: offen.

**Vorschlag (F2):** DVV und den eigenen Landesverband fragen: REST-API mit einem Schlüssel je Verein für eine Open-Source-App (höchstens wöchentlich und nach Spielen, je Mannschaft)? Alternativ iCal/CSV-Export je Mannschaft mit stabilem Link? Quellenangabe? Schnittstelle mit Volleyball360? Bauen nur mit Zusage und genug Zeit bis 2028.

Connector, wenn er kommt (`modules/sams/`, `kind: "fixtures"`, `sports: ["volleyball"]`, beta): `fetchFrom: "worker"`, der Schlüssel verschlüsselt wie beim SMS-Modul (`worker/lib/secret-box.ts`); `autoSyncDays: 7`, Ergebnisse nach Spielen; Satzergebnis als `homeGoals`/`guestGoals`, Tabelle mit Sätzen und Bällen; Schiedsrichter- und Personendaten verwerfen. Später: Schiedsgericht der eigenen Mannschaft automatisch als Vorlage am Termin. Datenschutztexte und Modul-README de/en im selben PR.

### 3.2 Basketball: basketball-bund.net (TeamSL)

- Alle gelesenen Landesverbände (WBV, BBV, BBW, BVRP, BVSH, Sachsen, Berlin) führen Spielplan und Ergebnisse in TeamSL; kein eigenes System gefunden.
- **Keine dokumentierte Schnittstelle**, kein Antragsverfahren. Endpunkte unter `/rest/…` nutzt die eigene Website; das ist nicht erlaubt im Sinne von `AGENTS.md`.
- **iCalendar** beim Spielplan: einmaliger Download, kein Abo, Einträge nennen nur den Vereinsnamen.
- Nutzungsbedingungen: das DBB-Impressum erlaubt Downloads nur für privaten, nicht kommerziellen Gebrauch; zu automatisiertem Abruf nichts.

**Vorschlag (F3):** Beim DBB schriftlich nach einer Schnittstelle oder einem abonnierbaren Feed je Mannschaft fragen und ob ein wöchentlicher Abruf erlaubt ist. Bis dahin CSV-Import und, mit PR 8, die heruntergeladene `.ics`-Datei.

### 3.3 Brücke für beide: iCal-Import im Kern

Ein allgemeiner iCal-Datei-Import (Vorschau wie beim CSV-Import) ist ohne Erlaubnis zulässig, weil der Trainer die Datei selbst holt. Der Parser existiert in `modules/handballnet/`. Ein automatischer Abruf gehört in einen Connector je Quelle, mit Erlaubnis.

## 4. Demo, Website, Doku und Übersetzungen

- **Demo:** zunächst keine weitere (**F9**). `handball.kabine.dev` bleibt Handball; jede weitere Demo ist ein eigener Worker mit eigenen Datenschutzhinweisen und Release-Aufwand. Optional das Zurücksetzen sportneutral machen (`DEMO_SPORT`, Altersklassen über `/admin/setup/sport`, Namen je Sportart in `worker/demo/reset.ts`).
- **Website:** Seiten `/volleyball/`, `/basketball/` (de/en) nach dem Muster der Fußball-Seite in `site/src/pages.mjs`, mit dem, was das Profil kann (Schiedsgericht der eigenen Mannschaft, Kampfgericht aus anderen Mannschaften im Wechsel); „Mehr:“-Links und FAQ in `site/src/index.*.html`; Chatbot-Test um eine Volleyball-Frage. Bildschirmfotos aus einem lokalen Seed mit erfundenen Namen. Rechtliche Seiten ändern sich nicht.
- **Doku:** `docs/dev/sports.md` (neue Profilfelder `scoring`, `skillGroups`, `whoPlayers`, `whoCoaches`, `scores`, ggf. `squad`, `ball`), `docs/dev/decisions.md` (Ergebnis und Tabelle je Sportart, Gruppen, eine Sportart je Installation, Demo bleibt Handball), `docs/dev/connectors.md` (Stand SAMS und TeamSL), README und Install-Doku, `CHANGELOG.md`. Erst mit einem Connector: `docs/privacy(.de).md`.
- **Übersetzungen:** Namen im Profil (en, de); neue Texte über Lingui mit ICU `select` nach `scoring.unit`, deutsch in `locales/de/*.ai.json`.

## 5. Reihenfolge, Aufwand

Jeder Schritt ein eigener PR mit `npm run check` grün, Tests und einer Zeile in `CHANGELOG.md`, wo Vereine es merken. Aufwand in PR-Tagen, grob.

| # | PR | Inhalt | Hängt ab von | Aufwand |
| --- | --- | --- | --- | --- |
| 1 | Neutrale Texte | K5, K6 | – | 0,5 |
| 2 | Ergebnis und Tabelle je Sportart | K1, K2, K11: `scoring`, Tabellenspalten, `scores: false`; Tests für alle Profile | – | 1,5 |
| 3 | Dienste aus dem Profil | K3, K4, K9: `whoPlayers`, `whoCoaches`, `skillGroups`, Sonderfall Schiedsrichter an `whoQualified` | – | 1 |
| 4 | Profil Volleyball | Abschnitt 1.1, `docs/dev/sports.md`, Test der Jahrgänge | 2, 3 | 1 |
| 5 | Profil Basketball | Abschnitt 1.2 | 2, 3 | 1 |
| 6 | Website und README | Abschnitt 4 | 4, 5 | 1 |
| 7 | Kleinigkeiten (optional) | K12 Kaderhinweise, K16 Kampfgericht-Wechsel einfacher, K7 Ball je Sportart | 4, 5 | 1,5 |
| 8 | Allgemeiner iCal-Import (optional) | Abschnitt 3.3 | – | 2 |
| 9 | Spieltage zusammenfassen | K10 | Bedarf eines Volleyballvereins | 2–3 |
| 10 | Demo sportneutral zurücksetzen (optional) | Abschnitt 4 | – | 1 |
| 11 | SAMS-Connector (nach Zusage) | Abschnitt 3.1, mit K13 Satzergebnissen | 4, Zusage | 2–3 |
| 12 | Qualifikation mit Ablaufdatum (später) | K14 | Bedarf | 1 |
| 13 | basketball-bund.net-Connector (nur mit Erlaubnis) | Abschnitt 3.2 | 5, Erlaubnis | 2–3 |

Summe ohne Optionales und Connectoren (1–6): **etwa 6 PR-Tage**; mit 7–10 etwa 11; jeder Connector 2–3 dazu. PR 1–3 lohnen sich auch ohne neue Sportart. Die Anfragen an die Verbände können sofort gestellt werden.

Kernbereiche nach `.github/CODEOWNERS`: PR 3 berührt das Setup (`worker/routes/setup.ts`); K13 und K14 brauchen Migrationen.

## 6. Quellen

Alle gelesen am 20.12.2026; die Kernaussagen stehen oben mit Paragraf.

**Volleyball:** [DVV-Jugendspielordnung 11/2025](https://www.volleyball-verband.de/storage/files/01/9d/05/b3-1c6e-72b9-bd97-2b3b4481c3f5.pdf) · [WVV-Spielordnung 05/2025](https://www.volleyball.nrw/fileadmin/der_verband/ordnungen/2025-2026/Spielordnung_Stand_VT_2025_CI_neu.pdf) · [WVV-Durchführungsbestimmungen Erwachsene](https://volleyball.nrw/fileadmin/der_verband/ordnungen/2024-2025/Spielordnung_Durchf%C3%BChrungsbestimmungen_2024-2025.pdf) · [WVV-Jugendspielordnung](https://volleyball.nrw/fileadmin/der_verband/ordnungen/2024-2025/Jugendspielordnung_Stand_JVT_2024.pdf) · [WVV-Durchführungsbestimmungen Jugend 2025/26](https://www.volleyball.nrw/fileadmin/der_verband/ordnungen/2025-2026/DB2025-2026_final_11_07.pdf) · [BVV-Spielordnung 2026](https://volleyball.bayern/fileadmin/user_upload/BVV/Downloads/Ordnungen/VSPO_2026.pdf) · [BVV-Schiedsrichterordnung](https://volleyball.bayern/fileadmin/user_upload/BVV/Downloads/Ordnungen/20260620_schiriordnung.pdf) · [BVV-Durchführungsbestimmungen Jugend 2026/27](https://volleyball.bayern/fileadmin/user_upload/BVV/Downloads/Ordnungen/Durchfuehrungsbestimmungen-Jugend_2026_2027.pdf) · [NWVV-Spielordnung](https://nwvv.de/wp-content/uploads/2025/05/Ordnungen_Verband_SpO-Stand-01.06.2026.pdf) · [NWVV-Jugendspielordnung](https://nwvv.de/wp-content/uploads/2025/05/Ordnungen_Verband_JSpO-Stand-01.06.2026.pdf) · [VLW Jugend](https://www.vlw-online.de/cms/home/spielbetrieb/jugend/informationen.xhtml) · [SAMS REST-API](http://wiki.sams-server.de/wiki/REST-API-Schnittstelle) und [Updateverlauf](http://wiki.sams-server.de/wiki/Updateverlauf) · [DVV: Volleyball360](https://www.volleyball-verband.de/de/redaktion/2026/november/volleyball360-und-neue-satzung--dvv-mitgliederversammlung-fasst-wichtige-zukunftsbeschluesse/) · [NWVV zu Volleyball360](https://nwvv.de/2026/11/27/dvv-mitgliederversammlung-gemeinsam-die-zukunft-des-volleyballs-gestalten/). Nicht gelesen: VLW-Landesspielordnung, HVV (Hessen).

**Basketball:** [DBB-Spielordnung 06/2026](https://www.basketball-bund.de/wp-content/uploads/sites/2/2026/09/Spielordnung-gueltig-ab-06-2026.pdf) · [DBB-Jugendspielordnung 05/2025](https://www.basketball-bund.de/wp-content/uploads/sites/2/2025/11/Jugendspielordnung-Mai-2025.pdf) · [DBB-Miniregeln 2024](https://basketball-bund.de/wp-content/uploads/sites/2/2024/07/DBB_Jugend_Miniregeln_2024.pdf) · [WBV-Ausschreibung 2026/27](https://www.basketball.nrw/images/Amtliches/Ausschreibung/2026/ausschreibung_saison2627_20260422.pdf) · [Kreis Aachen Jugend 2026/27](https://basketballkreis-aachen.de/wp-content/uploads/2026/07/Ausschreibung_Jugend_2026_2027.pdf) · [BBV-Ausschreibung 2026/27](https://www.bayern.basketball/_my_media/1/cms/Ressorts/Sport/Ausschreibung/BBV_Ausschreibung_mit_Anlagen_und_Terminen_V2_online_signed.pdf) · [Oberbayern](https://www.bb-obb.de/jml/files/Dokumente/2026/Ausschreibung_OBB_20260929.pdf) · [Unterfranken Jugend](https://www.bayern.basketball/_my_media/1/cms/Bezirke/UFR/Jugendausschreibung-UFR-2026-27_neu.pdf) · [BBW Jugend 2026/27](https://basketball-bw.de/cms/iwebs/download.aspx?id=36130) · [BVRP 2026/27](https://bvrp.de/wp-content/uploads/2026/04/20260410_BVRP-Allg.-Ausschreibung-2026-2027.pdf) · [BVSH Jugend](https://www.bvsh.de/images/2026/Ausschreibung_Jugend_Saison_2026-27.pdf) · [Sachsen Senioren](https://basketballverband-sachsen.de/wp-content/uploads/2026/09/Ausschreibung-26_27-NEU.pdf) · Vereinsseiten zur Praxis: [TSG Sulzbach](https://basketball.tsg-sulzbach.de/spielbetrieb/kampfgericht/), [VfL Lichtenrade](https://vfl-lichtenrade.de/abteilungen/basketball/kampfrichter/), [BG Darmstadt-Roßdorf](https://bg-darmstadt-rossdorf.de/spielbetrieb/spielorganisation/), [BC Wiesbaden](https://www.bcwiesbaden.de/eltern-faq-minis/), [TVK Basketball](https://www.tvk-basketball.de/organisation-von-spielplaenen/). Nicht erreicht: NBV (Niedersachsen), HBV (Hessen), Berliner Verband.

## Offene Fragen an den Maintainer

Jeweils mit Vorschlag; ohne Antwort gilt der Vorschlag.

- **F1 Eine Sportart pro Installation?** Ja; Mehrspartenvereine betreiben eine Installation je Abteilung.
- **F2 SAMS anfragen?** Ja, DVV und Landesverband jetzt anfragen; bauen nur mit Zusage vor 2027/28. Bayern deckt SAMS nicht ab. Einen Entwurf der Anfrage kann ich nach dem Muster der fussball.de-Anfrage vorbereiten.
- **F3 DBB anfragen?** Ja; ohne Zusage kein Connector.
- **F4 Spieltage zusammenfassen (K10)?** Nicht in der ersten Stufe, aber als nächster Schritt, sobald ein Volleyballverein Kabine nutzt.
- **F5 Wann ist eine Niederlage „knapp“?** Volleyball 2:3 bzw. 1:2, Basketball bis 9 Punkte („einstellig“), Handball 4 Tore, Fußball 1 Tor.
- **F6 Volleyball-Tabelle:** Sätze und Bälle als „x:y“ statt einer Differenz, Punkte aus der Quelle. (Geändert gegenüber der ersten Fassung: Ballpunkte nicht weglassen, sie entscheiden die Reihenfolge mit.)
- **F7 Eigener Ball je Sportart?** Ja, klein und optional.
- **F8 Vorauswahl im Einrichtungsassistenten?** Keine; die Sportart wird Pflichtfeld.
- **F9 Weitere Demo?** Nein.
- **F10 Welche Altersklassen?** Volleyball ohne U15 (fehlt in WVV und NWVV, ein Admin legt sie in Bayern und Württemberg an), Basketball nur gerade Klassen. Ein Profil je Sportart, keine Profile je Landesverband.
- **F11 Saisonbeginn Basketball:** geklärt, 1.8. laut DBB-Spielordnung § 11.
- **F12 Pilotverein?** Sehr wertvoll. Nur ein echter Verein kann beantworten: wer in der Volleyball-Jugend wirklich pfeift (Kinder mit Betreuer, Trainer, Eltern?) und ob dafür die ganze Mannschaft bleibt; ab welchem Alter Jugendliche am Basketball-Kampfgericht sitzen; ob Eltern auch bei U14/U16 helfen; wie der Kampfgerichtsplan entsteht; welches Schiedsrichtermodell im eigenen Kreis gilt; ob Auf- und Abbau ein eigener Dienst ist; wie lange ein Heimspieltag real dauert; ob es bei Erwachsenen-Heimspielen eine Theke gibt.
- **F13 Spieler übernehmen Dienste (K4)?** Ja, auch Minderjährige innerhalb der Kinderrechte `help`. Im Volleyball zwingend: Jugend-Lizenzen gibt es ab 9–12 Jahren.
- **F14 Volleyball-Schiedsrichter: Lizenz selbst angeben oder vom Admin freigeben?** Vorschlag: selbst angeben; die Lizenz liegt beim Verband, und der Trainer kennt seine Leute.
