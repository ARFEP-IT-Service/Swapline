// Einstellungen und Daten. Liegen in ~/.config/swapline-server (bzw. $XDG_CONFIG_HOME, für Tests $SWAPLINE_SERVER_DIR),
// Ordner nur für den Benutzer (0700), Dateien 0600. Gerätschlüssel stehen dort im Klartext – geschützt durch die
// Dateirechte des Benutzerkontos (Linux hat kein DPAPI wie Windows). Gleiches Format wie die Node-Version (bis 0.4.x).
use crate::util::random_hex;
use serde_json::{Map, Value, json};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

pub const DEFAULT_PORT: u16 = 47820;

pub fn data_dir() -> PathBuf {
    if let Some(d) = std::env::var_os("SWAPLINE_SERVER_DIR").filter(|d| !d.is_empty()) { return PathBuf::from(d); }
    let base = std::env::var_os("XDG_CONFIG_HOME").filter(|d| !d.is_empty()).map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(crate::util::home()).join(".config"));
    base.join("swapline-server")
}
pub fn file(name: &str) -> PathBuf { data_dir().join(name) }
pub fn control_path() -> PathBuf { file("control.sock") }

pub fn ensure_dir() {
    let d = data_dir();
    let _ = std::fs::create_dir_all(&d);
    let _ = std::fs::set_permissions(&d, std::fs::Permissions::from_mode(0o700));
}

// Gerät: feste Felder plus alles Weitere unverändert (createdAt, lastSeen, lastAddress, allowProjects …)
#[derive(Clone, Debug)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub key_enc: String,      // Schlüssel (base64) – „Enc“ nur dem Namen nach, siehe oben
    pub dial_key_enc: String, // eigener dialKey des Geräts für den Vermittler (hex)
    pub allow_bypass: bool,
    pub allow_bang: bool,
    pub extra: Map<String, Value>,
}
fn hex64(s: &str) -> bool { s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()) }
pub fn hex_n(s: &str, n: usize) -> bool { s.len() == n && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) }

impl Device {
    // Umstellung ab 0.3.0: „!“ ist ein eigenes Recht (bestehende Geräte behalten es, wenn sie „Alles erlauben“ hatten),
    // je Gerät ein eigener dialKey
    fn from_value(v: &Value) -> Option<Device> {
        let o = v.as_object()?;
        let id = o.get("id")?.as_str()?.to_string();
        let allow_bypass = o.get("allowBypass").map(|x| x.as_bool().unwrap_or(false) || truthy(x)).unwrap_or(false);
        let allow_bang = match o.get("allowBang") { Some(Value::Bool(b)) => *b, _ => allow_bypass };
        let dk = o.get("dialKeyEnc").and_then(|x| x.as_str()).unwrap_or("");
        let mut extra = o.clone();
        for k in ["id", "name", "keyEnc", "dialKeyEnc", "allowBypass", "allowBang"] { extra.remove(k); }
        Some(Device {
            id,
            name: o.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            key_enc: o.get("keyEnc").and_then(|x| x.as_str()).unwrap_or("").to_string(),
            dial_key_enc: if hex64(dk) { dk.to_string() } else { random_hex(32) },
            allow_bypass, allow_bang, extra,
        })
    }
    pub fn to_value(&self) -> Value {
        let mut o = Map::new();
        o.insert("id".into(), json!(self.id));
        o.insert("name".into(), json!(self.name));
        for (k, v) in &self.extra { o.insert(k.clone(), v.clone()); }
        o.insert("allowBypass".into(), json!(self.allow_bypass));
        o.insert("allowBang".into(), json!(self.allow_bang));
        o.insert("keyEnc".into(), json!(self.key_enc));
        o.insert("dialKeyEnc".into(), json!(self.dial_key_enc));
        Value::Object(o)
    }
}
fn truthy(v: &Value) -> bool { match v { Value::Null => false, Value::Bool(b) => *b, Value::Number(n) => n.as_f64() != Some(0.0), Value::String(s) => !s.is_empty(), _ => true } }

#[derive(Clone, Debug, PartialEq)]
pub struct RelayCfg { pub address: String, pub port: u16, pub key_id: String, pub key: String }

#[derive(Clone, Debug)]
pub struct Config {
    pub port: u16,
    pub folders: Vec<String>,
    pub devices: Vec<Device>,
    pub host_id: String,
    pub relay: Option<RelayCfg>,
    pub relay_legacy: bool,
    pub claude_path: String,
}

pub fn load() -> Config {
    let c: Value = std::fs::read_to_string(file("config.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
    let s = |k: &str| c.get(k).and_then(|x| x.as_str()).unwrap_or("");
    let relay = c.get("relay").and_then(|r| {
        let address = r.get("address")?.as_str()?.to_string();
        let port = r.get("port")?.as_u64().filter(|p| *p <= 65535)? as u16;
        let key_id = r.get("keyId")?.as_str()?.to_string();
        let key = r.get("key")?.as_str()?.to_string();
        (hex_n(&key_id, 8) && hex_n(&key, 64)).then_some(RelayCfg { address, port, key_id, key })
    });
    Config {
        port: c.get("port").and_then(|p| p.as_u64()).filter(|p| (1024..=65535).contains(p)).map(|p| p as u16).unwrap_or(DEFAULT_PORT),
        folders: c.get("folders").and_then(|f| f.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).filter(|x| Path::new(x).is_absolute()).map(String::from).collect()).unwrap_or_default(),
        devices: c.get("devices").and_then(|d| d.as_array()).map(|a| a.iter().filter_map(Device::from_value).collect()).unwrap_or_default(),
        host_id: if hex_n(s("hostId"), 16) { s("hostId").to_string() } else { random_hex(8) },
        relay,
        relay_legacy: c.get("relayLegacy").map(truthy).unwrap_or(false) || c.get("relay").and_then(|r| r.get("secret")).map(|x| x.is_string()).unwrap_or(false),
        claude_path: s("claudePath").to_string(),
    }
}

pub fn save(c: &Config) {
    ensure_dir();
    let v = json!({
        "port": c.port, "folders": c.folders, "devices": c.devices.iter().map(|d| d.to_value()).collect::<Vec<_>>(),
        "hostId": c.host_id,
        "relay": c.relay.as_ref().map(|r| json!({ "address": r.address, "port": r.port, "keyId": r.key_id, "key": r.key })),
        "relayLegacy": c.relay_legacy, "claudePath": c.claude_path,
    });
    let tmp = file("config.json.tmp");
    let _ = std::fs::remove_file(&tmp);
    let write = || -> std::io::Result<()> {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp)?;
        f.write_all(serde_json::to_string_pretty(&v).unwrap_or_default().as_bytes())?;
        std::fs::rename(&tmp, file("config.json"))?;
        std::fs::set_permissions(file("config.json"), std::fs::Permissions::from_mode(0o600))
    };
    if let Err(e) = write() { crate::util::log(&format!("Einstellungen nicht gespeichert: {e}")); }
}
