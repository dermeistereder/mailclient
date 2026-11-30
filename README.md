# Mail

Ein schlanker Mail-Client für Windows mit gemeinsamem Posteingang für alle Konten,
Suche über alle Postfächer und Signaturen pro Konto. Optisch an Apple Mail angelehnt.

## Was er kann (Version 0.1)

- **Alle Eingänge:** die Posteingänge aller Konten in einer Liste, nach Datum sortiert. Keine Gruppierung nach Unterhaltung oder Absender.
- **Suche über alle Postfächer:** Volltextsuche in Betreff, Absender, Empfängern und Text. Wortanfänge reichen („rech“ findet „Rechnung“).
- **Ordner:** Ordner und Unterordner pro Konto anlegen, Mails per Ziehen oder über „Verschieben nach …“ ablegen. Alles wird mit dem Server abgeglichen.
- **Verfassen:** An, Cc und Bcc mit Vorschlägen aus den Kontakten. Wechselt man den Absender, wird nur die Signatur getauscht, Text und Empfänger bleiben.
- **Signaturen** pro Konto, in der Mail änderbar und als neuer Standard speicherbar.
- **Kontakte:** Adressen, mit denen man Mails austauscht, werden automatisch vorgeschlagen. Absender lassen sich mit einem Klick als Kontakt speichern.
- **Datenschutz:** Externe Bilder in Mails (oft Tracking-Pixel) werden blockiert, bis man sie lädt. Skripte in Mails werden nie ausgeführt.
- **Passwörter** liegen in der Windows-Anmeldeinformationsverwaltung, nicht in einer Datei.
- Abgleich beim Start, alle 5 Minuten und auf Knopfdruck.

### Tastenkürzel

| Taste | Aktion |
| --- | --- |
| Strg+N | Neue E-Mail |
| Strg+R / Strg+Umschalt+R | Antworten / Allen antworten |
| Strg+Enter | Senden |
| ↑ / ↓ | Vorherige / nächste Mail |
| Entf | In den Papierkorb |

## Konten einrichten

- **Eigene Domain beim Webhoster:** E-Mail-Adresse und Passwort eingeben, dann die Serveradressen prüfen. Die richtigen Werte stehen meist beim Webhoster unter „E-Mail-Programm einrichten“.
- **Gmail:** Vorerst mit einem App-Passwort (Google-Konto → Sicherheit → Bestätigung in zwei Schritten → App-Passwörter). Die Anmeldung über Google und der Zugriff auf Google Kontakte folgen in Version 0.2.

## Installer bauen

Bei jedem Push auf `main` baut GitHub Actions den Windows-Installer.
Er liegt danach unter **Actions → letzter Lauf → Artifacts → Mail-Installer-Windows**.

Selbst bauen (Windows, mit installiertem Node.js 22 und Rust):

```
npm ci
npx tauri build
```

## Aufbau

- `src/`: Oberfläche (React, TypeScript). Läuft sie im Browser statt in der App, zeigt sie Beispieldaten (`src/mock.ts`).
- `src-tauri/`: Hintergrundteil (Rust, Tauri 2): IMAP-Abgleich, SMTP-Versand, lokale SQLite-Datenbank mit Volltextsuche.

## Geplant

- Anmeldung bei Google per OAuth und Abgleich mit Google Kontakte (lesen und neue Kontakte anlegen)
- Anhänge ansehen, speichern und mitschicken
- Entwürfe automatisch speichern
- Sofortige Benachrichtigung bei neuen Mails (IMAP IDLE)
