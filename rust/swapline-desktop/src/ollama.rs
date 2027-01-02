// Konto „Ollama (lokal)“: dasselbe Claude Code, die Antworten kommen aber von einem Modell auf diesem PC. Ollama versteht
// dafür die Schnittstelle von Anthropic. Die Adresse ist fest (nur dieser PC), Anmeldung und Claude-Tokens gehen nie dorthin,
// und Cloud-Modelle von Ollama werden nicht angeboten – „lokal“ heißt, dass nichts den PC verlässt.
use crate::app::tr;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::sync::Mutex;
use std::time::Duration;

const PORT: u16 = 11434;
// Claude Code braucht viel Platz: darunter passen Anweisungen und Werkzeuge kaum hinein
const MIN_CONTEXT: u64 = 32768;

pub fn is(p: &Value) -> bool { p["provider"] == json!("ollama") }

// Testläufe (nur Debug-Build): nie das echte Ollama dieses PCs, außer der Port ist ausdrücklich angegeben
fn port() -> u16 {
    if cfg!(debug_assertions) {
        if let Some(p) = std::env::var("SWAPLINE_OLLAMA_PORT").ok().and_then(|p| p.parse().ok()) { return p; }
        if crate::test_mode() { return 9; }
    }
    PORT
}

// Kleine Abfrage an Ollama. HTTP/1.0: Antwort am Stück, danach schließt der Server die Verbindung
fn get(port: u16, path: &str) -> Option<Value> {
    let mut s = TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, port)), Duration::from_millis(600)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(4))).ok()?;
    s.write_all(format!("GET {path} HTTP/1.0\r\nHost: 127.0.0.1\r\nAccept: application/json\r\n\r\n").as_bytes()).ok()?;
    let mut buf = Vec::new();
    s.take(4 << 20).read_to_end(&mut buf).ok()?;
    let at = buf.windows(4).position(|w| w == b"\r\n\r\n")?;
    if !String::from_utf8_lossy(&buf[..at]).lines().next()?.contains(" 200") { return None; }
    serde_json::from_slice(&buf[at + 4..]).ok()
}

// ---------- Modelle laden und löschen (nur an diesem PC, nicht über den Fernzugriff) ----------
// Laufender Download: Name, Verbindung zum Abbrechen (Ollama hört auf, sobald sie zu ist, und macht später dort weiter)
static PULL: Mutex<Option<(String, TcpStream, u64)>> = Mutex::new(None);

fn valid_name(v: &Value) -> Option<String> { v.as_str().map(str::trim).filter(|s| !s.is_empty() && crate::folders::is_model(&json!(s))).map(String::from) }
fn is_cloud(name: &str) -> bool { name.ends_with("cloud") }

fn open(port: u16, method: &str, path: &str, body: &Value, wait: Duration) -> std::io::Result<TcpStream> {
    let mut s = TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, port)), Duration::from_millis(600))?;
    s.set_read_timeout(Some(wait))?;
    let b = body.to_string();
    s.write_all(format!("{method} {path} HTTP/1.0\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{b}", b.len()).as_bytes())?;
    Ok(s)
}
// Alle Modelle auf diesem PC, auch die, mit denen Claude Code nicht arbeiten kann
fn all(tags: &Value) -> Vec<Value> {
    let ok = usable(tags);
    tags["models"].as_array().into_iter().flatten().filter(|m| m["name"].is_string()).map(|m| json!({ "name": m["name"], "size": m["size"], "usable": ok.iter().any(|u| u["value"] == m["name"]) })).collect()
}
pub fn list_all() -> Value {
    let pulling = PULL.lock().unwrap().as_ref().map(|p| p.0.clone());
    match get(port(), "/api/tags") { Some(t) => json!({ "running": true, "models": all(&t), "pulling": pulling }), None => json!({ "running": false, "models": [], "pulling": pulling }) }
}
pub fn delete(name: &Value) -> Value { delete_on(port(), name) }
fn delete_on(port: u16, name: &Value) -> Value {
    let Some(name) = valid_name(name) else { return json!({ "error": bad_name() }) };
    let mut head = [0u8; 64];
    let n = open(port, "DELETE", "/api/delete", &json!({ "model": name }), Duration::from_secs(30)).and_then(|mut s| s.read(&mut head)).unwrap_or(0);
    if String::from_utf8_lossy(&head[..n]).lines().next().unwrap_or("").contains(" 200") { json!({ "ok": true }) } else { json!({ "error": tr("Das Modell ließ sich nicht löschen", "The model could not be deleted") }) }
}
fn bad_name() -> String { tr("Ungültiger Modellname", "Invalid model name") }

pub fn pull(name: &Value) -> Value {
    let Some(name) = valid_name(name) else { return json!({ "error": bad_name() }) };
    if is_cloud(&name) { return json!({ "error": tr("Cloud-Modelle laufen nicht auf diesem PC", "Cloud models do not run on this PC") }); }
    let mut cur = PULL.lock().unwrap();
    if cur.is_some() { return json!({ "error": tr("Es wird schon ein Modell geladen", "A model is already being downloaded") }); }
    // lange Pausen sind normal: Ollama prüft große Dateien am Ende
    let Ok(s) = open(port(), "POST", "/api/pull", &json!({ "model": name, "stream": true }), Duration::from_secs(900)) else { return json!({ "error": tr("Ollama läuft nicht", "Ollama is not running") }) };
    let Ok(copy) = s.try_clone() else { return json!({ "error": tr("Ollama läuft nicht", "Ollama is not running") }) };
    let id = crate::app::next_id();
    *cur = Some((name.clone(), copy, id));
    drop(cur);
    std::thread::spawn(move || {
        let mut last = std::time::Instant::now() - Duration::from_secs(1);
        let r = read_pull(s, |done, total| if total > 0 && last.elapsed() > Duration::from_millis(400) {
            last = std::time::Instant::now();
            crate::app::emit("ollama:pull", json!({ "name": name, "state": "loading", "done": done, "total": total }));
        });
        // beim Abbrechen ist der Eintrag schon weg (oder gehört zum nächsten Download)
        let cancelled = { let mut p = PULL.lock().unwrap(); if p.as_ref().is_some_and(|p| p.2 == id) { *p = None; false } else { true } };
        crate::app::emit("ollama:pull", match r {
            _ if cancelled => json!({ "name": name, "state": "cancelled" }),
            Ok(()) => json!({ "name": name, "state": "done" }),
            Err(e) => json!({ "name": name, "state": "error", "error": e }),
        });
    });
    json!({ "ok": true })
}
pub fn cancel_pull() { if let Some((_, s, _)) = PULL.lock().unwrap().take() { let _ = s.shutdown(std::net::Shutdown::Both); } }

// Fortschritt: eine JSON-Zeile je Meldung, mehrere Teile (digest) laden nacheinander
fn read_pull(s: impl Read, mut progress: impl FnMut(u64, u64)) -> Result<(), String> {
    let broken = || tr("Der Download wurde unterbrochen. Beim nächsten Versuch geht es dort weiter.", "The download was interrupted. The next attempt continues from there.");
    let (mut parts, mut body) = (HashMap::<String, (u64, u64)>::new(), false);
    for line in std::io::BufReader::new(s).lines() {
        let line = line.map_err(|_| broken())?;
        if !body { body = line.trim().is_empty(); continue; }
        let Ok(m) = serde_json::from_str::<Value>(&line) else { continue };
        if let Some(e) = m["error"].as_str() { return Err(crate::util::js_slice(e, 300).into()); }
        if m["status"] == "success" { return Ok(()); }
        if let (Some(d), Some(t)) = (m["digest"].as_str(), m["total"].as_u64()) { parts.insert(d.into(), (m["completed"].as_u64().unwrap_or(0), t)); }
        progress(parts.values().map(|p| p.0).sum(), parts.values().map(|p| p.1).sum());
    }
    Err(broken())
}

// Modelle, mit denen Claude Code arbeiten kann: auf diesem PC, mit Werkzeugen. Zuletzt geladene zuerst (so meldet Ollama sie)
fn usable(tags: &Value) -> Vec<Value> {
    tags["models"].as_array().into_iter().flatten().filter(|m| {
        let name = m["name"].as_str().unwrap_or("");
        let has = |k: &str| m[k].as_str().is_some_and(|s| !s.is_empty());
        !name.is_empty() && crate::folders::is_model(&m["name"]) && !has("remote_host") && !has("remote_model") && !is_cloud(name)
            && m["capabilities"].as_array().is_none_or(|c| c.iter().any(|x| x == "tools"))
    }).map(|m| {
        let gb = m["size"].as_f64().unwrap_or(0.0) / 1e9;
        let info = [m.pointer("/details/parameter_size").and_then(|x| x.as_str()).unwrap_or("").to_string(), if gb > 0.0 { format!("{gb:.1} GB") } else { String::new() }];
        json!({ "value": m["name"], "displayName": m["name"], "description": info.iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<_>>().join(" · ") })
    }).collect()
}

// None = Ollama läuft nicht
fn list(port: u16) -> Option<Vec<Value>> { get(port, "/api/tags").map(|t| usable(&t)) }

// Modell für den Start: das gewählte, sonst das erste vorhandene (z. B. bei „Standard“ oder einem Claude-Modell im Chat)
fn choose(models: &[Value], want: &str) -> Option<String> {
    models.iter().find(|m| m["value"] == json!(want)).or(models.first()).and_then(|m| m["value"].as_str()).map(String::from)
}
pub fn pick(want: &str) -> Result<String, String> {
    let Some(models) = list(port()) else { return Err(tr("Ollama läuft nicht. Bitte Ollama auf diesem PC starten und die Nachricht erneut senden.", "Ollama is not running. Please start Ollama on this PC and send the message again.")) };
    choose(&models, want).ok_or_else(no_model)
}
fn no_model() -> String { tr("In Ollama ist kein passendes Modell vorhanden. Lade ein Modell, das Werkzeuge („tools“) unterstützt.", "Ollama has no suitable model. Download a model that supports tools.") }

// Umgebung: nichts von Anthropic mitgeben (Schlüssel, Tokens, andere Adressen), alles an Ollama auf diesem PC
pub fn apply_env(env: &mut HashMap<String, String>, model: Option<&str>) {
    env.retain(|k, _| { let k = k.to_ascii_uppercase(); !k.starts_with("ANTHROPIC_") && k != "CLAUDE_CODE_OAUTH_TOKEN" && !k.starts_with("CLAUDE_CODE_USE_") });
    env.insert("ANTHROPIC_BASE_URL".into(), format!("http://127.0.0.1:{}", port()));
    env.insert("ANTHROPIC_AUTH_TOKEN".into(), "ollama".into()); // verlangt Claude Code, Ollama prüft es nicht
    env.insert("ANTHROPIC_API_KEY".into(), String::new());
    env.insert("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC".into(), "1".into());
    env.insert("CLAUDE_CODE_ATTRIBUTION_HEADER".into(), "0".into()); // sonst ändert sich der Anfang jeder Anfrage und Ollama rechnet alles neu
    if let Some(m) = model {
        for k in ["ANTHROPIC_MODEL", "ANTHROPIC_DEFAULT_OPUS_MODEL", "ANTHROPIC_DEFAULT_SONNET_MODEL", "ANTHROPIC_DEFAULT_HAIKU_MODEL", "CLAUDE_CODE_SUBAGENT_MODEL"] { env.insert(k.into(), m.into()); }
    }
}

// Stand für die Kontenliste. loggedIn heißt hier: bereit (läuft und hat ein Modell)
fn status_on(port: u16) -> Value {
    let Some(models) = list(port) else { return json!({ "loggedIn": false, "ollama": { "running": false, "models": 0 } }) };
    let small = get(port, "/api/ps").and_then(|p| p["models"].as_array().and_then(|a| a.iter().filter_map(|m| m["context_length"].as_u64()).filter(|c| *c > 0).min())).filter(|c| *c < MIN_CONTEXT);
    json!({ "loggedIn": !models.is_empty(), "ollama": { "running": true, "models": models.len(), "smallContext": small } })
}
pub async fn status() -> Value {
    if crate::claude::exe().is_none() { return json!({ "loggedIn": false, "claudeMissing": true, "error": crate::claude::missing() }); }
    tokio::task::spawn_blocking(|| status_on(port())).await.unwrap_or(json!({ "loggedIn": false }))
}
// Modellliste wie bei Claude Code; „Standard“ ist das erste Modell
pub async fn models() -> Vec<Value> {
    let mut l = tokio::task::spawn_blocking(|| list(port())).await.ok().flatten().unwrap_or_default();
    if let Some(f) = l.first().cloned() { l.insert(0, json!({ "value": "default", "displayName": f["displayName"], "description": format!("{} · {}", f["displayName"].as_str().unwrap_or(""), tr("zuletzt geladenes Modell", "most recently downloaded model")) })); }
    l
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tags() -> Value {
        json!({ "models": [
            { "name": "mimo-v2.6:9b", "size": 6550811033u64, "details": { "parameter_size": "9.0B" }, "capabilities": ["completion", "tools"] },
            { "name": "nomic-embed:latest", "size": 1, "capabilities": ["embedding"] },
            { "name": "glm-5.3:cloud", "size": 1, "capabilities": ["tools"] },
            { "name": "fern", "remote_host": "https://ollama.com", "capabilities": ["tools"] },
            { "name": "--dangerously-skip-permissions", "capabilities": ["tools"] },
            { "name": "hf.co/jemand/Modell_X:Q4_K_M", "size": 2000000000u64, "capabilities": ["tools"] } ] })
    }
    #[test] fn only_local_models_with_tools() {
        let l = usable(&tags());
        assert_eq!(l.iter().map(|m| m["value"].as_str().unwrap()).collect::<Vec<_>>(), ["mimo-v2.6:9b", "hf.co/jemand/Modell_X:Q4_K_M"]);
        assert_eq!(l[0]["description"], "9.0B · 6.6 GB");
        assert_eq!(choose(&l, "hf.co/jemand/Modell_X:Q4_K_M").unwrap(), "hf.co/jemand/Modell_X:Q4_K_M");
        for other in ["", "claude-opus-5-6", "glm-5.3:cloud"] { assert_eq!(choose(&l, other).unwrap(), "mimo-v2.6:9b"); }
        assert!(choose(&[], "x").is_none());
    }
    #[test] fn claude_credentials_never_reach_ollama() {
        let mut e: HashMap<String, String> = [("CLAUDE_CODE_OAUTH_TOKEN", "geheim"), ("ANTHROPIC_API_KEY", "geheim"), ("Anthropic_Auth_Token", "geheim"), ("ANTHROPIC_BASE_URL", "https://woanders"), ("ANTHROPIC_CUSTOM_HEADERS", "x: geheim"), ("CLAUDE_CODE_USE_BEDROCK", "1"), ("PATH", "p")]
            .into_iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        apply_env(&mut e, Some("mimo-v2.6:9b"));
        assert!(!e.values().any(|v| v.contains("geheim") || v.contains("woanders")) && !e.contains_key("CLAUDE_CODE_USE_BEDROCK"));
        assert!(e["ANTHROPIC_BASE_URL"].starts_with("http://127.0.0.1:") && e["ANTHROPIC_DEFAULT_HAIKU_MODEL"] == "mimo-v2.6:9b" && e["PATH"] == "p");
    }
    #[test] fn download_progress_and_errors() {
        let head = "HTTP/1.0 200 OK\r\nContent-Type: application/x-ndjson\r\n\r\n";
        let ok = format!("{head}{}\n{}\n{}\n{}\n", r#"{"status":"pulling manifest"}"#, r#"{"digest":"a","total":100,"completed":40}"#, r#"{"digest":"b","total":50,"completed":50}"#, r#"{"status":"success"}"#);
        let mut seen = vec![];
        assert!(read_pull(ok.as_bytes(), |d, t| seen.push((d, t))).is_ok());
        assert_eq!(seen.last(), Some(&(90, 150)));
        assert_eq!(read_pull(format!("{head}{}\n", r#"{"error":"file does not exist"}"#).as_bytes(), |_, _| {}).unwrap_err(), "file does not exist");
        assert!(read_pull(format!("{head}{}\n", r#"{"digest":"a","total":9}"#).as_bytes(), |_, _| {}).is_err(), "Abbruch ist kein Erfolg");
    }
    #[test] fn model_names_are_checked() {
        for bad in ["", "  ", "--help", "a b", "a\r\nX: y", "../x y"] { assert!(valid_name(&json!(bad)).is_none(), "{bad}"); }
        assert_eq!(valid_name(&json!(" huihui_ai/gemma-4-abliterated:12b ")).unwrap(), "huihui_ai/gemma-4-abliterated:12b");
        assert!(delete_on(9, &json!("x y"))["error"].is_string() && pull(&json!("glm:cloud"))["error"].is_string());
        assert_eq!(all(&tags()).iter().filter(|m| m["usable"] == json!(true)).count(), 2);
    }
    // nachgebautes Ollama: beantwortet so viele Abfragen wie angegeben
    fn fake(n: usize, ctx: u64) -> u16 {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || for _ in 0..n {
            let (mut s, _) = l.accept().unwrap();
            let mut b = [0u8; 1024]; let k = s.read(&mut b).unwrap();
            let body = if b[..k].starts_with(b"GET /api/tags ") { tags() } else { json!({ "models": [{ "name": "mimo-v2.6:9b", "context_length": ctx }] }) }.to_string();
            let _ = s.write_all(format!("HTTP/1.0 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len()).as_bytes());
        });
        port
    }
    #[test] fn status_of_running_and_stopped_ollama() {
        let s = status_on(fake(2, 65536));
        assert_eq!(s, json!({ "loggedIn": true, "ollama": { "running": true, "models": 2, "smallContext": null } }));
        assert_eq!(status_on(fake(2, 4096))["ollama"]["smallContext"], json!(4096));
        let free = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        assert_eq!(status_on(free)["ollama"]["running"], json!(false));
    }
}
