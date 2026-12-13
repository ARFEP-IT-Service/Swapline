// Swapline Relay (Vermittler) in Rust – ersetzt relay/app/service.js und relay/relay.js, gleiche Dateien und Befehle:
//   swapline-relay run                         Vermittler starten
//   swapline-relay add <Name> <Adresse>        neuer Haupt-PC → Einrichtungscode
//   swapline-relay list                        Haupt-PCs (wartend, erlaubt) und gesperrte Adressen
//   swapline-relay approve <Eintrag>           wartenden PC zulassen
//   swapline-relay remove <Eintrag>            PC entfernen (Schlüssel ungültig)
//   swapline-relay unblock <IP>                gesperrte Adresse wieder zulassen
// Datenordner: $SWAPLINE_RELAY_DIR, sonst %ProgramData%\SwaplineRelay (Windows) bzw. ./data neben dem Programm.
mod relay;
mod store;

use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;

const VERSION: &str = env!("CARGO_PKG_VERSION");

fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    // --dir <Ordner>: Datenordner (Windows-Aufgabe), aus den übrigen Argumenten entfernen
    if let Some(i) = args.iter().position(|x| x == "--dir") {
        if let Some(d) = args.get(i + 1).cloned() { let _ = store::DIR.set(std::path::PathBuf::from(d)); args.drain(i..=i + 1); } else { args.remove(i); }
    }
    let a = |i: usize| args.get(i).cloned().unwrap_or_default();
    let _ = std::fs::create_dir_all(store::data_dir());
    match a(0).as_str() {
        "add" => {
            if a(1).is_empty() || a(2).is_empty() { eprintln!("swapline-relay add <Name> <Adresse>"); std::process::exit(1); }
            let cfg = store::ensure_config();
            match store::add_host(&a(1)) { Ok(e) => println!("{}", store::setup_code(&a(2), cfg.port, &e)), Err(e) => { eprintln!("{e}"); std::process::exit(1); } }
        }
        "list" => {
            let st = store::read_status();
            let waiting: Vec<Value> = st.get("waiting").and_then(|x| x.as_array()).cloned().unwrap_or_default();
            for b in st.get("blockedList").and_then(|x| x.as_array()).cloned().unwrap_or_default() {
                let mins = (b["until"].as_u64().unwrap_or(0).saturating_sub(store::now_ms()) / 60_000).max(1);
                println!("GESPERRT  {}  {} Fehlversuche, frei in {} min – {}", b["ip"].as_str().unwrap_or(""), b["count"], mins, b["reason"].as_str().unwrap_or(""));
            }
            for e in store::read_hosts() {
                let w = waiting.iter().find(|x| x["entry"].as_str() == Some(e.id.as_str()));
                let state = if e.approved { "erlaubt  " } else if w.is_some() { "WARTET   " } else { "unbenutzt" };
                let extra = w.map(|w| format!("  (Kennung {}…, {})", &w["hostId"].as_str().unwrap_or("      ")[..6], w["ip"].as_str().unwrap_or(""))).unwrap_or_default();
                println!("{}  {}  {}{}", e.id, state, e.name, extra);
            }
        }
        "approve" => {
            let st = store::read_status();
            let hid = st.get("waiting").and_then(|x| x.as_array()).and_then(|w| w.iter().find(|x| x["entry"].as_str() == Some(a(1).as_str())))
                .and_then(|w| w["hostId"].as_str().map(String::from));
            match hid { Some(h) if store::approve_host(&a(1), &h) => println!("Erlaubt."), _ => { eprintln!("Dieser Eintrag wartet nicht auf Freigabe (läuft der Vermittler?)"); std::process::exit(1); } }
        }
        "remove" => if store::remove_host(&a(1)) { println!("Entfernt.") } else { eprintln!("Eintrag nicht gefunden"); std::process::exit(1); },
        "unblock" => if store::request_unblock(&a(1)) { println!("Wird innerhalb von 2 s aufgehoben (läuft der Vermittler?).") } else { eprintln!("swapline-relay unblock <IP-Adresse>"); std::process::exit(1); },
        "version" | "--version" => println!("{VERSION}"),
        "run" | "" => run(),
        _ => { eprintln!("Unbekannter Befehl – siehe swapline-relay (Kopf der Datei main.rs)"); std::process::exit(1); }
    }
}

fn run() {
    let started = store::now_ms();
    let Some(cfg) = store::read_config().or_else(|| if std::fs::metadata(store::file("relay.json")).is_err() { Some(store::ensure_config()) } else { None }) else {
        // ungültige Einstellungen: nicht starten, Hinweis im Status (wie service.js)
        let msg = "Keine gültigen Einstellungen (relay.json) – bitte die App „Swapline Relay“ öffnen.";
        store::Log::new("relay.log").line(msg);
        store::write_status(&json!({ "pid": std::process::id(), "started": started, "updated": store::now_ms(), "listening": false, "lastError": msg, "hosts": 0, "pipes": 0, "pending": 0, "hostList": [], "waiting": [], "blocked": 0, "blockedList": [] }));
        std::process::exit(1);
    };
    let rt = tokio::runtime::Runtime::new().expect("tokio");
    rt.block_on(async move {
        let log = Arc::new(store::Log::new(&cfg.log_file));
        let l2 = log.clone();
        let relay = relay::Relay::new(store::read_hosts(), relay::Limits { per_host: cfg.max_pipes_per_host, total: cfg.max_pipes, connections: 300 }, move |s| l2.line(&s));
        let bind = std::env::var("SWAPLINE_RELAY_BIND").unwrap_or_else(|_| "0.0.0.0".into());
        let port = std::env::var("SWAPLINE_RELAY_PORT").ok().and_then(|p| p.parse::<u16>().ok()).unwrap_or(cfg.port);
        let status = move |listening: bool, port: u16, err: &str, relay: Option<&relay::Relay>| {
            let mut v = json!({ "pid": std::process::id(), "started": started, "updated": store::now_ms(), "port": port, "listening": listening, "lastError": err, "version": VERSION, "engine": "rust" });
            let st = relay.map(|r| r.status()).unwrap_or(json!({ "hosts": 0, "pipes": 0, "pending": 0, "hostList": [], "waiting": [], "blocked": 0, "blockedList": [] }));
            if let (Value::Object(a), Value::Object(b)) = (&mut v, st) { a.extend(b); }
            store::write_status(&v);
        };
        let listener = match tokio::net::TcpListener::bind((bind.as_str(), port)).await {
            Ok(l) => l,
            Err(e) => {
                let err = if e.kind() == std::io::ErrorKind::AddrInUse { format!("Port {port} ist belegt") } else { e.to_string() };
                log.line(&format!("Start fehlgeschlagen: {err}"));
                status(false, port, &err, None);
                std::process::exit(1);
            }
        };
        let real = listener.local_addr().map(|a| a.port()).unwrap_or(port);
        log.line(&format!("Swapline-Vermittler gestartet – Port {real} (Rust {VERSION})"));
        status(true, real, "", Some(&relay));
        // alle 2 s: hosts.json übernehmen, Sperren aufheben, Status schreiben
        let r2 = relay.clone();
        tokio::spawn(async move {
            let mut mtime = None;
            loop {
                tokio::time::sleep(Duration::from_secs(2)).await;
                let m = std::fs::metadata(store::file("hosts.json")).and_then(|m| m.modified()).ok();
                if m != mtime { mtime = m; r2.set_entries(store::read_hosts()); }
                for ip in store::take_unblocks() { r2.unblock(&ip); }
                status(true, real, "", Some(&r2));
            }
        });
        relay.serve(listener).await;
    });
}
