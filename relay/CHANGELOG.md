# Changelog – Swapline Relay

Versionen folgen [Semantic Versioning](https://semver.org/lang/de/), unabhängig von Swapline am PC und der Android-App.
Tags: `relay-v<Version>`.

## [0.4.0] – 2026-12-13

- Neu: **Der Vermittler läuft jetzt als kleines Rust-Programm** (`resources\swapline-relay.exe`, rund 1 MB) statt als
  Electron im Hintergrund – weniger Speicher, schnellerer Start. Gleiches Protokoll, gleiche Dateien (`hosts.json`,
  `status.json`, `relay.log` …), gleiche Funktionen (Erlauben, Entfernen, Grenzen, Sperren aufheben). Das Fenster der
  App bleibt wie bisher. Beim Update wird die Windows-Aufgabe automatisch auf den neuen Dienst umgestellt.
- Ohne App (z. B. Linux): `swapline-relay run|add|list|approve|remove|unblock` – aus `rust/swapline-relay` mit
  `cargo build --release` bauen. `relay.js` (Node) funktioniert weiter.
- Lizenzen: Lizenztexte der Rust-Bibliotheken liegen unter `licensesust\` (Liste in `CRATES.md`).

## [0.3.2] – 2026-11-13

- Neu: **Gesperrte Adressen** unter „Haupt-PCs“ – welche Adresse gesperrt ist, wie viele Fehlversuche, der letzte Grund,
  wann die Sperre von selbst endet und ob einer der eigenen PCs dieselbe Adresse nutzt (gleicher Internetanschluss).
  **„Sperre aufheben“** lässt die Adresse sofort wieder zu (nur als Administrator). Ohne App: `relay.js list` zeigt die
  Sperren, `relay.js unblock <IP>` hebt eine auf.

## [0.3.1] – 2026-11-13

- Behoben: Nach dem Update auf 0.3.0 zeigte die App „Gestoppt“ und ein leeres Protokoll, obwohl der Vermittler lief. Beim
  Absichern des Datenordners verloren die schon vorhandenen Dateien (`relay.log`, `status.json`) alle Zugriffsrechte – der
  Dienst konnte weder Protokoll noch Status schreiben. Jetzt werden nur am Ordner Rechte gesetzt, die Dateien erben sie;
  beim ersten Öffnen von 0.3.1 wird das automatisch repariert.

## [0.3.0] – 2026-11-11

- Sicherheit: **nur für eigene Haupt-PCs** – kein gemeinsames Kennwort mehr. Unter „Haupt-PCs“ je PC einen
  Einrichtungscode (`srelay2`) mit eigenem Schlüssel erzeugen; ein neuer PC wartet, bis er mit **Erlauben** freigegeben ist,
  und ist danach an seine Kennung gebunden. **Entfernen** trennt ihn sofort. Alte Codes (`srelay1`) werden abgelehnt.
- Sicherheit: Geräte melden sich mit ihrem **eigenen Schlüssel** an (Swapline ab 0.19.0, Android ab 0.12.0, Swapline Server
  ab 0.3.0) – am Haupt-PC entfernte Geräte werden schon hier abgewiesen.
- Neu: **Grenzen** für Verbindungen je PC (Standard 10) und insgesamt (Standard 50) einstellbar, höchstens 300
  gleichzeitige Verbindungen.
- Sicherheit: Updates werden in einen Ordner geladen, den nur Administratoren beschreiben dürfen, und direkt vor dem Start
  noch einmal mit der Prüfsumme verglichen; die Rechte des Datenordners werden gesetzt, bevor eine Datei mit Schlüsseln
  entsteht.
- Lizenzen: `LICENSE`, `THIRD_PARTY_NOTICES.md` und die Lizenztexte (Electron, Chromium, FFmpeg, NSIS) liegen jetzt im
  Installer und im ZIP.
- Ohne App (Linux): `relay.js add|list|approve|remove` verwaltet die Haupt-PCs.

## [0.2.2] – 2026-11-09

- Update-Prüfung liest jetzt die neuesten 100 statt 30 Releases – PC-, Relay- und Handy-Versionen stehen in derselben
  Liste, sonst wären neue Relay-Versionen nach einigen PC-Releases nicht mehr gefunden worden.

## [0.2.1] – 2026-11-09

- Neu: Knopf **„Nach Updates suchen“** oben rechts – prüft sofort und meldet auch „ist aktuell“.
- Behoben: Das Fenster zeigte „Gestoppt“ und keine angemeldeten Swapline-PCs, obwohl der Dienst lief – Windows verweigert
  die Abfrage eines Prozesses unter „Lokaler Dienst“, das wurde als „läuft nicht“ gewertet.
- Protokoll: Spricht jemand den Vermittler wie einen Haupt-PC an (Adresse des Vermittlers in Swapline unter „Mit einem
  Haupt-PC verbinden“ eingetragen), steht jetzt ein verständlicher Hinweis statt „ungültige Anmeldung“.

## [0.2.0] – 2026-11-09

- Neu: **Eingebautes Update** – die App sucht beim Öffnen und alle 6 Stunden nach einer neuen Version. „Jetzt
  aktualisieren“ lädt das Setup von GitHub (mit Fortschritt), prüft es gegen `SHA256SUMS.txt` aus demselben Release,
  installiert still und öffnet die App wieder. Der Vermittler ist dabei nur wenige Sekunden nicht erreichbar; Kennwort,
  Port und Protokoll bleiben erhalten. Download nur von GitHub, bei abweichender Prüfsumme wird nichts installiert.

## [0.1.1] – 2026-11-09

- Behoben: Der Dienst startete alle paar Sekunden neu („Beendet (Aufgabe gestoppt)“ im Protokoll) – PowerShell wartete
  in der Aufgabe nicht auf die App und beendete sich sofort. Jetzt bleibt der Dienst dauerhaft an.
- Das Update gleicht eine bereits eingerichtete Aufgabe automatisch an (auch beim Öffnen der App); Kennwort, Port und
  Protokoll bleiben erhalten.

## [0.1.0] – 2026-11-09

Erste Version.

- Vermittler für Swapline: Haupt-PCs und Geräte verbinden sich nach außen zum Server; Ende-zu-Ende verschlüsselt, der
  Vermittler sieht keine Inhalte. Anmeldung per HMAC, Sperre nach Fehlversuchen, Begrenzungen je Adresse und Haupt-PC.
- App mit Oberfläche: Status, angemeldete Swapline-PCs, Kennwort (anzeigen, kopieren, neu), **Einrichtungscode** zum
  Einfügen in Swapline, Port, Windows-Firewall, Protokoll, Update-Hinweis; Deutsch/Englisch, hell/dunkel.
- Läuft als Dienst beim Windows-Start mit dem Konto „Lokaler Dienst“ (auch ohne Anmeldung); Installer hält den Dienst
  bei Updates an und entfernt Dienst und Firewall-Regel beim Deinstallieren.
