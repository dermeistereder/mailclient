# MeisterMail

Ein schlanker Mail-Client für Windows mit gemeinsamem Posteingang für alle Konten,
Suche über alle Postfächer und Signaturen pro Absenderadresse. Optisch an Apple Mail angelehnt.

## Installieren

Die aktuelle Version gibt es auf der Download-Seite:
https://github.com/dermeistereder/mailclient/releases/latest

Dort unter „Assets“ die Datei mit der Endung `-setup.exe` herunterladen und ausführen. Ein GitHub-Konto ist nicht nötig.
Danach meldet die App neue Versionen selbst („Jetzt aktualisieren“). Konten, Mails und Einstellungen bleiben bei Updates erhalten.

## Was er kann (Version 0.8)

- **Alle Eingänge:** die Posteingänge aller Konten in einer Liste, nach Datum sortiert. Keine Gruppierung nach Unterhaltung oder Absender.
- **Suche über alle Postfächer:** Volltextsuche in Betreff, Absender, Empfängern und Text. Wortanfänge reichen („rech“ findet „Rechnung“).
- **Nicht-destruktiv:** Mails bleiben immer am Server. Löschen entfernt eine Mail nur in der App. Sie landet unter „In der App gelöscht“ und lässt sich von dort wiederherstellen.
- **Ordner:** Ordner und Unterordner pro Konto anlegen, Mails per Ziehen oder über „Verschieben nach …“ ablegen. Das passiert am Server, damit die Ordner auch im Webmail und am Handy gleich sind.
- **Entwürfe am Server:** werden beim Schreiben automatisch im Entwürfe-Ordner des Kontos gespeichert und lassen sich auf anderen Geräten weiterschreiben (und umgekehrt). Nach dem Senden wird der Entwurf entfernt.
- **Identitäten:** weitere Absenderadressen pro Konto (z. B. office@ neben der persönlichen Adresse), jede mit eigenem Absendernamen und eigener Signatur. Beim Antworten wird automatisch die Adresse gewählt, an die die Mail ging.
- **Formatierung beim Schreiben:** Fett (Strg+B), Kursiv (Strg+I), Unterstrichen (Strg+U), Listen, Links (Strg+K) und Emojis (mit Suche auf Deutsch und zuletzt verwendeten). Eingefügtes aus Word oder Webseiten wird auf einfache Formatierung reduziert.
- **Verfassen-Fenster:** an Rand und Ecke in der Größe veränderbar, maximierbar (auch per Doppelklick auf die Titelzeile), die Größe wird gemerkt.
- **Signaturen mit Bildern und HTML:** Editor mit fett, kursiv, Link und Bild, umschaltbar auf HTML-Code. Mails werden als HTML mit zusätzlicher Textfassung verschickt, Bilder als eingebettete Anhänge.
- **Verfassen:** An, Cc und Bcc mit Vorschlägen aus den Kontakten. Wechselt man den Absender, wird nur die Signatur getauscht, Text und Empfänger bleiben.
- **Google:** Anmeldung über das Google-Fenster (auch Google Workspace). Google Kontakte werden abgeglichen, Absender lassen sich mit einem Klick dort speichern.
- **Mehrere Mails auf einmal:** Umschalt+Klick markiert einen Bereich, Strg+Klick einzelne Mails, Strg+A alle. Danach gemeinsam löschen, als gelesen/ungelesen markieren, als Spam markieren oder in einen Ordner ziehen.
- **Spam:** „Spam“ verschiebt Mails am Server in den Spam-Ordner, „Kein Spam“ zurück in den Posteingang. Das trainiert auch den Spamfilter des Anbieters.
- **Anhänge:** beim Schreiben über „Anhang“ oder per Ziehen aus dem Explorer, mit Hinweis ab 25 MB. Empfangene Anhänge erscheinen unter dem Text, Doppelklick öffnet sie, „Speichern“ bzw. „Alle speichern“ legt sie ab, Bilder mit Vorschau. Weiterleiten nimmt die Anhänge mit.
- **Gesendet, Entwürfe, Spam pro Konto:** unter „Alle Konten“ aufklappbar. Die Suche gilt dort für diesen Bereich über alle Konten, mit „Überall suchen“ zum Ausweiten.
- **Bilder pro Absender:** Einmal „Bilder laden“ gedrückt, werden Bilder dieses Absenders künftig immer angezeigt (rückgängig mit „Nicht mehr automatisch laden“).
- **Eigenes Fenster:** Doppelklick auf eine Mail öffnet sie in einem eigenen Fenster (mehrere gleichzeitig möglich, Esc schließt).
- **Links erkennen:** Webadressen (auch „www.“), E-Mail-Adressen und Telefonnummern im Text werden automatisch anklickbar.
- **Newsletter abmelden:** Bei Newslettern erscheint oben „Abmelden“. MeisterMail nutzt die Abmelde-Angabe des Absenders (Ein-Klick, Abmelde-Mail oder Abmeldeseite). Im Spam-Ordner wird das bewusst nicht angeboten.
- **Allen antworten** als eigener Knopf, sobald eine Mail an mehrere Personen ging.
- **Spaltenbreiten** per Maus verstellbar (Doppelklick setzt zurück). Die App merkt sie sich.
- **Datenschutz:** Externe Bilder in Mails (oft Tracking-Pixel) werden blockiert, bis man sie lädt. Skripte in Mails werden nie ausgeführt. Passwörter liegen in der Windows-Anmeldeinformationsverwaltung.
- **Neue Mails sofort:** MeisterMail hält zu jedem Posteingang eine Verbindung offen, der Server meldet neue Mails innerhalb von Sekunden. Zusätzlich Abgleich aller Ordner beim Start, alle 5 Minuten und auf Knopfdruck.
- **Windows-Benachrichtigungen** bei neuen Mails mit Absender und Betreff, ein Klick öffnet die Mail. Pro Konto abschaltbar.
- **Zahl der ungelesenen Mails** als rotes Abzeichen am Symbol in der Taskleiste.
- **Links in Mails:** Website-Links öffnen den Browser, E-Mail-Adressen ein neues Mailfenster in MeisterMail, Telefonnummern das Telefon-Programm.

### Tastenkürzel

| Taste | Aktion |
| --- | --- |
| Strg+N | Neue E-Mail |
| Strg+R / Strg+Umschalt+R | Antworten / Allen antworten |
| Strg+Enter | Senden |
| Strg+S | Entwurf sofort speichern |
| ↑ / ↓ | Vorherige / nächste Mail |
| Entf | In der App löschen (am Server bleibt die Mail) |

## Konten einrichten

- **Eigene Domain beim Webhoster:** E-Mail-Adresse und Passwort eingeben, dann die Serveradressen prüfen. Die richtigen Werte stehen meist beim Webhoster unter „E-Mail-Programm einrichten“.
- **Gmail und Google Workspace:** „Mit Google anmelden“. Solange die Google-Einrichtung (siehe unten) fehlt, alternativ mit App-Passwort.

## Neue Version veröffentlichen

1. Versionsnummer in `package.json`, `src-tauri/Cargo.toml` und `src-tauri/tauri.conf.json` erhöhen.
2. Den Stand auf den Zweig `release` schieben: `git push origin main:release`.
3. GitHub Actions baut den Installer, legt die Versionsmarke (z. B. `v0.2.1`) an und veröffentlicht ihn auf der Download-Seite. Alle Installationen bieten das Update an.

Ein Push auf `main` baut nur einen Test-Installer (unter Actions → Artifacts).

Im Repository müssen unter **Settings → Secrets and variables → Actions** hinterlegt sein:

| Name | Inhalt |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | privater Schlüssel, mit dem Updates signiert werden |
| `GOOGLE_CLIENT_ID` | Client-ID aus der Google Cloud Console |
| `GOOGLE_CLIENT_SECRET` | Client-Secret aus der Google Cloud Console |

Ohne die Google-Einträge funktioniert alles außer der Anmeldung über Google.

Datenschutzerklärung: [PRIVACY.md](PRIVACY.md)

## Aufbau

- `src/`: Oberfläche (React, TypeScript). Läuft sie im Browser statt in der App, zeigt sie Beispieldaten (`src/mock.ts`).
- `src-tauri/`: Hintergrundteil (Rust, Tauri 2): IMAP-Abgleich, SMTP-Versand, Google-Anmeldung, lokale SQLite-Datenbank mit Volltextsuche.

## Geplant

