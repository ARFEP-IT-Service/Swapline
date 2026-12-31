# Changelog – Swapline Server

Versionen folgen [Semantic Versioning](https://semver.org/lang/de/), unabhängig von Swapline am PC, der Android-App und
Swapline Relay. Tags: `server-v<Version>`.

## [0.8.1] – 2026-12-31

- **Sicherheit:** Gekoppelte Geräte konnten über die Dateivorschau auch versteckte Dateien im Home-Verzeichnis lesen, darunter
  die Einstellungen von Swapline Server mit den Geräteschlüsseln. Das ist jetzt gesperrt. Bitte aktualisieren; war ein Gerät
  gekoppelt, dem du nicht vertraust, alle Geräte entfernen und neu koppeln.

## [0.8.0] – 2026-12-24

- Neu: **Opus 5.6 und Sonnet 5.6** in der Modellliste – auch wenn das Claude Code auf dem Server sie noch nicht selbst meldet.

## [0.7.0] – 2026-12-23

- Neu: **Limits und Gegenwert** wie in Swapline am PC – 5-Stunden- und Wochenlimit (aus Claude Code) und der geschätzte
  API-Gegenwert heute/gesamt erscheinen auf dem Handy (ab 0.16.0) und am PC; gespeichert in `usage.json`, live aktualisiert.
- Neu: **Modellauswahl von Claude Code** – das Handy bekommt die Modelle und /-Befehle, die Claude Code auf dem Server kennt
  (z. B. Fable 5.1, Opus 5.5, Sonnet 5.5, Haiku 5.5), ohne eine Nachricht zu senden.

## [0.6.0] – 2026-12-21

- Neu: **Dateien aus Antworten** für Handy und PC (`files:media`): Bilder, Videos, Ton, Markdown, Texte und PDF, auf die
  Claude verweist, erscheinen direkt im Chat. Nur aus freigegebenen Ordnern (und dem Home-Verzeichnis), Inhalt muss zur
  Endung passen, höchstens 25 MB.

## [0.5.0] – 2026-12-13

- **Neu geschrieben in Rust:** Swapline Server ist jetzt ein einzelnes, statisch gebautes Programm (rund 9 MB) für
  x86_64 und ARM64 – **Node.js wird nicht mehr gebraucht**. Weniger Speicher, schneller Start, keine Abhängigkeiten auf
  dem Server.
- Gleiches Protokoll und gleiche Dateien: Handy, Swapline am PC und Swapline Relay merken keinen Unterschied, gekoppelte
  Geräte und Einstellungen (`~/.config/swapline-server`) bleiben – auch beim Update von 0.4.x mit
  `swapline-server update`.
- Gleiche Prüfungen wie bisher (Rückfragen, Ordner, Rechte „Alles erlauben“ und „!“, Upload-Grenzen, Bilder nur aus
  freigegebenen Ordnern bzw. öffentlichen Adressen, Updates nur von GitHub mit Prüfsumme); alle Server-Tests laufen gegen
  das neue Programm, dazu Koppeln und Verbinden über den Vermittler.

## [0.4.1] – 2026-12-13

- Neu: **Nachricht bearbeiten** auch für Chats auf dem Server (Swapline für Android ab 0.14.0) – der Chat geht ab der
  bearbeiteten Nachricht als eigener Zweig neu weiter.

## [0.4.0] – 2026-12-13

- Neu: **Offene Chats für alle eigenen Geräte, live** (wie beim Haupt-PC in Swapline): Chats, die ein Gerät auf dem Server
  führt, erscheinen auf den anderen gekoppelten Geräten sofort in der Liste – mit Status (arbeitet/fertig) und Vorschau,
  ohne die App neu zu starten. Man kann beitreten, die Antworten live sehen, Rückfragen beantworten und weiterschreiben;
  das startende Gerät sieht die Nachrichten. Schließen auf dem beigetretenen Gerät tritt nur aus, Neustart und Beenden
  bleiben beim startenden Gerät.

## [0.3.2] – 2026-11-13

- Behoben: `swapline-server pair` stürzte beim Bestätigen ab („readline was closed“), die Kopplung galt dann als abgelehnt.
  Antworten werden jetzt zuverlässig gelesen – im Terminal und mit umgeleiteter Eingabe; endet die Eingabe vor einer
  Antwort, wird die Kopplung sauber abgelehnt.

## [0.3.1] – 2026-11-13

- Neu: **`swapline-server update`** – sucht die neueste Version unter den GitHub-Releases, lädt das Paket (nur von GitHub),
  prüft es mit `SHA256SUMS.txt` und installiert es; Geräte und Einstellungen bleiben. `update --check` zeigt nur, ob es eine
  neue Version gibt, `-y` fragt nicht nach.

## [0.3.0] – 2026-11-11

- Sicherheit: Beim Koppeln fragt das Terminal **„Alles erlauben“** und **„!“-Befehle** einzeln ab (Standard: Nein).
  „!“ ist ein eigenes Recht: `swapline-server devices bang <Name> on|off`. Bereits gekoppelte Geräte behalten ihre Rechte.
- Sicherheit: Vermittler mit **eigenem Eintrag** (`srelay2` aus Swapline Relay 0.3.0, dort „Erlauben“); alte Codes
  (`srelay1`) werden abgelehnt, `status` weist darauf hin. Jedes Gerät hat einen **eigenen Vermittler-Schlüssel** –
  entfernte Geräte kommen nicht mehr durch. Der Kopplungslink enthält keinen Schlüssel mehr.
- Sicherheit: Uploads höchstens 500 MB je Gerät und Tag und 2 GB insgesamt, nach 7 Tagen gelöscht; Entfernen eines Geräts
  beendet auch seine laufenden „!“-Befehle.

## [0.2.1] – 2026-11-10

- Behoben: Bilder aus dem Internet ließen sich nicht laden („nicht erreichbar“) – gleicher Fehler wie in Swapline 0.17.0.

## [0.2.0] – 2026-11-10

- Neu: Bilder in Antworten von Claude für das Handy – Bild-Dateien aus den freigegebenen Ordnern und dem Home-Verzeichnis
  (nur echte Bilder, ≤ 10 MB), Bilder aus dem Internet nur auf Tippen (https, öffentliche Adressen).

## [0.1.0] – 2026-11-10

Erste Version.

- Swapline als Haupt-PC ohne Fenster für einen eigenen Linux-Server: Handy (oder anderer PC) koppelt sich per QR-Code
  bzw. Kopplungslink, direkt oder über den Vermittler. Chats mit Rückfragen, Verlauf in Seiten, „!“-Befehle, Dokumente
  hochladen, Hintergrund-Ausgaben – mit denselben Prüfungen wie Swapline am PC (gemeinsamer Kern `src/chat-core.js`).
- Befehlszeile `swapline-server` (status, pair, devices, folders, relay), Installation als systemd-Benutzerdienst.
- Braucht Node.js 20+ und Claude Code mit `claude auth login` auf dem Server.
