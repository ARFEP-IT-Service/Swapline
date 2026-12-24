// Updates für Claude Code: fragt bei Anthropic (downloads.claude.ai, dieselbe Quelle wie das Installationsprogramm) nur die
// neueste Versionsnummer ab, beim Start und alle 6 Stunden. Gemeldet wird in der Oberfläche; installiert wird erst auf Klick
// und nur über Claude Code selbst (`claude install latest`, bei npm/WinGet `claude update`) – Swapline lädt nichts herunter.
use crate::app::{app, emit, tr};
use crate::util::{home, js_slice, log};
use serde_json::{Value, json};
use std::time::Duration;

const LATEST: &str = "https://downloads.claude.ai/claude-code-releases/latest";

pub fn state() -> Value { let s = app().st.lock().unwrap().cc_update.clone(); if s.is_object() { s } else { json!({ "status": "idle" }) } }
fn set_state(v: Value) { app().st.lock().unwrap().cc_update = v.clone(); emit("claudeUpdate:status", v); }
fn busy() -> bool { ["checking", "installing"].contains(&state()["status"].as_str().unwrap_or("")) }

// „2.1.352 (Claude Code)“ oder „2.1.358“ → Versionsnummer, sonst nichts
fn version_of(s: &str) -> Option<String> {
    let v = s.split_whitespace().next()?;
    let parts: Vec<&str> = v.split('.').collect();
    (v.len() <= 20 && parts.len() == 3 && parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))).then(|| v.to_string())
}
async fn installed() -> Option<String> {
    let (code, out, _) = crate::claude::run(&crate::store::default_profile(), &["--version"], Duration::from_secs(30)).await;
    if code == 0 { version_of(&out) } else { None }
}
async fn latest() -> Result<String, String> {
    let r = crate::http::get(LATEST, "text/plain", 1024, Duration::from_secs(30), &|_| true).await?;
    if r.status != 200 { return Err(format!("downloads.claude.ai: HTTP {}", r.status)); }
    version_of(&String::from_utf8_lossy(&r.body)).ok_or_else(|| tr("Update-Informationen nicht lesbar", "Could not read update information"))
}
pub async fn check(manual: bool) {
    if (!manual && crate::store::settings()["updateMode"] == "off") || busy() { return; }
    if crate::claude::exe().is_none() { return set_state(json!({ "status": "error", "error": crate::claude::missing() })); }
    set_state(json!({ "status": "checking" }));
    let Some(cur) = installed().await else { return set_state(json!({ "status": "error", "error": tr("Version von Claude Code nicht lesbar", "Could not read the Claude Code version") })) };
    set_state(match latest().await {
        Err(e) => json!({ "status": "error", "current": cur, "error": js_slice(&e, 200) }),
        Ok(v) if crate::update::newer(&v, &cur) => json!({ "status": "available", "current": cur, "version": v }),
        Ok(_) => json!({ "status": "latest", "current": cur }),
    });
}
fn is_native(exe: &str) -> bool { exe.to_lowercase().starts_with(&format!("{}\\.local\\bin\\", home()).to_lowercase()) }
fn plain(s: &str) -> String {
    let mut out = String::new(); let mut it = s.chars();
    while let Some(c) = it.next() {
        if c == '\u{1b}' { for d in it.by_ref() { if d.is_ascii_alphabetic() { break; } } } else if !c.is_control() || c == '\n' { out.push(c); }
    }
    out.lines().map(str::trim).filter(|l| !l.is_empty()).next_back().unwrap_or("").to_string()
}
// Nur auf Klick. Laufende Chats arbeiten mit der alten Version zu Ende, neue Starts nehmen die neue.
pub fn install() -> bool {
    let st = state();
    if st["status"] != "available" { return false; }
    let Some(exe) = crate::claude::exe() else { return false };
    let (cur, want) = (st["current"].as_str().unwrap_or("").to_string(), st["version"].clone());
    set_state(json!({ "status": "installing", "current": cur, "version": want }));
    tokio::spawn(async move {
        let args: &[&str] = if is_native(&exe) { &["install", "latest"] } else { &["update"] };
        let (code, out, err) = crate::claude::run(&crate::store::default_profile(), args, Duration::from_secs(900)).await;
        crate::claude::forget_exe();
        match installed().await {
            Some(now) if crate::update::newer(&now, &cur) => {
                app().st.lock().unwrap().model_cache.clear(); // neue Version, neue Modelle und Befehle
                set_state(json!({ "status": "updated", "current": now }));
            }
            _ => {
                let why = [plain(&err), plain(&out)].into_iter().find(|s| !s.is_empty()).unwrap_or_else(|| format!("Code {code}"));
                log(&format!("Claude-Code-Update: {}", js_slice(&why, 300)));
                set_state(json!({ "status": "error", "current": cur, "error": js_slice(&why, 200) }));
            }
        }
    });
    true
}
pub fn init() {
    if crate::test_mode() { return; }
    tokio::spawn(async {
        tokio::time::sleep(Duration::from_secs(20)).await;
        loop { check(false).await; tokio::time::sleep(Duration::from_secs(6 * 3600)).await; }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn versions() {
        assert_eq!(version_of("2.1.352 (Claude Code)\r\n").as_deref(), Some("2.1.352"));
        assert_eq!(version_of("2.1.358").as_deref(), Some("2.1.358"));
        for bad in ["", "<html>", "2.1", "2.1.x", "2..1"] { assert_eq!(version_of(bad), None); }
        assert!(crate::update::newer("2.1.358", "2.1.352") && !crate::update::newer("2.1.352", "2.1.352") && !crate::update::newer("2.1.99", "2.1.352"));
        assert_eq!(plain("a\n\u{1b}[31mFehler\u{1b}[0m\n\n"), "Fehler");
    }
}
