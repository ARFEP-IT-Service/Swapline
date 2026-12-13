# Swapline Server

Swapline als **Haupt-PC ohne Fenster** für einen eigenen Linux-Server, z. B. einen VPS. Claude Code läuft auf dem Server,
die [Swapline-App](../android/README.md) auf dem Handy (oder Swapline auf einem anderen PC) ist die Fernbedienung –
ganz ohne PC zu Hause. Gleiches Protokoll wie zwischen Handy und Swapline am PC: Ende-zu-Ende verschlüsselt (TLS-PSK),
direkt oder über den [Vermittler](../relay/README.md).

Ab 0.5.0 ist Swapline Server **ein einzelnes Programm** (in Rust geschrieben, statisch gebaut, rund 9 MB) – kein Node.js
mehr nötig. Quelltext: [`rust/swapline-server`](../rust/swapline-server).

## Voraussetzungen

- Linux mit systemd (z. B. Ubuntu, Debian, Fedora) auf x86_64 oder ARM64 (aarch64, z. B. Raspberry Pi 4/5, ARM-VPS)
- [Claude Code](https://claude.com/claude-code) installiert und **einmal `claude auth login`** als derselbe Benutzer
  (Swapline Server speichert und vermittelt keine Claude-Zugangsdaten – jeder nutzt sein eigenes Konto)

## Installation

```sh
tar xzf swapline-server-<Version>.tar.gz
cd swapline-server-<Version>
./install.sh                         # als normaler Benutzer, nicht als root
swapline-server folders add ~/projekt
swapline-server pair                 # QR-Code mit der Swapline-App scannen, Kopplung hier bestätigen
```

Update: `swapline-server update` (ab 0.3.1; lädt die neueste Version von GitHub, prüft die Prüfsumme und installiert sie)
– oder neues Paket entpacken und `./install.sh` erneut ausführen. Geräte und Einstellungen bleiben, auch beim Wechsel von
0.4.x (Node.js) auf 0.5.0: gekoppelte Geräte verbinden sich ohne neue Kopplung. Node.js wird danach nicht mehr gebraucht.

Selbst bauen (optional): `cargo build --release --manifest-path rust/swapline-server/Cargo.toml` – für ein statisches
Programm mit `--target x86_64-unknown-linux-musl --features vendored-openssl` (braucht `musl-tools`, `perl`, `make`).

**Erreichbarkeit:** entweder Port 47820/TCP in der Firewall des Servers öffnen, oder ohne offenen Port über den
Vermittler: in *Swapline Relay* unter „Haupt-PCs“ einen Code für diesen Server erzeugen, `swapline-server relay <Code>`
ausführen und in der Relay-App „Erlauben“ klicken.

## Befehle

| Befehl | |
|---|---|
| `swapline-server status` | Zustand, Adressen, Geräte, Ordner, Vermittler |
| `swapline-server pair` | Gerät koppeln (QR-Code und Kopplungslink, Bestätigung und Rechte im Terminal) |
| `swapline-server devices` / `devices remove <Name>` | gekoppelte Geräte anzeigen bzw. entfernen |
| `swapline-server devices bypass <Name> on\|off` | „Alles erlauben“ für das Gerät (Standard: aus) |
| `swapline-server devices bang <Name> on\|off` | „!“-Befehle für das Gerät – Befehle direkt auf dem Server, ohne Claude und ohne Rückfrage (Standard: aus) |
| `swapline-server folders add\|remove <Ordner>` | Ordner für neue Chats (samt Unterordnern) |
| `swapline-server relay <Code>` / `relay off` | Vermittler einrichten bzw. abschalten |
| `swapline-server update` / `update --check` | auf die neueste Version aktualisieren bzw. nur nachsehen |
| `journalctl --user -u swapline-server` | Protokoll |

## Sicherheit

- Koppeln geht nur, solange `swapline-server pair` im Terminal läuft, und jede Kopplung wird dort bestätigt. „Alles
  erlauben“ und „!“-Befehle werden dabei einzeln abgefragt (Standard: Nein). Geräte, die vor 0.3.0 gekoppelt wurden,
  behalten ihre Rechte.
  **Nur eigene Geräte koppeln** – das Teilen eines Claude-Kontos erlauben Anthropics Bedingungen nicht.
- Neue Chats nur in freigegebenen Ordnern (und im Home-Verzeichnis); Antworten auf Rückfragen werden wie in Swapline am
  PC geprüft (Eingabe unverändert, Regeln nur wie vorgeschlagen). „!“-Befehle und „Alles erlauben“ nur mit Freigabe.
- Vermittler: eigener Eintrag je Server (Code `srelay2`), jedes Gerät hat einen eigenen Schlüssel – entfernte Geräte werden
  schon beim Vermittler abgewiesen. Uploads: höchstens 25 MB je Datei, 500 MB je Gerät und Tag, 2 GB insgesamt; nach
  7 Tagen gelöscht.
- Einstellungen und Geräteschlüssel in `~/.config/swapline-server` (Ordner 0700, Dateien 0600) – geschützt über die
  Rechte des Benutzerkontos. Steuerung über einen Unix-Socket, den nur dieser Benutzer öffnen kann.
- Der Dienst läuft als dieser Benutzer, nie als root.
