<img src="src/renderer/assets/swapline.svg" alt="Swapline" width="96" height="96">

# Swapline

**Claude Code im Messenger-Stil – mit Kontowechsel per Klick.**

Swapline ist eine Windows-Desktop-App für [Claude Code](https://code.claude.com/docs). Statt im Terminal chattest du wie in einer Nachrichten-App: Sprechblasen, Markdown, einklappbare Werkzeug-Aufrufe, Rückfragen als Buttons. Mehrere Claude-Konten (Pro, Max, Team, Enterprise) liegen nebeneinander und lassen sich mit einem Klick wechseln, ohne erneute Anmeldung.

by **ARFEP IT-Service**, Göttingen – https://arfep.de

<p align="center">
  <img src="docs/screenshots/chat.png" alt="Swapline: Chat mit Projekten, Konten und Werkzeug-Aufrufen" width="860">
</p>

## Funktionen

- **Projekte:** oben über **Projekte** mit Suche, auf Wunsch in Gruppen, wichtige oben angeheftet; mit eigenem Bild, Symbol oder Initialen. Chats per Ziehen oder Rechtsklick zuordnen, optional mit Projektordner.
- **Alle Chats** nach „Wartet auf dich“, „Arbeitet“ und „Fertig“ sortiert, mit Filtern, als Liste oder nach Ordnern.
- **Konten wechseln:** über das Konto unten links oder `Strg+1…9`. Jedes Konto hat einen eigenen Konfigurationsordner (`~/.claude-profiles/<konto>`), angemeldet wird einmalig.
- **Chat mit anderem Konto fortsetzen:** Konto im Chat wechseln, der Verlauf wird nach Rückfrage übernommen (siehe [Daten und Anmeldung](#daten-und-anmeldung)).
- **Lokale Modelle mit Ollama:** unter **Konten** als eigenes Konto „Ollama (lokal)“ hinzufügen. Claude Code arbeitet dann mit einem Modell auf diesem PC, ohne Claude-Konto und ohne Limits. Modelle lassen sich dort über „Modelle“ laden und löschen. Nötig sind ein laufendes [Ollama](https://ollama.com), ein Modell mit Werkzeugen („tools“) und mindestens 64k Kontext (Ollama-Einstellungen oder `OLLAMA_CONTEXT_LENGTH=65536`).
- **Mehrere Chats gleichzeitig**, auch mit verschiedenen Konten und Ordnern; Ungelesen- und „arbeitet“-Anzeige.
- **Verlauf:** alle bisherigen Claude-Code-Sitzungen des Kontos (auch aus dem Terminal), nach Datum gruppiert, durchsuchbar und fortsetzbar.
- **Nutzung:** 5-Stunden- und Wochenlimit des aktiven Kontos immer unten links, ein Klick zeigt alle Konten mit Reset-Zeit; bei normaler Anmeldung frischt sich die Anzeige von selbst auf. Dazu ein geschätzter API-Gegenwert pro Tag – beides aus der Ausgabe von Claude Code.
- **Chat-Einstellungen** in einem Menü oben rechts: Konto, Modell, Aufwand, Berechtigungen (Nachfragen, Änderungen erlauben, Nur planen, Alles erlauben).
- **Rückfragen als Karten:** Erlauben / Immer erlauben / Ablehnen, Fragen von Claude mit Antwortmöglichkeiten, Plan-Modus mit „Plan annehmen / Überarbeiten / Ablehnen“.
- **Eingabe wie im Terminal:** /-Befehle mit Auswahlliste (Befehle und Skills des Kontos), Eingabe-Verlauf mit ↑/↓, Bilder und Dateien per Büroklammer, Strg+V oder Ziehen.
- **„!“-Befehle:** „!git status“ im Eingabefeld führt den Befehl direkt im Ordner des Chats aus (wie in der Claude CLI); Claude sieht die Ausgabe mit der nächsten Nachricht. „/“ zeigt die Befehle und Skills des Kontos.
- **Diktieren:** Mikrofon-Knopf im Eingabefeld (Windows-Spracheingabe, auch mit Windows + H); der Text wird erst mit „Senden“ verschickt.
- **Hintergrund-Aufgaben** (z. B. Befehle mit `run_in_background`, Agenten) als Leiste über dem Eingabefeld, mit Status und Ausgabe; der Chat bleibt als aktiv markiert, solange eine Aufgabe läuft.
- **Suche:** `Strg+K` springt zu Chats, Projekten und Seiten; offene Chats inklusive Nachrichtentext, im Verlauf Volltextsuche durch alle Sitzungen.
- **Erweiterungen:** Plugins aus den Marktplätzen installieren, aktivieren, deaktivieren und entfernen, Skills und Befehle des Kontos ansehen.
- **Geteilte Ansicht:** zwei Chats nebeneinander (Strg+# oder Rechtsklick → „Daneben öffnen“).
- **Eigene Bilder** für Chats und Haupt-PCs (Rechtsklick).
- **Anzeige nach Wunsch:** Werkzeug-Aufrufe alle, kompakt oder ausgeblendet; Recap („während du weg warst“); Antworten und Code kopieren; Chats umbenennen; Hell/Dunkel mit vier Akzentfarben; Weihnachtsdeko im Dezember und leichter Schnee im Winter (abschaltbar); Deutsch, Englisch und Türkisch.
- **Benachrichtigungen:** Windows-Benachrichtigung bei fertiger Antwort oder Rückfrage, auf Wunsch bis zum Klick sichtbar, mit wählbarem Ton.
- **Fernzugriff:** Chats und Konten dieses PCs von einem anderen eigenen PC oder mit der **Swapline-App für Android** nutzen – im Netzwerk oder übers Internet (siehe [Fernzugriff](#fernzugriff)).
- **Updates** aus den GitHub-Releases: Hinweis bei neuer Version, Installation per Klick (wahlweise automatisch oder aus).

<p align="center">
  <img src="docs/screenshots/settings.png" alt="Einstellungen" width="420">
  <img src="docs/screenshots/accounts.png" alt="Kontowechsel" width="420">
</p>

## Voraussetzungen

- Windows 10/11 (x64)
- [Claude Code](https://code.claude.com/docs) installiert (`claude --version`). Fehlt es, zeigt Swapline „Claude Code nicht gefunden“.

## Installation

**Mit Installer (empfohlen):** `Swapline-Setup-<Version>.exe` von den [Releases](https://github.com/ARFEP-IT-Service/Swapline/releases) laden und starten. Swapline wird ohne Admin-Rechte für den aktuellen Benutzer nach `%LOCALAPPDATA%\Programs\swapline` installiert, mit Verknüpfung im Startmenü und auf dem Desktop, und startet danach. Swapline prüft selbst bei GitHub, ob es eine neue Version gibt, und meldet sie mit „Version X verfügbar“; geladen wird erst nach Klick auf **Herunterladen** (Standard „Nur benachrichtigen“). Danach fragt Swapline **Jetzt neu starten** oder **Später** – mit „Später“ wird das Update beim nächsten Beenden installiert, ohne Neustart. Unter **Einstellungen → Updates** lässt sich stattdessen **Automatisch** (im Hintergrund laden, beim Neustart installieren) oder **Aus** wählen. Alternativ den neueren Installer starten – er ersetzt die vorhandene Version im selben Ordner. Deinstalliert wird über **Einstellungen → Apps → Installierte Apps → Swapline**. Einstellungen und Konten bleiben dabei erhalten.

**Ohne Installer:** `Swapline-<Version>-windows.zip` in einen festen Ordner entpacken und `Swapline.exe` starten. Diese Variante aktualisiert sich nicht selbst.

> **Hinweis:** Installer und exe sind nicht digital signiert. Windows SmartScreen zeigt deshalb beim ersten Start „Der Computer wurde durch Windows geschützt“. Über **Weitere Informationen → Trotzdem ausführen** startet die App.

Das bestehende Claude-Code-Konto erscheint als „Standard“. Weitere Konten: Konto unten links → **Konto hinzufügen** → Name eingeben → Claude Code öffnet deinen Standard-Browser mit der Anmeldeseite von Anthropic → dort anmelden. Ist im Browser schon ein anderes Claude-Konto angemeldet, ein privates Fenster verwenden. Verlangt Claude Code einen Code, öffnet Swapline auf Wunsch ein Konsolenfenster mit `claude auth login`, in das du den Code selbst eingibst.

## Fernzugriff

Ein PC mit Swapline kann **Haupt-PC** sein: Andere eigene Geräte mit Swapline verbinden sich und nutzen dessen Chats und Claude-Konten – Claude läuft dabei auf dem Haupt-PC, die Anmeldedaten bleiben dort. So geht's:

1. **Haupt-PC:** Menü oben rechts (☰) → **Fernzugriff** → **Fernzugriff erlauben** (Port 47820, änderbar). Windows fragt beim ersten Mal, ob Swapline Verbindungen annehmen darf – für private Netzwerke erlauben.
2. **Gerät koppeln …** zeigt einen Einmal-Code (5 Minuten gültig) und dazu einen QR-Code für die Swapline-App auf dem Handy.
3. **Anderes Gerät:** Menü oben rechts → **Fernzugriff** → **Mit einem Haupt-PC verbinden** → Adresse, Port und Code eingeben – oder den **Kopplungslink** einfügen (am Haupt-PC „Kopplungslink kopieren“; enthält Adressen und Vermittler, geht auch von unterwegs). Am Haupt-PC das Koppeln bestätigen.
4. Gekoppelte Haupt-PCs bleiben im Hintergrund verbunden und stehen unter **Projekte** bei den eigenen Projekten. Ihre Chats laufen neben den eigenen: **Alle Chats** zeigt alle Chats zusammen (Haupt-PC-Chats mit 🖥 markiert), ein Klick auf den Haupt-PC zeigt nur dessen Chats und Verlauf, **Neuer Chat** startet dort einen Chat mit dessen Konten und Ordnern. Am Haupt-PC **offene Chats** erscheinen automatisch; wer einen davon öffnet, tritt dem laufenden Chat bei – beide PCs sehen dieselben Antworten und können abwechselnd schreiben.

**Freigabe je Gerät:** In der Geräteliste unter **Freigabe …** festlegen, was ein Gerät sieht – alle oder nur ausgewählte **Konten**, alle oder nur ausgewählte **Projekte** (alle Chats in deren Ordnern, neue Chats nur dort) und einzelne **Chats**. Einzelne Chats lassen sich auch per Rechtsklick auf den Chat → **Für Gerät freigeben …** teilen. Der Haupt-PC prüft die Freigabe bei jeder Anfrage; wird sie verkleinert, enden laufende Chats des Geräts, die nicht mehr freigegeben sind. Zugriff entziehen: Freigabe ändern, Gerät **Entfernen** (sofort getrennt) oder **Fernzugriff erlauben** ausschalten.

**Übers Internet:** am einfachsten mit [Tailscale](https://tailscale.com) (beide PCs im selben Tailnet, Adresse 100.x.x.x) – der Haupt-PC bleibt fürs Internet unsichtbar. Alternativ am Router den Port per Weiterleitung auf den Haupt-PC lenken (z. B. FritzBox: *Internet → Freigaben → Portfreigaben*, TCP 47820) und die öffentliche Adresse bzw. einen DynDNS-Namen verwenden; der Port ist dann aus dem ganzen Internet erreichbar und nur durch Verschlüsselung und Kopplung geschützt. Swapline zeigt die öffentliche Adresse unter „Erreichbar unter“ an (vom Router per UPnP abgefragt) und gibt sie im QR-Code mit; Geräte probieren die Adressen der Reihe nach.

**Ohne Portfreigabe – Swapline Relay:** Mit der App *Swapline Relay* auf einem eigenen Server (Windows; Linux ohne Oberfläche) ist der Haupt-PC von unterwegs ohne Portfreigabe und ohne VPN erreichbar; die Verbindung bleibt Ende-zu-Ende verschlüsselt. Einrichtung siehe [relay/README.md](relay/README.md): auf dem Server installieren, „Als Dienst einrichten“, unter „Haupt-PCs“ einen Einrichtungscode für diesen PC erzeugen, in Swapline unter Fernzugriff → **Über Vermittler erreichbar** einfügen und in der Relay-App **Erlauben** klicken. Der Vermittler ist nur für eigene PCs; jedes Gerät hat dort einen eigenen Schlüssel. „Fernzugriff erlauben“ muss dafür an sein – am Router wird dabei nichts geöffnet. Handys und andere PCs nutzen den Vermittler automatisch, wenn der Haupt-PC direkt nicht erreichbar ist.

**Ohne PC – Swapline Server:** Auf einem eigenen Linux-Server (z. B. VPS) übernimmt *Swapline Server* die Rolle des Haupt-PCs ohne Fenster: Claude Code läuft dort, das Handy koppelt sich per QR-Code direkt oder über den Vermittler. Installation und Befehle siehe [server/README.md](server/README.md). Alternativ reicht ein PC mit Swapline seine SSH-Server an das Handy weiter (Geräteliste → „SSH-Server“).

**Dateien von Geräten:** Ein Gerät (z. B. die Android-App) kann Dokumente schicken. Sie landen auf dem Haupt-PC in einem eigenen Ordner je Datei unter `%TEMP%\swapline-uploads` (höchstens 25 MB, nach 7 Tagen gelöscht); Claude bekommt den Pfad.

**Handy (Android):** Die App *Swapline für Android* (Ordner [android/](android/), APK in den Releases unter `android-v…`) koppelt sich per QR-Code wie ein weiteres Gerät – Claude läuft auch dann nur auf dem Haupt-PC.

**Projekte:** In der Ansicht eines Haupt-PCs stehen dessen Projekte und Ordner als Filter über der Chat-Liste; **+** startet einen Chat im gewählten Projekt. Darf ein Gerät laut Geräteliste **Projekte anlegen**, legt es dort Projekte und Ordner an oder benennt sie um (Rechtsklick auf ein Projekt); löschen kann nur der Haupt-PC.

**Sicherheit:** Verbindung per TLS 1.2 mit eigenem 256-Bit-Schlüssel je Gerät (TLS-PSK mit ECDHE, beide Seiten prüfen sich gegenseitig). Der Schlüssel entsteht beim Koppeln und wird auf beiden PCs nur verschlüsselt (Windows-Datenschutz-API) gespeichert. Wiederholte Fehlversuche einer Adresse werden für 10 Minuten gesperrt. Ein Gerät kann Chats führen und Rückfragen beantworten. Weitere Rechte – **„Alles erlauben“**, **„!“-Befehle**, **SSH-Server** und **Projekte anlegen** – sind für neue Geräte aus und werden beim Koppeln einzeln angehakt (rot markiert: „Alles erlauben“ und „!“); ändern lässt sich das jederzeit in der Geräteliste. Konten, Plugins und Einstellungen des Haupt-PCs ändern kann ein Gerät nicht. Dateien vom Gerät: höchstens 25 MB je Datei, 500 MB je Gerät und Tag, 2 GB insgesamt. Geräte lassen sich jederzeit entfernen. **Nur eigene Geräte koppeln** – das Teilen eines Claude-Kontos mit anderen Personen erlauben Anthropics Bedingungen nicht.

## Server per SSH (z. B. VPS)

Claude Code kann auch auf einem eigenen Server laufen (z. B. VPS mit Ubuntu); Swapline zeigt dessen Chats und Verlauf wie die eines Haupt-PCs.

1. Auf dem Server Claude Code installieren und einen SSH-Zugang **per Schlüssel** einrichten (der öffentliche Schlüssel dieses PCs steht in `~/.ssh/authorized_keys` des Servers). Swapline nutzt den SSH-Client von Windows und fragt nie nach Passwörtern.
2. Menü oben rechts → **Fernzugriff** → **Server per SSH** → Name, Benutzer, Adresse, Port und die Ordner auf dem Server eintragen, in denen Chats laufen dürfen.
3. **Claude anmelden** öffnet ein Terminal mit `claude auth login` auf dem Server – dort selbst anmelden. Die Zugangsdaten bleiben auf dem Server.
4. Der Server steht dann unter **Projekte**; ein Klick zeigt seine Chats, **Neuer Chat** startet dort einen neuen.

Den Server-Schlüssel übernimmt Swapline beim ersten Verbinden (`StrictHostKeyChecking=accept-new`); ändert er sich später, bricht die Verbindung ab. Alles, was in den Befehl auf dem Server gelangt, ist geprüft oder in Anführungszeichen gesetzt.

## Daten und Anmeldung

- **Anmeldung:** ausschließlich über `claude auth login`, also Anthropics eigenen Ablauf im System-Browser. Swapline zeigt keine Anmeldeseite an, liest dabei keine Ausgabe und sieht weder Passwort noch Code noch Token.
- **Zugangsdaten:** Swapline liest, speichert oder überträgt keine Zugangsdaten oder Tokens. Claude Code legt sie selbst in seinem Konfigurationsordner ab; Swapline legt pro Konto nur fest, welcher Ordner das ist (Umgebungsvariable `CLAUDE_CONFIG_DIR`).
- **Anfragen an Claude:** laufen immer über das unveränderte, installierte Claude-Code-Programm (`claude -p --input-format stream-json …`). Swapline selbst sendet keine Telemetrie und lädt keine Remote-Bilder; https-Links öffnet es im Standard-Browser.
- **Ollama:** Chats dieses Kontos gehen nur an `127.0.0.1:11434`. Claude-Tokens und -Schlüssel werden dafür aus der Umgebung entfernt, Cloud-Modelle von Ollama nicht angeboten. Chats lassen sich nicht zwischen Claude und Ollama übertragen.
- **Eigene Netzverbindungen:** nur der Fernzugriff (wenn eingeschaltet, siehe oben), eingetragene Server per SSH (über den SSH-Client von Windows) und die Update-Prüfung.
- **Update-Prüfung:** Die installierte App fragt beim Start und alle 6 Stunden bei GitHub (`github.com/ARFEP-IT-Service/Swapline`, Release-Daten `latest.yml`) nach einer neuen Version. Geladen wird die neue Version ebenfalls von dort – im Standard „Nur benachrichtigen“ erst nach deinem Klick. Dabei werden keine Konto- oder Nutzungsdaten übertragen. Abschaltbar unter **Einstellungen → Updates** (Aus); die ZIP-Variante und der Start aus dem Quellcode prüfen nie.
- **Claude-Code-Update:** Im selben Takt fragt Swapline bei Anthropic (`downloads.claude.ai`) nur die neueste Versionsnummer von Claude Code ab und meldet neue Versionen. Installiert wird erst nach Klick, durch Claude Code selbst (`claude install latest`, damit gilt dort der Kanal „latest“; bei Paketmanagern `claude update`). Ebenfalls abschaltbar über **Updates: Aus**.
- **„Alles erlauben“:** Die Warnung erscheint bewusst nur beim ersten Einschalten; die Zustimmung wird gespeichert und lässt sich in den Einstellungen zurücksetzen.
- **Verlauf:** Swapline liest die Sitzungsdateien von Claude Code (`<Konfigurationsordner>/projects/…/*.jsonl`), um alte Chats anzuzeigen und fortzusetzen.
- **Chat in ein anderes Konto übertragen:** kopiert die Sitzungsdatei (gesamter Verlauf inkl. Dateiinhalten und Befehlsausgaben) in den Ordner des anderen Kontos – keine Zugangsdaten. Vorher fragt Swapline nach. Nicht zwischen Firmen- und Privatkonten übertragen.
- **Lokal gespeichert** (`%APPDATA%\Swapline`): Konten-, Projekt- und App-Einstellungen, Chat-Liste mit Titeln, Nutzungswerte, Fehlerprotokoll `swapline.log`.

## Entwicklung

Ab 0.26.0 ist Swapline ein natives Programm (**Tauri**, Hauptprozess in Rust: [`rust/swapline-desktop`](rust/swapline-desktop)); die
Oberfläche (`src/renderer`) ist dieselbe. Voraussetzungen: Node.js 22, Rust (rustup, MSVC-Werkzeuge) und für das fest eingebaute
OpenSSL ein vollständiges Perl (z. B. Strawberry Perl – das Perl von Git reicht nicht).

```bash
git clone https://github.com/ARFEP-IT-Service/Swapline.git
cd Swapline
npm install
node tools/desktop-dist.js                                   # Oberfläche nach rust/swapline-desktop/dist
cargo run --manifest-path rust/swapline-desktop/Cargo.toml   # App aus dem Quellcode starten (Debug)
npm test                                                     # Tests (ohne Netz, ohne Claude-Aufrufe)
SWAPLINE_DESKTOP=tauri node tests/run.js ui                  # Oberflächentests gegen den Debug-Build von Swapline Desktop
cd rust/swapline-desktop && npx @tauri-apps/cli@2 build      # Installer (NSIS, pro Benutzer)
node tools/desktop-release.js                                # → dist/Swapline-Setup-<Version>.exe, latest.yml, ZIP-Ordner
```

Der Build sammelt die Lizenztexte der Rust-Pakete samt OpenSSL (`tools/desktop-licenses.js`) und legt sie mit LICENSE und
[Hinweisen](rust/swapline-desktop/THIRD_PARTY_NOTICES.md) ins Installationsprogramm. Die bisherige Electron-Version
(`src/main.js`, `npm start`, `npm run dist`) bleibt vorerst als Referenz im Repository.

Testprofil, damit die echten Einstellungen unberührt bleiben (wirkt nur im Debug-Build, nicht in der gebauten App):

```bash
SWAPLINE_PROFILE=test cargo run --manifest-path rust/swapline-desktop/Cargo.toml
```

| Datei | Inhalt |
|---|---|
| `src/main.js` | Hauptprozess: Konten, Start von Claude Code pro Chat, Verlauf, Nutzung, Prüfung aller Eingaben der Oberfläche |
| `src/preload.js` | Brücke zwischen Oberfläche und Hauptprozess |
| `src/renderer/` | Oberfläche (HTML/CSS/JS ohne Framework), Markdown über marked + DOMPurify |
| `src/renderer/i18n.js` | Übersetzungen (Deutsch ist Quelltext, Englisch als Wörterbuch) |
| `src/renderer/i18n-tr.js` | Türkische Texte (auch für Dialoge und Meldungen des Hauptprozesses) |
| `tests/` | Testlauf (`tests/run.js`) und Testdateien (`tests/ui/*.test.js`) |
| `tools/` | Lizenzsammlung, Bundle-Prüfung, Release-Hilfen |
| `.github/workflows/` | CI (Tests + Build) und Release als Ersatzweg |
| `src/renderer/assets/swapline.ico`, `.svg` | App-Icon (exe, Fenster, Taskleiste, Benachrichtigungen, README) |

Wie man mitmacht: [CONTRIBUTING.md](CONTRIBUTING.md).

## Versionen

Swapline folgt [Semantic Versioning](https://semver.org/lang/de/) (MAJOR.MINOR.PATCH). Die Nummer steht nur in `package.json`; Änderungen je Version in [CHANGELOG.md](CHANGELOG.md). Veröffentlicht wird mit `node tools/release.js` auf dem eigenen PC (rund 3 Minuten; `--dry-run` testet und baut nur): Das Skript testet, baut, lädt Commit und Tag `vX.Y.Z` hoch und legt den Release an. Schlägt ein Schritt vorher fehl, wird nichts hochgeladen. Versionen ohne Zusatz (z. B. 0.1.2) werden „Latest“ – installierte Apps bekommen das Update –, Versionen mit Zusatz (z. B. 0.2.0-beta.1) ein Pre-release, das installierte Apps nicht anbieten. Ersatzweg über GitHub Actions: Tag hochladen, dann `gh workflow run release.yml --ref vX.Y.Z`.

## Lizenz

[MIT](LICENSE) – Copyright (c) 2026 Halil Ayberk Bulut (ARFEP IT-Service) and Swapline contributors.

Drittkomponenten siehe [rust/swapline-desktop/THIRD_PARTY_NOTICES.md](rust/swapline-desktop/THIRD_PARTY_NOTICES.md) (ab 0.26.0; bis 0.25: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)); die Volltexte liegen im Release im Ordner `licenses/`. Das ARFEP-Logo in `src/renderer/assets/arfep/` steht **nicht** unter MIT (siehe [NOTICE](src/renderer/assets/arfep/NOTICE.md)).

Inoffizielles Projekt, nicht mit Anthropic verbunden. „Claude“ und „Claude Code“ sind Marken von Anthropic, PBC.

Impressum / Legal notice: arfep.de/impressum
