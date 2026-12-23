# Helferdienste

Eltern (oder die Spieler selbst) tragen sich für Dienste bei Heimspielen, Sonderterminen und Vereinsterminen ein: Kuchen und Theke, Zeitnehmer, Trikots waschen. Trainer wählen pro Mannschaft Vorlagen, Organisatoren von Sonderterminen planen ihre eigenen Dienste. Erinnerungen kommen per Push, E-Mail oder, mit dem SMS-Modul, per SMS. Die [englische Fassung](README.md) enthält auch die technischen Einzelheiten.

- **Speichert:** wer welchen Dienst bei welchem Spiel oder Termin übernimmt, optionale Notizen (etwa welcher Kuchen), Dienstwünsche und „Das kann ich“, Freigaben durch Admins (etwa Jugendschiedsrichter, auch für Kinder) und die Links, die sie erteilen (als Hash), die Dienste, die jedes Heimspiel einer Altersklasse bekommt, aus welchen Mannschaften die Helfer einer Vorlagenzeile oder eines Zeitblocks kommen (und bei abwechselnden Mannschaften, welche dran ist und ob ihr Chat Bescheid bekam), welche Erinnerungen verschickt wurden, die Infos für Helfer eines Termins (ein freier Text derer, die seine Dienste verwalten). Tabellen `duty_types`, `duty_templates`, `duty_template_items`, `event_duties`, `duties`, `skill_consents`, `skill_grants`, `skill_grant_links`, `age_class_duties`, `duty_notifications`.
- **Liest außerdem:** den Jahrgang der Person, die einen Dienst „Nur Erwachsene“ übernehmen würde (keine neuen Daten).
- **Wer es sieht:** die Helfer der Mannschaft sehen Namen so, wie der Verein sie anzeigt (*Verwaltung → Verein*), Trainer und Admins vollständig. Der persönliche Kalenderlink enthält nur die eigenen Dienste und die der eigenen Kinder. Die Infos für Helfer: wer den Helferplan des Termins sieht.
- **Gelöscht:** beim Saisonwechsel; künftige Dienste und Freigaben, wenn die Person den Verein verlässt (Hook `personLeaves`); die Infos für Helfer mit ihrem Termin, spätestens beim Saisonwechsel.
- **Auf dem Gerät:** welche Infos für Helfer schon angezeigt wurden (`kabine-helper-info-seen` im localStorage: Terminnummern und ein kurzer Fingerabdruck des Texts, nicht der Text).

## Helfer-Tab

Ohne Auswahl zeigt der Tab die Termine aller Mannschaften der Person zusammen, jeden mit seinem Mannschaftszeichen; ein Tipp auf eine Mannschaft filtert, ein zweiter hebt den Filter auf, wie in der Terminliste. Die Jugendschiedsrichter haben eine eigene Liste. Top-Helfer erscheinen nur für eine einzelne Mannschaft. Ein Link von einem Termin wählt dessen Mannschaft und springt zum Termin.

## Dienste und Dienstplan

*Verwaltung → Helferdienste* hat drei Reiter:

- **Dienstplan:** welche Dienste ein Spiel bekommt, mit Zeit, Plätzen und **wer hilft**. Trainer wählen in ihrer Mannschaft einen Plan für Heim- und Auswärtsspiele. Dienste, die Altersklassen mitbringen (Jugendschiedsrichter), stehen darunter als „Kommt automatisch dazu“.
- **Dienste:** *was* zu tun ist: Name, Schicht vor Ort oder Aufgabe, Notiz, Vorkenntnisse, nur Erwachsene, „Helfer gesucht“.
- **Freigaben:** wer Dienste übernehmen darf, die ein Admin freigibt.

Eine **Aufgabe** liegt außerhalb des Termins: zum Terminstart fertig oder danach erledigt. Eine **Schicht** hat Beginn und Ende.

Schalter an einem Dienst:

- **„Helfer gesucht“ schicken** (für neue Dienste an): aus bei Diensten, bei denen die Nachricht zu viele erreichen würde. Wird nur ein Dienst gesucht, nennt ihn die Push-Nachricht.
- **Nur Erwachsene:** wer nach Jahrgang unter 18 ist, kann sich nicht eintragen, wird nicht eingetragen und bekommt kein „Helfer gesucht“. Ohne Jahrgang zählt eine Person als erwachsen; es zählt, wer den Dienst macht (ein Elternteil für die Mannschaft seines Kindes, das Kind, wenn es selbst aushilft).

Admins können einen Dienst mit einem anderen derselben Art **zusammenführen**: Zeilen in Dienstplänen, Dienste an Terminen, Einträge, Zustimmungen, Freigaben und Pflichtdienste der Altersklassen wandern mit, der alte Dienst wird gelöscht.

## Wer hilft

Jede Zeile im Dienstplan und jeder Dienst an einem Termin sagt es in einem Satz, zum Beispiel „Eltern der Mannschaft“ oder „Spieler von mE und wE, abwechselnd“. Er besteht aus drei Teilen:

- **Welche Leute:** Eltern, Spieler, Trainer, Vereinsmitglieder.
- **Aus welchen Mannschaften:** die eigene des Termins, bestimmte Mannschaften oder (nur im Dienstplan) bestimmte Mannschaften **abwechselnd**.
- **Trainer teilt ein:** niemand trägt sich selbst ein. Trainer, Admins und Organisatoren tragen unter *Jemanden eintragen* Personen ein; angeboten werden nur Personen, die passen. Die Person (und die Eltern eines Kindes) erfährt es sofort und kann zurücktreten. Kein „Helfer gesucht“; Trainer sehen die offenen Plätze trotzdem.

Spieler aus Kindermannschaften tragen ihre beteiligten Eltern ein, und das Kind macht den Dienst. In Mannschaften ohne Eltern treten die Spieler an deren Stelle. Trainer und Admins des Termins können sich immer selbst eintragen.

**Abwechselnd:** Dran ist die Mannschaft, deren nächstgelegener Einsatz bei diesem Dienst am weitesten weg ist; wer noch nie dran war, kommt zuerst. Gezählt wird über alle Listen des Dienstes. Die Mannschaft wird am Dienst gespeichert: verlegte, abgesagte oder neue Spiele mischen nicht neu. Verantwortliche ändern sie pro Spiel innerhalb der Liste und sehen einen Hinweis, wenn die Mannschaft zur selben Zeit einen eigenen Termin hat. Eine Woche vorher bekommt die Mannschaft eine Systemnachricht in ihrem Chat, keine Push-Nachricht an alle Eltern.

Die Liste **Aushelfen** im Helfer-Tab zeigt kommende Termine anderer Mannschaften mit solchen Diensten, die eine der eigenen Mannschaften nennen (abwechselnd: nur, wenn diese Mannschaft dran ist). Wer sich darüber einträgt (oder vom Trainer eingetragen wird), sieht den Termin der anderen Mannschaft, ohne die Teilnehmerliste.

## Vereinstermine

Sondertermine für den ganzen Verein (ohne Mannschaft) können Aufgaben und Schichten haben, beim Anlegen oder später. Alle sehen alle Dienste; eintragen darf sich, wer nach „Wer hilft“ über alle Mannschaften passt. Admins und die Organisatoren des Termins verwalten sie, nicht die Trainer einzelner Mannschaften. Der Helfer-Tab zeigt sie unter **Ganzer Verein**. Kein „Helfer gesucht“ (es würde den ganzen Verein erreichen), Erinnerungen an die Eingetragenen wie sonst.

## Dienste eines Termins verwalten

*Dienste verwalten* (Helfer-Tab) und *Helferdienste verwalten* (Seite eines Sondertermins) öffnen dasselbe Fenster: Dienste nacheinander hinzufügen, einen Dienstplan übernehmen, Zeit, Plätze und wer hilft ändern, Personen eintragen. Sondertermine zeigen **Aufgaben** und **Schichten vor Ort** als zwei Listen; ein neuer Dienst ist für alle Eingeladenen offen, bis man es ändert. Ein Dienst lässt sich mit seinen Einträgen löschen, nach einer Rückfrage, die sagt, wie viele mitgehen; benachrichtigt wird niemand.

## Infos für Helfer

Wer die Dienste eines Termins verwaltet (Trainer der Mannschaft, Admins, Ersteller und Organisatoren), schreibt oben in *Dienste verwalten* einen Text für die Helfer eines Spiels oder Sondertermins: Treffpunkt, was mitzubringen ist, wo der Schlüssel liegt (höchstens 1000 Zeichen). Er wird still gespeichert, ohne Push. Wer den Helferplan des Termins sieht, liest ihn im Helferplan beim Termin und auf der Terminseite; unter *Meine Dienste* führt ein kleiner Link „Neue Info“ (oder „Info“, wenn auf diesem Gerät schon gesehen) zum Termin. Die Erinnerung drei Tage und einen Tag vorher (Push und Mail) weist darauf hin, ohne den Text.

## Nach Beginn

Der Helfer-Tab zeigt nur kommende Termine. Ab Beginn zeigt die Terminseite eines Spiels oder Sondertermins dauerhaft den Abschnitt *Helfer*: jeden Dienst mit den Namen (eigene Einträge fett), nur zum Ansehen, für alle, die den Helferplan einer seiner Mannschaften sehen (Vereinstermine: alle), die Verwalter und wer (oder wessen Kind) eingetragen ist. Verwalter tragen dort bis zum Saisonwechsel nach, wer geholfen hat: *Helfer nachtragen* öffnet dasselbe Fenster, ohne Dienstplan, Infos für Helfer, Ausblenden und Spiel löschen. Selbst eintragen geht nach Beginn nicht mehr, ebenso wenig die Listen der Freigegebenen; andere eintragen (Personen oder einen Namen) bleibt für Verwalter möglich, ohne Benachrichtigung. Bei Spielen nur für Mannschaften mit Helferplan oder wenn Dienste angelegt waren.

## Qualifikationen

Dienste mit Vorkenntnissen gibt die Person selbst frei (die App fragt beim ersten Eintragen „Kannst du das?“) oder ein Admin. Von Admins freigegebene Dienste können die freigegebenen Personen aus allen Mannschaften übernehmen, etwa Jugendschiedsrichter bei den Heimspielen der jüngsten Altersklassen. Admins verwalten das unter *Verwaltung → Helferdienste → Freigaben*, auch mit Links, die eine Freigabe erteilen.

## Dienst löschen

Admins löschen einen Dienst nur, wenn er nirgends verwendet wird: in keinem Dienstplan, in keinem Pflichtdienst einer Altersklasse und an keinem Termin, auch vergangener, denn diese Einträge der Helfer gingen mit. Zustimmungen und Freigaben dazu gehen mit. *Wer ihn übernimmt* lässt sich später ändern.
