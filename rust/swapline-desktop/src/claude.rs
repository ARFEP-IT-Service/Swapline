// Claude Code starten: Programm finden, Umgebung je Konto, Anmeldestatus, Modelle, Plugins, Anmeldung und Token-Variable.
// Anmeldung nur über Anthropics eigenen Ablauf (`claude auth login`): Swapline liest dabei keine Ausgabe, sieht keine URL,
// keinen Code und kein Token und speichert nichts. Ein Token aus `claude setup-token` schreibt Swapline nur in die
// Windows-Benutzervariable des Kontos – nie in Einstellungen, Protokoll oder an gekoppelte Geräte.
use crate::app::{app, emit, tr, tr3};
use crate::util::{home, is_unc, log, powershell, system32};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn missing() -> String {
    tr("Claude Code nicht gefunden. Bitte Claude Code installieren (https://code.claude.com/docs) oder in den Einstellungen den Pfad zu claude.exe angeben.",
        "Claude Code not found. Please install Claude Code (https://code.claude.com/docs) or set the path to claude.exe in Settings.")
}
pub fn is_claude_exe(p: &str) -> bool {
    !p.is_empty() && !is_unc(p) && Path::new(p).is_absolute() && Path::new(p).file_name().map(|n| n.to_string_lossy().eq_ignore_ascii_case("claude.exe")).unwrap_or(false) && Path::new(p).is_file()
}
// Reihenfolge: Pfad aus den Einstellungen (nur eine Datei namens claude.exe) → ~/.local/bin/claude.exe → where.exe
pub fn exe() -> Option<String> {
    let custom = crate::store::settings()["claudePath"].as_str().unwrap_or("").to_string();
    if is_claude_exe(&custom) { return Some(custom); }
    let local = format!("{}\\.local\\bin\\claude.exe", home());
    if is_claude_exe(&local) { return Some(local); }
    if let Some(r) = app().st.lock().unwrap().resolved_claude.clone() { return r; }
    let found = std::process::Command::new(system32("where.exe")).arg("claude").current_dir(home()).creation_flags_hide().output().ok()
        .and_then(|o| String::from_utf8_lossy(&o.stdout).lines().map(|l| l.trim().to_string()).find(|l| is_claude_exe(l)));
    app().st.lock().unwrap().resolved_claude = Some(found.clone());
    found
}
pub fn forget_exe() { app().st.lock().unwrap().resolved_claude = None; }

trait HideWindow { fn creation_flags_hide(&mut self) -> &mut Self; }
impl HideWindow for std::process::Command {
    fn creation_flags_hide(&mut self) -> &mut Self { use std::os::windows::process::CommandExt; self.creation_flags(CREATE_NO_WINDOW) }
}

// Umgebungsvariable lesen: Stand beim Programmstart plus zur Laufzeit gesetzte/entfernte Token-Variablen
pub fn env_var(name: &str) -> Option<String> {
    if let Some(v) = app().st.lock().unwrap().env.get(name) { return v.clone(); }
    std::env::var(name).ok().filter(|v| !v.is_empty())
}
pub fn uses_env_token(p: &Value) -> bool { match p.get("envToken") { Some(Value::Bool(b)) => *b, _ => p["isDefault"] == json!(true) } }
pub fn token_var(p: &Value) -> String {
    if p["isDefault"] == json!(true) { return "CLAUDE_CODE_OAUTH_TOKEN".into(); }
    let id: String = p["id"].as_str().unwrap_or("").chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() } else { '_' }).take(60).collect();
    format!("SWAPLINE_CLAUDE_TOKEN_{id}")
}
pub fn has_env_token(p: &Value) -> bool { env_var(&token_var(p)).is_some() }

pub fn env_for(profile: Option<&Value>, chat: bool) -> HashMap<String, String> {
    let mut env: HashMap<String, String> = std::env::vars().collect();
    env.retain(|k, _| !k.starts_with("SWAPLINE_CLAUDE_TOKEN_")); // Tokens anderer Konten nie weitergeben
    for (k, v) in app().st.lock().unwrap().env.clone() { match v { Some(v) if !k.starts_with("SWAPLINE_CLAUDE_TOKEN_") => { env.insert(k, v); } None => { env.remove(&k); } _ => {} } }
    let token = profile.filter(|p| uses_env_token(p)).and_then(|p| env_var(&token_var(p)));
    match token { Some(t) => { env.insert("CLAUDE_CODE_OAUTH_TOKEN".into(), t); } None => { env.remove("CLAUDE_CODE_OAUTH_TOKEN"); } }
    // Variablen einer eventuell umgebenden Claude-Sitzung nicht vererben
    for k in ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT"] { env.remove(k); }
    if chat { env.insert("CLAUDE_CODE_ENABLE_AWAY_SUMMARY".into(), "1".into()); } else { env.remove("CLAUDE_CODE_ENABLE_AWAY_SUMMARY"); }
    match profile.filter(|p| p["isDefault"] != json!(true)) {
        Some(p) => { env.insert("CLAUDE_CONFIG_DIR".into(), p["configDir"].as_str().unwrap_or("").into()); }
        None => { env.remove("CLAUDE_CONFIG_DIR"); }
    }
    if profile.is_some_and(crate::ollama::is) { crate::ollama::apply_env(&mut env, None); }
    env
}
pub fn command(exe: &str, args: &[String], profile: Option<&Value>, chat: bool) -> Command {
    let mut c = Command::new(exe);
    c.args(args).env_clear().envs(env_for(profile, chat)).creation_flags(CREATE_NO_WINDOW).kill_on_drop(false);
    c
}

// Ergebnis eines kurzen Aufrufs (stdout, stderr, Code) mit Zeitlimit
pub async fn run(profile: &Value, args: &[&str], timeout: Duration) -> (i32, String, String) {
    let Some(exe) = exe() else { return (-1, String::new(), missing()) };
    let mut c = command(&exe, &args.iter().map(|s| s.to_string()).collect::<Vec<_>>(), Some(profile), false);
    c.current_dir(home()).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    match tokio::time::timeout(timeout, c.output()).await {
        Ok(Ok(o)) => (o.status.code().unwrap_or(-1), String::from_utf8_lossy(&o.stdout).into_owned(), String::from_utf8_lossy(&o.stderr).into_owned()),
        Ok(Err(e)) => (-1, String::new(), e.to_string()),
        Err(_) => (-1, String::new(), tr("Zeitüberschreitung", "Timed out")),
    }
}

pub async fn auth_status(profile: &Value) -> Value {
    if crate::ollama::is(profile) { return crate::ollama::status().await; }
    if exe().is_none() { return json!({ "loggedIn": false, "claudeMissing": true, "error": missing() }); }
    let (_, out, err) = run(profile, &["auth", "status", "--json"], Duration::from_secs(15)).await;
    serde_json::from_str(&out).unwrap_or_else(|_| if out.is_empty() && !err.is_empty() && err.contains(' ') { json!({ "loggedIn": false }) } else { json!({ "loggedIn": false }) })
}

// Modelle & Befehle: die CLI beantwortet die Steuer-Anfrage `initialize` – ohne eine Nachricht zu senden (keine Tokens)
async fn probe_models(profile: &Value) -> Value {
    let settings: Value = std::fs::read_to_string(Path::new(profile["configDir"].as_str().unwrap_or("")).join("settings.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
    let base = json!({ "models": [], "account": null, "effortLevel": settings["effortLevel"].as_str().unwrap_or(""), "settingsModel": settings["model"].as_str().unwrap_or("") });
    let Some(exe) = exe() else { return base };
    let args: Vec<String> = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-prompt-tool", "stdio"].iter().map(|s| s.to_string()).collect();
    let mut c = command(&exe, &args, Some(profile), false);
    c.current_dir(home()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let Ok(mut child) = c.spawn() else { return base };
    let mut stdin = child.stdin.take().unwrap();
    let _ = stdin.write_all(b"{\"type\":\"control_request\",\"request_id\":\"models\",\"request\":{\"subtype\":\"initialize\"}}\n").await;
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let found = tokio::time::timeout(Duration::from_secs(45), async {
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(m) = serde_json::from_str::<Value>(&line) else { continue };
            if m["type"] == "control_response" && m.pointer("/response/request_id") == Some(&json!("models")) { return Some(m["response"]["response"].clone()); }
        }
        None
    }).await.ok().flatten();
    let _ = child.kill().await;
    let Some(r) = found else { return base };
    let commands: Vec<Value> = r["commands"].as_array().cloned().unwrap_or_default().into_iter().filter(|c| c["name"].is_string()).map(|c| json!({
        "name": c["name"], "description": crate::util::js_slice(c["description"].as_str().unwrap_or(""), 300), "argumentHint": crate::util::js_slice(c["argumentHint"].as_str().unwrap_or(""), 80) })).collect();
    let mut out = base;
    let mut models = r["models"].as_array().cloned().unwrap_or_default();
    crate::new_models::add_new_models(&mut models);
    out["models"] = json!(models);
    out["account"] = r["account"].clone();
    out["commands"] = json!(commands);
    out
}
// Limits (5 Stunden, Woche) ohne Nachricht an Claude: Claude Code beantwortet die Steuer-Anfrage `get_usage` selbst (keine Tokens).
// Bewusst mit der normalen Anmeldung statt mit dem Token aus der Umgebung – dem fehlt das Recht, Limits zu lesen.
fn limits_from(r: &Value) -> Option<Value> {
    let mut w = serde_json::Map::new();
    for l in r.pointer("/rate_limits/limits")?.as_array()? {
        let key = match l["kind"].as_str() { Some("session") => "five_hour", Some("weekly_all") => "seven_day", _ => continue };
        let Some(pct) = l["percent"].as_f64().filter(|p| p.is_finite()) else { continue };
        let reset = l["resets_at"].as_str().and_then(crate::history::parse_iso).map(|ms| (ms / 1000.0) as i64);
        w.insert(key.into(), json!({ "utilization": pct.clamp(0.0, 100.0) / 100.0, "resetsAt": reset }));
    }
    if w.is_empty() { None } else { Some(json!({ "unifiedWindows": w })) }
}
async fn probe_limits(profile: &Value) -> Option<Value> {
    let exe = exe()?;
    let args: Vec<String> = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence"].iter().map(|s| s.to_string()).collect();
    let mut c = command(&exe, &args, Some(profile), false);
    c.env_remove("CLAUDE_CODE_OAUTH_TOKEN").current_dir(home()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let mut child = c.spawn().ok()?;
    let mut stdin = child.stdin.take()?;
    let _ = stdin.write_all(b"{\"type\":\"control_request\",\"request_id\":\"init\",\"request\":{\"subtype\":\"initialize\"}}\n{\"type\":\"control_request\",\"request_id\":\"usage\",\"request\":{\"subtype\":\"get_usage\"}}\n").await;
    let mut lines = BufReader::new(child.stdout.take()?).lines();
    let found = tokio::time::timeout(Duration::from_secs(45), async {
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(m) = serde_json::from_str::<Value>(&line) else { continue };
            if m["type"] == "control_response" && m.pointer("/response/request_id") == Some(&json!("usage")) { return Some(m["response"]["response"].clone()); }
        }
        None
    }).await.ok().flatten();
    let _ = child.kill().await;
    limits_from(&found?)
}
// Alle Konten nacheinander; läuft schon eine Abfrage, passiert nichts
pub async fn refresh_limits() {
    static BUSY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    use std::sync::atomic::Ordering::SeqCst;
    if BUSY.swap(true, SeqCst) { return; }
    for p in crate::store::get()["profiles"].as_array().cloned().unwrap_or_default() {
        if crate::ollama::is(&p) { continue; }
        if let (Some(l), Some(id)) = (probe_limits(&p).await, p["id"].as_str()) { crate::sessions::record_limits(id, l); }
    }
    BUSY.store(false, SeqCst);
}
#[cfg(test)]
mod limit_tests {
    use super::*;
    #[test]
    fn limits_in_known_shape() {
        let r = json!({ "rate_limits": { "limits": [ { "kind": "session", "percent": 34, "resets_at": "2026-12-24T18:00:00Z" }, { "kind": "weekly_all", "percent": 81.5, "resets_at": null }, { "kind": "weekly_scoped", "percent": 5 } ] } });
        let l = limits_from(&r).unwrap();
        assert_eq!(l["unifiedWindows"]["five_hour"], json!({ "utilization": 0.34, "resetsAt": 1798135200 }));
        assert_eq!(l["unifiedWindows"]["seven_day"]["utilization"], json!(0.815));
        assert_eq!(l["unifiedWindows"].as_object().unwrap().len(), 2);
        assert!(limits_from(&json!({ "rate_limits": null })).is_none());
    }
}
pub async fn models(id: &Value, refresh: bool) -> Value {
    let Some(p) = crate::store::profile(id) else { return Value::Null };
    let key = id.as_str().unwrap_or("").to_string();
    // Claude Code wurde ausgetauscht (auch durch sein eigenes Update im Hintergrund): gemerkte Listen verwerfen
    let stamp = exe().and_then(|e| std::fs::metadata(e).ok()).and_then(|m| m.modified().ok());
    { let mut st = app().st.lock().unwrap(); if st.model_exe != stamp { st.model_exe = stamp; st.model_cache.clear(); } }
    let cached = if refresh { None } else { app().st.lock().unwrap().model_cache.get(&key).cloned() };
    let local_model = crate::ollama::is(&p);
    if let Some(v) = &cached { if !local_model { return v.clone(); } }
    let mut r = match cached { Some(v) => v, None => probe_models(&p).await };
    if local_model { // Befehle von Claude Code (gemerkt), Modelle immer frisch von Ollama: dort kommen jederzeit welche dazu
        if !r.is_object() { r = json!({}); }
        if r["commands"].as_array().is_some_and(|a| !a.is_empty()) { app().st.lock().unwrap().model_cache.insert(key, r.clone()); }
        r["models"] = json!(crate::ollama::models().await);
        if let Some(o) = r.as_object_mut() { o.remove("settingsModel"); o.remove("effortLevel"); }
        return r;
    }
    // leeres Ergebnis (z. B. Zeitüberschreitung) nicht merken – beim nächsten Mal neu abfragen
    if r["models"].as_array().map(|a| !a.is_empty()).unwrap_or(false) { app().st.lock().unwrap().model_cache.insert(key, r.clone()); }
    r
}

// ---------- Erweiterungen (Plugins) – nur über die offiziellen Befehle `claude plugin …` ----------
pub async fn ext_list(profile_id: &Value) -> Value {
    let Some(p) = crate::store::profile(profile_id) else { return json!({ "error": tr("Konto unbekannt", "Unknown account") }) };
    let (_, out, err) = run(&p, &["plugin", "list", "--json", "--available"], Duration::from_secs(60)).await;
    let Ok(j) = serde_json::from_str::<Value>(&out) else {
        let msg = if !err.trim().is_empty() { err } else if !out.trim().is_empty() { out } else { tr("Keine Antwort von Claude Code", "No response from Claude Code") };
        return json!({ "error": crate::util::js_slice(msg.trim().lines().last().unwrap_or(""), 300) });
    };
    let installed_src = if j.is_array() { j.clone() } else { j["installed"].clone() };
    let installed: Vec<Value> = installed_src.as_array().cloned().unwrap_or_default().iter().map(|x| json!({ "id": x["id"], "version": x["version"], "enabled": x["enabled"].as_bool().unwrap_or(false),
        "scope": x["scope"], "installedAt": x["installedAt"], "mcp": x["mcpServers"].as_object().map(|o| o.keys().cloned().collect::<Vec<_>>()).unwrap_or_default() })).collect();
    let available: Vec<Value> = j["available"].as_array().cloned().unwrap_or_default().iter().map(|x| json!({ "id": if x["pluginId"].is_string() { x["pluginId"].clone() } else { x["id"].clone() }, "name": x["name"],
        "description": crate::util::js_slice(x["description"].as_str().unwrap_or(""), 400), "installs": if !x["installCount"].is_null() { x["installCount"].clone() } else if !x["installs"].is_null() { x["installs"].clone() } else { Value::Null } })).collect();
    json!({ "installed": installed, "available": available })
}
pub async fn ext_action(a: &Value) -> Value {
    let p = crate::store::profile(&a["profileId"]);
    let action = a["action"].as_str().unwrap_or("");
    let id = a["id"].as_str().unwrap_or("");
    let re = regex::Regex::new(r"(?i)^[a-z0-9][a-z0-9._-]{0,100}@[a-z0-9][a-z0-9._-]{0,100}$").unwrap();
    let Some(p) = p.filter(|_| ["install", "uninstall", "enable", "disable"].contains(&action) && re.is_match(id)) else { return json!({ "ok": false, "error": tr("Ungültige Anfrage", "Invalid request") }) };
    let name = p["name"].as_str().unwrap_or("");
    let (title, label) = match action {
        "install" => (tr("Plugin installieren", "Install plugin"), tr("Installieren", "Install")),
        "uninstall" => (tr("Plugin entfernen", "Remove plugin"), tr("Entfernen", "Remove")),
        "enable" => (tr("Plugin aktivieren", "Enable plugin"), tr("Aktivieren", "Enable")),
        _ => (tr("Plugin deaktivieren", "Disable plugin"), tr("Deaktivieren", "Disable")),
    };
    let detail = match action {
        "install" | "enable" => tr3(&format!("Plugins erweitern Claude Code um Befehle, Skills, Hooks oder MCP-Server und können dabei Code auf deinem PC ausführen. Nur Plugins verwenden, denen du vertraust.\n\nKonto: {name}"),
            &format!("Plugins extend Claude Code with commands, skills, hooks or MCP servers and can run code on your PC. Only use plugins you trust.\n\nAccount: {name}"),
            &format!("Eklentiler Claude Code'a komutlar, beceriler (skills), kancalar (hooks) veya MCP sunucuları ekler ve bilgisayarınızda kod çalıştırabilir. Yalnızca güvendiğiniz eklentileri kullanın.\n\nHesap: {name}")),
        "uninstall" => tr3(&format!("Das Plugin wird für das Konto „{name}“ entfernt."), &format!("The plugin will be removed for the account “{name}”."), &format!("Eklenti “{name}” hesabı için kaldırılacak.")),
        _ => tr3(&format!("Das Plugin wird für das Konto „{name}“ deaktiviert."), &format!("The plugin will be disabled for the account “{name}”."), &format!("Eklenti “{name}” hesabı için devre dışı bırakılacak.")),
    };
    let warn = action == "install" || action == "enable";
    let (t2, l2, d2, msg) = (title.clone(), label.clone(), detail.clone(), format!("{label}: {id}"));
    let ok = tokio::task::spawn_blocking(move || crate::app::confirm(warn, &t2, &msg, &d2, &tr("Abbrechen", "Cancel"), &l2)).await.unwrap_or(false);
    if !ok { return json!({ "ok": false, "cancelled": true }); }
    let (code, out, err) = run(&p, &["plugin", action, id], Duration::from_secs(120)).await;
    app().st.lock().unwrap().model_cache.remove(a["profileId"].as_str().unwrap_or("")); // Befehlsliste neu laden
    let all = format!("{out}\n{err}");
    let lines: Vec<&str> = all.trim().lines().filter(|l| !l.is_empty()).collect();
    let msg = crate::util::js_slice(&lines[lines.len().saturating_sub(3)..].join(" · "), 400).to_string();
    if code == 0 { json!({ "ok": true, "message": msg }) } else { json!({ "ok": false, "error": if msg.is_empty() { tr3(&format!("Fehler (Code {code})"), &format!("Error (code {code})"), &format!("Hata (kod {code})")) } else { msg } }) }
}

// ---------- Konsolenfenster ----------
// claude.exe in einem eigenen, sichtbaren Konsolenfenster (bleibt offen, -NoExit) über „cmd /c start“. Der Pfad zu
// claude.exe geht über die Umgebung, nie in eine Befehlszeile; die Argumente sind fest.
// Befehlszeile wörtlich (raw_arg): .args() macht aus den Anführungszeichen \"\", das versteht cmd.exe nicht – bis 0.27.2 kam
// deshalb „Windows kann \\ nicht finden“ statt des Fensters. ps ist ein fester Systempfad, cmd besteht aus geprüften Wörtern.
fn console_line(ps: &str, cmd: &str) -> String { format!("/d /c start \"\" \"{ps}\" -NoExit -NoProfile -Command \"{cmd}\"") }
pub fn open_console(exe: &str, args: &[&str], mut env: HashMap<String, String>, cwd: &str) -> bool {
    if !args.iter().all(|a| a.chars().all(|c| c.is_ascii_lowercase() || c == '-') && !a.is_empty()) { return false; }
    env.insert("SW_CLAUDE".into(), exe.into());
    let ps = powershell().to_string_lossy().into_owned();
    let cmd = format!("& $env:SW_CLAUDE {}", args.join(" "));
    use std::os::windows::process::CommandExt;
    std::process::Command::new(system32("cmd.exe")).raw_arg(console_line(&ps, &cmd))
        .env_clear().envs(env).current_dir(if cwd.is_empty() { home() } else { cwd.to_string() }).creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().is_ok()
}

// ---------- Anmeldung ----------
fn login_event(id: &str, data: Value) { let mut d = data; d["id"] = json!(id); emit("login:update", d); }
pub fn cancel_login(id: &str) {
    if let Some((_, pid)) = app().st.lock().unwrap().logins.remove(id) { kill_pid(pid); }
}
pub fn kill_pid(pid: u32) {
    use std::os::windows::process::CommandExt;
    let _ = std::process::Command::new(system32("taskkill.exe")).args(["/T", "/F", "/PID", &pid.to_string()]).creation_flags(CREATE_NO_WINDOW).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
}
// Konto bei Claude (nicht Ollama): nur dafür gibt es Anmeldung und Token
fn claude_profile(id: &Value) -> Option<Value> { crate::store::profile(id).filter(|p| !crate::ollama::is(p)) }
pub fn login(id: &Value) -> bool {
    let Some(p) = claude_profile(id) else { return false };
    let id = id.as_str().unwrap_or("").to_string();
    cancel_login(&id);
    let Some(exe) = exe() else { login_event(&id, json!({ "state": "error", "error": missing() })); return false };
    // stdin bleibt offen (die CLI wartet sonst nicht auf die Browser-Rückmeldung), wird aber nie beschrieben;
    // stdout/stderr werden verworfen, nicht gelesen.
    let mut c = command(&exe, &["auth".into(), "login".into()], Some(&p), false);
    c.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null());
    let mut child = match c.spawn() { Ok(c) => c, Err(e) => { login_event(&id, json!({ "state": "error", "error": e.to_string() })); return false } };
    let run_id = crate::app::next_id();
    app().st.lock().unwrap().logins.insert(id.clone(), (run_id, child.id().unwrap_or(0)));
    login_event(&id, json!({ "state": "waiting" }));
    tokio::spawn(async move {
        let _stdin = child.stdin.take();
        let code = child.wait().await.ok().and_then(|s| s.code());
        {
            let mut st = app().st.lock().unwrap();
            if st.logins.get(&id).map(|l| l.0) != Some(run_id) { return; } // abgebrochen
            st.logins.remove(&id);
            st.model_cache.remove(&id);
        }
        let status = auth_status(&p).await;
        if status["loggedIn"] == json!(true) { login_event(&id, json!({ "state": "done", "status": status })); }
        else { let c = code.unwrap_or(-1); login_event(&id, json!({ "state": "error", "error": tr3(&format!("Anmeldung nicht abgeschlossen (Code {c})."), &format!("Sign-in not completed (code {c})."), &format!("Oturum açma tamamlanmadı (kod {c}).")) })); }
    });
    true
}
pub fn login_console(id: &Value) -> bool {
    let (Some(p), Some(exe)) = (claude_profile(id), exe()) else { return false };
    cancel_login(id.as_str().unwrap_or(""));
    if crate::test_mode() { return true; }
    open_console(&exe, &["auth", "login"], env_for(Some(&p), false), "")
}
pub async fn logout(id: &Value) -> bool {
    let Some(p) = claude_profile(id) else { return false };
    if exe().is_none() { return false; }
    run(&p, &["auth", "logout"], Duration::from_secs(60)).await;
    true
}
pub fn open_terminal(a: &Value) -> bool {
    let (Some(p), Some(exe)) = (crate::store::profile(&a["id"]), exe()) else { return false };
    if crate::test_mode() { return true; }
    let cwd = a["cwd"].as_str().filter(|c| crate::folders::is_allowed_cwd(c)).map(String::from).unwrap_or_else(home);
    let mut env = env_for(Some(&p), false);
    if crate::ollama::is(&p) { crate::ollama::apply_env(&mut env, crate::ollama::pick("").ok().as_deref()); }
    open_console(&exe, &[], env, &cwd)
}

// ---------- Token in der Windows-Benutzervariable des Kontos (Wert über die Umgebung an PowerShell, nie per Befehlszeile) ----------
async fn set_user_var(name: &str, value: &str) -> bool {
    let mut c = Command::new(powershell());
    c.args(["-NoProfile", "-NonInteractive", "-Command", "[Environment]::SetEnvironmentVariable($env:SW_NAME, $(if ($env:SW_VAL) { $env:SW_VAL } else { $null }), 'User')"])
        .env("SW_NAME", name).env("SW_VAL", value).creation_flags(CREATE_NO_WINDOW).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    matches!(tokio::time::timeout(Duration::from_secs(30), c.status()).await, Ok(Ok(s)) if s.success())
}
pub async fn token_set(local: bool, a: &Value) -> Value {
    let p = claude_profile(&a["id"]);
    let Some(p) = p.filter(|_| local) else { return json!({ "error": tr("Ungültige Eingabe", "Invalid input") }) };
    let t = a["token"].as_str().unwrap_or("").trim().to_string();
    let re = regex::Regex::new(r"^sk-ant-[A-Za-z0-9_-]{20,500}$").unwrap();
    if !re.is_match(&t) { return json!({ "error": tr3("Das sieht nicht nach einem Token von „claude setup-token“ aus (beginnt mit sk-ant-).", "This does not look like a token from “claude setup-token” (starts with sk-ant-).", "Bu “claude setup-token” tarafından üretilmiş bir token gibi görünmüyor (sk-ant- ile başlar).") }); }
    let name = token_var(&p);
    if !crate::test_mode() && !set_user_var(&name, &t).await { return json!({ "error": tr("Umgebungsvariable konnte nicht gesetzt werden", "Could not set the environment variable") }); }
    app().st.lock().unwrap().env.insert(name.clone(), Some(t));
    let id = a["id"].clone();
    crate::store::set(|s| { if let Some(x) = s["profiles"].as_array_mut().and_then(|l| l.iter_mut().find(|x| x["id"] == id)) { x["envToken"] = json!(true); } });
    log(&format!("Konto „{}“: Token in Umgebungsvariable {name} gesetzt", p["name"].as_str().unwrap_or(""))); // nur der Name, nie der Wert
    json!({ "ok": true, "tokenVar": name })
}
pub async fn token_clear(local: bool, id: &Value) -> Value {
    let Some(p) = crate::store::profile(id).filter(|_| local) else { return json!({ "error": tr("Ungültige Eingabe", "Invalid input") }) };
    let name = token_var(&p);
    if !crate::test_mode() { set_user_var(&name, "").await; }
    app().st.lock().unwrap().env.insert(name.clone(), None);
    log(&format!("Konto „{}“: Token-Variable {name} entfernt", p["name"].as_str().unwrap_or("")));
    json!({ "ok": true })
}
// „claude setup-token“ in einem eigenen Fenster (Anthropics Ablauf; Swapline liest die Ausgabe nicht)
pub fn token_create(local: bool, id: &Value) -> bool {
    let (Some(p), Some(exe)) = (claude_profile(id), exe()) else { return false };
    if !local { return false; }
    if crate::test_mode() { return true; }
    let mut env = env_for(Some(&p), false);
    env.remove("CLAUDE_CODE_OAUTH_TOKEN"); // ein neuer Token entsteht über die normale Anmeldung im Browser
    open_console(&exe, &["setup-token"], env, "")
}

// stderr eines Prozesses als Text lesen (für Fehlermeldungen), höchstens die letzten max Zeichen
pub async fn read_tail<R: tokio::io::AsyncRead + Unpin>(mut r: R, buf: std::sync::Arc<std::sync::Mutex<String>>, max: usize) {
    let mut chunk = [0u8; 4096];
    while let Ok(n) = r.read(&mut chunk).await {
        if n == 0 { break; }
        let mut b = buf.lock().unwrap();
        b.push_str(&String::from_utf8_lossy(&chunk[..n]));
        if b.len() > max { let cut = b.len() - max; let cut = (cut..b.len()).find(|i| b.is_char_boundary(*i)).unwrap_or(b.len()); b.drain(..cut); }
    }
}

#[cfg(test)]
mod tests {
    // cmd.exe selbst gibt die Zeile aus (echo statt start): Anführungszeichen müssen unverändert ankommen
    #[test] fn console_quotes_reach_cmd() {
        use std::os::windows::process::CommandExt;
        let line = super::console_line("C:\\Windows\\ps.exe", "& $env:SW_CLAUDE auth login").replacen("start", "echo start", 1);
        let o = std::process::Command::new("cmd.exe").raw_arg(line).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&o.stdout).trim(), "start \"\" \"C:\\Windows\\ps.exe\" -NoExit -NoProfile -Command \"& $env:SW_CLAUDE auth login\"");
    }
}
