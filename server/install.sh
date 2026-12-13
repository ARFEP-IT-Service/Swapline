#!/bin/sh
# Swapline Server installieren bzw. aktualisieren – als normaler Benutzer (nicht root), auf dem Claude Code läuft.
# Ab 0.5.0 ein eigenständiges Programm (Rust, statisch gebaut – kein Node.js nötig). Legt es nach
# ~/.local/share/swapline-server, den Befehl nach ~/.local/bin/swapline-server und einen systemd-Benutzerdienst an.
# Einstellungen und gekoppelte Geräte (~/.config/swapline-server) bleiben bei Updates erhalten – auch von 0.4.x (Node.js).
set -eu

if [ "$(id -u)" = 0 ]; then
  echo "Bitte als normaler Benutzer ausführen, nicht als root (der Benutzer, mit dem Claude Code angemeldet ist)."
  echo "Please run as a normal user, not as root."
  exit 1
fi

case "$(uname -m)" in
  x86_64|amd64) ARCH=x86_64 ;;
  aarch64|arm64) ARCH=aarch64 ;;
  *) echo "Prozessor $(uname -m) wird nicht unterstützt (nur x86_64 und aarch64) / CPU not supported."; exit 1 ;;
esac

HERE=$(cd "$(dirname "$0")" && pwd)
SRC="$HERE/bin/$ARCH/swapline-server"
if [ ! -f "$SRC" ]; then echo "Programm fehlt im Paket: bin/$ARCH/swapline-server / program missing in package."; exit 1; fi
"$SRC" version >/dev/null || { echo "Programm startet nicht / program does not start: $SRC"; exit 1; }

DEST="${XDG_DATA_HOME:-$HOME/.local/share}/swapline-server"
BIN="$HOME/.local/bin"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

systemctl --user stop swapline-server 2>/dev/null || true
rm -rf "$DEST"
mkdir -p "$DEST" "$BIN" "$UNIT_DIR"
cp "$SRC" "$DEST/swapline-server"
chmod 755 "$DEST/swapline-server"
cp -R "$HERE/LICENSE" "$HERE/THIRD_PARTY_NOTICES.md" "$HERE/licenses" "$DEST/"
ln -sf "$DEST/swapline-server" "$BIN/swapline-server"

cat > "$UNIT_DIR/swapline-server.service" <<EOF
[Unit]
Description=Swapline Server (Fernzugriff für Claude Code)
After=network-online.target

[Service]
ExecStart=$DEST/swapline-server run
Restart=always
RestartSec=5
Environment=PATH=$BIN:/usr/local/bin:/usr/bin:/bin

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable swapline-server >/dev/null 2>&1 || true
systemctl --user restart swapline-server
# ohne angemeldeten Benutzer weiterlaufen (nach Neustart, ohne SSH-Sitzung)
loginctl enable-linger "$USER" 2>/dev/null || echo "Hinweis: Damit der Dienst auch ohne Anmeldung läuft: sudo loginctl enable-linger $USER"

echo
echo "Swapline Server $("$DEST/swapline-server" version) läuft. Nächste Schritte / next steps:"
echo "  1. claude auth login                      (einmal, falls noch nicht angemeldet)"
echo "  2. swapline-server folders add ~/projekt  (Ordner für neue Chats)"
echo "  3. swapline-server pair                   (QR-Code mit der Swapline-App scannen)"
echo "Erreichbar über Port 47820/TCP (Firewall) – oder ohne offenen Port: swapline-server relay <Einrichtungscode>"
case ":$PATH:" in *":$BIN:"*) ;; *) echo "Hinweis: $BIN steht nicht im PATH – neu anmelden oder: export PATH=\"$BIN:\$PATH\"" ;; esac
