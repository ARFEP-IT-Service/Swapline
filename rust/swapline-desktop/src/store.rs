// Gespeicherter Stand: %APPDATA%\Swapline\swapline.json – dieselbe Datei und dasselbe Format wie die Electron-Version
// (Konten, Projekte, Favoriten, Einstellungen, Fernzugriff). Im Speicher zwischengehalten, bei jeder Änderung geschrieben.
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::Mutex;

pub const UPDATE_MODES: [&str; 3] = ["notify", "auto", "off"];

// Testläufe aus dem Quellcode: SWAPLINE_PROFILE=<Name> nutzt einen eigenen Datenordner (nur im Debug-Build)
pub fn data_dir() -> PathBuf {
    let base = PathBuf::from(std::env::var("APPDATA").unwrap_or_else(|_| format!("{}\\AppData\\Roaming", crate::util::home())));
    if cfg!(debug_assertions) { if let Ok(p) = std::env::var("SWAPLINE_PROFILE") { if !p.is_empty() { return base.join(format!("Swapline-{p}")); } } }
    base.join("Swapline")
}
fn file() -> PathBuf { data_dir().join("swapline.json") }

static STORE: Mutex<Option<Value>> = Mutex::new(None);

fn defaults() -> Value {
    json!({
        "profiles": [{ "id": "default", "name": "Standard", "color": "#1581FF", "configDir": format!("{}\\.claude", crate::util::home()), "isDefault": true }],
        "activeProfileId": "default", "favorites": [], "usage": {},
        "settings": { "model": "", "permissionMode": "default", "claudePath": "", "theme": "system" },
    })
}

// Ergänzungen und Umstellungen wie getStore() in der Electron-Version
fn normalize(s: &mut Value) {
    if !s.is_object() { *s = defaults(); }
    let o = s.as_object_mut().unwrap();
    if !o.get("usage").map(|u| u.is_object()).unwrap_or(false) { o.insert("usage".into(), json!({})); }
    for flag in ["costFixV1", "costFixV2"] {
        if o.get(flag) != Some(&Value::Bool(true)) {
            if let Some(Value::Object(u)) = o.get_mut("usage") { for v in u.values_mut() { if let Value::Object(m) = v { m.remove("costUsd"); m.remove("days"); } } }
            o.insert(flag.into(), json!(true));
        }
    }
    for (k, d) in [("sessionCost", json!({})), ("projects", json!([])), ("projectGroups", json!([])), ("favorites", json!([]))] {
        let ok = match (&d, o.get(k)) { (Value::Object(_), Some(Value::Object(_))) | (Value::Array(_), Some(Value::Array(_))) => true, _ => false };
        if !ok { o.insert(k.into(), d); }
    }
    if !o.get("activeProjectId").and_then(|v| v.as_str()).map(|v| !v.is_empty()).unwrap_or(false) { o.insert("activeProjectId".into(), json!("all")); }
    if !o.get("settings").map(|v| v.is_object()).unwrap_or(false) { o.insert("settings".into(), json!({ "model": "", "permissionMode": "default", "claudePath": "" })); }
    let st = o.get_mut("settings").unwrap().as_object_mut().unwrap();
    let mode = st.get("updateMode").and_then(|v| v.as_str()).unwrap_or("");
    if !UPDATE_MODES.contains(&mode) { let m = if st.get("autoUpdate") == Some(&Value::Bool(false)) { "off" } else { "notify" }; st.insert("updateMode".into(), json!(m)); }
    st.remove("autoUpdate");
}

fn save(s: &Value) {
    let _ = std::fs::create_dir_all(data_dir());
    let tmp = file().with_extension("json.tmp");
    if std::fs::write(&tmp, serde_json::to_string_pretty(s).unwrap_or_default()).is_ok() { let _ = std::fs::rename(&tmp, file()); }
}

pub fn get() -> Value {
    let mut g = STORE.lock().unwrap();
    if g.is_none() {
        let mut s: Value = std::fs::read_to_string(file()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
        let fresh = s.is_null();
        normalize(&mut s);
        if fresh { save(&s); }
        *g = Some(s);
    }
    g.clone().unwrap()
}

// Was Geräte im Fernzugriff vom Stand sehen – ändert es sich, holen sie den Stand neu
fn device_sig(s: &Value) -> String {
    let pick = |k: &str, f: &dyn Fn(&Value) -> Value| s.get(k).and_then(|a| a.as_array()).map(|a| a.iter().map(f).collect::<Vec<_>>()).unwrap_or_default();
    json!([
        pick("profiles", &|p| json!([p["id"], p["name"], p["color"]])),
        s["projects"], s["projectGroups"], s["favorites"],
        s.pointer("/remoteHost/devices").and_then(|d| d.as_array()).map(|a| a.iter().map(|d| json!([d["id"], d["allowBypass"], d["allowBang"], d["allowProjects"], d["allowServers"], d["scope"]])).collect::<Vec<_>>()),
        pick("sshServers", &|x| json!([x["id"], x["name"], x["color"]])),
    ]).to_string()
}

pub fn update<R>(f: impl FnOnce(&mut Value) -> R) -> (Value, R) {
    get();
    let (s, r, changed) = {
        let mut g = STORE.lock().unwrap();
        let s = g.as_mut().unwrap();
        let before = device_sig(s);
        let r = f(s);
        save(s);
        let changed = device_sig(s) != before;
        (s.clone(), r, changed)
    };
    if changed { crate::host::store_changed_soon(); }
    (s, r)
}
pub fn set(f: impl FnOnce(&mut Value)) -> Value { update(f).0 }

pub fn profile(id: &Value) -> Option<Value> {
    let id = id.as_str()?;
    get()["profiles"].as_array()?.iter().find(|p| p["id"].as_str() == Some(id)).cloned()
}
pub fn default_profile() -> Value { get()["profiles"].as_array().and_then(|a| a.iter().find(|p| p["isDefault"] == json!(true)).cloned()).unwrap_or_else(|| json!({ "isDefault": true })) }
pub fn settings() -> Value { get()["settings"].clone() }
