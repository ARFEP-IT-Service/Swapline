// Dateien des Vermittlers – gleiches Format wie relay/app/paths.js, damit die App „Swapline Relay“ und relay.js weiter
// damit arbeiten:  relay.json { port, logFile, maxPipesPerHost, maxPipes } (ohne Schlüssel), hosts.json { hosts: [...] },
// status.json (Anzeige), relay.log (Protokoll, ab 5 MB → relay.log.1), unblock.json (Sperre aufheben).
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

pub const DEFAULT_PORT: u16 = 47821;

pub fn now_ms() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0) }

// Datenordner aus der Befehlszeile (--dir, so startet die Windows-Aufgabe den Dienst) hat Vorrang
pub static DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
pub fn data_dir() -> PathBuf {
    if let Some(d) = DIR.get() { return d.clone(); }
    if let Ok(d) = std::env::var("SWAPLINE_RELAY_DIR") { if !d.is_empty() { return PathBuf::from(d); } }
    if cfg!(windows) {
        let base = std::env::var("ProgramData").unwrap_or_else(|_| "C:\\ProgramData".into());
        PathBuf::from(base).join("SwaplineRelay")
    } else {
        std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("data"))).unwrap_or_else(|| PathBuf::from("data"))
    }
}
pub fn file(name: &str) -> PathBuf { data_dir().join(name) }

fn read_json(name: &str) -> Option<Value> {
    let t = fs::read_to_string(file(name)).ok()?;
    serde_json::from_str(t.trim_start_matches('\u{feff}')).ok()
}
fn write_json(name: &str, v: &Value) -> std::io::Result<()> {
    fs::create_dir_all(data_dir())?;
    let tmp = file(&format!("{name}.tmp"));
    fs::write(&tmp, serde_json::to_string_pretty(v).unwrap_or_default())?;
    fs::rename(tmp, file(name))
}

#[derive(Clone, Debug)]
pub struct Config { pub port: u16, pub log_file: String, pub max_pipes_per_host: usize, pub max_pipes: usize }

fn int_in(v: Option<&Value>, min: i64, max: i64, def: i64) -> i64 {
    v.and_then(|x| x.as_i64()).filter(|n| *n >= min && *n <= max).unwrap_or(def)
}
// Protokolldatei nur als Dateiname im Datenordner (kein Pfad)
pub fn log_name(v: Option<&Value>) -> String {
    match v.and_then(|x| x.as_str()) {
        Some(s) if !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-') => s.to_string(),
        _ => "relay.log".into(),
    }
}
pub fn read_config() -> Option<Config> {
    let c = read_json("relay.json")?;
    if !c.is_object() { return None; }
    Some(Config {
        port: int_in(c.get("port"), 1024, 65535, DEFAULT_PORT as i64) as u16,
        log_file: log_name(c.get("logFile")),
        max_pipes_per_host: int_in(c.get("maxPipesPerHost"), 1, 100, 10) as usize,
        max_pipes: int_in(c.get("maxPipes"), 1, 1000, 50) as usize,
    })
}
pub fn write_config(c: &Config) -> std::io::Result<()> {
    write_json("relay.json", &json!({ "port": c.port, "logFile": c.log_file, "maxPipesPerHost": c.max_pipes_per_host, "maxPipes": c.max_pipes }))
}
// Erster Start: Einstellungen anlegen (ein altes „secret“ aus Relay 0.2 fällt weg)
pub fn ensure_config() -> Config {
    let raw = read_json("relay.json");
    if let Some(c) = read_config() {
        if raw.as_ref().and_then(|r| r.get("secret")).is_none() { return c; }
        let _ = write_config(&c);
        return c;
    }
    let c = Config { port: DEFAULT_PORT, log_file: "relay.log".into(), max_pipes_per_host: 10, max_pipes: 50 };
    let _ = write_config(&c);
    c
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub key: String,
    #[serde(rename = "hostId")]
    pub host_id: Option<String>,
    pub approved: bool,
    #[serde(default)]
    pub created: u64,
}

pub fn is_hex(s: &str, n: usize) -> bool { s.len() == n && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) }

pub fn read_hosts() -> Vec<Entry> {
    let Some(h) = read_json("hosts.json") else { return vec![] };
    let Some(list) = h.get("hosts").and_then(|x| x.as_array()) else { return vec![] };
    list.iter().filter_map(|e| {
        let id = e.get("id")?.as_str()?;
        let key = e.get("key")?.as_str()?;
        if !is_hex(id, 8) || !is_hex(key, 64) { return None; }
        let host_id = match e.get("hostId") { Some(Value::String(s)) if is_hex(s, 16) => Some(s.clone()), Some(Value::Null) | None => None, _ => return None };
        let name: String = e.get("name").and_then(|x| x.as_str()).unwrap_or("").chars().take(40).collect();
        Some(Entry {
            id: id.into(), name: if name.is_empty() { "PC".into() } else { name }, key: key.into(),
            approved: e.get("approved").and_then(|x| x.as_bool()).unwrap_or(false) && host_id.is_some(), host_id,
            created: e.get("created").and_then(|x| x.as_u64()).unwrap_or(0),
        })
    }).collect()
}
pub fn write_hosts(list: &[Entry]) -> std::io::Result<()> { write_json("hosts.json", &json!({ "hosts": list })) }

pub fn rand_hex(n: usize) -> String { let mut b = vec![0u8; n]; rand::fill(&mut b[..]); hex::encode(b) }

fn clean_name(n: &str) -> String {
    let s: String = n.chars().filter(|c| !c.is_control() && !matches!(c, '<' | '>' | '"')).collect();
    let s: String = s.trim().chars().take(40).collect();
    if s.is_empty() { "PC".into() } else { s }
}
pub fn add_host(name: &str) -> std::io::Result<Entry> {
    let e = Entry { id: rand_hex(4), name: clean_name(name), key: rand_hex(32), host_id: None, approved: false, created: now_ms() };
    let mut list = read_hosts(); list.push(e.clone()); write_hosts(&list)?;
    Ok(e)
}
pub fn approve_host(id: &str, host_id: &str) -> bool {
    if !is_hex(host_id, 16) { return false; }
    let mut list = read_hosts();
    let Some(e) = list.iter_mut().find(|x| x.id == id) else { return false };
    if e.host_id.as_deref().is_some_and(|h| h != host_id) { return false; }
    e.host_id = Some(host_id.into()); e.approved = true;
    write_hosts(&list).is_ok()
}
pub fn remove_host(id: &str) -> bool {
    let list = read_hosts();
    if !list.iter().any(|x| x.id == id) { return false; }
    write_hosts(&list.into_iter().filter(|x| x.id != id).collect::<Vec<_>>()).is_ok()
}

// Base64url ohne Auffüllung (für den Einrichtungscode)
pub fn b64url(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        let k = c.len() + 1;
        for i in 0..k { out.push(T[(n >> (18 - 6 * i) & 63) as usize] as char); }
    }
    out
}
// Einrichtungscode für Swapline (srelay2): Adresse, Port, Eintrag und dessen Schlüssel
pub fn setup_code(address: &str, port: u16, e: &Entry) -> String {
    format!("srelay2.{}", b64url(json!({ "a": address, "p": port, "i": e.id, "k": e.key }).to_string().as_bytes()))
}

// Sperre aufheben: angefragte Adressen (von App oder CLI)
pub fn valid_ip(s: &str) -> bool { s.parse::<std::net::IpAddr>().is_ok() }
pub fn request_unblock(ip: &str) -> bool {
    if !valid_ip(ip) { return false; }
    let mut ips: Vec<String> = read_json("unblock.json").and_then(|v| v.get("ips").and_then(|x| x.as_array()).cloned())
        .unwrap_or_default().into_iter().filter_map(|x| x.as_str().map(String::from)).filter(|x| valid_ip(x)).collect();
    if !ips.iter().any(|x| x == ip) { ips.push(ip.into()); }
    ips.truncate(50);
    write_json("unblock.json", &json!({ "ips": ips })).is_ok()
}
pub fn take_unblocks() -> Vec<String> {
    let Some(v) = read_json("unblock.json") else { return vec![] };
    let _ = fs::remove_file(file("unblock.json"));
    v.get("ips").and_then(|x| x.as_array()).cloned().unwrap_or_default().into_iter().filter_map(|x| x.as_str().map(String::from)).filter(|x| valid_ip(x)).collect()
}

pub fn write_status(v: &Value) {
    let tmp = file("status.json.tmp");
    if fs::write(&tmp, v.to_string()).is_ok() { let _ = fs::rename(tmp, file("status.json")); }
}
pub fn read_status() -> Value { read_json("status.json").unwrap_or(Value::Null) }

pub struct Log { path: PathBuf }
impl Log {
    pub fn new(name: &str) -> Self { Log { path: file(name) } }
    pub fn line(&self, msg: &str) {
        let line = format!("[{}] {}\n", iso_now(), msg);
        if fs::metadata(&self.path).map(|m| m.len() > 5 * 1024 * 1024).unwrap_or(false) {
            let mut old = self.path.clone().into_os_string(); old.push(".1");
            let _ = fs::rename(&self.path, PathBuf::from(old));
        }
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(&self.path) { let _ = f.write_all(line.as_bytes()); }
        if std::env::var("SWAPLINE_RELAY_QUIET").is_err() { print!("{line}"); }
    }
}

// Zeitstempel im ISO-Format (UTC) ohne Zusatzbibliothek
pub fn iso_now() -> String {
    let ms = now_ms();
    let secs = (ms / 1000) as i64;
    let (days, rem) = (secs.div_euclid(86400), secs.rem_euclid(86400));
    // Tage seit 1970 → Datum (Algorithmus von Howard Hinnant)
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rem / 3600, rem % 3600 / 60, rem % 60, ms % 1000)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn base64url_matches_node() {
        assert_eq!(b64url(b"hello"), "aGVsbG8");
        assert_eq!(b64url(b"\xff\xfe"), "__4");
        assert_eq!(b64url(b"abc"), "YWJj");
    }
    #[test] fn log_name_only_file_names() {
        assert_eq!(log_name(Some(&json!("..\\x.log"))), "relay.log");
        assert_eq!(log_name(Some(&json!("mein.log"))), "mein.log");
    }
}
