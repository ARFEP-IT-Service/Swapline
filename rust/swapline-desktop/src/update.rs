// Automatische Updates (nur die installierte App): prüft beim Start und alle 6 Stunden das neueste GitHub-Release von
// ARFEP-IT-Service/Swapline (latest.yml – dieselbe Datei, die auch die Electron-Version liest). Standard „Nur benachrichtigen“:
// geladen und installiert wird erst auf Klick; „Automatisch“ lädt im Hintergrund; „Aus“ prüft nur über „Jetzt prüfen“.
// Das Installationsprogramm wird nur von GitHub geladen und vor dem Start per SHA-512 aus latest.yml geprüft.
use crate::app::{app, emit, tr};
use crate::util::log;
use serde_json::{Value, json};
use sha2::{Digest, Sha512};
use std::path::PathBuf;
use std::time::Duration;

const REPO: &str = "ARFEP-IT-Service/Swapline";

pub fn supported() -> bool {
    !cfg!(debug_assertions) && std::env::current_exe().ok().and_then(|e| e.parent().map(|d| d.join("uninstall.exe").exists())).unwrap_or(false)
}
fn state() -> Value { let s = app().st.lock().unwrap().update.clone(); if s.is_object() { s } else { json!({ "status": "idle" }) } }
fn set_state(st: Value) {
    app().st.lock().unwrap().update = st.clone();
    let mut v = st; v["supported"] = json!(supported());
    emit("update:status", v);
}
pub fn get_state() -> Value { let mut v = state(); v["supported"] = json!(supported()); v }
fn status() -> String { state()["status"].as_str().unwrap_or("idle").to_string() }
fn mode() -> String { crate::store::settings()["updateMode"].as_str().unwrap_or("notify").to_string() }
pub fn newer(a: &str, b: &str) -> bool {
    let p = |v: &str| v.split('.').map(|x| x.parse::<u64>().unwrap_or(0)).collect::<Vec<_>>();
    let (x, y) = (p(a), p(b));
    for i in 0..3 { let (m, n) = (x.get(i).copied().unwrap_or(0), y.get(i).copied().unwrap_or(0)); if m != n { return m > n; } }
    false
}
fn allowed(u: &url::Url) -> bool { u.scheme() == "https" && u.host_str().map(|h| h == "github.com" || h.ends_with(".githubusercontent.com")).unwrap_or(false) }
async fn get(url: &str, max: usize, timeout: u64) -> Result<Vec<u8>, String> {
    let mut url = url.to_string();
    for _ in 0..6 {
        let u = url::Url::parse(&url).map_err(|e| e.to_string())?;
        if !allowed(&u) { return Err("Download nur von GitHub".into()); }
        let r = crate::http::get(&url, "application/octet-stream", max, Duration::from_secs(timeout), &|_| true).await?;
        if [301, 302, 303, 307, 308].contains(&r.status) { url = u.join(r.location.as_deref().unwrap_or("")).map_err(|e| e.to_string())?.to_string(); continue; }
        if r.status != 200 { return Err(format!("GitHub: HTTP {}", r.status)); }
        return Ok(r.body);
    }
    Err("Zu viele Umleitungen".into())
}
// latest.yml: version, path (Name des Installationsprogramms), sha512 (base64)
fn parse_yml(t: &str) -> Option<(String, String, String)> {
    let field = |k: &str| t.lines().find_map(|l| l.trim().strip_prefix(&format!("{k}:")).map(|v| v.trim().trim_matches(['\'', '"']).to_string()));
    let (v, p, s) = (field("version")?, field("path")?, field("sha512")?);
    let name_ok = !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || "-_. ".contains(c)) && p.to_lowercase().ends_with(".exe");
    name_ok.then_some((v, p, s))
}

pub async fn check(manual: bool) -> bool {
    if !manual && mode() == "off" { return false; }
    if ["ready", "downloading", "available"].contains(&status().as_str()) { return true; }
    if !supported() { return false; }
    if status() != "ready" { set_state(json!({ "status": "checking" })); }
    let r = get(&format!("https://github.com/{REPO}/releases/latest/download/latest.yml"), 64 * 1024, 30).await;
    match r.ok().and_then(|b| parse_yml(&String::from_utf8_lossy(&b))) {
        None => { set_state(json!({ "status": "error", "error": tr("Update-Informationen nicht lesbar", "Could not read update information") })); }
        Some((v, _, _)) if !newer(&v, crate::VERSION) => set_state(json!({ "status": "latest", "checked": crate::util::now_ms() })),
        Some((v, p, s)) => {
            app().st.lock().unwrap().update = json!({ "status": "available", "version": v, "path": p, "sha512": s });
            if mode() == "auto" { download().await; } else { set_state(json!({ "status": "available", "version": v, "path": p, "sha512": s })); }
        }
    }
    true
}
fn installer_path(name: &str) -> PathBuf { std::env::temp_dir().join("swapline-update").join(name) }
pub fn can_download() -> bool { status() == "available" }
pub async fn download() -> bool {
    let st = state();
    if st["status"] != "available" { return false; }
    let (v, p, sha) = (st["version"].as_str().unwrap_or("").to_string(), st["path"].as_str().unwrap_or("").to_string(), st["sha512"].as_str().unwrap_or("").to_string());
    set_state(json!({ "status": "downloading", "version": v, "path": p, "sha512": sha, "percent": 0 }));
    let tag = format!("v{v}");
    let r = get(&format!("https://github.com/{REPO}/releases/download/{tag}/{}", p.replace(' ', "-")), 400 * 1024 * 1024, 1800).await;
    let res: Result<(), String> = (|| {
        let data = r?;
        if crate::util::b64(&Sha512::digest(&data)) != sha { return Err("Prüfsumme stimmt nicht".into()); }
        let f = installer_path(&p);
        std::fs::create_dir_all(f.parent().unwrap()).map_err(|e| e.to_string())?;
        std::fs::write(&f, data).map_err(|e| e.to_string())
    })();
    match res {
        Ok(()) => { set_state(json!({ "status": "ready", "version": v, "path": p })); true }
        Err(e) => { log(&format!("Updater: {e}")); set_state(json!({ "status": "error", "error": crate::util::js_slice(&e, 200) })); false }
    }
}
// Neu starten und installieren – nur auf ausdrücklichen Klick. Das Installationsprogramm läuft still und startet Swapline neu.
pub fn install() -> bool {
    let st = state();
    if st["status"] != "ready" { return false; }
    let f = installer_path(st["path"].as_str().unwrap_or(""));
    if !f.is_file() { return false; }
    // Installationsprogramm direkt starten (nicht über cmd.exe – dort kamen die Anführungszeichen kaputt an und das Update
    // lief nie, bis 0.27.1): /S still, /R startet Swapline nach der Installation wieder (Tauri-Installer, .onInstSuccess)
    let ok = std::process::Command::new(&f).args(["/S", "/R"]).spawn().is_ok();
    if ok { crate::sessions::stop_all(); app().handle.exit(0); } else { log(&format!("Updater: Installationsprogramm nicht gestartet: {}", f.display())); }
    ok
}
pub fn init() {
    if !supported() { return; }
    tokio::spawn(async {
        tokio::time::sleep(Duration::from_secs(15)).await;
        loop { check(false).await; tokio::time::sleep(Duration::from_secs(6 * 3600)).await; }
    });
}
