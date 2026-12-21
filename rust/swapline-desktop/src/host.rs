// Fernzugriff – Haupt-PC: nimmt Verbindungen gekoppelter Geräte an (TLS 1.2 mit vorab geteiltem Schlüssel je Gerät,
// ECDHE-PSK-CHACHA20-POLY1305, wie src/remote.js) und führt deren Anfragen mit denselben Prüfungen aus wie lokale Eingaben –
// aber nur Chat-Kanäle (plus freigegebene Rechte). Dazu der Vermittler (Steuerverbindung nach außen, HMAC je Gerät).
use crate::app::{app, emit, jstr, tr, tr3};
use crate::folders::{clean_color, clean_name, is_model, is_uuid, EFFORTS, MODES};
use crate::ipc::Caller;
use crate::util::{folder_key, hmac_hex, host_name, js_slice, log, now_ms, random_bytes, random_hex, read_line, same_ct, sha256};
use openssl::ssl::{Ssl, SslContext, SslMethod, SslVersion};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::pin::Pin;
use std::sync::OnceLock;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot};
use tokio::task::AbortHandle;

pub const DEFAULT_PORT: u16 = 47820;
pub const RELAY_DEFAULT_PORT: u16 = 47821;
const MAX_FRAME: usize = 48 * 1024 * 1024;
const PAIR_TTL: u64 = 5 * 60 * 1000;
const FAIL_WINDOW: u64 = 10 * 60 * 1000;
const FAIL_LIMIT: usize = 10;
const B32: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

pub struct Pairing { key: Vec<u8>, dial_key: String, expires: u64 }
pub struct Conn { cid: u64, tx: mpsc::UnboundedSender<String>, reader: Option<AbortHandle>, _kill: oneshot::Sender<()> }
impl Drop for Conn { fn drop(&mut self) { if let Some(r) = &self.reader { r.abort(); } } }
#[derive(Default)]
pub struct HostState {
    pub running: bool,
    pub port: Option<u16>,
    pairing: Option<Pairing>,
    conns: HashMap<String, Conn>,
    fails: HashMap<String, Vec<u64>>,
    listener: Option<AbortHandle>,
    pub relay_state: (String, String),
    relay_task: Option<AbortHandle>,
}
pub struct PairWindow { pub info: Value, done: Option<oneshot::Sender<Value>> }

pub fn b32encode(buf: &[u8]) -> String {
    let (mut bits, mut value, mut out) = (0u32, 0u32, String::new());
    for &b in buf {
        value = (value << 8) | b as u32; bits += 8;
        while bits >= 5 { out.push(B32[((value >> (bits - 5)) & 31) as usize] as char); bits -= 5; }
        value &= (1 << bits) - 1;
    }
    if bits > 0 { out.push(B32[((value << (5 - bits)) & 31) as usize] as char); }
    out
}
pub fn b32decode(s: &str) -> Option<Vec<u8>> {
    let clean: String = s.to_uppercase().chars().filter(|c| !c.is_whitespace() && *c != '-').map(|c| match c { 'O' => '0', 'I' | 'L' => '1', x => x }).collect();
    let (mut bits, mut value, mut out) = (0u32, 0u32, Vec::new());
    for ch in clean.bytes() {
        let i = B32.iter().position(|&b| b == ch)? as u32;
        value = (value << 5) | i; bits += 5;
        if bits >= 8 { out.push(((value >> (bits - 8)) & 255) as u8); bits -= 8; }
        value &= (1 << bits) - 1;
    }
    Some(out)
}
pub fn hex_n(s: &str, n: usize) -> bool { s.len() == n && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) }
fn tab_id_ok(v: &Value) -> Option<&str> { v.as_str().filter(|t| t.len() >= 6 && t.len() <= 23 && t.chars().all(|c| c.is_ascii_alphanumeric())) }

// ---------- Geräte ----------
pub fn devices() -> Vec<Value> { crate::store::get().pointer("/remoteHost/devices").and_then(|d| d.as_array()).cloned().unwrap_or_default() }
pub fn device(id: &str) -> Option<Value> { devices().into_iter().find(|d| d["id"] == id) }
pub fn save_devices(list: Vec<Value>) {
    crate::store::set(|s| {
        if !s["remoteHost"].is_object() { s["remoteHost"] = json!({ "enabled": false, "port": DEFAULT_PORT }); }
        s["remoteHost"]["devices"] = json!(list);
    });
}
fn decrypt_key(v: &Value) -> Option<String> { v.as_str().and_then(|s| crate::crypt::decrypt(s).ok()) }

// ---------- Ereignisse an Geräte ----------
pub fn push(dev_id: &str, kind: &str, data: Value) {
    if let Some(c) = app().st.lock().unwrap().host.conns.get(dev_id) { let _ = c.tx.send(json!({ "t": "evt", "kind": kind, "data": data }).to_string()); }
}
pub fn broadcast(kind: &str, data: Value) {
    let line = json!({ "t": "evt", "kind": kind, "data": data }).to_string();
    for c in app().st.lock().unwrap().host.conns.values() { let _ = c.tx.send(line.clone()); }
}
pub fn connected(dev_id: &str) -> bool { app().st.lock().unwrap().host.conns.contains_key(dev_id) }
// Ereignis eines Haupt-PC-Chats an beigetretene Geräte (außer an den Absender, der es schon anzeigt)
pub fn push_attached(host_tab: &str, msg: &Value, except: Option<&str>) {
    let targets: Vec<String> = app().st.lock().unwrap().attach_of.iter().filter(|(k, v)| *v == host_tab && Some(k.as_str()) != except).map(|(k, _)| k.clone()).collect();
    for k in targets { if let Some((d, t)) = k.split_once(':') { push(d, "claude", json!({ "tabId": t, "msg": msg })); } }
}
// Stand geändert (Konten, Projekte …): Geräte holen ihn neu
pub fn store_changed_soon() {
    let Some(a) = crate::app::try_app() else { return };
    let seq = { let mut st = a.st.lock().unwrap(); st.store_gen += 1; st.store_gen };
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        if app().st.lock().unwrap().store_gen == seq { broadcast("store-changed", Value::Null); }
    });
}

// ---------- Freigabe je Gerät ----------
// { profiles: null | [Konto-IDs], projects: null | [Projekt-IDs], chats: [Session-IDs] } – bei jeder Anfrage durchgesetzt
pub fn scope_of(dev: &Value) -> Value {
    let sc = &dev["scope"];
    json!({ "profiles": sc.get("profiles").cloned().unwrap_or(Value::Null), "projects": sc.get("projects").cloned().unwrap_or(Value::Null), "chats": sc.get("chats").cloned().filter(|c| c.is_array()).unwrap_or(json!([])) })
}
fn ids(v: &Value) -> Vec<String> { v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default() }
pub fn content_limited(dev: &Value) -> bool { !scope_of(dev)["projects"].is_null() }
fn device_limited(dev: &Value) -> bool { let sc = scope_of(dev); !sc["profiles"].is_null() || !sc["projects"].is_null() }
pub fn profile_allowed(dev: &Value, id: &Value) -> bool {
    crate::store::profile(id).is_some() && { let p = &scope_of(dev)["profiles"]; p.is_null() || ids(p).iter().any(|x| Some(x.as_str()) == id.as_str()) }
}
fn project_folders(dev: &Value) -> Vec<String> {
    let allowed = ids(&scope_of(dev)["projects"]);
    crate::store::get()["projects"].as_array().cloned().unwrap_or_default().iter().filter(|p| !jstr(p, "cwd").is_empty() && allowed.contains(&jstr(p, "id"))).map(|p| jstr(p, "cwd")).collect()
}
fn folder_allowed(dev: &Value, cwd: &str) -> bool {
    if !content_limited(dev) { return true; }
    if cwd.is_empty() { return false; }
    let k = folder_key(cwd);
    project_folders(dev).iter().any(|f| { let fk = folder_key(f); k == fk || k.starts_with(&format!("{fk}\\")) })
}
fn history_allowed(dev: &Value, h: &Value) -> bool {
    !content_limited(dev) || ids(&scope_of(dev)["chats"]).contains(&jstr(h, "sessionId")) || folder_allowed(dev, &jstr(h, "cwd"))
}
fn session_allowed(dev: &Value, profile_id: &Value, session_id: &Value) -> bool {
    if !profile_allowed(dev, profile_id) { return false; }
    if !content_limited(dev) { return true; }
    let sid = session_id.as_str().unwrap_or("");
    if ids(&scope_of(dev)["chats"]).iter().any(|c| c == sid) { return true; }
    let Some(p) = crate::store::profile(profile_id) else { return false };
    match crate::sessions::session_cwd(&p, sid) { Some(c) => folder_allowed(dev, &c), None => false }
}
fn clean_scope(sc: &Value) -> Option<Value> {
    if !sc.is_object() { return None; }
    let st = crate::store::get();
    let list = |v: Option<&Value>, valid: &dyn Fn(&str) -> bool| -> Option<Value> {
        match v { Some(Value::Null) => Some(Value::Null), Some(Value::Array(a)) => {
            let mut seen = Vec::new();
            for x in a.iter().filter_map(|x| x.as_str()) { if valid(x) && !seen.contains(&x.to_string()) { seen.push(x.to_string()); } }
            seen.truncate(500); Some(json!(seen)) }, _ => None }
    };
    let has = |k: &str, id: &str| st[k].as_array().map(|a| a.iter().any(|p| p["id"] == id)).unwrap_or(false);
    let profiles = list(sc.get("profiles"), &|id| has("profiles", id))?;
    let projects = list(sc.get("projects"), &|id| has("projects", id))?;
    let chats = list(Some(sc.get("chats").unwrap_or(&json!([]))), &|id| crate::folders::UUID_RE.is_match(id)).filter(|c| c.is_array())?;
    Some(json!({ "profiles": profiles, "projects": projects, "chats": chats }))
}
fn not_allowed() -> String { tr("Auf dem Haupt-PC nicht erlaubt (nur Chats)", "Not allowed on the host PC (chats only)") }
fn not_shared() -> String { tr("Für dieses Gerät nicht freigegeben", "Not shared with this device") }

// ---------- Offene Chats: Geräte sehen sie und können live beitreten ----------
fn clean_open_tab(t: &Value) -> Option<Value> {
    let id = t["id"].as_str().filter(|i| i.len() >= 6 && i.len() <= 40 && i.chars().all(|c| c.is_ascii_alphanumeric()))?;
    crate::store::profile(&t["profileId"])?;
    let projects = crate::store::get()["projects"].clone();
    let pid = t["projectId"].as_str().filter(|p| projects.as_array().map(|a| a.iter().any(|x| x["id"] == *p)).unwrap_or(false));
    Some(json!({ "id": id, "title": js_slice(t["title"].as_str().unwrap_or(""), 200), "profileId": t["profileId"],
        "cwd": if crate::util::is_dir(t["cwd"].as_str().unwrap_or("")) { t["cwd"].clone() } else { json!("") },
        "sessionId": if is_uuid(&t["sessionId"]) { t["sessionId"].clone() } else { Value::Null },
        "model": if is_model(&t["model"]) { json!(t["model"].as_str().unwrap_or("")) } else { json!("") },
        "effort": if EFFORTS.contains(&t["effort"].as_str().unwrap_or("")) { json!(t["effort"].as_str().unwrap_or("")) } else { json!("") },
        "permissionMode": if MODES.contains(&t["permissionMode"].as_str().unwrap_or("")) { t["permissionMode"].clone() } else { json!("default") },
        "running": t["running"].as_bool().unwrap_or(false), "updated": t["updated"].as_f64().unwrap_or(0.0), "preview": js_slice(t["preview"].as_str().unwrap_or(""), 200), "projectId": pid }))
}
pub fn publish_tabs(list: &Value) -> Value {
    let Some(l) = list.as_array() else { return json!(false) };
    let clean: Vec<Value> = l.iter().take(200).filter_map(clean_open_tab).collect();
    app().st.lock().unwrap().open_tabs = clean;
    push_open_tabs();
    json!(true)
}
// Chats, die ein Gerät auf diesem PC führt, auch den ANDEREN Geräten anbieten
fn device_chats_for(dev_id: &str) -> Vec<Value> {
    let st = app().st.lock().unwrap();
    st.remote_tabs.iter().filter_map(|(h, (d, _))| {
        let s = st.sessions.get(h)?;
        if d == dev_id || s.tab.ssh.is_some() { return None; }
        let i = st.device_chat_info.get(h).cloned().unwrap_or_default();
        let t = &s.tab;
        Some(json!({ "id": h, "title": if i.title.is_empty() { "Chat".into() } else { i.title }, "profileId": t.profile_id, "cwd": t.cwd, "sessionId": t.session_id, "model": t.model, "effort": t.effort,
            "permissionMode": t.permission_mode, "running": s.busy, "updated": i.updated, "preview": i.preview, "projectId": null }))
    }).collect()
}
pub fn open_tabs_for(dev: &Value) -> Vec<Value> {
    let limited = content_limited(dev);
    let shared = ids(&scope_of(dev)["projects"]);
    let visible = |t: &Value| profile_allowed(dev, &t["profileId"]) && (!limited || (if t["sessionId"].is_string() { session_allowed(dev, &t["profileId"], &t["sessionId"]) } else { folder_allowed(dev, &jstr(t, "cwd")) }));
    let own = app().st.lock().unwrap().open_tabs.clone();
    own.into_iter().chain(device_chats_for(&jstr(dev, "id"))).filter(|t| visible(t)).map(|mut t| {
        if limited && t["projectId"].is_string() && !shared.contains(&jstr(&t, "projectId")) { t["projectId"] = Value::Null; }
        t
    }).collect()
}
pub fn push_open_tabs() { for d in devices() { let id = jstr(&d, "id"); if connected(&id) { push(&id, "tabs", json!(open_tabs_for(&d))); } } }
pub fn schedule_push_open_tabs() {
    let seq = { let mut st = app().st.lock().unwrap(); st.tabs_gen += 1; st.tabs_gen };
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if app().st.lock().unwrap().tabs_gen == seq { push_open_tabs(); }
    });
}
fn attach(dev_id: &str, dev_tab: &str, host_tab: &str) { app().st.lock().unwrap().attach_of.insert(format!("{dev_id}:{dev_tab}"), host_tab.to_string()); }
fn detach_device(dev_id: &str) { app().st.lock().unwrap().attach_of.retain(|k, _| !k.starts_with(&format!("{dev_id}:"))); }
fn attached(dev_id: &str, dev_tab: &Value) -> Option<String> { app().st.lock().unwrap().attach_of.get(&format!("{dev_id}:{}", dev_tab.as_str().unwrap_or(""))).cloned() }

// Gerät-Chats im Fenster dieses PCs: Eckdaten (keine Inhalte) beim Start und beim Ende
fn device_chat_meta(dev: &Value, id: &str, t: &crate::core::Tab) -> Value {
    json!({ "id": id, "from": clean_name(&dev["name"], "?"), "deviceId": dev["id"], "profileId": t.profile_id, "cwd": t.cwd, "sessionId": t.session_id, "model": t.model, "effort": t.effort, "permissionMode": t.permission_mode })
}
fn device_chat_closed(id: &str) { app().st.lock().unwrap().device_chat_info.remove(id); emit("remote:deviceChatClosed", json!({ "id": id })); schedule_push_open_tabs(); }
pub fn device_chats() -> Value {
    let st = app().st.lock().unwrap();
    let devs = devices();
    json!(st.remote_tabs.iter().filter_map(|(k, (d, _))| { let s = st.sessions.get(k)?; let dev = devs.iter().find(|x| x["id"] == *d)?; Some(device_chat_meta(dev, k, &s.tab)) }).collect::<Vec<_>>())
}
fn host_tab_id(dev: &Value, id: &Value) -> Option<String> {
    let t = tab_id_ok(id)?;
    let h = format!("r{}{t}", jstr(dev, "id"));
    app().st.lock().unwrap().remote_tabs.insert(h.clone(), (jstr(dev, "id"), t.to_string()));
    Some(h)
}

// ---------- Was ein Gerät vom Haupt-PC sieht ----------
fn reach_addresses() -> Vec<String> {
    let virt = regex::Regex::new(r"(?i)vEthernet|WSL|Hyper-V|VirtualBox|VMware|Loopback|Docker|Radmin|Hamachi|ZeroTier").unwrap();
    let mut list: Vec<(u8, String)> = local_addresses().into_iter().map(|a| (if virt.is_match(&a.1) { 3 } else if a.2 { 1 } else { 0 }, a.0)).collect();
    if let Some(p) = app().st.lock().unwrap().public_addr.as_ref().and_then(|p| p["address"].as_str().map(String::from)) { list.push((2, p)); }
    list.sort_by_key(|a| a.0);
    list.into_iter().map(|a| a.1).take(6).collect()
}
// (Adresse, Name der Schnittstelle, Tailscale)
pub fn local_addresses() -> Vec<(String, String, bool)> {
    if_addrs::get_if_addrs().unwrap_or_default().into_iter().filter(|i| !i.is_loopback()).filter_map(|i| match i.ip() {
        std::net::IpAddr::V4(v) => { let [x, y, ..] = v.octets(); Some((v.to_string(), i.name.clone(), x == 100 && (64..=127).contains(&y))) }
        _ => None,
    }).collect()
}
fn relay_cfg() -> Option<(String, u16, String, String, String)> {
    let r = crate::store::get().pointer("/remoteHost/relay").cloned()?;
    if r["enabled"] != json!(true) || jstr(&r, "address").is_empty() || jstr(&r, "keyId").is_empty() || jstr(&r, "hostId").is_empty() { return None; }
    let key = decrypt_key(&r["keyEnc"])?;
    Some((jstr(&r, "address"), r["port"].as_u64().map(|p| p as u16).unwrap_or(RELAY_DEFAULT_PORT), jstr(&r, "keyId"), key, jstr(&r, "hostId")))
}
fn relay_reach(dev: &Value) -> Value {
    match (relay_cfg(), decrypt_key(&dev["dialKeyEnc"])) { (Some((a, p, _, _, h)), Some(k)) => json!({ "address": a, "port": p, "hostId": h, "dialKey": k }), _ => Value::Null }
}
fn remote_store_for(dev: &Value) -> Value {
    let s = crate::store::get();
    let v = dev["view"].clone();
    let limited = content_limited(dev);
    let profiles: Vec<Value> = s["profiles"].as_array().cloned().unwrap_or_default().into_iter().filter(|p| profile_allowed(dev, &p["id"])).map(|mut p| { p.as_object_mut().map(|o| o.remove("configDir")); p }).collect();
    let shared = ids(&scope_of(dev)["projects"]);
    let projects: Vec<Value> = s["projects"].as_array().cloned().unwrap_or_default().into_iter().filter(|p| !limited || shared.contains(&jstr(p, "id"))).collect();
    let has_p = |id: &Value| profiles.iter().any(|p| p["id"] == *id);
    let active = if has_p(&v["activeProfileId"]) { v["activeProfileId"].clone() } else if has_p(&s["activeProfileId"]) { s["activeProfileId"].clone() } else { profiles.first().map(|p| p["id"].clone()).unwrap_or(Value::Null) };
    let ap = &v["activeProjectId"];
    let active_project = if ap == "all" || projects.iter().any(|p| p["id"] == *ap) && ap.is_string() { ap.clone() } else { json!("all") };
    let groups: Vec<Value> = s["projectGroups"].as_array().cloned().unwrap_or_default().into_iter().filter(|g| projects.iter().any(|p| p["groupId"] == g["id"])).collect();
    let pick = |k: &str, d: Value| if !v[k].is_null() { v[k].clone() } else if !s["settings"][k].is_null() { s["settings"][k].clone() } else { d };
    let servers: Vec<Value> = if dev["allowServers"] == json!(true) { crate::ssh::servers().iter().map(|x| json!({ "id": x["id"], "name": clean_name(&x["name"], "Server"), "color": x["color"].as_str().unwrap_or("#0EA5E9") })).collect() } else { vec![] };
    let new_chats = !limited || !project_folders(dev).is_empty();
    json!({
        "profiles": profiles, "activeProfileId": active, "favorites": if limited { json!([]) } else { s["favorites"].clone() }, "projects": projects, "projectGroups": groups,
        "activeProjectId": active_project, "scope": { "limited": limited, "accountsLimited": !scope_of(dev)["profiles"].is_null(), "newChats": new_chats },
        "usage": s["usage"], "settings": { "model": pick("model", json!("")), "effort": pick("effort", json!("")), "permissionMode": pick("permissionMode", json!("default")) },
        "allowedFolders": if limited { project_folders(dev) } else { crate::folders::allowed_folders() }, "hostName": host_name(), "hostVersion": crate::VERSION,
        "allowBypass": dev["allowBypass"] == json!(true), "canEditProjects": dev["allowProjects"] == json!(true),
        "reach": { "addresses": reach_addresses(), "port": app().st.lock().unwrap().host.port, "relay": relay_reach(dev) }, "servers": servers,
    })
}
fn set_view(dev: &Value, patch: Value) {
    let id = jstr(dev, "id");
    save_devices(devices().into_iter().map(|mut d| { if d["id"] == id { if !d["view"].is_object() { d["view"] = json!({}); } for (k, v) in patch.as_object().cloned().unwrap_or_default() { d["view"][k] = v; } } d }).collect());
}
fn fresh(dev: &Value) -> Value { device(&jstr(dev, "id")).unwrap_or_else(|| dev.clone()) }

// Projekte des Haupt-PCs vom Gerät aus anlegen oder ändern – nur mit Freigabe „Projekte anlegen“
fn host_project_edit(dev: &Value, ch: &str, a: &Value) -> Result<Value, String> {
    if dev["allowProjects"] != json!(true) { return Err(not_allowed()); }
    let folders = if content_limited(dev) { project_folders(dev) } else { crate::folders::allowed_folders() };
    let ok_folder = |c: &Value| c.as_str().map(|c| c.is_empty() || folders.iter().any(|f| folder_key(f) == folder_key(c))).unwrap_or(false);
    let valid_group = |s: &Value, id: &Value| id.is_string() && s["projectGroups"].as_array().map(|g| g.iter().any(|x| x["id"] == *id)).unwrap_or(false);
    let limited = content_limited(dev);
    match ch {
        "projects:add" => {
            let cwd = a.get("cwd").cloned().unwrap_or(json!(""));
            if !ok_folder(&cwd) || (limited && cwd.as_str().unwrap_or("").is_empty()) { return Err(not_shared()); }
            let (_, new_id) = crate::store::update(|s| {
                if s["projects"].as_array().map(|p| p.len() >= 100).unwrap_or(false) { return None; }
                let id = crate::folders::rand_id("p-");
                let mut pr = json!({ "id": id, "name": clean_name(&a["name"], "Projekt"), "color": clean_color(&a["color"], "#1581FF"), "cwd": cwd });
                if valid_group(s, &a["groupId"]) { pr["groupId"] = a["groupId"].clone(); }
                s["projects"].as_array_mut().unwrap().push(pr);
                Some(id)
            });
            // eingeschränktes Gerät: neues Projekt gleich in seine Freigabe aufnehmen, sonst sähe es das Projekt nicht
            if let (Some(nid), true) = (new_id, limited) {
                let did = jstr(dev, "id");
                save_devices(devices().into_iter().map(|mut d| { if d["id"] == did { let mut sc = scope_of(&d); sc["projects"].as_array_mut().map(|p| p.push(json!(nid))); d["scope"] = sc; } d }).collect());
            }
        }
        "projects:update" => {
            let patch = if a["patch"].is_object() { a["patch"].clone() } else { json!({}) };
            if !remote_store_for(dev)["projects"].as_array().map(|p| p.iter().any(|x| x["id"] == a["id"])).unwrap_or(false) { return Err(not_shared()); }
            if patch.get("cwd").is_some() && (!ok_folder(&patch["cwd"]) || (limited && patch["cwd"].as_str().unwrap_or("").is_empty())) { return Err(not_shared()); }
            crate::store::set(|s| {
                let vg = valid_group(s, &patch["groupId"]);
                let Some(p) = s["projects"].as_array_mut().and_then(|l| l.iter_mut().find(|x| x["id"] == a["id"])) else { return };
                if patch.get("name").is_some() { p["name"] = json!(clean_name(&patch["name"], &jstr(p, "name"))); }
                if patch.get("color").is_some() { p["color"] = json!(clean_color(&patch["color"], &jstr(p, "color"))); }
                if patch.get("cwd").is_some() { p["cwd"] = patch["cwd"].clone(); }
                if patch.get("groupId").is_some() { if vg { p["groupId"] = patch["groupId"].clone(); } else { p.as_object_mut().map(|o| o.remove("groupId")); } }
            });
        }
        "projects:groupAdd" => { crate::store::set(|s| { if s["projectGroups"].as_array().map(|g| g.len() < 50).unwrap_or(false) { s["projectGroups"].as_array_mut().unwrap().push(json!({ "id": crate::folders::rand_id("g-"), "name": clean_name(&a["name"], "Ordner"), "color": clean_color(&a["color"], "#64748B") })); } }); }
        "projects:groupUpdate" => {
            let patch = if a["patch"].is_object() { a["patch"].clone() } else { json!({}) };
            crate::store::set(|s| { if let Some(g) = s["projectGroups"].as_array_mut().and_then(|l| l.iter_mut().find(|x| x["id"] == a["id"])) {
                if patch.get("name").is_some() { g["name"] = json!(clean_name(&patch["name"], &jstr(g, "name"))); }
                if patch.get("color").is_some() { g["color"] = json!(clean_color(&patch["color"], &jstr(g, "color"))); }
            } });
        }
        _ => {}
    }
    emit("store:changed", Value::Null);
    let mut out = remote_store_for(&fresh(dev));
    out["projectGroups"] = crate::store::get()["projectGroups"].clone(); // beim Bearbeiten alle Ordner zeigen
    Ok(out)
}

// Dateien von Geräten: in einem eigenen Ordner je Datei unter %TEMP%\swapline-uploads – nie in Projektordnern
const UPLOAD_MAX: usize = 25 * 1024 * 1024;
const UPLOAD_DAY: u64 = 500 * 1024 * 1024;
const UPLOAD_TOTAL: u64 = 2 * 1024 * 1024 * 1024;
fn upload_root() -> std::path::PathBuf { std::env::temp_dir().join("swapline-uploads") }
fn upload_name(n: &Value) -> String {
    let raw = n.as_str().unwrap_or("");
    let last = raw.rsplit(['\\', '/']).next().unwrap_or("");
    let cleaned: String = last.chars().map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c }).collect();
    let mut s = js_slice(cleaned.trim_end_matches(['.', ' ']).trim(), 120).to_string();
    if s.is_empty() || s.chars().all(|c| c == '.') { s = "datei".into(); }
    let re = regex::Regex::new(r"(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)").unwrap();
    if re.is_match(&s) { s = format!("_{s}"); }
    s
}
fn dir_size(d: &std::path::Path, depth: u8) -> u64 {
    let Ok(rd) = std::fs::read_dir(d) else { return 0 };
    rd.flatten().map(|e| { let p = e.path(); if p.is_dir() { if depth < 2 { dir_size(&p, depth + 1) } else { 0 } } else { std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0) } }).sum()
}
fn receive_upload(dev: &Value, a: &Value) -> Result<Value, String> {
    let data = a["data"].as_str().unwrap_or("");
    if data.len() > UPLOAD_MAX.div_ceil(3) * 4 + 4 || !crate::core::is_b64(data, true) { return Err(tr("Datei ungültig oder zu groß (höchstens 25 MB)", "File invalid or too large (max. 25 MB)")); }
    let buf = crate::util::b64_decode(data).unwrap_or_default();
    if buf.len() > UPLOAD_MAX { return Err(tr("Datei zu groß (höchstens 25 MB)", "File too large (max. 25 MB)")); }
    let name = upload_name(&a["name"]);
    let day = crate::util::today();
    let did = jstr(dev, "id");
    let today = app().st.lock().unwrap().upload_day.get(&did).filter(|u| u.0 == day).map(|u| u.1).unwrap_or(0);
    if today + buf.len() as u64 > UPLOAD_DAY { return Err(tr3("Tagesgrenze für Dateien erreicht (500 MB je Gerät)", "Daily file limit reached (500 MB per device)", "Günlük dosya sınırına ulaşıldı (cihaz başına 500 MB)")); }
    if let Ok(rd) = std::fs::read_dir(upload_root()) { for e in rd.flatten() { let p = e.path(); if p.is_dir() && crate::core::mtime_ms(&p).map(|m| now_ms() as f64 - m > 7.0 * 24.0 * 3600.0 * 1000.0).unwrap_or(false) { let _ = std::fs::remove_dir_all(&p); } } }
    if dir_size(&upload_root(), 0) + buf.len() as u64 > UPLOAD_TOTAL { return Err(tr3("Upload-Ordner ist voll (2 GB) – ältere Dateien werden nach 7 Tagen gelöscht", "Upload folder is full (2 GB) – older files are deleted after 7 days", "Yükleme klasörü dolu (2 GB) – eski dosyalar 7 gün sonra silinir")); }
    app().st.lock().unwrap().upload_day.insert(did, (day.clone(), today + buf.len() as u64));
    let dir = upload_root().join(format!("{day}-{}", random_hex(6)));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(&name);
    std::fs::OpenOptions::new().write(true).create_new(true).open(&file).and_then(|mut f| std::io::Write::write_all(&mut f, &buf)).map_err(|e| e.to_string())?;
    log(&format!("Fernzugriff: Datei von Gerät „{}“ empfangen: {name} ({} Bytes)", jstr(dev, "name"), buf.len()));
    Ok(json!({ "path": file.to_string_lossy(), "name": name, "size": buf.len() }))
}

async fn send_attached(dev: &Value, t: &Value, content: &Value) -> Result<Value, String> {
    let ht = open_tabs_for(dev).into_iter().find(|x| x["id"] == t["hostTab"]);
    let Some(ht) = ht else { return Err(tr("Dieser Chat ist am Haupt-PC nicht mehr offen oder nicht freigegeben", "This chat is no longer open on the host PC or not shared")) };
    let Some(tid) = tab_id_ok(&t["id"]).map(String::from) else { return Ok(json!(false)) };
    if !crate::core::valid_content(content) { return Ok(json!(false)); }
    let hid = jstr(&ht, "id");
    let did = jstr(dev, "id");
    attach(&did, &tid, &hid);
    let sid = app().st.lock().unwrap().sessions.get(&hid).and_then(|s| s.tab.session_id.clone()).map(Value::from).unwrap_or(ht["sessionId"].clone());
    let tab = json!({ "id": hid, "profileId": ht["profileId"], "cwd": ht["cwd"], "sessionId": sid, "model": ht["model"], "effort": ht["effort"], "permissionMode": ht["permissionMode"] });
    let ok = crate::sessions::session_send(Caller::Remote(dev.clone()), &json!({ "tab": tab, "content": content })).await?;
    if ok == json!(true) {
        let echo = json!({ "type": "swapline_user", "content": crate::sessions::user_echo(content), "from": dev["name"] });
        emit("claude:event", json!({ "tabId": hid, "msg": echo }));
        push_attached(&hid, &echo, Some(&format!("{did}:{tid}")));
        let owner = app().st.lock().unwrap().remote_tabs.get(&hid).cloned(); // Chat eines anderen Geräts: dessen Besitzer sieht es auch
        if let Some((od, ot)) = owner { if od != did { push(&od, "claude", json!({ "tabId": ot, "msg": echo })); } }
    }
    Ok(ok)
}

fn pending_of(id: &str) -> Value {
    let st = app().st.lock().unwrap();
    let Some(s) = st.sessions.get(id) else { return json!({ "running": false, "requests": [] }) };
    json!({ "running": s.busy, "requests": s.pending.iter().take(20).map(|(rid, p)| json!({ "type": "control_request", "request_id": rid,
        "request": { "subtype": "can_use_tool", "tool_name": p.tool_name, "input": p.input, "permission_suggestions": p.suggestions, "description": p.description } })).collect::<Vec<_>>() })
}

pub async fn host_dispatch(dev: Value, ch: &str, args: Vec<Value>) -> Result<Value, String> {
    let a0 = args.first().cloned().unwrap_or(Value::Null);
    let caller = Caller::Remote(dev.clone());
    let did = jstr(&dev, "id");
    let local = |c: &str, a: Vec<Value>| crate::ipc::call(caller.clone(), c.to_string(), a);
    match ch {
        "store:get" => Ok(remote_store_for(&dev)),
        "projects:add" | "projects:update" | "projects:groupAdd" | "projects:groupUpdate" => host_project_edit(&dev, ch, &a0),
        "profiles:setActive" => { if profile_allowed(&dev, &a0) { set_view(&dev, json!({ "activeProfileId": a0 })); } Ok(remote_store_for(&fresh(&dev))) }
        "projects:setActive" => {
            if a0 == "all" || remote_store_for(&dev)["projects"].as_array().map(|p| p.iter().any(|x| x["id"] == a0)).unwrap_or(false) { set_view(&dev, json!({ "activeProjectId": a0 })); }
            Ok(remote_store_for(&fresh(&dev)))
        }
        "settings:set" => {
            let mut ok = serde_json::Map::new();
            for (k, v) in a0.as_object().cloned().unwrap_or_default() {
                match k.as_str() {
                    "model" if is_model(&v) => { ok.insert(k, v); }
                    "effort" if EFFORTS.contains(&v.as_str().unwrap_or("?")) => { ok.insert(k, v); }
                    "permissionMode" if MODES.contains(&v.as_str().unwrap_or("?")) && (v != "bypassPermissions" || dev["allowBypass"] == json!(true)) => { ok.insert(k, v); }
                    _ => return Err(not_allowed()),
                }
            }
            set_view(&dev, Value::Object(ok));
            Ok(remote_store_for(&fresh(&dev)))
        }
        "profiles:status" | "ext:list" => { if !profile_allowed(&dev, &a0) { return Err(not_shared()); } local(ch, args).await }
        "profiles:models" => { if !profile_allowed(&dev, &a0["id"]) { return Err(not_shared()); } local(ch, args).await }
        "history:list" => { if !profile_allowed(&dev, &a0) { return Err(not_shared()); } Ok(json!(local(ch, args).await?.as_array().cloned().unwrap_or_default().into_iter().filter(|h| history_allowed(&dev, h)).collect::<Vec<_>>())) }
        "history:search" => { if !profile_allowed(&dev, &a0["profileId"]) { return Err(not_shared()); } Ok(json!(local(ch, args).await?.as_array().cloned().unwrap_or_default().into_iter().filter(|h| history_allowed(&dev, h)).collect::<Vec<_>>())) }
        "history:loadSession" => { if !session_allowed(&dev, &a0["profileId"], &a0["sessionId"]) { return Err(not_shared()); } local(ch, args).await }
        "task:readOutput" => {
            // eingeschränkte Geräte: nur Ausgaben aus ihren eigenen Chats
            let key = a0.as_str().map(folder_key).unwrap_or_default();
            if device_limited(&dev) {
                let st = app().st.lock().unwrap();
                if !st.remote_tabs.iter().any(|(k, (d, _))| *d == did && st.sessions.get(k).map(|s| s.outputs.contains(&key)).unwrap_or(false)) { return Err(not_shared()); }
            }
            local(ch, args).await
        }
        "tabs:list" => Ok(json!(open_tabs_for(&dev))),
        "session:attach" => {
            let ht = open_tabs_for(&dev).into_iter().find(|x| x["id"] == a0["hostTab"]);
            let (Some(ht), Some(t)) = (ht, tab_id_ok(&a0["tabId"])) else { return Ok(json!(false)) };
            attach(&did, t, &jstr(&ht, "id"));
            Ok(json!({ "running": app().st.lock().unwrap().sessions.get(&jstr(&ht, "id")).map(|s| s.busy).unwrap_or(false) }))
        }
        "files:upload" => receive_upload(&dev, &a0),
        "session:pending" => {
            let Some(t) = tab_id_ok(&a0["tabId"]) else { return Ok(json!(false)) };
            let own = format!("r{did}{t}");
            let id = attached(&did, &a0["tabId"]).or_else(|| app().st.lock().unwrap().remote_tabs.contains_key(&own).then_some(own));
            Ok(id.map(|i| pending_of(&i)).unwrap_or(json!({ "running": false, "requests": [] })))
        }
        "session:send" => {
            let t = a0["tab"].clone();
            if t["hostTab"].is_string() { return send_attached(&dev, &t, &a0["content"]).await; }
            if !profile_allowed(&dev, &t["profileId"]) { return Err(not_shared()); }
            if content_limited(&dev) {
                if t["sessionId"].is_string() {
                    if !session_allowed(&dev, &t["profileId"], &t["sessionId"]) { return Err(not_shared()); }
                    let cwd = crate::store::profile(&t["profileId"]).and_then(|p| crate::sessions::session_cwd(&p, t["sessionId"].as_str().unwrap_or(""))).unwrap_or_default();
                    if !cwd.is_empty() && !jstr(&t, "cwd").is_empty() && folder_key(&cwd) != folder_key(&jstr(&t, "cwd")) { return Err(not_shared()); }
                } else if !folder_allowed(&dev, &jstr(&t, "cwd")) { return Err(not_shared()); }
            }
            let Some(id) = host_tab_id(&dev, &t["id"]) else { return Ok(json!(false)) };
            let mut a = a0.clone();
            a["tab"]["id"] = json!(id);
            let ok = crate::sessions::session_send(caller.clone(), &a).await?;
            if ok == json!(true) { // im Fenster dieses PCs anzeigen: Chat (falls neu) und die Nachricht des Geräts
                let echo = json!({ "type": "swapline_user", "content": crate::sessions::user_echo(&a0["content"]), "from": dev["name"] });
                let txt = crate::sessions::ws(echo["content"]["text"].as_str().unwrap_or(""));
                let tab = {
                    let mut st = app().st.lock().unwrap();
                    let i = st.device_chat_info.entry(id.clone()).or_default();
                    if i.title.is_empty() { i.title = js_slice(&txt, 60).into(); }
                    i.preview = js_slice(&txt, 90).into(); i.updated = now_ms();
                    st.sessions.get(&id).map(|s| s.tab.clone())
                };
                if let Some(tab) = tab { emit("remote:deviceChat", device_chat_meta(&dev, &id, &tab)); }
                schedule_push_open_tabs();
                emit("claude:event", json!({ "tabId": id, "msg": echo }));
                push_attached(&id, &echo, None);
            }
            Ok(ok)
        }
        // „!“-Befehle laufen ohne Rückfrage – deshalb nur für Geräte mit dem eigenen Recht „!-Befehle“ (Standard: aus)
        "session:bash" => {
            if dev["allowBang"] != json!(true) { return Err(tr3("„!“-Befehle sind für dieses Gerät nicht freigegeben – am Haupt-PC in der Geräteliste „!-Befehle“ einschalten.", "“!” commands are not allowed for this device – turn on “! commands” for it in the device list on the host PC.", "“!” komutlarına bu cihaz için izin verilmiyor – ana bilgisayardaki cihaz listesinde “! komutları”nı açın.")); }
            let t = a0["tab"].clone();
            if t["hostTab"].is_string() {
                let ht = open_tabs_for(&dev).into_iter().find(|x| x["id"] == t["hostTab"]);
                let (Some(ht), Some(tid)) = (ht, tab_id_ok(&t["id"])) else { return Ok(json!(false)) };
                attach(&did, tid, &jstr(&ht, "id"));
                return Ok(crate::sessions::session_bash(&caller, &json!({ "tab": { "id": ht["id"], "profileId": ht["profileId"], "cwd": ht["cwd"], "sessionId": null, "model": "", "effort": "", "permissionMode": "default" }, "command": a0["command"] })));
            }
            if !profile_allowed(&dev, &t["profileId"]) || (content_limited(&dev) && !folder_allowed(&dev, &jstr(&t, "cwd"))) { return Err(not_shared()); }
            let Some(id) = host_tab_id(&dev, &t["id"]) else { return Ok(json!(false)) };
            let mut tab = t.clone();
            tab["id"] = json!(id); tab["sessionId"] = Value::Null; tab["permissionMode"] = json!("default");
            Ok(crate::sessions::session_bash(&caller, &json!({ "tab": tab, "command": a0["command"] })))
        }
        "server:call" => crate::ssh::server_call(&dev, &a0).await,
        "files:image" | "files:media" => {
            let limited = content_limited(&dev);
            let mut roots = if limited { project_folders(&dev) } else { crate::folders::allowed_folders() };
            let cwd = a0["cwd"].as_str().filter(|c| !c.is_empty() && if limited { folder_allowed(&dev, c) } else { crate::folders::is_allowed_cwd(c) }).unwrap_or("").to_string();
            if !cwd.is_empty() { roots.push(cwd.clone()); }
            let (path, media) = (a0["path"].clone(), ch == "files:media");
            Ok(tokio::task::spawn_blocking(move || if media { crate::core::read_media(&path, &cwd, &roots) } else { crate::core::read_image(&path, &cwd, &roots) }).await.unwrap_or(Value::Null))
        }
        "web:image" => Ok(crate::http::fetch_web_image(a0.as_str().unwrap_or_else(|| a0["url"].as_str().unwrap_or(""))).await),
        "session:bashStop" | "session:interrupt" => {
            let id = attached(&did, &a0).or_else(|| host_tab_id(&dev, &a0));
            match id { Some(i) => local(ch, vec![json!(i)]).await, None => Ok(json!(false)) }
        }
        "session:respond" => {
            let id = attached(&did, &a0["tabId"]).or_else(|| host_tab_id(&dev, &a0["tabId"]));
            let Some(i) = id else { return Ok(json!(false)) };
            let mut a = a0.clone(); a["tabId"] = json!(i);
            Ok(crate::sessions::session_respond(&caller, &a))
        }
        "session:restart" => { if attached(&did, &a0).is_some() { return Ok(json!(false)); } match host_tab_id(&dev, &a0) { Some(i) => { crate::sessions::stop_session(&i); Ok(json!(true)) } None => Ok(json!(false)) } }
        "session:confirmBypass" => { if attached(&did, &a0).is_some() { return Ok(json!(dev["allowBypass"] == json!(true))); } match host_tab_id(&dev, &a0) { Some(_) => Ok(json!(dev["allowBypass"] == json!(true))), None => Ok(json!(false)) } }
        "session:close" => {
            if attached(&did, &a0).is_some() { app().st.lock().unwrap().attach_of.remove(&format!("{did}:{}", a0.as_str().unwrap_or(""))); return Ok(json!(true)); } // nur austreten
            let Some(id) = host_tab_id(&dev, &a0) else { return Ok(json!(false)) };
            crate::sessions::stop_session(&id);
            app().st.lock().unwrap().remote_tabs.shift_remove(&id);
            device_chat_closed(&id);
            Ok(json!(true))
        }
        _ => Err(not_allowed()),
    }
}

// ---------- TLS-PSK-Verbindungen ----------
static TLS: OnceLock<SslContext> = OnceLock::new();
fn tls() -> &'static SslContext {
    TLS.get_or_init(|| {
        let mut b = SslContext::builder(SslMethod::tls_server()).expect("OpenSSL");
        b.set_min_proto_version(Some(SslVersion::TLS1_2)).expect("TLS 1.2");
        b.set_max_proto_version(Some(SslVersion::TLS1_2)).expect("TLS 1.2");
        b.set_cipher_list("ECDHE-PSK-CHACHA20-POLY1305").expect("Cipher");
        b.set_psk_server_callback(|_ssl, identity, out| {
            let Some(id) = identity.and_then(|i| std::str::from_utf8(i).ok()) else { return Ok(0) };
            let key = key_for(id);
            Ok(match key { Some(k) if k.len() <= out.len() => { out[..k.len()].copy_from_slice(&k); k.len() } _ => 0 })
        });
        b.build()
    })
}
fn key_for(identity: &str) -> Option<Vec<u8>> {
    if identity == "pair" { return app().st.lock().unwrap().host.pairing.as_ref().filter(|p| now_ms() < p.expires).map(|p| p.key.clone()); }
    if !hex_n(identity, 16) { return None; }
    let d = device(identity)?;
    crate::util::b64_decode(&decrypt_key(&d["keyEnc"])?).filter(|k| !k.is_empty())
}
fn blocked(addr: &str) -> bool { app().st.lock().unwrap().host.fails.get(addr).map(|v| v.iter().filter(|t| now_ms() - **t < FAIL_WINDOW).count() >= FAIL_LIMIT).unwrap_or(false) }
fn note_fail(addr: &str) {
    let now = now_ms();
    let mut st = app().st.lock().unwrap();
    let v = st.host.fails.entry(addr.to_string()).or_default();
    v.retain(|t| now - *t < FAIL_WINDOW);
    v.push(now);
}

pub async fn start() -> Result<(), String> {
    if !crate::crypt::available() { return Err(tr("Verschlüsselter Speicher nicht verfügbar", "Encrypted storage not available")); }
    if app().st.lock().unwrap().host.running { return Ok(()); }
    let port = crate::store::get().pointer("/remoteHost/port").and_then(|p| p.as_u64()).map(|p| p as u16).unwrap_or(DEFAULT_PORT);
    // Testlauf: nur auf diesem Rechner lauschen (keine Firewall-Abfrage)
    let bind = if crate::test_mode() { "127.0.0.1" } else { "0.0.0.0" };
    let l = TcpListener::bind((bind, port)).await.map_err(|e| if e.kind() == std::io::ErrorKind::AddrInUse { tr("Port ist belegt", "Port is in use") } else { e.to_string() })?;
    let p = l.local_addr().map_err(|e| e.to_string())?.port();
    let task = tokio::spawn(async move {
        loop {
            let Ok((s, peer)) = l.accept().await else { tokio::time::sleep(Duration::from_millis(200)).await; continue };
            let ip = match peer.ip() { std::net::IpAddr::V6(v) => v.to_ipv4_mapped().map(|x| format!("::ffff:{x}")).unwrap_or_else(|| v.to_string()), v => v.to_string() };
            tokio::spawn(handle_conn(s, ip));
        }
    });
    {
        let mut st = app().st.lock().unwrap();
        st.host.running = true; st.host.port = Some(p); st.host.listener = Some(task.abort_handle());
    }
    apply_relay();
    Ok(())
}
pub fn stop() {
    let mut st = app().st.lock().unwrap();
    st.host.conns.clear();
    st.host.pairing = None;
    if let Some(l) = st.host.listener.take() { l.abort(); }
    if let Some(t) = st.host.relay_task.take() { t.abort(); }
    st.host.relay_state = ("off".into(), String::new());
    st.host.running = false; st.host.port = None;
}
pub fn disconnect(id: &str) { app().st.lock().unwrap().host.conns.remove(id); }

fn adopt(s: TcpStream, from: &str) {
    if !app().st.lock().unwrap().host.running { return; }
    let clean: String = from.chars().filter(|c| c.is_ascii_hexdigit() || *c == ':' || *c == '.').take(45).collect();
    tokio::spawn(handle_conn(s, format!("relay:{}", if clean.is_empty() { "?" } else { &clean })));
}

type Tls = tokio_openssl::SslStream<TcpStream>;
async fn handle_conn(s: TcpStream, addr: String) {
    if blocked(&addr) { return; }
    let _ = s.set_nodelay(true);
    let Ok(ssl) = Ssl::new(tls()) else { return };
    let Ok(mut t) = tokio_openssl::SslStream::new(ssl, s) else { return };
    let r = tokio::time::timeout(Duration::from_secs(15), Pin::new(&mut t).accept()).await;
    let err = match r { Ok(Ok(())) => None, Ok(Err(e)) => Some(e.to_string()), Err(_) => Some("ETIMEDOUT".into()) };
    if let Some(e) = err {
        note_fail(&addr);
        log(&format!("Fernzugriff: Anmeldung abgelehnt ({addr}): {}", e.lines().next().unwrap_or("")));
        return;
    }
    let identity = t.ssl().psk_identity().and_then(|i| std::str::from_utf8(i).ok()).unwrap_or("").to_string();
    if identity == "pair" { handle_pairing(t, addr).await } else { on_secure(t, identity, addr).await }
}

async fn on_secure(t: Tls, identity: String, addr: String) {
    let Some(dev) = device(&identity) else { return };
    let (rd, mut wr) = tokio::io::split(t);
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let (kill_tx, mut kill_rx) = oneshot::channel::<()>();
    let cid = crate::app::next_id();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                m = rx.recv() => match m { Some(l) => { if wr.write_all(l.as_bytes()).await.is_err() || wr.write_all(b"\n").await.is_err() { break; } } None => break },
                _ = &mut kill_rx => break,
            }
        }
        let _ = wr.shutdown().await;
    });
    app().st.lock().unwrap().host.conns.insert(identity.clone(), Conn { cid, tx: tx.clone(), reader: None, _kill: kill_tx }); // nur eine Verbindung je Gerät
    let now = now_ms();
    save_devices(devices().into_iter().map(|mut d| { if d["id"] == identity { d["lastSeen"] = json!(now); d["lastAddress"] = json!(addr); } d }).collect());
    log(&format!("Fernzugriff: Gerät „{}“ verbunden ({addr})", jstr(&dev, "name")));
    push_status();
    let id2 = identity.clone();
    let reader = tokio::spawn(async move {
        let mut br = BufReader::new(rd);
        while let Ok(Some(line)) = read_line(&mut br, MAX_FRAME).await {
            if line.is_empty() { continue; }
            let Ok(msg) = serde_json::from_slice::<Value>(&line) else { break };
            if msg["t"] != "req" { continue; }
            let Some(ch) = msg["ch"].as_str().map(String::from) else { continue };
            let id = msg["id"].clone();
            let args = msg["args"].as_array().cloned().unwrap_or_default();
            let (tx2, dev_id) = (tx.clone(), id2.clone());
            tokio::spawn(async move {
                let Some(dev) = device(&dev_id) else { disconnect(&dev_id); return }; // aktueller Stand (Rechte geändert, entfernt)
                let res = match host_dispatch(dev, &ch, args).await {
                    Ok(v) => json!({ "t": "res", "id": id, "ok": true, "value": v }),
                    Err(e) => json!({ "t": "res", "id": id, "ok": false, "error": js_slice(&e, 300) }),
                };
                let _ = tx2.send(res.to_string());
            });
        }
        let removed = { let mut st = app().st.lock().unwrap(); if st.host.conns.get(&id2).map(|c| c.cid) == Some(cid) { st.host.conns.remove(&id2); true } else { false } };
        if removed { push_status(); }
    });
    let mut st = app().st.lock().unwrap();
    match st.host.conns.get_mut(&identity) { Some(c) if c.cid == cid => c.reader = Some(reader.abort_handle()), _ => reader.abort() }
}

pub fn start_pairing() -> (String, u64) {
    let secret = random_bytes(16);
    let expires = now_ms() + PAIR_TTL;
    app().st.lock().unwrap().host.pairing = Some(Pairing { key: sha256(&[b"swapline-pair-v1", &secret]), dial_key: hex::encode(sha256(&[b"swapline-pair-dial-v1", &secret])), expires });
    push_status();
    let code = b32encode(&secret);
    (code.as_bytes().chunks(4).map(|c| std::str::from_utf8(c).unwrap_or("")).collect::<Vec<_>>().join("-"), expires)
}
pub fn cancel_pairing() { app().st.lock().unwrap().host.pairing = None; push_status(); }
fn pairing_expires() -> Option<u64> { app().st.lock().unwrap().host.pairing.as_ref().filter(|p| now_ms() < p.expires).map(|p| p.expires) }

async fn handle_pairing(t: Tls, addr: String) {
    let p = app().st.lock().unwrap().host.pairing.take(); // Code gilt genau einmal
    push_status();
    let _ = tokio::time::timeout(Duration::from_millis(PAIR_TTL), async move {
        let mut br = BufReader::new(t);
        let Ok(Some(line)) = read_line(&mut br, 64 * 1024).await else { return };
        let Ok(msg) = serde_json::from_slice::<Value>(&line) else { return };
        if msg["t"] != "pair" || p.is_none() { return; }
        let name: String = msg["name"].as_str().unwrap_or("").chars().filter(|c| c.is_alphanumeric() || " ._-".contains(*c)).collect();
        let name = js_slice(&name, 40).to_string();
        let name = if name.is_empty() { "Gerät".to_string() } else { name };
        let mut probe = [0u8; 1];
        let answer = tokio::select! { a = confirm_pairing(&name, &addr) => Some(a), _ = br.read(&mut probe) => None };
        let Some(answer) = answer else { log(&format!("Fernzugriff: Kopplung von „{name}“ abgebrochen (Verbindung weg)")); return };
        if answer["ok"] != json!(true) {
            log(&format!("Fernzugriff: Kopplung von „{name}“ ({addr}) abgelehnt"));
            let _ = br.write_all(b"{\"t\":\"pair-denied\"}\n").await;
            let _ = br.shutdown().await;
            return;
        }
        let r = &answer["rights"];
        let id = random_hex(8);
        let key = random_bytes(32);
        let dial_key = random_hex(32);
        let (Ok(key_enc), Ok(dial_enc)) = (crate::crypt::encrypt(&crate::util::b64(&key)), crate::crypt::encrypt(&dial_key)) else { return };
        let mut list = devices();
        list.push(json!({ "id": id, "name": name, "createdAt": now_ms(), "lastSeen": null, "lastAddress": addr,
            "allowBypass": r["allowBypass"] == json!(true), "allowBang": r["allowBang"] == json!(true), "allowProjects": r["allowProjects"] == json!(true), "allowServers": r["allowServers"] == json!(true),
            "keyEnc": key_enc, "dialKeyEnc": dial_enc }));
        save_devices(list);
        log(&format!("Fernzugriff: Gerät „{name}“ ({addr}) gekoppelt"));
        let m = json!({ "t": "paired", "deviceId": id, "key": crate::util::b64(&key), "dialKey": dial_key, "hostName": host_name() });
        let _ = br.write_all(format!("{m}\n").as_bytes()).await;
        let _ = br.flush().await;
        let _ = br.shutdown().await;
        push_status();
    }).await;
}

// Kopplung bestätigen: eigenes kleines Fenster mit den Rechten des neuen Geräts – alle zunächst aus
const PAIR_RIGHTS: [&str; 4] = ["allowBypass", "allowBang", "allowServers", "allowProjects"];
async fn confirm_pairing(name: &str, address: &str) -> Value {
    if cfg!(debug_assertions) && std::env::var("SWAPLINE_TEST_AUTOPAIR").as_deref() == Ok("1") { // nur Testlauf: Rechte aus der Umgebung (Standard: keine)
        let want = std::env::var("SWAPLINE_TEST_PAIR_RIGHTS").unwrap_or_default();
        let rights: serde_json::Map<String, Value> = PAIR_RIGHTS.iter().map(|k| (k.to_string(), json!(want.split(',').any(|w| w == *k)))).collect();
        return json!({ "ok": true, "rights": rights });
    }
    if crate::app::main_window().is_none() || app().st.lock().unwrap().pair_window.is_some() { return json!({ "ok": false }); }
    crate::app::focus_main();
    let info = json!({
        "lang": crate::app::ui_lang(), "title": tr3(&format!("Gerät „{name}“ koppeln?"), &format!("Pair device “{name}”?"), &format!("“{name}” cihazı eşleştirilsin mi?")),
        "address": tr3(&format!("Adresse: {address}"), &format!("Address: {address}"), &format!("Adres: {address}")),
        "note": tr3("Das Gerät kann danach Chats und Konten dieses PCs nutzen (eingrenzbar in der Geräteliste). Nur eigene Geräte koppeln. Weitere Rechte nur anhaken, wenn nötig:",
            "The device can then use chats and accounts of this PC (can be limited in the device list). Only pair your own devices. Tick further rights only if needed:",
            "Cihaz bundan sonra bu bilgisayarın sohbetlerini ve hesaplarını kullanabilir (cihaz listesinde sınırlandırılabilir). Yalnızca kendi cihazlarınızı eşleştirin. Ek izinleri yalnızca gerekirse işaretleyin:"),
        "rights": [
            { "key": "allowBypass", "risk": true, "label": tr3("„Alles erlauben“ verwenden", "Use “Allow everything”", "“Her şeye izin ver” kullanımı"), "why": tr3("Claude führt dann Befehle und Dateiänderungen ohne Rückfrage aus.", "Claude then runs commands and changes files without asking.", "Claude komutları ve dosya değişikliklerini sormadan yapar.") },
            { "key": "allowBang", "risk": true, "label": tr3("„!“-Befehle", "“!” commands", "“!” komutları"), "why": tr3("Das Gerät kann Befehle direkt auf diesem PC ausführen – ohne Claude und ohne Rückfrage.", "The device can run commands directly on this PC – without Claude and without asking.", "Cihaz bu bilgisayarda doğrudan komut çalıştırabilir – Claude olmadan ve sormadan.") },
            { "key": "allowServers", "risk": false, "label": tr3("SSH-Server nutzen", "Use SSH servers", "SSH sunucularını kullanma"), "why": tr3("Chats auf den hier eingetragenen Servern.", "Chats on the servers set up here.", "Burada kayıtlı sunucularda sohbetler.") },
            { "key": "allowProjects", "risk": false, "label": tr3("Projekte anlegen und ändern", "Create and change projects", "Proje oluşturma ve değiştirme"), "why": tr3("Neue Projektordner hinzufügen und bestehende bearbeiten.", "Add new project folders and edit existing ones.", "Yeni proje klasörleri ekleme ve mevcutları düzenleme.") },
        ],
        "hint": tr3("Alles lässt sich später in der Geräteliste ändern.", "Everything can be changed later in the device list.", "Her şey daha sonra cihaz listesinden değiştirilebilir."),
        "ok": tr3("Koppeln", "Pair", "Eşleştir"), "cancel": tr3("Abbrechen", "Cancel", "İptal"),
    });
    let (tx, rx) = oneshot::channel();
    app().st.lock().unwrap().pair_window = Some(PairWindow { info, done: Some(tx) });
    let title = tr3("Gerät koppeln", "Pair device", "Cihaz eşleştir");
    let mut b = tauri::WebviewWindowBuilder::new(&app().handle, "pair", tauri::WebviewUrl::App("pair-confirm.html".into()))
        .title(title).inner_size(520.0, 520.0).resizable(false).minimizable(false).maximizable(false)
        .initialization_script(include_str!("bridge.js"))
        .on_permission_request(|_, _| tauri::webview::PermissionResponse::Deny);
    if let Some(m) = crate::app::main_window() { b = match b.parent(&m) { Ok(x) => x, Err(_) => return json!({ "ok": false }) }; }
    let built = b.build();
    if let Ok(w) = &built {
        w.on_window_event(|e| { if let tauri::WindowEvent::Destroyed = e { finish_pair(json!({ "ok": false, "rights": {} }), false); } });
    } else { app().st.lock().unwrap().pair_window = None; return json!({ "ok": false }); }
    rx.await.unwrap_or(json!({ "ok": false }))
}
fn finish_pair(v: Value, close: bool) {
    let pw = app().st.lock().unwrap().pair_window.take();
    if let Some(mut pw) = pw { if let Some(d) = pw.done.take() { let _ = d.send(v); } }
    if close { if let Some(w) = tauri::Manager::get_webview_window(&app().handle, "pair") { let _ = w.close(); } }
}
pub fn pair_info() -> Value { app().st.lock().unwrap().pair_window.as_ref().map(|p| p.info.clone()).unwrap_or(Value::Null) }
pub fn pair_answer(a: &Value) -> Value {
    if app().st.lock().unwrap().pair_window.is_none() { return json!(false); }
    let ok = a["ok"] == json!(true);
    let rights: serde_json::Map<String, Value> = PAIR_RIGHTS.iter().map(|k| (k.to_string(), json!(ok && a["rights"][*k] == json!(true)))).collect();
    finish_pair(json!({ "ok": ok, "rights": rights }), true);
    json!(true)
}

// ---------- Vermittler ----------
const RELAY_TIMEOUT: Duration = Duration::from_secs(15);
async fn read_line_exact(s: &mut TcpStream) -> Result<Value, String> {
    let mut line = Vec::new();
    let mut b = [0u8; 1];
    loop {
        match tokio::time::timeout(RELAY_TIMEOUT, s.read(&mut b)).await {
            Err(_) => return Err("Zeitüberschreitung".into()),
            Ok(Ok(0)) | Ok(Err(_)) => return Err("Verbindung beendet".into()),
            Ok(Ok(_)) if b[0] == b'\n' => break,
            Ok(Ok(_)) => { line.push(b[0]); if line.len() > 64 * 1024 { return Err("Zeile zu lang".into()); } }
        }
    }
    serde_json::from_slice(&line).map_err(|_| "ungültige Antwort".into())
}
pub async fn dial(address: &str, port: u16) -> Result<TcpStream, String> {
    let s = tokio::time::timeout(RELAY_TIMEOUT, TcpStream::connect((address, port))).await.map_err(|_| "Zeitüberschreitung".to_string())?.map_err(|e| e.to_string())?;
    let _ = s.set_nodelay(true);
    keepalive(&s);
    Ok(s)
}
pub fn keepalive(s: &TcpStream) {
    let sock = socket2::SockRef::from(s);
    let _ = sock.set_tcp_keepalive(&socket2::TcpKeepalive::new().with_time(Duration::from_secs(30)));
}
fn set_relay_state(state: &str, detail: &str) {
    app().st.lock().unwrap().host.relay_state = (state.into(), detail.into());
    push_status();
}
pub fn apply_relay() {
    let mut st = app().st.lock().unwrap();
    if let Some(t) = st.host.relay_task.take() { t.abort(); }
    let running = st.host.running;
    drop(st);
    let cfg = if running { relay_cfg() } else { None };
    match cfg {
        None => set_relay_state("off", ""),
        Some(c) => { let t = tokio::spawn(relay_loop(c)); app().st.lock().unwrap().host.relay_task = Some(t.abort_handle()); }
    }
}
async fn relay_loop(c: (String, u16, String, String, String)) {
    let (address, port, key_id, key, host_id) = c;
    let mut delay = 2000u64;
    loop {
        set_relay_state("connecting", "");
        let reg: Result<TcpStream, (bool, String)> = async {
            let mut s = dial(&address, port).await.map_err(|e| (false, e))?;
            let hello = read_line_exact(&mut s).await.map_err(|e| (false, e))?;
            let Some(nonce) = hello["nonce"].as_str().filter(|_| hello["t"] == "hello") else { return Err((false, "kein Swapline-Vermittler".into())) };
            let msg = json!({ "t": "host", "key": key_id, "hostId": host_id, "mac": hmac_hex(key.as_bytes(), &format!("host|{nonce}|{host_id}")) });
            s.write_all(format!("{msg}\n").as_bytes()).await.map_err(|e| (false, e.to_string()))?;
            let r = read_line_exact(&mut s).await.map_err(|e| (false, e))?;
            if r["t"] == "registered" { return Ok(s); }
            let e = r["error"].as_str().unwrap_or("");
            Err((e == "pending", match e {
                "voll" => "Vermittler ist voll", "pending" => "Wartet auf Freigabe in der App „Swapline Relay“ (dort „Erlauben“)",
                "veraltet" => "Alter Einrichtungscode – in Swapline Relay einen neuen Code für diesen PC erzeugen",
                _ => "Anmeldung abgelehnt – Einrichtungscode prüfen (in Swapline Relay entfernt?)" }.to_string()))
        }.await;
        match reg {
            Err((pending, msg)) => {
                set_relay_state(if pending { "pending" } else { "error" }, &msg);
                if pending { delay = 15_000; }
                tokio::time::sleep(Duration::from_millis(delay)).await;
                delay = (delay * 2).min(60_000);
            }
            Ok(s) => {
                delay = 2000;
                set_relay_state("connected", "");
                relay_control(s, &address, port, &key, &host_id).await;
                set_relay_state("error", "Verbindung zum Vermittler getrennt");
                tokio::time::sleep(Duration::from_millis(delay)).await;
            }
        }
    }
}
async fn relay_control(s: TcpStream, address: &str, port: u16, key: &str, host_id: &str) {
    let (rd, wr) = s.into_split();
    let wr = std::sync::Arc::new(tokio::sync::Mutex::new(wr));
    let w2 = wr.clone();
    let ping = tokio::spawn(async move { loop { tokio::time::sleep(Duration::from_secs(60)).await; if w2.lock().await.write_all(b"{\"t\":\"ping\"}\n").await.is_err() { break; } } });
    let mut br = BufReader::new(rd);
    while let Ok(Some(line)) = read_line(&mut br, 64 * 1024).await {
        let Ok(m) = serde_json::from_slice::<Value>(&line) else { continue };
        if m["t"] != "incoming" { continue; }
        let (Some(id), Some(nonce)) = (m["id"].as_str(), m["nonce"].as_str()) else { continue };
        let from: String = jstr(&m, "from").chars().take(64).collect();
        if !verify_dial(&jstr(&m, "who"), nonce, &jstr(&m, "mac"), host_id) {
            log(&format!("Vermittler: Gerät {} abgelehnt (falsche Kennung)", if from.is_empty() { "?" } else { &from }));
            let _ = wr.lock().await.write_all(format!("{}\n", json!({ "t": "reject", "id": id })).as_bytes()).await;
            continue;
        }
        let (address, key, id) = (address.to_string(), key.to_string(), id.to_string());
        tokio::spawn(async move {
            let r: Result<TcpStream, String> = async {
                let mut s = dial(&address, port).await?;
                let hello = read_line_exact(&mut s).await?;
                let nonce = hello["nonce"].as_str().filter(|_| hello["t"] == "hello").ok_or("kein Vermittler")?;
                let msg = json!({ "t": "accept", "id": id, "mac": hmac_hex(key.as_bytes(), &format!("accept|{nonce}|{id}")) });
                s.write_all(format!("{msg}\n").as_bytes()).await.map_err(|e| e.to_string())?;
                Ok(s)
            }.await;
            match r { Ok(s) => adopt(s, &from), Err(e) => log(&format!("Vermittler: Datenverbindung fehlgeschlagen – {e}")) }
        });
    }
    ping.abort();
}
fn verify_dial(who: &str, nonce: &str, mac: &str, host_id: &str) -> bool {
    let key = if who == "pair" { app().st.lock().unwrap().host.pairing.as_ref().filter(|p| now_ms() < p.expires).map(|p| p.dial_key.clone()) } else { device(who).and_then(|d| decrypt_key(&d["dialKeyEnc"])) };
    match key { Some(k) if !k.is_empty() => same_ct(mac, &hmac_hex(k.as_bytes(), &format!("dial|{nonce}|{host_id}|{who}"))), _ => false }
}

// ---------- Status und Einstellungen (für remote:info und die Kanäle remote:*) ----------
pub fn host_info() -> Value {
    let s = crate::store::get();
    let cfg = s["remoteHost"].clone();
    let st = app().st.lock().unwrap();
    let running = st.host.running;
    let port = st.host.port;
    let relay_state = st.host.relay_state.clone();
    let public = if st.public_at > 0 { Some(st.public_addr.clone().unwrap_or(json!({ "address": null, "found": false }))) } else { None };
    let conns: Vec<String> = st.host.conns.keys().cloned().collect();
    drop(st);
    if running { crate::upnp::refresh_public(false); }
    let r = &cfg["relay"];
    json!({
        "enabled": cfg["enabled"] == json!(true), "port": cfg["port"].as_u64().unwrap_or(DEFAULT_PORT as u64), "running": running, "listenPort": port,
        "pairingExpires": pairing_expires(), "addresses": local_addresses().into_iter().map(|a| json!({ "address": a.0, "name": a.1, "tailscale": a.2 })).collect::<Vec<_>>(), "hostName": host_name(),
        "publicAddress": public,
        "relay": { "enabled": r["enabled"] == json!(true), "address": r["address"].as_str().unwrap_or(""), "port": r["port"].as_u64().unwrap_or(RELAY_DEFAULT_PORT as u64), "hasKey": r["keyEnc"].is_string(),
            "keyId": r["keyId"].as_str().unwrap_or(""), "legacy": r["legacy"] == json!(true), "state": if relay_state.0.is_empty() { "off".into() } else { relay_state.0 }, "detail": relay_state.1 },
        "devices": devices().iter().map(|d| json!({ "id": d["id"], "name": d["name"], "createdAt": d["createdAt"], "lastSeen": d["lastSeen"], "lastAddress": d["lastAddress"],
            "allowBypass": d["allowBypass"] == json!(true), "allowBang": d["allowBang"] == json!(true), "allowProjects": d["allowProjects"] == json!(true), "allowServers": d["allowServers"] == json!(true),
            "scope": scope_of(d), "connected": conns.contains(&jstr(d, "id")) })).collect::<Vec<_>>(),
    })
}
pub fn push_status() { if crate::app::try_app().is_some() { emit("remote:status", crate::client::remote_info()); } }

pub fn valid_address(a: &str) -> bool {
    if a.is_empty() || a.len() > 253 || crate::util::is_unc(a) { return false; }
    if a.parse::<std::net::IpAddr>().is_ok() { return true; }
    let re = regex::Regex::new(r"(?i)^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$").unwrap();
    re.is_match(a)
}
fn with_error(e: &str) -> Value { let mut i = crate::client::remote_info(); i["error"] = json!(e); i }
pub fn relay_code(code: &Value) -> Value {
    let t = code.as_str().unwrap_or("").trim().to_string();
    if t.starts_with("srelay1.") { return with_error(&tr3("Alter Einrichtungscode – in Swapline Relay (ab 0.3.0) unter „Haupt-PCs“ einen Code für diesen PC erzeugen.", "Old setup code – create a code for this PC under “Host PCs” in Swapline Relay (0.3.0 or later).", "Eski kurulum kodu – Swapline Relay'de (0.3.0 ve üzeri) “Ana bilgisayarlar” altında bu bilgisayar için bir kod oluşturun.")); }
    let c: Option<Value> = (t.len() < 1000 && t.starts_with("srelay2.")).then(|| crate::util::b64_decode(&t[8..]).and_then(|b| serde_json::from_slice(&b).ok())).flatten();
    let valid = c.as_ref().map(|c| valid_address(c["a"].as_str().unwrap_or("").trim()) && c["p"].as_u64().map(|p| (1..=65535).contains(&p)).unwrap_or(false) && hex_n(&jstr(c, "i"), 8) && hex_n(&jstr(c, "k"), 64)).unwrap_or(false);
    let Some(c) = c.filter(|_| valid) else { return with_error(&tr("Ungültiger Einrichtungscode", "Invalid setup code")) };
    let Ok(key_enc) = crate::crypt::encrypt(&jstr(&c, "k")) else { return with_error(&tr("Verschlüsselter Speicher nicht verfügbar", "Encrypted storage not available")) };
    crate::store::set(|s| {
        if !s["remoteHost"].is_object() { s["remoteHost"] = json!({ "enabled": false, "port": DEFAULT_PORT, "devices": [] }); }
        if !s["remoteHost"]["relay"].is_object() { s["remoteHost"]["relay"] = json!({}); }
        let r = &mut s["remoteHost"]["relay"];
        r["enabled"] = json!(true); r["address"] = json!(c["a"].as_str().unwrap_or("").trim()); r["port"] = c["p"].clone(); r["keyId"] = c["i"].clone(); r["keyEnc"] = json!(key_enc);
        if !r["hostId"].as_str().map(|h| hex_n(h, 16)).unwrap_or(false) { r["hostId"] = json!(random_hex(8)); }
        for k in ["legacy", "secretEnc", "dialKeyEnc"] { r.as_object_mut().map(|o| o.remove(k)); }
    });
    apply_relay();
    crate::client::remote_info()
}
pub fn relay_set(a: &Value) -> Value {
    let Some(enabled) = a["enabled"].as_bool() else { return with_error(&tr("Ungültige Eingabe", "Invalid input")) };
    let addr = a["address"].as_str().unwrap_or("").trim().to_string();
    if !addr.is_empty() && !valid_address(&addr) { return with_error(&tr("Ungültige Adresse", "Invalid address")); }
    if !a["port"].is_null() && !a["port"].as_u64().map(|p| (1..=65535).contains(&p)).unwrap_or(false) { return with_error(&tr("Ungültige Eingabe", "Invalid input")); }
    crate::store::set(|s| {
        if !s["remoteHost"].is_object() { s["remoteHost"] = json!({ "enabled": false, "port": DEFAULT_PORT, "devices": [] }); }
        if !s["remoteHost"]["relay"].is_object() { s["remoteHost"]["relay"] = json!({}); }
        let r = &mut s["remoteHost"]["relay"];
        r["enabled"] = json!(enabled);
        if !addr.is_empty() { r["address"] = json!(addr); }
        r["port"] = if a["port"].is_u64() { a["port"].clone() } else if r["port"].is_u64() { r["port"].clone() } else { json!(RELAY_DEFAULT_PORT) };
        if !r["hostId"].as_str().map(|h| hex_n(h, 16)).unwrap_or(false) { r["hostId"] = json!(random_hex(8)); }
    });
    apply_relay();
    if enabled && relay_cfg().is_none() { return with_error(&tr3("Einrichtungscode aus Swapline Relay einfügen", "Paste the setup code from Swapline Relay", "Swapline Relay'den kurulum kodunu yapıştırın")); }
    crate::client::remote_info()
}
pub async fn host_set(a: &Value) -> Value {
    let Some(enabled) = a["enabled"].as_bool() else { return with_error(&tr("Ungültige Eingabe", "Invalid input")) };
    if !a["port"].is_null() && !a["port"].as_u64().map(|p| (1024..=65535).contains(&p)).unwrap_or(false) { return with_error(&tr("Ungültige Eingabe", "Invalid input")); }
    crate::store::set(|s| {
        if !s["remoteHost"].is_object() { s["remoteHost"] = json!({ "devices": [] }); }
        let port = if a["port"].is_u64() { a["port"].clone() } else if s["remoteHost"]["port"].is_u64() { s["remoteHost"]["port"].clone() } else { json!(DEFAULT_PORT) };
        s["remoteHost"]["enabled"] = json!(enabled); s["remoteHost"]["port"] = port;
    });
    stop();
    let mut err = None;
    if enabled { if let Err(e) = start().await { log(&format!("Fernzugriff: {e}")); err = Some(e); } }
    push_status();
    let mut i = crate::client::remote_info();
    if let Some(e) = err { i["error"] = json!(e); }
    i
}
fn pair_link(code: &str) -> String {
    let port = app().st.lock().unwrap().host.port.unwrap_or(DEFAULT_PORT);
    let enc = |s: &str| s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect::<String>();
    let mut l = format!("swapline://pair?v=1&a={}&p={port}&c={}&n={}", reach_addresses().join(","), code.replace('-', ""), enc(&host_name()));
    if let Some((a, p, _, _, h)) = relay_cfg() { l += &format!("&r={}&h={h}", enc(&format!("{a}:{p}"))); }
    l
}
fn pair_qr(url: &str) -> String {
    let svg = qrcode::QrCode::with_error_correction_level(url.as_bytes(), qrcode::EcLevel::M).map(|c| c.render::<qrcode::render::svg::Color>().min_dimensions(200, 200).quiet_zone(true).build()).unwrap_or_default();
    let svg = svg.find("<svg").map(|i| &svg[i..]).unwrap_or("");
    format!("data:image/svg+xml;base64,{}", crate::util::b64(svg.as_bytes()))
}
pub fn pair_start() -> Value {
    if !app().st.lock().unwrap().host.running { return json!({ "error": tr("Fernzugriff ist aus", "Remote access is off") }); }
    let (code, expires) = start_pairing();
    let link = pair_link(&code);
    json!({ "code": code, "expires": expires, "link": link, "qr": pair_qr(&link) })
}
pub fn device_set(a: &Value) -> Value {
    let id = jstr(a, "id");
    if device(&id).is_none() { return crate::client::remote_info(); }
    let mut patch = serde_json::Map::new();
    for k in ["allowBypass", "allowBang", "allowProjects", "allowServers"] {
        match a.get(k) { None | Some(Value::Null) => {}, Some(Value::Bool(b)) => { patch.insert(k.into(), json!(b)); } _ => return with_error(&tr("Ungültige Eingabe", "Invalid input")) }
    }
    if let Some(sc) = a.get("scope").filter(|s| !s.is_null()) { match clean_scope(sc) { Some(c) => { patch.insert("scope".into(), c); } None => return with_error(&tr("Ungültige Eingabe", "Invalid input")) } }
    save_devices(devices().into_iter().map(|mut d| { if d["id"] == id { for (k, v) in &patch { d[k] = v.clone(); } } d }).collect());
    // Freigabe verkleinert: laufende Chats des Geräts beenden, die nicht mehr freigegeben sind
    let dev = device(&id).unwrap_or_default();
    let mine: Vec<(String, crate::core::Tab)> = { let st = app().st.lock().unwrap(); st.remote_tabs.iter().filter(|(_, (d, _))| *d == id).filter_map(|(k, _)| st.sessions.get(k).map(|s| (k.clone(), s.tab.clone()))).collect() };
    for (k, t) in mine {
        let ok = match &t.ssh {
            Some(sid) => dev["allowServers"] == json!(true) && crate::ssh::server(sid).is_some(),
            None => profile_allowed(&dev, &json!(t.profile_id)) && (!content_limited(&dev) || match &t.session_id { Some(s) => session_allowed(&dev, &json!(t.profile_id), &json!(s)), None => folder_allowed(&dev, &t.cwd) }),
        };
        if !ok { crate::sessions::stop_session(&k); app().st.lock().unwrap().remote_tabs.shift_remove(&k); device_chat_closed(&k); }
    }
    let visible: Vec<String> = open_tabs_for(&dev).iter().map(|t| jstr(t, "id")).collect();
    app().st.lock().unwrap().attach_of.retain(|k, h| !k.starts_with(&format!("{id}:")) || visible.contains(h));
    if a["allowBang"] == json!(false) { let ks: Vec<String> = app().st.lock().unwrap().remote_tabs.iter().filter(|(_, (d, _))| *d == id).map(|(k, _)| k.clone()).collect(); for k in ks { crate::sessions::stop_bash(&k); } }
    push_open_tabs();
    crate::client::remote_info()
}
pub fn device_remove(id: &Value) -> Value {
    let id = id.as_str().unwrap_or("").to_string();
    if device(&id).is_none() { return crate::client::remote_info(); }
    save_devices(devices().into_iter().filter(|d| d["id"] != id).collect());
    disconnect(&id);
    detach_device(&id);
    let ks: Vec<String> = app().st.lock().unwrap().remote_tabs.iter().filter(|(_, (d, _))| *d == id).map(|(k, _)| k.clone()).collect();
    for k in ks { crate::sessions::stop_bash(&k); crate::sessions::stop_session(&k); app().st.lock().unwrap().remote_tabs.shift_remove(&k); device_chat_closed(&k); }
    log(&format!("Fernzugriff: Gerät {id} entfernt"));
    crate::client::remote_info()
}

// Umstellung auf 0.19: „!“ als eigenes Recht, eigener Vermittler-Schlüssel je Gerät, srelay1 entfällt
pub fn migrate() {
    let s = crate::store::get();
    if !s["remoteHost"].is_object() { return; }
    let devs = devices();
    let need = devs.iter().any(|d| !d["allowBang"].is_boolean() || !d["dialKeyEnc"].is_string()) || s["remoteHost"]["relay"]["secretEnc"].is_string() || s["remoteHost"]["relay"]["dialKeyEnc"].is_string();
    if !need || !crate::crypt::available() { return; }
    crate::store::set(|x| {
        let mut notice = false;
        if let Some(list) = x["remoteHost"]["devices"].as_array_mut() {
            for d in list.iter_mut() {
                if !d["allowBang"].is_boolean() { d["allowBang"] = json!(d["allowBypass"] == json!(true)); notice = true; }
                if !d["dialKeyEnc"].is_string() { if let Ok(e) = crate::crypt::encrypt(&random_hex(32)) { d["dialKeyEnc"] = json!(e); } }
            }
        }
        let r = &mut x["remoteHost"]["relay"];
        if r["secretEnc"].is_string() { r.as_object_mut().map(|o| o.remove("secretEnc")); r["legacy"] = json!(true); }
        if r["dialKeyEnc"].is_string() { r.as_object_mut().map(|o| o.remove("dialKeyEnc")); }
        if notice && x["remoteHost"]["devices"].as_array().map(|d| !d.is_empty()).unwrap_or(false) { x["remoteHost"]["rightsNotice"] = json!(true); }
    });
    log("Fernzugriff: auf eigene Rechte für „!“ und Vermittler-Schlüssel je Gerät umgestellt");
}
pub fn show_rights_notice() {
    let list = devices();
    if list.is_empty() { return; }
    let (yes, no) = (tr3("ja", "yes", "evet"), tr3("nein", "no", "hayır"));
    let yn = |d: &Value, k: &str| if d[k] == json!(true) { yes.clone() } else { no.clone() };
    let lines: Vec<String> = list.iter().map(|d| format!("• {}: {} {}, „!“ {}, {} {}, {} {}", jstr(d, "name"), tr3("Alles erlauben", "Allow everything", "Her şeye izin ver"), yn(d, "allowBypass"), yn(d, "allowBang"),
        tr3("SSH-Server", "SSH servers", "SSH sunucuları"), yn(d, "allowServers"), tr3("Projekte", "Projects", "Projeler"), yn(d, "allowProjects"))).collect();
    crate::app::info(&tr3("Rechte gekoppelter Geräte", "Rights of paired devices", "Eşleştirilmiş cihazların izinleri"),
        &tr3("Neue Geräte bekommen ab jetzt keine weitergehenden Rechte mehr von selbst – sie werden beim Koppeln einzeln angehakt. Deine bereits gekoppelten Geräte behalten ihre Rechte:",
            "From now on, new devices no longer get extended rights automatically – they are ticked individually when pairing. Your already paired devices keep their rights:",
            "Bundan sonra yeni cihazlar geniş izinleri kendiliğinden almaz – eşleştirirken tek tek işaretlenir. Zaten eşleştirilmiş cihazlarınız izinlerini korur:"),
        &format!("{}\n\n{}", lines.join("\n"), tr3("Ändern: Einstellungen → Fernzugriff → Geräteliste.", "Change: Settings → Remote access → device list.", "Değiştirmek için: Ayarlar → Uzaktan erişim → cihaz listesi.")));
}

#[cfg(test)]
mod tests {
    #[test] fn base32_roundtrip() {
        assert_eq!(super::b32encode(b"hello"), "D1JPRV3F");
        assert_eq!(super::b32decode("D1JP-RV3F").unwrap(), b"hello");
        assert_eq!(super::b32decode("d1jprv3f").unwrap(), b"hello");
    }
}
