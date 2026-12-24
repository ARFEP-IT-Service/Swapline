// Swapline Server – Swapline-Haupt-PC ohne Fenster für einen eigenen Linux-Server (z. B. VPS). Das Handy koppelt sich
// direkt oder über den Vermittler; Claude Code läuft hier. Befehle siehe „swapline-server help“.
mod config;
mod core;
mod daemon;
mod http;
#[path = "../../shared/new_models.rs"]
mod new_models;
mod remote;
mod update;
mod util;

use serde_json::{Value, json};
use std::io::{BufRead, Write};
use tokio::io::{AsyncWriteExt, BufReader};
use tokio::net::UnixStream;
use util::read_line;

static DE: std::sync::LazyLock<bool> = std::sync::LazyLock::new(|| {
    let lang = ["LC_ALL", "LC_MESSAGES", "LANG"].iter().filter_map(|k| std::env::var(k).ok()).find(|v| !v.is_empty()).unwrap_or_default();
    lang.to_ascii_lowercase().starts_with("de")
});
fn tr<'a>(de: &'a str, en: &'a str) -> &'a str { if *DE { de } else { en } }
fn tty(fd: i32) -> bool { unsafe { libc::isatty(fd) == 1 } }

fn help() -> String {
    let v = daemon::VERSION;
    if *DE { format!("Swapline Server {v}

  swapline-server run                      Dienst starten (macht systemd, siehe install.sh)
  swapline-server status                   Zustand, Adressen, Geräte, Ordner, Vermittler
  swapline-server pair                     Handy koppeln: QR-Code mit der Swapline-App scannen, hier bestätigen
  swapline-server devices                  gekoppelte Geräte
  swapline-server devices remove <Name>    Gerät entfernen
  swapline-server devices bypass <Name> on|off   „Alles erlauben“ für das Gerät
  swapline-server devices bang <Name> on|off     „!“-Befehle für das Gerät (Befehle ohne Claude und ohne Rückfrage)
  swapline-server folders add <Ordner>     Ordner für neue Chats freigeben (auch Unterordner)
  swapline-server folders remove <Ordner>
  swapline-server relay <Einrichtungscode> Über den Vermittler erreichbar (Code aus „Swapline Relay“)
  swapline-server relay off
  swapline-server update [--check] [-y]    auf die neueste Version aktualisieren (von GitHub, Prüfsumme geprüft)

Bei Claude anmelden: einmal „claude auth login“ als dieser Benutzer.") } else { format!("Swapline Server {v}

  swapline-server run                      start the service (done by systemd, see install.sh)
  swapline-server status                   state, addresses, devices, folders, relay
  swapline-server pair                     pair a phone: scan the QR code with the Swapline app, confirm here
  swapline-server devices                  paired devices
  swapline-server devices remove <name>    remove a device
  swapline-server devices bypass <name> on|off   “Allow everything” for the device
  swapline-server devices bang <name> on|off     “!” commands for the device (commands without Claude and without asking)
  swapline-server folders add <folder>     allow a folder for new chats (including subfolders)
  swapline-server folders remove <folder>
  swapline-server relay <setup code>       reachable via the relay (code from “Swapline Relay”)
  swapline-server relay off
  swapline-server update [--check] [-y]    update to the newest version (from GitHub, checksum verified)

Sign in to Claude: run “claude auth login” once as this user.") }
}

// Verbindung zum laufenden Dienst
async fn connect() -> Result<UnixStream, String> {
    UnixStream::connect(config::control_path()).await.map_err(|e| format!("{} – {e}", tr("Dienst läuft nicht (systemctl --user start swapline-server)", "Service is not running (systemctl --user start swapline-server)")))
}
async fn request(op: Value) -> Result<Value, String> {
    let s = connect().await?;
    let (rd, mut wr) = s.into_split();
    wr.write_all(format!("{op}\n").as_bytes()).await.map_err(|e| e.to_string())?;
    let mut br = BufReader::new(rd);
    let line = read_line(&mut br, 4_000_000).await.map_err(|e| e.to_string())?.ok_or("keine Antwort")?;
    let m: Value = serde_json::from_slice(&line).map_err(|_| "ungültige Antwort".to_string())?;
    if let Some(e) = m.get("error").and_then(|e| e.as_str()) { return Err(e.to_string()); }
    Ok(m)
}

fn qr(text: &str) -> String {
    use qrcode::render::unicode::Dense1x2;
    match qrcode::QrCode::with_error_correction_level(text.as_bytes(), qrcode::EcLevel::M) {
        Ok(c) => c.render::<Dense1x2>().dark_color(Dense1x2::Light).light_color(Dense1x2::Dark).quiet_zone(true).build(),
        Err(_) => String::new(),
    }
}
fn s<'a>(v: &'a Value, k: &str) -> &'a str { v.get(k).and_then(|x| x.as_str()).unwrap_or("") }
fn b(v: &Value, k: &str) -> bool { v.get(k).and_then(|x| x.as_bool()).unwrap_or(false) }
fn abs_path(p: Option<&String>) -> String { util::resolve(p.map(|s| s.as_str()).unwrap_or(".")).to_string_lossy().into_owned() }

// Eingabe zeilenweise in eine Warteschlange – so geht es im Terminal und mit umgeleiteter Eingabe (echo j | …).
// None = Eingabe beendet.
fn stdin_lines() -> tokio::sync::mpsc::UnboundedReceiver<Option<String>> {
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    std::thread::spawn(move || {
        let stdin = std::io::stdin();
        for line in stdin.lock().lines() { match line { Ok(l) => { if tx.send(Some(l)).is_err() { return; } } Err(_) => break } }
        let _ = tx.send(None);
    });
    rx
}

async fn pair() -> Result<i32, String> {
    let sock = connect().await?;
    let (rd, mut wr) = sock.into_split();
    wr.write_all(b"{\"op\":\"pair\"}\n").await.map_err(|e| e.to_string())?;
    let mut br = BufReader::new(rd);
    let mut input = stdin_lines();
    let mut closed = false;
    let yes = |a: &Option<String>| a.as_deref().map(|x| matches!(x.trim().to_lowercase().as_str(), "j" | "ja" | "y" | "yes")).unwrap_or(false);
    loop {
        let line = tokio::select! {
            l = read_line(&mut br, 1_000_000) => l,
            _ = tokio::signal::ctrl_c() => { println!("{}", tr("\nAbgebrochen.", "\nCancelled.")); return Ok(130); }
        };
        let Ok(Some(line)) = line else { return Ok(1) };
        let Ok(m) = serde_json::from_slice::<Value>(&line) else { continue };
        if let Some(e) = m.get("error").and_then(|e| e.as_str()) { eprintln!("{e}"); return Ok(1); }
        if m.get("code").is_some() {
            println!("{}", qr(s(&m, "link")));
            println!("{}", tr("In der Swapline-App: Haupt-PC koppeln → QR-Code scannen.", "In the Swapline app: Pair host PC → Scan QR code."));
            println!("{}", tr("Oder Kopplungslink (anderer PC: „Mit einem Haupt-PC verbinden“):", "Or pairing link (other PC: “Connect to a host PC”):"));
            println!("{}", s(&m, "link"));
            if *DE { println!("Code: {} – gültig 5 Minuten, nur einmal. Abbrechen mit Strg+C.", s(&m, "code")); } else { println!("Code: {} – valid for 5 minutes, once. Cancel with Ctrl+C.", s(&m, "code")); }
        } else if s(&m, "event") == "confirm" {
            // Rechte einzeln abfragen – Standard jeweils Nein. Endet die Eingabe vor einer Antwort: abgelehnt.
            let mut aborted = false;
            let mut ask = async |q: &str, aborted: &mut bool| -> bool {
                print!("{q}");
                let _ = std::io::stdout().flush();
                let a = if closed { None } else {
                    tokio::select! {
                        a = input.recv() => a.flatten(),
                        _ = tokio::signal::ctrl_c() => None,
                    }
                };
                match &a { Some(l) if !tty(0) => println!("{l}"), None => { closed = true; *aborted = true; println!(); } _ => {} }
                yes(&a)
            };
            let q = if *DE { format!("Gerät „{}“ ({}) koppeln? Nur eigene Geräte! [j/N] ", s(&m, "name"), s(&m, "address")) } else { format!("Pair device “{}” ({})? Own devices only! [y/N] ", s(&m, "name"), s(&m, "address")) };
            let ok = ask(&q, &mut aborted).await;
            let (mut bypass, mut bang) = (false, false);
            if ok && !aborted {
                println!("{}", tr("Rechte des Geräts (änderbar mit „swapline-server devices bypass|bang <Name> on|off“):", "Rights of the device (change with “swapline-server devices bypass|bang <name> on|off”):"));
                let red = |t: &str| if tty(1) { format!("\x1b[31m{t}\x1b[0m") } else { t.to_string() };
                bypass = ask(&red(tr("  „Alles erlauben“ – Claude führt Befehle ohne Rückfrage aus. Erlauben? [j/N] ", "  “Allow everything” – Claude runs commands without asking. Allow? [y/N] ")), &mut aborted).await;
                bang = ask(&red(tr("  „!“-Befehle – das Gerät führt Befehle direkt auf diesem Server aus, ohne Claude und ohne Rückfrage. Erlauben? [j/N] ", "  “!” commands – the device runs commands directly on this server, without Claude and without asking. Allow? [y/N] ")), &mut aborted).await;
            }
            if aborted { println!("{}", tr("Eingabe beendet – Kopplung abgelehnt.", "Input closed – pairing declined.")); return Ok(1); }
            let reply = json!({ "op": "confirm", "id": s(&m, "id"), "ok": ok, "rights": { "allowBypass": bypass, "allowBang": bang } });
            wr.write_all(format!("{reply}\n").as_bytes()).await.map_err(|e| e.to_string())?;
        } else if s(&m, "event") == "paired" {
            if *DE { println!("✓ „{}“ ist gekoppelt.", s(&m, "name")); } else { println!("✓ “{}” is paired.", s(&m, "name")); }
            return Ok(0);
        }
    }
}

async fn run_cli(cmd: &str, rest: &[String]) -> Result<i32, String> {
    match cmd {
        "run" => {
            let port = std::env::var("SWAPLINE_SERVER_PORT").ok().and_then(|p| p.parse::<u16>().ok());
            let app = daemon::start(port).await?;
            let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).map_err(|e| e.to_string())?;
            tokio::select! { _ = term.recv() => {}, _ = tokio::signal::ctrl_c() => {} }
            daemon::stop(&app);
            Ok(0)
        }
        "status" => {
            let st = request(json!({ "op": "status" })).await?;
            println!("Swapline Server {} – {} {}", s(&st, "version"), tr("Port", "port"), st["port"]);
            let list = |k: &str| st.get(k).and_then(|a| a.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(", ")).unwrap_or_default();
            let addrs = list("addresses");
            println!("{}{}", tr("Adressen: ", "Addresses: "), if addrs.is_empty() { "–" } else { &addrs });
            println!("Claude Code: {}", st.get("claude").and_then(|c| c.as_str()).unwrap_or(tr("nicht gefunden", "not found")));
            let relay = match st.get("relay").filter(|r| !r.is_null()) {
                Some(r) => format!("{}:{} – {}{}", s(r, "address"), r["port"], s(r, "state"), if s(r, "detail").is_empty() { String::new() } else { format!(" ({})", s(r, "detail")) }),
                None => tr("aus", "off").into(),
            };
            println!("{}{relay}", tr("Vermittler: ", "Relay: "));
            let folders = list("folders");
            println!("{}{}", tr("Ordner für neue Chats: ", "Folders for new chats: "), if folders.is_empty() { tr("nur das Home-Verzeichnis", "home directory only") } else { &folders });
            if b(&st, "relayLegacy") { println!("{}", tr("Vermittler: alter Einrichtungscode gilt nicht mehr – in Swapline Relay (ab 0.3.0) einen Code für diesen Server erzeugen und „swapline-server relay <Code>“ ausführen.", "Relay: the old setup code is no longer valid – create a code for this server in Swapline Relay (0.3.0 or later) and run “swapline-server relay <code>”.")); }
            let devs: Vec<String> = st["devices"].as_array().cloned().unwrap_or_default().iter().map(|d| format!("{}{}{}{}", s(d, "name"), if b(d, "connected") { " ●" } else { "" },
                if b(d, "allowBypass") { format!(" [{}]", tr("Alles erlauben", "allow everything")) } else { String::new() }, if b(d, "allowBang") { " [!]" } else { "" })).collect();
            println!("{}{}", tr("Geräte: ", "Devices: "), if devs.is_empty() { "–".into() } else { devs.join(", ") });
            Ok(0)
        }
        "pair" => pair().await,
        "devices" => {
            let (sub, name, val) = (rest.first().map(|s| s.as_str()), rest.get(1).cloned().unwrap_or_default(), rest.get(2).map(|s| s.as_str()));
            match sub {
                Some("remove") => { request(json!({ "op": "device-remove", "device": name })).await?; println!("{}", tr("Entfernt.", "Removed.")); }
                Some("bypass") => { request(json!({ "op": "device-bypass", "device": name, "on": val == Some("on") })).await?; println!("OK"); }
                Some("bang") => { request(json!({ "op": "device-bang", "device": name, "on": val == Some("on") })).await?; println!("OK"); }
                _ => {
                    let st = request(json!({ "op": "status" })).await?;
                    let devs = st["devices"].as_array().cloned().unwrap_or_default();
                    for d in &devs {
                        println!("{} {}  ({})  {}{}", if b(d, "connected") { "●" } else { "○" }, s(d, "name"), s(d, "id"),
                            if b(d, "allowBypass") { tr("„Alles erlauben“ an", "“Allow everything” on") } else { "" }, if b(d, "allowBang") { tr("  „!“ an", "  “!” on") } else { "" });
                    }
                    if devs.is_empty() { println!("{}", tr("Noch kein Gerät gekoppelt – swapline-server pair", "No device paired yet – swapline-server pair")); }
                }
            }
            Ok(0)
        }
        "folders" => {
            match rest.first().map(|s| s.as_str()) {
                Some("add") => { request(json!({ "op": "folder-add", "path": abs_path(rest.get(1)) })).await?; println!("OK"); }
                Some("remove") => { request(json!({ "op": "folder-remove", "path": abs_path(rest.get(1)) })).await?; println!("OK"); }
                _ => {
                    let st = request(json!({ "op": "status" })).await?;
                    let f: Vec<&str> = st["folders"].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).collect()).unwrap_or_default();
                    println!("{}", if f.is_empty() { tr("Keine – neue Chats nur im Home-Verzeichnis.", "None – new chats only in the home directory.").to_string() } else { f.join("\n") });
                }
            }
            Ok(0)
        }
        "relay" => {
            let code = match rest.first().map(|s| s.as_str()) { Some("off") => Value::Null, Some(c) => json!(c), None => json!("") };
            request(json!({ "op": "relay", "code": code })).await?;
            println!("OK");
            Ok(0)
        }
        "update" => {
            let v = daemon::VERSION;
            let Some(info) = update::check(v).await? else {
                if *DE { println!("Swapline Server {v} ist aktuell."); } else { println!("Swapline Server {v} is up to date."); }
                return Ok(0);
            };
            if *DE { println!("Neue Version: {} (installiert: {v})", info.version); } else { println!("New version: {} (installed: {v})", info.version); }
            println!("https://github.com/ARFEP-IT-Service/Swapline/releases/tag/server-v{}", info.version);
            if rest.iter().any(|a| a == "--check") { return Ok(0); }
            if !rest.iter().any(|a| a == "-y" || a == "--yes") {
                print!("{}", tr("Jetzt aktualisieren? Geräte und Einstellungen bleiben. [J/n] ", "Update now? Devices and settings are kept. [Y/n] "));
                let _ = std::io::stdout().flush();
                let mut a = String::new();
                let _ = std::io::stdin().read_line(&mut a);
                if matches!(a.trim().to_lowercase().as_str(), "n" | "nein" | "no") { return Ok(0); }
            }
            let code = update::install(&info, |m| println!("{m}")).await?;
            if code != 0 { eprintln!("{}", tr("install.sh ist fehlgeschlagen.", "install.sh failed.")); }
            Ok(code)
        }
        "version" | "--version" => { println!("{}", daemon::VERSION); Ok(0) }
        _ => { println!("{}", help()); Ok(0) }
    }
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cmd = args.first().cloned().unwrap_or_default();
    let code = match run_cli(&cmd, args.get(1..).unwrap_or(&[])).await {
        Ok(c) => c,
        Err(e) => { eprintln!("{e}"); 1 }
    };
    std::process::exit(code);
}
