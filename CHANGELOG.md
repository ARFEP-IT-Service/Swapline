# Changelog

Alle nennenswerten Änderungen an Swapline. Versionen folgen [Semantic Versioning](https://semver.org/lang/de/):
**MAJOR.MINOR.PATCH** – Patch = nur Fehlerbehebungen, Minor = neue Funktionen (rückwärtskompatibel),
Major = nicht rückwärtskompatible Änderungen. Die Versionsnummer steht nur in `package.json` und gilt für
exe, Installer, ZIP, „Apps & Features“ und die Anzeige in der App.

Vor jedem Push wird entschieden, ob eine neue Versionsnummer vergeben wird.

## [0.37.0] – 2027-01-02

- Neu: **Ollama-Modelle in Swapline laden und löschen** – unter „Konten“ beim Ollama-Konto auf „Modelle“. Mit Fortschritt, Abbrechen und
  späterem Fortsetzen; Modelle ohne Werkzeuge („tools“) sind gekennzeichnet. Nur an diesem PC, nicht über den Fernzugriff.

## [0.36.0] – 2027-01-02

- Neu: **Lokale Modelle mit Ollama** – unter „Konten“ als eigenes Konto „Ollama (lokal)“ hinzufügen. Claude Code arbeitet dann mit
  einem Modell auf diesem PC, ohne Claude-Konto und ohne Limits. Das Modell lässt sich pro Chat wählen.
- Swapline zeigt, ob Ollama läuft, wie viele passende Modelle es gibt und ob der Kontext zu klein eingestellt ist. Cloud-Modelle von
  Ollama werden nicht angeboten.
- Chats lassen sich nicht zwischen Claude und Ollama übertragen; beim Kontowechsel bleibt der offene Chat, wo er ist.

## [0.35.2] – 2027-01-02

- Geändert: Die Weihnachtsdeko erscheint nur noch vom 1. bis 26. Dezember. Von Dezember bis Februar fällt leichter Schnee, mit viel
  weniger Flocken und einer dünnen Schneedecke (abschaltbar unter „Aussehen“).

## [0.35.1] – 2026-12-31

- Behoben: Chats eines anderen PCs blieben beim Öffnen über den Fernzugriff leer, wenn sie dort gerade erst begonnen hatten.
- Lässt sich der Verlauf über den Fernzugriff nicht laden oder ist er dort gelöscht, steht der Grund jetzt im Chat.

## [0.35.0] – 2026-12-31

- Neu: **Chats sichern** (Einstellungen → „Chats sichern“, Standard aus): kopiert die Verläufe aller Konten kurz nach dem Start und
  alle 30 Minuten in einen Ordner deiner Wahl. In der Sicherung wird nichts gelöscht. Sie enthält keine Anmeldedaten und ist nicht
  verschlüsselt.
- Neu: Fehlt ein Verlauf, holt Swapline ihn beim Öffnen des Chats aus der Sicherung zurück. „Zurückholen“ zeigt alle fehlenden Chats.
- Behoben: Hat Claude Code einen lange nicht benutzten Verlauf gelöscht (Standard: nach 30 Tagen), stand im Chat nur „Fehler während
  der Ausführung“, und er ließ sich nicht fortsetzen. Jetzt steht dort, was passiert ist, und die nächste Nachricht beginnt neu.

## [0.34.0] – 2026-12-25

- Neu: **Neben den Punkten steht, was Claude gerade macht und wie lange schon**, zum Beispiel „Denkt nach · 1:23“ oder
  „Befehl: Alle Tests ausführen · 0:12“. Langes Nachdenken sah bisher aus, als wäre der Chat stehen geblieben.
- „Jetzt antworten“ heißt jetzt „Abbrechen und jetzt antworten“: Was Claude für den laufenden Schritt überlegt hat, geht dabei verloren.

## [0.33.2] – 2026-12-25

- Behoben: **Links im Chat öffnen sich wieder** im Standard-Browser, per Klick und per Strg-Klick. Seit der Rust-Version passierte
  dabei nichts. Geöffnet werden weiterhin nur https-Adressen.

## [0.33.1] – 2026-12-25

- Behoben: **Lange Chats öffnen sofort.** Der Chat erscheint gleich, geladen werden zuerst die letzten Nachrichten; ältere kommen
  beim Hochscrollen dazu. Vorher las Swapline erst den ganzen Verlauf (bei 140 MB rund 4 Sekunden).
- Artefakte aus dem älteren Teil sind trotzdem gleich da, und der Export enthält weiterhin den ganzen Chat.

## [0.33.0] – 2026-12-25

- Neu: **Rückfragen erscheinen in Swapline** statt als Windows-Fenster: Chat in ein anderes Konto übertragen, schließen während
  Claude arbeitet, löschen, entfernen, abmelden, neu starten. Esc oder ein Klick daneben bricht ab.
- „Alles erlauben“ und Plugins fragen zur Sicherheit weiterhin mit einem Windows-Fenster.

## [0.32.1] – 2026-12-24

- Behoben: Ruckeln in langen Chats beim Senden, bei neuen Antworten und Werkzeug-Ergebnissen, beim Vergrößern des Fensters, beim
  Ziehen am Rand eines Artefakts und beim Klick auf den Schneemann. Der Browser berechnete dabei jedes Mal den ganzen Chat neu.
- Behoben: Schneeflocken laufen nicht mehr über den Text, sondern fallen an den Seiten.
- Schnee und Schneewehen bleiben beim Ändern der Fenstergröße erhalten.

## [0.32.0] – 2026-12-24

- Neu: **Artefakte** – Seiten (HTML), Grafiken (SVG), Diagramme (Mermaid) und Dokumente (Markdown), die Claude schreibt, öffnen
  sich neben dem Chat: Vorschau oder Code, alle Versionen, Kopieren, Speichern, Vollbild, im Browser öffnen. Der Knopf mit dem
  Würfel oben im Chat zeigt alle Artefakte des Chats; Codeblöcke haben einen Knopf „Vorschau“.
- Artefakte laufen abgeschottet: kein Zugriff auf Swapline oder Dateien, Internet nur nach „Erlauben“. Tritt ein Fehler auf,
  übernimmt „Claude beheben lassen“ ihn ins Eingabefeld.
- Claude legt Ergebnisse zum Ansehen von selbst im Ordner „artifacts“ an (abschaltbar: Einstellungen → Neue Chats → Artefakte).
- Neu: **„Rückgängig“ nach „Chat schließen“** – der Chat kommt mit Inhalt an dieselbe Stelle zurück.
- Behoben: Liegt derselbe Chat in zwei Konten, öffnet der Verlauf jetzt den aus dem angezeigten Konto.
- Behoben: Beim Übertragen in ein anderes Konto konnte eine ältere Kopie einen neueren Chat überschreiben. Jetzt bleibt der neuere
  Stand; haben beide eigene Nachrichten, wird nichts übertragen. Im alten Konto bleibt nur eine Sicherung (`.jsonl.moved`), die
  nicht mehr im Verlauf erscheint.
- Weihnachtsdeko überarbeitet: Lichterkette in Bögen zwischen den Leisten; Schnee mit Böen, der auch von den Seiten kommt und
  unten zu Schneewehen wird; die Schneehauben der Leisten legen sich über die Ecken. Der Weihnachtsmann fliegt hinter der
  mittleren Spalte durch die Wolken, links steht eine verschneite Hütte (Klick schaltet das Licht).
- Intern: Veröffentlichen direkt vom eigenen PC (`tools/release.js`).

## [0.31.0] – 2026-12-24

- Neu: **Menü „⋯“** an jedem Chat, in der Liste und oben im Chat: umbenennen, verschieben, daneben öffnen, schließen.
- Neu: **Chat in ein anderes Projekt verschieben** mit Auswahl nach Gruppen und Suche (bisher nur per Rechtsklick oder Ziehen).
- Neu: **Eigene Fragen am rechten Rand** – Linie mit einem Punkt je Frage und den ersten Wörtern; Klick springt dorthin.
- Neu: **„Jetzt antworten“** – wer schreibt, während Claude arbeitet, sieht, dass die Nachricht erst nach dem laufenden Schritt
  gelesen wird, und kann diesen Schritt abbrechen, damit Claude sofort antwortet.
- Neu: **Zurück und Vorwärts** mit den Seitentasten der Maus oder Alt + ←/→.
- Neu: **Größe der Oberfläche** passt sich großen Fenstern an; fester Wert in den Einstellungen oder mit Strg + Plus/Minus/0.
- Behoben: **Umbenennen** – eigener Dialog, der auch bei laufender Antwort offen bleibt und den Chat aus der Liste nicht mehr
  öffnet. Das Menü ragt bei vielen Projekten nicht mehr aus dem Fenster. Der neue Name bleibt auch bei Chats eines
  Haupt-PCs und im Verlauf erhalten.

## [0.30.0] – 2026-12-24

- **Eingabefeld ganz unten:** Im Chat sitzt das Eingabefeld jetzt am unteren Rand. Konto und Verbrauch stehen links daneben,
  andere laufende oder wartende Chats rechts. In schmalen Fenstern und bei zwei Chats nebeneinander: eine niedrige Zeile darunter.
- „Neuer Chat“ steht fest oben rechts neben der Suche; ohne laufende Chats gibt es unten keine leere Leiste mehr.
- Neu: **Bilder vergrößern** – angehängte, gesendete und von Claude gezeigte Bilder per Klick groß öffnen, mit Mausrad oder
  Knöpfen zoomen, ziehen zum Verschieben, Doppelklick zum Heranholen.

## [0.29.0] – 2026-12-24

- Neu: **komplett neue Oberfläche** mit schwebenden Leisten. Oben: „Alle Chats“, Projekte (mit Suche und Gruppen), angeheftete
  Projekte, Suche und Menü. Unten: Konto mit Verbrauch und die Chats, die gerade warten oder arbeiten.
- Neu: **Alle Chats** nach „Wartet auf dich“, „Arbeitet“ und „Fertig“ sortiert, mit Filtern, als Liste oder nach Ordnern.
- Neu: eigene **Projektseite**, **Symbole für Projekte** (statt Bild oder Initialen) und Projekte oben anheften.
- Neu: **Suche mit Strg+K** über Chats, Projekte und Seiten.
- Neu: **Verbrauch aller Konten** (5 Stunden, Woche) mit einem Klick unten links; gelb ab 80 %, rot ab 95 %. Er frischt sich
  alle 5 Minuten selbst auf, ohne Nachricht an Claude – nur bei Konten mit normaler Anmeldung, nicht mit Token.
- Neu: Akzentfarbe wählbar (Blau, Grün, Violett, Grau); Konten, Fernzugriff, Erweiterungen und Einstellungen als ganze Seiten.
- Neu: **Weihnachtsdeko** vom 1. Dezember bis 6. Januar, in den Einstellungen ganz oder einzeln abschaltbar.
- Geändert: Projekt-„Ordner“ heißen jetzt „Gruppen“. Beim neuen Chat lässt sich das Projekt gleich mitwählen.

## [0.28.1] – 2026-12-24

- Behoben: Nach einem Update von Claude Code konnte „Standard“ bis zum nächsten Neustart das alte Modell zeigen (z. B.
  Opus 5.5 statt 5.6). Die Einstellungen fragen Standard und Modellliste jetzt beim Öffnen frisch ab.

## [0.28.0] – 2026-12-24

- Neu: **Opus 5.6 und Sonnet 5.6** in der Modellliste – auch wenn das installierte Claude Code (Kanal „stable“) sie noch
  nicht selbst meldet. Gekoppelte Handys und PCs bekommen dieselbe Liste.
- Neu: **Swapline meldet neue Versionen von Claude Code** (beim Start und alle 6 Stunden). „Aktualisieren“ installiert sie
  über Claude Code selbst und stellt es auf den Kanal „latest“; prüfen geht auch in den Einstellungen. Abgefragt wird nur
  die Versionsnummer bei Anthropic (downloads.claude.ai); „Updates: Aus“ schaltet auch diese Prüfung ab.

## [0.27.3] – 2026-12-24

- Behoben: **Nach dem Umstieg von 0.25 (Electron) fehlten Chats, oder es erschien ein alter Stand**, wenn im neuen Speicher
  schon Daten lagen. Die Chatlisten werden jetzt zusammengeführt (der neuere Stand je Chat gewinnt) – auch nachträglich,
  wenn 0.25 zuletzt benutzt wurde, und nach einer zwischenzeitlichen Rückkehr zu 0.25.
- Behoben: **„Terminal öffnen“, „In Konsole anmelden“ und „Token erzeugen“** zeigten seit 0.26 „Windows kann `\\\\` nicht
  finden“ statt des Fensters. Dieselbe Meldung kam beim Update aus 0.26.3 bis 0.27.1 – dort die neue Version einmal von
  Hand installieren (`Swapline-Setup-0.27.3.exe`).

## [0.27.2] – 2026-12-23

- Behoben: **Das eingebaute Update ab 0.26 lief nicht** – nach „Jetzt neu starten“ schloss sich Swapline, das
  Installationsprogramm startete aber nicht (es wurde über `cmd.exe` mit fehlerhaften Anführungszeichen aufgerufen), und
  es blieb bei der alten Version. Jetzt startet Swapline das Installationsprogramm direkt; danach startet es sich selbst neu.
  **Wer 0.26.3, 0.27.0 oder 0.27.1 hat, installiert 0.27.2 einmal von Hand** (`Swapline-Setup-0.27.2.exe` aus dem Release –
  Konten, Chats und Geräte bleiben); danach klappen Updates wieder per Klick. Das Update von 0.25 (Electron) war nicht betroffen.

## [0.27.1] – 2026-12-23

- Neue Claude-Modelle: Fable 5.1, Opus 5.5, Sonnet 5.5 und Haiku 5.5. Die Modellauswahl kommt wie bisher von Claude Code
  selbst (nach `claude update` stehen neue Modelle dort); meldet Claude Code keine Liste, bietet Swapline jetzt diese
  aktuellen Modelle an (bisher nur „Opus/Sonnet/Haiku“).

## [0.27.0] – 2026-12-21

- Neu: **Dateien aus Antworten direkt im Chat** – verweist Claude auf eine Datei (als Link, als `Pfad` oder ausgeschriebener
  Pfad), zeigt Swapline sie gleich unter der Antwort: Bilder, Videos und Ton mit Player, Markdown dargestellt, PDF mit
  „Öffnen“; Texte (.txt, .json, .csv …), wenn Claude sie verlinkt. Auch für Chats auf einem Haupt-PC, Swapline Server und
  SSH-Servern. Nur Dateien aus freigegebenen Ordnern, deren Inhalt zur Endung passt, höchstens 25 MB (Texte 2 MB).
- Behoben: Pfade mit Apostroph auf SSH-Servern wurden falsch an die Shell übergeben (Befehl brach ab).

## [0.26.3] – 2026-12-17

- **Neu gebaut: Swapline läuft jetzt als natives Programm (Tauri, Hauptprozess in Rust) statt mit Electron.** Die
  Oberfläche ist dieselbe, alles funktioniert wie bisher – aber das Installationsprogramm ist nur noch rund 4 MB groß
  (bisher rund 100 MB), Swapline startet schneller und braucht deutlich weniger Arbeitsspeicher. Die Oberfläche läuft in
  der WebView2-Laufzeit von Windows.
- Übernahme beim Update: Konten, Einstellungen, Projekte, offene Chats, gekoppelte Geräte und Haupt-PCs bleiben erhalten
  (gleiche Datei `%APPDATA%\Swapline\swapline.json`, gleiches Verschlüsselungsformat). Die bisherige Installation unter
  `%LOCALAPPDATA%\Programs\swapline` wird dabei ersetzt; Swapline liegt weiterhin unter `%LOCALAPPDATA%\Programs\Swapline`.
- Sicherheit wie bisher: nur die eigene Oberfläche im Fenster, keine Gerätezugriffe (Kamera, Mikrofon, Zwischenablage
  lesen), Links nur über https im Browser; alle Eingaben werden im Hauptprozess geprüft. Fernzugriff, Vermittler,
  SSH-Server, Anmeldung über `claude auth login` und Token-Variable unverändert.
- Dieselben Oberflächen-, Sicherheits- und Fernzugriffstests wie bisher laufen gegen die neue Version.

## [0.25.1] – 2026-12-13

- Behoben: **Chats, die ein Gerät auf dem Haupt-PC führt, erschienen auf den anderen Geräten erst nach einem Neustart.**
  Der Haupt-PC bietet sie jetzt allen anderen verbundenen Geräten sofort als offene Chats an (mit Status und Vorschau):
  beitreten, Antworten live sehen, Rückfragen beantworten, weiterschreiben – das Gerät, dem der Chat gehört, sieht die
  Nachrichten auch. Schließen auf einem anderen Gerät tritt nur aus.
- Technik: ungültige Steuerzeichen in einer Prüfung der Einstellungen durch Escape-Folgen ersetzt.

## [0.25.0] – 2026-12-11

- Neu: **Eigene Nachricht bearbeiten und ab dort neu weitermachen** – „✎ Bearbeiten“ unter einer eigenen Nachricht holt
  den Text ins Eingabefeld; beim Senden geht der Chat ab dieser Stelle neu weiter (spätere Nachrichten fallen weg). Claude
  Code legt dafür einen eigenen Zweig an (`--resume-session-at … --fork-session`), der alte Verlauf bleibt erhalten.
  Dateiänderungen, die Claude schon gemacht hat, bleiben. Für Chats auf diesem PC.
- Neu: **Antworten vorlesen** (🔊 oben im Chat) – live, Satz für Satz, sobald er fertig ist; Code-Blöcke werden nicht
  vorgelesen. Windows-Stimmen, offline; Stimme und Tempo in den Einstellungen.
- Neu: **Gesprächsmodus** (🎙 oben im Chat) – Antwort wird vorgelesen, danach startet die Windows-Spracheingabe; nach
  einer Sprechpause von 2,5 s wird automatisch gesendet.

## [0.24.0] – 2026-12-10

- Neu: **Chats vom Handy (oder einem anderen Gerät) erscheinen am Haupt-PC** – live, mit 📱 und dem Gerätenamen in der
  Liste. Am PC lässt sich mitlesen, weiterschreiben und Rückfragen beantworten; das Gerät sieht die Nachrichten vom PC.
  Schließen blendet den Chat am PC nur aus, Einstellungen und Beenden bleiben beim Gerät. Keine Benachrichtigungen am PC
  für solche Chats (nur „ungelesen“).

## [0.23.1] – 2026-11-29

- Behoben: **„Token erzeugen …“** tat nichts – das Fenster mit `claude setup-token` startete unter Windows gar nicht.
  Dasselbe betraf **„Im Konsolenfenster anmelden“** und **„Claude-Terminal öffnen“**. Die Fenster öffnen sich jetzt
  zuverlässig und bleiben offen.
- Neu: **„Mit Token anmelden (ein Jahr gültig)“** direkt im Anmelde-Dialog (beim Klick auf „Anmelden“) – Token erzeugen,
  einfügen, übernehmen; danach prüft Swapline gleich, ob Claude Code angemeldet ist.

## [0.23.0] – 2026-11-29

- Neu: **Token direkt in Swapline einstellen** (Konten → Bearbeiten → „Anmeldung mit Token“): „Token erzeugen …“ öffnet
  `claude setup-token` in einem eigenen Fenster, den Token dort kopieren, hier einfügen und „Übernehmen“. Swapline schreibt
  ihn nur in die Windows-Umgebungsvariable des Kontos und speichert ihn nicht (nicht in den Einstellungen, nicht im
  Protokoll); das Feld wird sofort geleert. Nur an diesem PC – gekoppelte Geräte können ihn weder setzen noch sehen.
- Neu: **Token für mehrere Konten** – jedes Konto hat seine eigene Variable (Standardkonto `CLAUDE_CODE_OAUTH_TOKEN`,
  weitere `SWAPLINE_CLAUDE_TOKEN_<ID>`); beim Start eines Chats bekommt Claude Code nur den Token dieses Kontos.
  „Entfernen“ löscht die Variable wieder.

## [0.22.0] – 2026-11-29

- Neu: **Anmeldung per Umgebungsvariable** `CLAUDE_CODE_OAUTH_TOKEN` (selbst gesetzt, z. B. nach `claude setup-token`) –
  je Konto einstellbar unter Konten → Bearbeiten (Standard: nur das Standardkonto nutzt sie, weitere Konten behalten ihre
  eigene Anmeldung). Die Kontenliste zeigt „angemeldet über Umgebungsvariable“. Swapline liest den Token nicht und
  speichert nichts – Claude Code liest die Variable selbst; Swapline gibt sie je Konto nur weiter oder nicht.

## [0.21.0] – 2026-11-16

- Neu: **Kleine Aufgaben an günstigere Modelle abgeben** (Einstellungen, Standard aus) – Claude gibt leichte Aufgaben
  (Tests laufen lassen, suchen, Logs zusammenfassen) an **Haiku** und mittlere (kleine Änderungen, einfache Tests) an
  **Sonnet** ab. Spart Nutzung des großen Modells; gleiches Konto, gleiche Rückfragen und Berechtigungen wie im Chat.
  Gilt für neu gestartete Chats, auch für Chats, die Geräte auf diesem Haupt-PC führen.

## [0.20.0] – 2026-11-15

- Neu: **Dateien, die Claude anlegt, erscheinen direkt im Chat** – Markdown gerendert, andere Dateien als Code (HTML und
  SVG nur als Text, nie ausgeführt), mit Zeilenzahl und „Kopieren“; lange Dateien gekürzt mit „Alles anzeigen“. Auch bei
  Chats auf einem Haupt-PC oder Server.
- Neu: **„Öffnen“ und „Im Ordner zeigen“** für solche Dateien bei Chats auf diesem PC – nur Dateien in freigegebenen
  Ordnern; mit dem Standardprogramm geöffnet werden nur Dokumente, Bilder und Daten (Programme und Skripte wie .exe, .bat,
  .ps1, .js nur im Explorer).

## [0.19.2] – 2026-11-13

- Behoben: Offene Chats eines Haupt-PCs erschienen auf anderen Geräten nur unter „Alle“, nicht unter ihrem Projekt, wenn
  sie dort per Ziehen einem Projekt zugeordnet waren oder ihr Ordner außerhalb des Projektordners lag. Der Haupt-PC gibt
  die Projekt-Zuordnung jetzt mit (eingeschränkte Geräte nur für freigegebene Projekte); Geräte sortieren danach.

## [0.19.1] – 2026-11-11

- Inhalt wie 0.19.0 (diese Version wurde nicht veröffentlicht: der Release-Lauf brach ab, weil der Server-Test mit der
  neuen Upload-Grenze auf GitHub länger als 2 Minuten brauchte). Nur die Zeitgrenze des Tests wurde angehoben.

## [0.19.0] – 2026-11-11

- Sicherheit: **Rechte neuer Geräte** – „Alles erlauben“, „!“-Befehle, SSH-Server und „Projekte anlegen“ sind beim Koppeln
  aus und werden in einem eigenen Fenster einzeln angehakt (rot markiert: „Alles erlauben“ und „!“). Durchgesetzt am
  Haupt-PC. Bereits gekoppelte Geräte behalten ihre Rechte; einmalig zeigt Swapline eine Liste der Geräte und ihrer Rechte.
- Sicherheit: **„!“-Befehle sind ein eigenes Recht** (bisher an „Alles erlauben“ gekoppelt) – eigenes Häkchen in der
  Geräteliste; Entziehen beendet laufende „!“-Befehle des Geräts.
- Sicherheit: **Vermittler nur für eigene PCs** – Einrichtungscode `srelay2` mit eigenem Schlüssel je PC aus Swapline
  Relay 0.3.0; der PC wartet, bis er dort „Erlaubt“ ist (Anzeige „wartet auf ‚Erlauben‘“). Alte Codes (`srelay1`, gemeinsames
  Kennwort) gelten nicht mehr.
- Sicherheit: **eigener Vermittler-Schlüssel je Gerät** – ein entferntes Gerät kommt auch über den Vermittler nicht mehr
  durch. Der Kopplungslink/QR-Code enthält keinen Schlüssel mehr.
- Sicherheit: Dateien von Geräten höchstens 500 MB je Gerät und Tag und 2 GB insgesamt.
- Lizenzen: qrcode-generator in THIRD_PARTY_NOTICES.md; der Build prüft, dass jedes gebündelte Paket dort steht.

## [0.18.0] – 2026-11-10

- Neu: **/resume** öffnet den Verlauf, um eine frühere Sitzung fortzusetzen (wie in der Claude CLI).
- Neu: **/export** speichert den Chat als Markdown-Datei – Nachrichten, Werkzeug-Aufrufe mit Eingabe und Ergebnis,
  Rückfragen mit Antwort, „!“-Befehle, Zeiten und Kosten; bei Chats eines Haupt-PCs wird vorher der ganze Verlauf geladen.
- Neu: **/summary** – Claude fasst den Chat zusammen (Ziel, was gemacht wurde, geänderte Dateien, Befehle und Tests,
  offene Punkte), ohne etwas zu ändern.
- Neu: **Bilder auch in Chats auf SSH-Servern** (z. B. VPS) – am PC und auf Geräten, denen der PC seine SSH-Server
  weiterreicht. Gleiche Regeln: nur echte Bilder bis 10 MB, deren echter Pfad auf dem Server in einem Server-Ordner oder im
  Home-Verzeichnis liegt (geprüft auf dem Server, Inhalt beim Empfänger).

## [0.17.1] – 2026-11-10

- Behoben: **Bilder aus dem Internet** ließen sich nicht laden („nicht erreichbar“) – die Prüfung auf öffentliche Adressen
  lieferte der Verbindung die Adresse im falschen Format (neuere Node-Versionen fragen alle Adressen auf einmal ab).

## [0.17.0] – 2026-11-10

- Neu: **Smileys werden zu Emojis** – „:D“ → 😄, „;)“ → 😉, „;D“ → 😜, „<3“ → ❤️ u. a., sobald danach ein Leerzeichen
  getippt oder gesendet wird; die Rücktaste direkt danach stellt den Smiley wieder her. Nur einzeln stehende Smileys, nie
  in Code; Uhrzeiten, Adressen und Aufzählungen wie „8)“ bleiben. Eigene ältere Nachrichten werden ebenso angezeigt.
  Abschaltbar in den Einstellungen.

## [0.16.0] – 2026-11-10

- Neu: **Bilder in Antworten von Claude** – verweist Claude auf eine Bilddatei (`![Diagramm](out/chart.png)`, auch absolute
  Pfade), erscheint das Bild im Chat; Klick zeigt es groß. Geladen wird nur, was eine echte Bilddatei (png, jpg, gif,
  webp, ≤ 10 MB) im Ordner des Chats oder in freigegebenen Ordnern ist – andere Dateien nie. Bilder aus dem Internet erst
  nach Klick („Bild von … laden“), geholt vom Hauptprozess: nur https, nie aus dem eigenen Netz, ohne Cookies.
- Neu: Bilder, die Claude liest (z. B. Screenshots mit „Read“), erscheinen als Vorschau in der Werkzeug-Karte.
- Geräte (Handy, anderer PC) bekommen Bilder über den Fernzugriff mit denselben Prüfungen (eingeschränkte Geräte nur aus
  ihren Projektordnern).

## [0.15.0] – 2026-11-10

- Neu: **SSH-Server für Geräte** – Handys (und andere Geräte) können die SSH-Server dieses PCs nutzen, z. B. einen VPS:
  Chats, Verlauf und Rückfragen laufen über diesen PC, der die SSH-Verbindung aufbaut. Freigabe je Gerät in der
  Geräteliste („SSH-Server“, standardmäßig aus); „Alles erlauben“ richtet sich auch hier nach der Gerätefreigabe statt
  nach einem Dialog am PC. Der PC muss dafür an sein.
- Neu: **Rückfragen nach Risiko eingefärbt** – „Darf Claude … ausführen?“ ist bei kritischen Befehlen rot (z. B. rm -rf,
  git push --force, git reset --hard, sudo, Skript aus dem Netz ausführen, DROP TABLE, Zugangsdaten wie .ssh/.env), bei
  heiklen orange (Dateien löschen, Pakete installieren, Netzzugriff, git push, Prozesse beenden, Rechte ändern), jeweils
  mit kurzem Grund. Nur eine Anzeige-Hilfe – erlaubt wird weiter nur per Klick.

## [0.14.1] – 2026-11-10

- Behoben: **Große Chats über Fernzugriff luden sehr lange** (Handy und anderer PC). Der Haupt-PC schickt den Verlauf
  jetzt in Seiten: zuerst nur die letzten Nachrichten, ältere auf Wunsch („↑ Ältere Nachrichten laden“ oben im Chat oder
  ganz nach oben scrollen). Bilder im Verlauf gehen dabei ohne Daten mit, lange Ausgaben und Werkzeug-Eingaben gekürzt.
  Eigene Chats am PC laden weiterhin vollständig.

## [0.14.0] – 2026-11-09

- Neu: **„!“-Befehle wie in der Claude CLI** – „!npm test“ im Eingabefeld führt den Befehl direkt im Ordner des Chats
  aus (Git Bash, sonst PowerShell; höchstens 2 Minuten, „Stopp“ bricht ab), ohne Claude. Die Ausgabe erscheint als Karte
  im Chat und geht mit der nächsten Nachricht an Claude. Das Eingabefeld zeigt den Befehlsmodus an; im Verlauf erscheinen
  „!“-Befehle (auch aus der Claude CLI) als Karten statt ausgeblendet.
- Fernzugriff: Geräte (Handy, anderer PC) dürfen „!“-Befehle nur mit der Freigabe „Alles erlauben“ in der Geräteliste –
  sie laufen ohne Rückfrage – und nur in freigegebenen Ordnern.

## [0.13.0] – 2026-11-09

- Neu: **Türkisch** als Sprache – Oberfläche, Dialoge und Meldungen. Einstellungen → Sprache → „Türkçe“, bei „Wie
  System“ automatisch auf türkischem Windows. Fehlt eine Übersetzung, erscheint Englisch.

## [0.12.1] – 2026-11-09

- Koppeln: Wird versehentlich die Adresse des Vermittlers als Haupt-PC eingetragen, erklärt Swapline das jetzt und
  verweist auf den Kopplungslink (statt „Code falsch oder abgelaufen“).

## [0.12.0] – 2026-11-09

- Neu: **Andere PCs über den Vermittler** – Swapline am PC verbindet sich jetzt wie die Handy-App über den Vermittler,
  wenn der Haupt-PC direkt nicht erreichbar ist (zu Hause weiter direkt). Gekoppelte PCs übernehmen Adressen und
  Vermittler automatisch vom Haupt-PC; der Status zeigt „verbunden über Vermittler“.
- Neu: **Kopplungslink** – am Haupt-PC bei „Gerät koppeln …“ „Kopplungslink kopieren“ und am anderen PC ins Feld für den
  Code einfügen: enthält Adressen, Port, Einmal-Code und Vermittler, damit klappt das Koppeln auch von unterwegs.
- Fernzugriff verständlicher: Hinweis, dass „Fernzugriff erlauben“ am Router nichts öffnet und für den Vermittler nötig
  ist; ist der Vermittler verbunden, steht dort „Von unterwegs: über Vermittler ✓“ statt der Hinweise zu Portfreigabe und VPN.

## [0.11.0] – 2026-11-09

- Neu: **Vermittler (Relay)** – der Haupt-PC ist von unterwegs ohne Portfreigabe und ohne VPN erreichbar. PC und Gerät
  verbinden sich nach außen zu einem eigenen Server mit der neuen App **Swapline Relay** (`relay/`, eigener Installer);
  die Verbindung bleibt Ende-zu-Ende verschlüsselt, der Vermittler sieht keine Inhalte. Einrichten unter Fernzugriff →
  „Über Vermittler erreichbar“ – am einfachsten mit dem **Einrichtungscode** aus Swapline Relay; gekoppelte Geräte
  bekommen die Daten automatisch, neue über den QR-Code.
- Fernzugriff: Fehlversuche über den Vermittler sperren nur das betreffende Gerät, nicht alle Verbindungen über den Server.

## [0.10.0] – 2026-11-09

- Fernzugriff: Geräte können **Dateien schicken** (z. B. Dokumente aus der Android-App). Sie landen in einem eigenen
  Ordner je Datei unter `%TEMP%\swapline-uploads` (nie in Projektordnern), höchstens 25 MB, nur der Dateiname zählt;
  Claude bekommt den Pfad wie bei Anhängen am PC. Uploads älter als 7 Tage räumt Swapline weg; jeder Empfang steht im
  Protokoll.

## [0.9.1] – 2026-11-09

- Fernzugriff: Geräte können nach einer Unterbrechung die offenen Rückfragen eines Chats abfragen (sie stehen nicht in
  der Sitzungsdatei) – damit gehen der Android-App beim Wiederverbinden keine Rückfragen mehr verloren.

## [0.9.0] – 2026-11-09

- Neu: **Diktieren** – Mikrofon-Knopf im Eingabefeld startet die Windows-Spracheingabe (wie Windows + H); der Text
  erscheint live im Feld und wird erst mit „Senden“ verschickt.
- Fernzugriff: „Erreichbar unter“ zeigt auch die **öffentliche Adresse** (vom Router per UPnP, nur im eigenen Netz
  abgefragt) mit Hinweis auf die nötige Portfreigabe bzw. auf fehlende öffentliche IPv4 (DS-Lite).
- Fernzugriff: Der QR-Code enthält die Adressen in sinnvoller Reihenfolge (Heimnetz, Tailscale, öffentliche Adresse,
  VPN-Adapter wie Radmin zuletzt); gekoppelte Geräte erfahren die aktuellen Adressen bei jeder Verbindung.

## [0.8.0] – 2026-11-09

- Fernzugriff: „Gerät koppeln …“ zeigt zusätzlich einen QR-Code (Adressen, Port und Einmal-Code) zum Koppeln mit der
  kommenden Swapline-App für Android. Bestätigt wird wie bisher am Haupt-PC.
- Tests öffnen keine Explorer-Fenster mehr.

## [0.7.1] – 2026-11-09

- Leiste: Projekte und Ordner von Haupt-PCs und Servern stehen links unter dem jeweiligen Eintrag – aufklappbar
  (Klick öffnet und klappt auf, erneuter Klick klappt zu), Ordner darin ebenfalls. Die mittlere Leiste scrollt bei
  vielen Einträgen, statt sie zu stauchen.

## [0.7.0] – 2026-11-09

- Fernzugriff: Änderungen am Haupt-PC (Freigaben, Projekte, Ordner, Konten) kommen sofort beim Gerät an – kein
  Neuverbinden mehr nötig. „+“ in der Leiste bietet in der Haupt-PC-Ansicht „Neues Projekt auf …“ an.
- Server per SSH: Projekte und Ordner wie bei einem Haupt-PC anlegen, umbenennen, in Ordner legen und entfernen;
  den Projektordner legt Swapline auf Wunsch auf dem Server an (mkdir -p).

## [0.6.0] – 2026-11-09

- Fernzugriff: Projekte und Ordner eines Haupt-PCs (bzw. die Ordner eines Servers) erscheinen in dessen Ansicht als
  Filter; ein neuer Chat startet im Projektordner. Mit der neuen Gerätefreigabe „Projekte anlegen“ kann ein Gerät dort
  Projekte und Ordner anlegen und umbenennen (nicht löschen, Projektordner nur aus den freigegebenen).
- Gespiegelte Haupt-PC-Chats behalten ihre Zuordnung zu eigenen Projekten.

## [0.5.0] – 2026-11-09

- Neu: **Server per SSH** (z. B. VPS mit Ubuntu) – Claude Code läuft auf dem Server, Chats und Verlauf erscheinen wie
  bei einem Haupt-PC. Anmeldung am Server nur per SSH-Schlüssel, Claude-Anmeldung auf dem Server über ein Terminal.
- Neu: **Geteilte Ansicht** – zwei Chats nebeneinander (Strg+#, Rechtsklick → „Daneben öffnen“).
- Neu: eigenes Bild für Chats; Haupt-PCs in der Leiste mit eigenem Namen, Farbe und Bild.

- Fernzugriff: Die **offenen Chats des Haupt-PCs** erscheinen auf dem Gerät (live aktualisiert, nach Freigabe).
  Öffnen = dem laufenden Chat **beitreten**: gleicher Claude-Prozess, Antworten erscheinen auf beiden PCs, Nachrichten
  und beantwortete Rückfragen werden auf der jeweils anderen Seite angezeigt (mit Absender). Kein zweiter Prozess
  mehr auf derselben Sitzung.

## [0.4.0] – 2026-11-09

- Fernzugriff: Chats eines Haupt-PCs laufen jetzt **neben** den eigenen statt die ganze Oberfläche umzuschalten.
  „Allgemein“ zeigt alle Chats zusammen; der Haupt-PC in der Leiste wirkt wie ein Projekt (nur dessen Chats und
  Verlauf, neue Chats dort). Jeder gekoppelte Haupt-PC bleibt im Hintergrund verbunden.
- Sicherheit: Geräteschlüssel (auch verschlüsselt) gehen nicht mehr an die Oberfläche.

## [0.3.0] – 2026-11-09

- Projekt-Ordner: Projekte in der Leiste in Ordnern zusammenfassen (auf-/zuklappbar, Projekte per Ziehen oder im
  Projekt zuordnen; Ordner löschen behält die Projekte).
- Gekoppelte Haupt-PCs stehen direkt in der Leiste („Dieser PC“ und je Haupt-PC ein Symbol, Klick wechselt).

## [0.2.1] – 2026-11-09

- Knopf „Ganz nach unten“ (auch Strg+Ende), sobald man im Chat nach oben gescrollt hat.
- Erfolgreich beendete Hintergrund-Aufgaben verschwinden nach ein paar Sekunden von selbst aus der Leiste;
  fehlgeschlagene bleiben sichtbar.

## [0.2.0] – 2026-11-09

- Neu: **Fernzugriff** – ein anderer eigener PC mit Swapline nutzt Chats und Konten dieses PCs, im Netzwerk oder
  übers Internet (Tailscale/VPN oder Portweiterleitung). Kopplung per Einmal-Code mit Bestätigung am Haupt-PC,
  verschlüsselt per TLS-PSK mit eigenem Schlüssel je Gerät; „Alles erlauben“ je Gerät freigebbar; Geräte entfernbar.
  Auswahl von Konto, Projekt und Modell je Gerät getrennt; Konten, Projekte, Plugins und Einstellungen des Haupt-PCs
  bleiben vom Gerät aus unverändert.
- Freigabe je Gerät: alle oder ausgewählte Konten, Projekte und einzelne Chats (auch per Rechtsklick auf einen Chat);
  der Haupt-PC setzt sie bei jeder Anfrage durch.

## [0.1.3] – 2026-11-09

- Update: „Herunterladen“ lädt nur noch. Danach fragt Swapline „Jetzt neu starten“ oder „Später“ und startet nie
  von selbst neu; mit „Später“ wird das Update beim nächsten Beenden installiert.

## [0.1.2] – 2026-11-09

- Behoben: Der Kosten-Gegenwert verdoppelte sich nach jedem Fortsetzen eines Chats (App-Neustart, Update,
  Modell- oder Berechtigungswechsel), weil Claude Code den bisherigen Kostenstand der Sitzung mitbringt.
  Die überhöhten Summen werden einmalig zurückgesetzt.
- Behoben: Klicks auf Benachrichtigungen konnten ein leeres Electron-Fenster öffnen, wenn auf dem Rechner auch aus
  dem Quellcode gestartet wurde – Entwicklungs- und Testläufe haben jetzt eine eigene App-Kennung.

## [0.1.1] – 2026-11-09

Prüfung des automatischen Updates; keine Funktionsänderung.

## [0.1.0] – 2026-11-09

Erste Version.

- Chat-Oberfläche für Claude Code im Messenger-Stil: Sprechblasen, Markdown, Live-Text, Uhrzeiten,
  Rückfragen (Erlauben / Immer erlauben / Ablehnen, Fragen von Claude) als Karten.
- Projekte in der Leiste links (eigenes Bild oder Initialen, optional mit Projektordner); Projektwechsel öffnet
  den dort zuletzt angesehenen Chat. Chats umbenennen, verschieben, schließen.
- Mehrere Claude-Konten mit eigenem Konfigurationsordner; Wechsel über das Profil links unten; Chat mit anderem
  Konto fortsetzen (mit Rückfrage, weil der Verlauf kopiert wird).
- Chat-Einstellungen in einem Menü: Konto, Modell (aus dem Konto, mit Standard), Aufwand, Berechtigungen;
  „Alles erlauben“ (`--dangerously-skip-permissions`) rot hervorgehoben, einmalige Bestätigung.
- Verlauf aller Claude-Code-Sitzungen des Kontos, fortsetzbar.
- Nutzungsanzeige: 5-Stunden- und Wochenlimit, Kosten-Gegenwert (Zuwachs pro Antwort).
- Windows-Benachrichtigung bei fertiger Antwort und Rückfragen – bleibt auf Wunsch stehen, bis man sie anklickt; Klick öffnet den Chat. Hinweistöne zur Auswahl.
- Werkzeug-Aufrufe im Chat: alle, kompakt oder ausgeblendet.
- Antworten von Claude und Code-Blöcke per Knopf kopieren (Markdown), ebenso die Ausgabe von Hintergrund-Aufgaben.
- Hintergrund-Aufgaben (z. B. Befehle mit `run_in_background`) als Leiste über dem Eingabefeld, mit Status und Ausgabe.
- /-Befehle mit Auswahlliste (Befehle und Skills des Kontos; /clear, /model, /rename, /login, /config führt Swapline selbst aus).
- Bilder und Dateien anhängen: Büroklammer, Strg+V (Bild) oder Ziehen ins Fenster; Bilder gehen als Bild an Claude, Dateien als Pfad.
- Eingabe-Verlauf: ↑/↓ blättert durch die letzten eigenen Nachrichten.
- Suche: offene Chats inklusive Nachrichtentext, im Verlauf Volltextsuche durch alle Sitzungen mit Ausschnitt.
- Plan-Modus: Plan als Karte mit „Plan annehmen“, „Überarbeiten lassen“ und „Ablehnen“.
- Recap (Zusammenfassung „während du weg warst“) aus Claude Code wird angezeigt.
- Erweiterungen-Fenster (Puzzle-Symbol, /plugins, /skills): installierte Plugins aktivieren/deaktivieren/entfernen, Plugins aus den Marktplätzen suchen und installieren (über `claude plugin …`), Skills und Befehle des Kontos anzeigen.
- Sicherheitsabfrage beim Schließen, solange Claude arbeitet oder eine Hintergrund-Aufgabe läuft; solche Chats
  bleiben in Liste und Projektleiste als aktiv markiert.
- Updates aus den GitHub-Releases (nur installierte App): Standard „Nur benachrichtigen“ – Hinweis „Version X verfügbar“
  mit „Herunterladen und installieren“; wahlweise „Automatisch“ (laden, beim Neustart installieren) oder „Aus“.
- Feste Antworttexte an Claude (z. B. Ablehnung einer Aktion) immer auf Englisch, unabhängig von der Oberflächensprache.
- Oberfläche auf Deutsch und Englisch (Einstellung „Sprache“, Standard: wie System).
- Automatische Tests (`npm test`), GitHub-Workflows für Tests/Build und Release-Entwürfe
  (ohne Code-Signierung).
- Sicherheitsprüfung 2: Antworten können keine Dateien außerhalb der App oder Netzwerkfreigaben laden, Ausgaben von
  Hintergrund-Aufgaben nur aus von Claude Code gemeldeten Dateien, Bestätigung für jede Plugin-Änderung,
  Volltextsuche ohne Einfrieren.
- Anmeldung nur über `claude auth login` (System-Browser); keine Zugangsdaten in Swapline.
- Installer `Swapline-Setup-<Version>.exe` (pro Benutzer, ohne Admin-Rechte) und ZIP; Übernahme der Einstellungen aus
  ConsoleAI/Switchdesk.
