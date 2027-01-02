// Erlaubte Arbeitsordner und Prüfung von Eingaben aus der Oberfläche (Namen, Farben, Bilder, Chat-Daten).
// Erlaubt ist, was der Hauptprozess selbst über einen Dialog, ein Projekt, einen Favoriten oder den Verlauf von Claude Code
// gesehen hat (knownFolders) – gespeichert, damit wiederhergestellte Chats nach einem Neustart gültig bleiben.
use crate::util::{folder_key, home, is_dir};
use regex::Regex;
use serde_json::{Value, json};
use std::sync::LazyLock;

pub const MODES: [&str; 4] = ["default", "acceptEdits", "plan", "bypassPermissions"];
pub const EFFORTS: [&str; 6] = ["", "low", "medium", "high", "xhigh", "max"];
pub static UUID_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$").unwrap());
static MODEL_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^[a-z0-9][a-z0-9._:/\-\[\]]{0,99}$").unwrap());
static ICON_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^data:image/(png|jpeg|webp|gif|svg\+xml|x-icon);base64,[A-Za-z0-9+/]+=*$").unwrap());
pub const ICON_MAX: usize = 512 * 1024;

pub fn is_model(v: &Value) -> bool { match v { Value::Null => true, Value::String(s) => s.is_empty() || MODEL_RE.is_match(s), _ => false } }
pub fn is_uuid(v: &Value) -> bool { v.as_str().map(|s| UUID_RE.is_match(s)).unwrap_or(false) }

// Name: ohne Steuerzeichen und " < > | & ^ %, höchstens 40 Zeichen
pub fn clean_name(v: &Value, fallback: &str) -> String {
    let s: String = v.as_str().unwrap_or("").chars().filter(|c| !(c.is_control() || "\"<>|&^%".contains(*c))).collect();
    let s = crate::util::js_slice(s.trim(), 40).to_string();
    if s.is_empty() { fallback.to_string() } else { s }
}
pub fn clean_color(v: &Value, fallback: &str) -> String {
    match v.as_str() { Some(s) if s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit()) => s.to_string(), _ => fallback.to_string() }
}
pub fn clean_icon(v: &Value) -> Option<String> {
    v.as_str().filter(|s| s.len() as f64 <= ICON_MAX as f64 * 1.4 && ICON_RE.is_match(s)).map(String::from)
}
pub fn rand_id(prefix: &str) -> String { format!("{prefix}{}", crate::util::random_hex(4)) }

pub fn remember_folder(p: &str) {
    if !is_dir(p) { return; }
    let k = folder_key(p);
    let s = crate::store::get();
    if s["knownFolders"].as_array().map(|a| a.iter().any(|x| folder_key(x.as_str().unwrap_or("")) == k)).unwrap_or(false) { return; }
    let r = crate::util::resolve(p).to_string_lossy().into_owned();
    crate::store::set(|s| {
        if !s["knownFolders"].is_array() { s["knownFolders"] = json!([]); }
        s["knownFolders"].as_array_mut().unwrap().push(json!(r));
    });
}
pub fn is_allowed_cwd(p: &str) -> bool {
    if !is_dir(p) { return false; }
    let s = crate::store::get();
    let k = folder_key(p);
    let has = |list: &Value, field: Option<&str>| list.as_array().map(|a| a.iter().any(|x| {
        let v = match field { Some(f) => x[f].as_str().unwrap_or(""), None => x.as_str().unwrap_or("") };
        !v.is_empty() && folder_key(v) == k
    })).unwrap_or(false);
    k == folder_key(&home()) || has(&s["knownFolders"], None) || has(&s["projects"], Some("cwd")) || has(&s["favorites"], Some("path"))
}
pub fn allowed_folders() -> Vec<String> {
    let s = crate::store::get();
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    let list: Vec<String> = s["knownFolders"].as_array().cloned().unwrap_or_default().iter().filter_map(|x| x.as_str().map(String::from))
        .chain(s["projects"].as_array().cloned().unwrap_or_default().iter().map(|x| x["cwd"].as_str().unwrap_or("").to_string()))
        .chain(s["favorites"].as_array().cloned().unwrap_or_default().iter().map(|x| x["path"].as_str().unwrap_or("").to_string())).collect();
    for p in list {
        if p.is_empty() || !seen.insert(folder_key(&p)) || !is_dir(&p) { continue; }
        out.push(p);
        if out.len() >= 300 { break; }
    }
    out
}

// Tab-Daten aus der Oberfläche werden vollständig geprüft, bevor Claude gestartet wird
pub fn valid_tab(t: &Value) -> Option<crate::core::Tab> {
    let o = t.as_object()?;
    let id = o.get("id")?.as_str().filter(|i| i.len() >= 6 && i.len() <= 40 && i.chars().all(|c| c.is_ascii_alphanumeric()))?;
    crate::store::profile(o.get("profileId").unwrap_or(&Value::Null))?;
    let sid = match o.get("sessionId") { None | Some(Value::Null) => None, Some(v) if is_uuid(v) => v.as_str().map(String::from), _ => return None };
    let model = o.get("model").cloned().unwrap_or(Value::Null);
    let effort = o.get("effort").and_then(|v| v.as_str()).unwrap_or("");
    let mode = o.get("permissionMode").and_then(|v| v.as_str()).filter(|m| !m.is_empty()).unwrap_or("default");
    if !is_model(&model) || !EFFORTS.contains(&effort) || !MODES.contains(&mode) { return None; }
    let cwd = o.get("cwd").and_then(|v| v.as_str()).unwrap_or("");
    if !cwd.is_empty() && !is_allowed_cwd(cwd) { return None; }
    let resume_at = match o.get("resumeAt") { None | Some(Value::Null) => None, Some(v) if sid.is_some() && is_uuid(v) => v.as_str().map(String::from), _ => return None };
    Some(crate::core::Tab { id: id.into(), profile_id: o["profileId"].as_str().unwrap_or("").into(), ssh: None, cwd: cwd.into(), session_id: sid,
        model: model.as_str().unwrap_or("").into(), effort: effort.into(), permission_mode: mode.into(), resume_at })
}
