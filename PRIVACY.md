# Datenschutzerklärung für MeisterMail

Stand: 30. November 2026

MeisterMail ist ein E-Mail-Programm für Windows, das auf dem eigenen Computer läuft.
Diese Erklärung beschreibt, welche Daten die App verarbeitet.

## Kurz gesagt

- MeisterMail hat keinen eigenen Server. Es gibt keine Konten bei MeisterMail, keine Statistik und keine Werbung.
- Alle Mails, Kontakte, Einstellungen und Zugangsdaten bleiben auf deinem Computer.
- Die App verbindet sich nur mit den Mail-Servern deiner eigenen Konten, mit Google (wenn du dich mit Google anmeldest) und mit GitHub (um nach Updates zu suchen).

## Welche Daten verarbeitet werden

**E-Mails:** Die App lädt Mails per IMAP von deinen Mail-Servern und speichert eine Kopie in einer lokalen Datenbank auf deinem Computer, damit Posteingang und Suche schnell funktionieren. Mails werden per SMTP über deine eigenen Mail-Server verschickt.

**Zugangsdaten:** Passwörter und Google-Anmeldeschlüssel werden in der Windows-Anmeldeinformationsverwaltung gespeichert, nicht in einer Datei.

**Kontakte:** Adressen, mit denen du Mails austauschst, speichert die App lokal für die Vorschläge beim Schreiben.

## Google-Konten

Wenn du dich mit Google anmeldest, erhält MeisterMail Zugriff auf:

- **Gmail** (`https://mail.google.com/`): um Mails zu lesen, zu verschieben, als gelesen zu markieren, Entwürfe zu speichern und Mails zu senden.
- **Google Kontakte** (`https://www.googleapis.com/auth/contacts`): um deine Kontakte beim Schreiben vorzuschlagen und auf deinen Wunsch neue Kontakte anzulegen.
- **Name und E-Mail-Adresse** (`openid`, `email`, `profile`): um das Konto in der App einzurichten.

Diese Daten werden ausschließlich auf deinem Computer verarbeitet und nur für die genannten Funktionen verwendet. Sie werden nicht an die Entwickler oder an Dritte übertragen, nicht verkauft, nicht für Werbung genutzt und nicht zum Trainieren von KI-Modellen verwendet.

Die Nutzung von Daten aus Google-APIs entspricht der [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), einschließlich der Anforderungen zur eingeschränkten Nutzung (Limited Use).

Du kannst den Zugriff jederzeit unter https://myaccount.google.com/permissions widerrufen.

## Updates

Beim Start fragt die App bei GitHub (github.com) nach, ob es eine neue Version gibt. Dabei werden keine persönlichen Daten übertragen. GitHub erhält wie bei jedem Webseitenaufruf die IP-Adresse.

## Daten löschen

Wenn du ein Konto in der App entfernst, werden dessen Mails und Zugangsdaten vom Computer gelöscht. Die Mails auf dem Server bleiben unverändert.
Beim Deinstallieren bleiben die lokalen Daten im Ordner `%APPDATA%\at.meistereder.mail` erhalten und können dort gelöscht werden.

## Kontakt

Stephan Eder, derstephaneder@gmail.com
