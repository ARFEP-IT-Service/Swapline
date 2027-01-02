// Fernzugriff – Gerät: bleibt mit jedem gekoppelten Haupt-PC (Swapline am PC oder Swapline Server) im Hintergrund verbunden.
// Wege: direkte Adressen der Reihe nach, danach der Vermittler (Ende-zu-Ende dieselbe TLS-PSK-Verbindung). Anfragen der
// Oberfläche für Chats eines Haupt-PCs gehen über remote:call an genau diesen Haupt-PC (nur freigegebene Kanäle).
use crate::app::{app, emit, jstr, tr};
use crate::folders::{clean_color, clean_icon, clean_name, is_model, EFFORTS, MODES};
use crate::host::{hex_n, valid_address};
use crate::util::{hmac_hex, host_name, log, read_line, sha256};
use openssl::ssl::{SslConnector, SslMethod, SslVerifyMode, SslVersion};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, oneshot};

const MAX_FRAME: usize = 48 * 1024 * 1024;
const CALL_TIMEOUT: Duration = Duration::from_secs(120);
const ROUTE_TIMEOUT: Duration = Duration::from_secs(4);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const PAIR_TTL: Duration = Duration::from_secs(300);

#[derive(Clone)]
pub struct Target { pub addresses: Vec<String>, pub port: u16, pub device_id: String, pub key: Vec<u8>, pub relay: Option<Relay> }
#[derive(Clone)]
pub struct Relay { pub address: String, pub port: u16, pub host_id: String, pub dial_key: String, pub who: String }

enum Cmd { Call(String, Vec<Value>, oneshot::Sender<Result<Value, String>>), Routes(Vec<String>, Option<Relay>) }
pub struct Client { status: Arc<Mutex<(String, String)>>, cmd: mpsc::UnboundedSender<Cmd>, task: tokio::task::AbortHandle }
impl Drop for Client { fn drop(&mut self) { self.task.abort(); } }
impl Client {
    pub fn state(&self) -> String { self.status.lock().unwrap().0.clone() }
    pub fn via(&self) -> String { self.status.lock().unwrap().1.clone() }
}

// ---------- Verbindungsaufbau ----------
type Tls = tokio_openssl::SslStream<TcpStream>;
#[derive(Debug)]
#[allow(dead_code)] // msg: für das Protokoll bei Bedarf
pub struct ConnErr { pub code: String, pub msg: String }
fn cerr(code: &str, msg: impl Into<String>) -> ConnErr { ConnErr { code: code.into(), msg: msg.into() } }
fn unreachable(e: &ConnErr) -> bool { ["ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "ECONNRESET", "EHOSTOFFLINE"].contains(&e.code.as_str()) }
fn io_code(e: &std::io::Error) -> &'static str {
    use std::io::ErrorKind::*;
    match e.kind() { ConnectionRefused => "ECONNREFUSED", TimedOut => "ETIMEDOUT", ConnectionReset | ConnectionAborted => "ECONNRESET", HostUnreachable => "EHOSTUNREACH", NetworkUnreachable => "ENETUNREACH", _ => "ECONNREFUSED" }
}
async fn tcp(address: &str, port: u16, timeout: Duration) -> Result<TcpStream, ConnErr> {
    match tokio::time::timeout(timeout, TcpStream::connect((address, port))).await {
        Err(_) => Err(cerr("ETIMEDOUT", tr("Zeitüberschreitung", "Timed out"))),
        Ok(Err(e)) if e.kind() == std::io::ErrorKind::Other || e.to_string().contains("No such host") || e.raw_os_error() == Some(11001) => Err(cerr("ENOTFOUND", e.to_string())),
        Ok(Err(e)) => Err(cerr(io_code(&e), e.to_string())),
        Ok(Ok(s)) => { let _ = s.set_nodelay(true); crate::host::keepalive(&s); Ok(s) }
    }
}
async fn read_line_exact(s: &mut TcpStream, timeout: Duration) -> Result<Value, ConnErr> {
    let mut line = Vec::new();
    let mut b = [0u8; 1];
    loop {
        match tokio::time::timeout(timeout, s.read(&mut b)).await {
            Err(_) => return Err(cerr("ETIMEDOUT", tr("Zeitüberschreitung", "Timed out"))),
            Ok(Ok(0)) | Ok(Err(_)) => return Err(cerr("ECONNRESET", "Verbindung beendet")),
            Ok(Ok(_)) if b[0] == b'\n' => break,
            Ok(Ok(_)) => { line.push(b[0]); if line.len() > 64 * 1024 { return Err(cerr("ERELAY", "Zeile zu lang")); } }
        }
    }
    serde_json::from_slice(&line).map_err(|_| cerr("ERELAY", "ungültige Antwort"))
}
// Gerät → Haupt-PC über den Vermittler: anmelden mit HMAC(dialKey) über die Zufallszahl des Vermittlers
async fn dial_relay(r: &Relay, timeout: Duration) -> Result<TcpStream, ConnErr> {
    let mut s = tcp(&r.address, r.port, timeout).await?;
    let hello = read_line_exact(&mut s, CONNECT_TIMEOUT).await?;
    let Some(nonce) = hello["nonce"].as_str().filter(|_| hello["t"] == "hello") else { return Err(cerr("ERELAY", "kein Swapline-Vermittler")) };
    let mac = hmac_hex(r.dial_key.as_bytes(), &format!("dial|{nonce}|{}|{}", r.host_id, r.who));
    s.write_all(format!("{}\n", json!({ "t": "dial", "hostId": r.host_id, "who": r.who, "mac": mac })).as_bytes()).await.map_err(|e| cerr("ECONNRESET", e.to_string()))?;
    let reply = read_line_exact(&mut s, Duration::from_secs(30)).await?;
    if reply["t"] == "ok" { return Ok(s); }
    let e = reply["error"].as_str().unwrap_or("abgelehnt");
    if e == "offline" { Err(cerr("EHOSTOFFLINE", "Haupt-PC ist nicht beim Vermittler angemeldet")) } else { Err(cerr("ERELAY", format!("Vermittler: {e}"))) }
}
async fn tls_connect(raw: TcpStream, psk: &[u8], identity: &str, timeout: Duration) -> Result<Tls, ConnErr> {
    let mut b = SslConnector::builder(SslMethod::tls_client()).map_err(|e| cerr("EPROTO", e.to_string()))?;
    b.set_min_proto_version(Some(SslVersion::TLS1_2)).ok();
    b.set_max_proto_version(Some(SslVersion::TLS1_2)).ok();
    b.set_cipher_list("ECDHE-PSK-CHACHA20-POLY1305").map_err(|e| cerr("EPROTO", e.to_string()))?;
    b.set_verify(SslVerifyMode::NONE);
    let (key, id) = (psk.to_vec(), identity.to_string());
    b.set_psk_client_callback(move |_ssl, _hint, id_out, psk_out| {
        let idb = id.as_bytes();
        if idb.len() + 1 > id_out.len() || key.len() > psk_out.len() { return Ok(0); }
        id_out[..idb.len()].copy_from_slice(idb); id_out[idb.len()] = 0;
        psk_out[..key.len()].copy_from_slice(&key);
        Ok(key.len())
    });
    let mut cfg = b.build().configure().map_err(|e| cerr("EPROTO", e.to_string()))?;
    cfg.set_verify_hostname(false);
    cfg.set_use_server_name_indication(false);
    let ssl = cfg.into_ssl("swapline").map_err(|e| cerr("EPROTO", e.to_string()))?;
    let mut s = tokio_openssl::SslStream::new(ssl, raw).map_err(|e| cerr("EPROTO", e.to_string()))?;
    match tokio::time::timeout(timeout, Pin::new(&mut s).connect()).await {
        Err(_) => Err(cerr("ETIMEDOUT", tr("Zeitüberschreitung", "Timed out"))),
        Ok(Err(e)) => { let t = e.to_string(); Err(cerr(if t.contains("wrong version number") { "WRONG_VERSION_NUMBER" } else if t.contains("unexpected eof") || e.io_error().is_some() { "ECLOSED" } else { "EPROTO" }, t)) }
        Ok(Ok(())) => Ok(s),
    }
}
// Erster Weg, der klappt; nicht erreichbare kosten nur ein kurzes Warten. Andere Fehler (z. B. falscher Schlüssel) beenden
// die Suche – ein anderer Weg führt zum selben Haupt-PC.
async fn open_any(t: &Target, psk: &[u8], identity: &str) -> Result<(Tls, String), ConnErr> {
    let n = t.addresses.len() + t.relay.is_some() as usize;
    if n == 0 { return Err(cerr("ENOTFOUND", "Keine Adresse")); }
    let mut last = cerr("ENOTFOUND", "Keine Adresse");
    for a in &t.addresses {
        let timeout = if n > 1 { ROUTE_TIMEOUT } else { CONNECT_TIMEOUT };
        let r = async { let raw = tcp(a, t.port, timeout).await?; tls_connect(raw, psk, identity, CONNECT_TIMEOUT).await }.await;
        match r { Ok(s) => return Ok((s, a.clone())), Err(e) if unreachable(&e) => last = e, Err(e) => return Err(e) }
    }
    if let Some(r) = &t.relay {
        let raw = dial_relay(r, CONNECT_TIMEOUT).await?;
        return tls_connect(raw, psk, identity, CONNECT_TIMEOUT).await.map(|s| (s, "relay".to_string()));
    }
    Err(last)
}

// Koppeln: → (deviceId, key, dialKey, hostName, via)
pub async fn pair(addresses: Vec<String>, port: u16, code: &str, relay: Option<(String, u16, String)>) -> Result<Value, ConnErr> {
    let secret = crate::host::b32decode(code).filter(|s| s.len() == 16).ok_or_else(|| cerr("code", "code"))?;
    let psk = sha256(&[b"swapline-pair-v1", &secret]);
    let relay = relay.map(|(a, p, h)| Relay { address: a, port: p, host_id: h, dial_key: hex::encode(sha256(&[b"swapline-pair-dial-v1", &secret])), who: "pair".into() });
    let (s, via) = open_any(&Target { addresses, port, device_id: String::new(), key: vec![], relay }, &psk, "pair").await?;
    let (rd, mut wr) = tokio::io::split(s);
    wr.write_all(format!("{}\n", json!({ "t": "pair", "name": host_name() })).as_bytes()).await.map_err(|e| cerr("closed", e.to_string()))?;
    let mut br = BufReader::new(rd);
    let r = tokio::time::timeout(PAIR_TTL + Duration::from_secs(10), async {
        loop {
            match read_line(&mut br, 64 * 1024).await {
                Ok(Some(l)) => {
                    let Ok(m) = serde_json::from_slice::<Value>(&l) else { return Err(cerr("closed", "closed")) };
                    if m["t"] == "paired" && hex_n(&jstr(&m, "deviceId"), 16) && m["key"].is_string() {
                        let dk = jstr(&m, "dialKey");
                        return Ok(json!({ "deviceId": m["deviceId"], "key": m["key"], "dialKey": if hex_n(&dk, 64) { json!(dk) } else { Value::Null }, "hostName": crate::util::js_slice(&jstr(&m, "hostName"), 40), "via": via }));
                    }
                    if m["t"] == "pair-denied" { return Err(cerr("denied", "denied")); }
                }
                _ => return Err(cerr("closed", "closed")),
            }
        }
    }).await;
    r.unwrap_or_else(|_| Err(cerr("timeout", "timeout")))
}

pub fn create(host_id: String, target: Target) -> Client {
    let status = Arc::new(Mutex::new(("connecting".to_string(), String::new())));
    let (tx, rx) = mpsc::unbounded_channel();
    let task = tokio::spawn(client_loop(host_id, target, status.clone(), rx));
    Client { status, cmd: tx, task: task.abort_handle() }
}
fn set_status(st: &Arc<Mutex<(String, String)>>, s: &str, via: &str) { *st.lock().unwrap() = (s.into(), via.into()); crate::host::push_status(); }

async fn client_loop(host_id: String, mut t: Target, status: Arc<Mutex<(String, String)>>, mut rx: mpsc::UnboundedReceiver<Cmd>) {
    let mut delay = 2000u64;
    loop {
        set_status(&status, "connecting", "");
        let key = t.key.clone();
        let r = open_any(&t, &key, &t.device_id.clone()).await;
        let (s, via) = match r {
            Err(e) => {
                log(&format!("Fernzugriff: Verbindung zu {} – {}", t.addresses.iter().cloned().chain(t.relay.as_ref().map(|_| "Vermittler".to_string())).collect::<Vec<_>>().join(", "), e.code));
                set_status(&status, "reconnecting", "");
                let sleep = tokio::time::sleep(Duration::from_millis(delay));
                tokio::pin!(sleep);
                loop {
                    tokio::select! {
                        _ = &mut sleep => break,
                        c = rx.recv() => match c {
                            None => return,
                            Some(Cmd::Call(_, _, r)) => { let _ = r.send(Err(tr("Nicht mit dem Haupt-PC verbunden", "Not connected to the host PC"))); }
                            Some(Cmd::Routes(a, rl)) => { t.addresses = a; t.relay = rl; }
                        }
                    }
                }
                delay = (delay * 2).min(30_000);
                continue;
            }
            Ok(x) => x,
        };
        delay = 2000;
        set_status(&status, "connected", &via);
        let (rd, mut wr) = tokio::io::split(s);
        let (line_tx, mut line_rx) = mpsc::unbounded_channel::<Option<Vec<u8>>>();
        let reader = tokio::spawn(async move {
            let mut br = BufReader::new(rd);
            loop { match read_line(&mut br, MAX_FRAME).await { Ok(Some(l)) => { if line_tx.send(Some(l)).is_err() { break; } } _ => { let _ = line_tx.send(None); break; } } }
        });
        let mut calls: HashMap<u64, (oneshot::Sender<Result<Value, String>>, tokio::time::Instant)> = HashMap::new();
        let mut next = 1u64;
        let mut tick = tokio::time::interval(Duration::from_secs(5));
        loop {
            tokio::select! {
                l = line_rx.recv() => {
                    let Some(Some(l)) = l else { break };
                    let Ok(m) = serde_json::from_slice::<Value>(&l) else { break };
                    if m["t"] == "res" {
                        if let Some((r, _)) = m["id"].as_u64().and_then(|i| calls.remove(&i)) {
                            let _ = r.send(if m["ok"] == json!(true) { Ok(m["value"].clone()) } else { Err(m["error"].as_str().unwrap_or("Fehler").to_string()) });
                        }
                    } else if m["t"] == "evt" { on_event(&host_id, m["kind"].as_str().unwrap_or(""), &m["data"]); }
                }
                c = rx.recv() => match c {
                    None => { reader.abort(); return; }
                    Some(Cmd::Call(ch, args, r)) => {
                        let id = next; next += 1;
                        if wr.write_all(format!("{}\n", json!({ "t": "req", "id": id, "ch": ch, "args": args })).as_bytes()).await.is_err() { let _ = r.send(Err(tr("Verbindung zum Haupt-PC getrennt", "Connection to the host PC lost"))); break; }
                        calls.insert(id, (r, tokio::time::Instant::now()));
                    }
                    Some(Cmd::Routes(a, rl)) => { t.addresses = a; t.relay = rl; }
                },
                _ = tick.tick() => {
                    let late: Vec<u64> = calls.iter().filter(|(_, (_, at))| at.elapsed() > CALL_TIMEOUT).map(|(k, _)| *k).collect();
                    for k in late { if let Some((r, _)) = calls.remove(&k) { let _ = r.send(Err(tr("Zeitüberschreitung", "Timed out"))); } }
                }
            }
        }
        reader.abort();
        for (_, (r, _)) in calls.drain() { let _ = r.send(Err(tr("Verbindung zum Haupt-PC getrennt", "Connection to the host PC lost"))); }
        set_status(&status, "reconnecting", "");
        tokio::time::sleep(Duration::from_millis(delay)).await;
    }
}
fn on_event(host: &str, kind: &str, data: &Value) {
    match kind {
        "claude" if data["tabId"].is_string() && data["msg"].is_object() => emit("claude:event", json!({ "tabId": data["tabId"], "msg": data["msg"], "host": host })),
        "tabs" if data.is_array() => emit("remote:tabs", json!({ "host": host, "list": data.as_array().unwrap().iter().take(200).cloned().collect::<Vec<_>>() })),
        "store-changed" => emit("remote:storeChanged", json!({ "host": host })),
        _ => {}
    }
}

// ---------- Gekoppelte Haupt-PCs ----------
pub fn hosts() -> Vec<Value> { crate::store::get()["remoteHosts"].as_array().cloned().unwrap_or_default() }
fn host_target(h: &Value) -> Option<Target> {
    let key = crate::util::b64_decode(&crate::crypt::decrypt(h["keyEnc"].as_str()?).ok()?)?;
    let relay = (h["relay"].is_object() && h["relayKeyEnc"].is_string()).then(|| crate::crypt::decrypt(h["relayKeyEnc"].as_str().unwrap_or("")).ok()).flatten().map(|k| Relay {
        address: jstr(&h["relay"], "address"), port: h["relay"]["port"].as_u64().unwrap_or(0) as u16, host_id: jstr(&h["relay"], "hostId"), dial_key: k, who: jstr(h, "deviceId") });
    Some(Target { addresses: jstr(h, "address").split(',').map(|a| a.trim().to_string()).filter(|a| !a.is_empty()).collect(), port: h["port"].as_u64().unwrap_or(0) as u16, device_id: jstr(h, "deviceId"), key, relay })
}
pub fn connect_host(h: &Value) {
    let id = jstr(h, "id");
    app().st.lock().unwrap().clients.remove(&id);
    match host_target(h) { Some(t) => { let c = create(id.clone(), t); app().st.lock().unwrap().clients.insert(id, c); } None => log("Fernzugriff: Schlüssel eines Haupt-PCs nicht lesbar") }
}
pub fn init() { if crate::crypt::available() { for h in hosts() { connect_host(&h); } } }

// Der Haupt-PC meldet mit store:get, wie er erreichbar ist – für die nächste Verbindung merken (eigene Adresse bleibt vorn)
fn learn_reach(id: &str, reach: &Value) {
    let Some(h) = hosts().into_iter().find(|x| x["id"] == id) else { return };
    let mut addresses: Vec<String> = h["manual"].as_str().map(String::from).into_iter().collect();
    for a in reach["addresses"].as_array().cloned().unwrap_or_default() { if let Some(a) = a.as_str() { if !addresses.contains(&a.to_string()) { addresses.push(a.into()); } } }
    addresses.truncate(8);
    let address = if addresses.is_empty() { jstr(&h, "address") } else { addresses.join(",") };
    let old_key = h["relayKeyEnc"].as_str().and_then(|k| crate::crypt::decrypt(k).ok());
    let r = &reach["relay"];
    let same_relay = if r.is_object() { h["relay"].is_object() && h["relay"]["address"] == r["address"] && h["relay"]["port"] == r["port"] && h["relay"]["hostId"] == r["hostId"] && old_key.as_deref() == r["dialKey"].as_str() } else { !h["relay"].is_object() };
    if address == jstr(&h, "address") && same_relay { return; }
    let enc = if r.is_object() && !same_relay { crate::crypt::encrypt(&jstr(r, "dialKey")).ok() } else { None };
    crate::store::set(|s| {
        let Some(x) = s["remoteHosts"].as_array_mut().and_then(|l| l.iter_mut().find(|y| y["id"] == id)) else { return };
        x["address"] = json!(address);
        if r.is_object() { x["relay"] = json!({ "address": r["address"], "port": r["port"], "hostId": r["hostId"] }); if let Some(e) = &enc { x["relayKeyEnc"] = json!(e); } }
        else if let Some(o) = x.as_object_mut() { o.remove("relay"); o.remove("relayKeyEnc"); }
    });
    let relay = r.is_object().then(|| Relay { address: jstr(r, "address"), port: r["port"].as_u64().unwrap_or(0) as u16, host_id: jstr(r, "hostId"), dial_key: jstr(r, "dialKey"), who: jstr(&h, "deviceId") });
    if let Some(c) = app().st.lock().unwrap().clients.get(id) { let _ = c.cmd.send(Cmd::Routes(address.split(',').map(String::from).collect(), relay)); }
    crate::host::push_status();
}
// Stand eines Haupt-PCs für die Oberfläche: Namen, Bilder und Pfade werden wie lokale Eingaben geprüft
pub fn clean_host_store(r: &Value) -> Value {
    if !r.is_object() { return Value::Null; }
    let s = |v: &Value, max: usize| crate::util::js_slice(v.as_str().unwrap_or(""), max).to_string();
    let arr = |k: &str| r[k].as_array().cloned().unwrap_or_default();
    let rr = &r["reach"]["relay"];
    let relay_ok = rr.is_object() && valid_address(rr["address"].as_str().unwrap_or("")) && rr["port"].is_u64() && hex_n(&jstr(rr, "hostId"), 16) && hex_n(&jstr(rr, "dialKey"), 64);
    json!({
        "profiles": arr("profiles").iter().map(|p| json!({ "id": s(&p["id"], 80), "name": clean_name(&p["name"], "?"), "color": clean_color(&p["color"], "#1581FF"), "isDefault": p["isDefault"] == json!(true), "provider": if crate::ollama::is(p) { json!("ollama") } else { Value::Null } })).collect::<Vec<_>>(),
        "activeProfileId": s(&r["activeProfileId"], 80),
        "projects": arr("projects").iter().map(|p| { let mut o = json!({ "id": s(&p["id"], 80), "name": clean_name(&p["name"], "?"), "color": clean_color(&p["color"], "#1581FF"), "cwd": s(&p["cwd"], 500) });
            if let Some(i) = clean_icon(&p["icon"]) { o["icon"] = json!(i); } if p["groupId"].is_string() { o["groupId"] = json!(s(&p["groupId"], 80)); } o }).collect::<Vec<_>>(),
        "projectGroups": arr("projectGroups").iter().map(|g| json!({ "id": s(&g["id"], 80), "name": clean_name(&g["name"], "?"), "color": clean_color(&g["color"], "#64748B") })).collect::<Vec<_>>(),
        "favorites": arr("favorites").iter().filter(|f| f["path"].is_string()).map(|f| json!({ "path": s(&f["path"], 500), "name": clean_name(&f["name"], "?") })).collect::<Vec<_>>(),
        "allowedFolders": arr("allowedFolders").iter().filter_map(|x| x.as_str()).map(|x| crate::util::js_slice(x, 500).to_string()).take(300).collect::<Vec<_>>(),
        "settings": { "model": if is_model(&r["settings"]["model"]) { json!(r["settings"]["model"].as_str().unwrap_or("")) } else { json!("") },
            "effort": if EFFORTS.contains(&r["settings"]["effort"].as_str().unwrap_or("")) { json!(r["settings"]["effort"].as_str().unwrap_or("")) } else { json!("") },
            "permissionMode": if MODES.contains(&r["settings"]["permissionMode"].as_str().unwrap_or("?")) { r["settings"]["permissionMode"].clone() } else { json!("default") } },
        "scope": { "limited": r["scope"]["limited"] == json!(true), "accountsLimited": r["scope"]["accountsLimited"] == json!(true), "newChats": r["scope"]["newChats"] != json!(false) },
        "hostName": clean_name(&r["hostName"], ""), "hostVersion": s(&r["hostVersion"], 40), "allowBypass": r["allowBypass"] == json!(true),
        "canEditProjects": r["canEditProjects"] == json!(true), "canRemoveProjects": r["canRemoveProjects"] == json!(true),
        "reach": { "addresses": r["reach"]["addresses"].as_array().cloned().unwrap_or_default().into_iter().filter(|a| valid_address(a.as_str().unwrap_or(""))).take(8).collect::<Vec<_>>(),
            "relay": if relay_ok { json!({ "address": rr["address"], "port": rr["port"], "hostId": rr["hostId"], "dialKey": rr["dialKey"] }) } else { Value::Null } },
    })
}
// Kanäle, die die Oberfläche für Chats eines Haupt-PCs aufrufen darf (der Haupt-PC prüft zusätzlich selbst)
const REMOTE_CALLS: &[&str] = &["store:get", "profiles:status", "profiles:models", "history:list", "history:loadSession", "history:search", "tabs:list", "session:attach", "session:pending", "files:upload",
    "session:send", "session:bash", "session:bashStop", "server:call", "files:image", "files:media", "web:image", "session:respond", "session:interrupt", "session:restart", "session:close", "session:confirmBypass", "task:readOutput",
    "projects:add", "projects:update", "projects:groupAdd", "projects:groupUpdate", "projects:remove", "projects:groupRemove"];
fn fallback(ch: &str) -> Value {
    match ch {
        "store:get" | "profiles:models" => Value::Null, "tabs:list" | "history:list" | "history:loadSession" | "history:search" => json!([]), "session:attach" => json!(false),
        "task:readOutput" => json!({ "error": "offline" }), "profiles:status" => json!({ "loggedIn": false }), _ => json!(false),
    }
}
pub async fn remote_call(host_id: &Value, ch: &Value, args: &Value) -> Result<Value, String> {
    let (Some(host), Some(ch), Some(args)) = (host_id.as_str(), ch.as_str(), args.as_array()) else { return Ok(json!(false)) };
    let allowed = REMOTE_CALLS.contains(&ch);
    if let Some(sid) = host.strip_prefix("ssh:") {
        let Some(srv) = crate::ssh::server(sid).filter(|_| allowed) else { return Ok(fallback(ch)) };
        return match crate::ssh::dispatch(&srv, ch, args.clone(), None).await {
            Ok(v) => Ok(if (ch == "store:get" || ch.starts_with("projects:")) && v.is_object() && v["error"].is_null() { let mut c = clean_host_store(&v); c.as_object_mut().map(|o| o.remove("reach")); c } else { v }),
            Err(e) => if ch.starts_with("projects:") { Ok(json!({ "error": e })) } else { Err(e) },
        };
    }
    let cmd = app().st.lock().unwrap().clients.get(host).map(|c| c.cmd.clone());
    let Some(cmd) = cmd.filter(|_| allowed) else { return Ok(fallback(ch)) };
    // „Alles erlauben“ zuerst auf diesem Gerät bestätigen (einmalig, wie lokal) – der Haupt-PC prüft die Gerätefreigabe
    if ch == "session:confirmBypass" && !crate::sessions::confirm_bypass_async(crate::ipc::Caller::Local).await { return Ok(json!(false)); }
    if ch == "session:send" && args.first().map(|a| a["tab"]["permissionMode"] == "bypassPermissions").unwrap_or(false) && !crate::sessions::confirm_bypass_async(crate::ipc::Caller::Local).await { return Ok(json!(false)); }
    let (tx, rx) = oneshot::channel();
    let _ = cmd.send(Cmd::Call(ch.into(), args.clone(), tx));
    match rx.await.unwrap_or_else(|_| Err("getrennt".into())) {
        Ok(v) => {
            if ch != "store:get" && !ch.starts_with("projects:") { return Ok(v); }
            let mut c = clean_host_store(&v);
            if ch == "store:get" && c.is_object() { learn_reach(host, &c["reach"].clone()); c.as_object_mut().map(|o| o.remove("reach")); } // Schlüssel des Vermittlers bleibt im Hauptprozess
            Ok(c)
        }
        Err(e) => {
            if ch == "session:send" { if let Some(id) = args.first().and_then(|a| a["tab"]["id"].as_str()) {
                emit("claude:event", json!({ "tabId": id, "msg": { "type": "app_error", "message": format!("{}{e}", tr("Haupt-PC: ", "Host PC: ")) } }));
                return Ok(json!(false));
            } }
            // Verlauf seitenweise: den Grund nennen, sonst sieht der Chat nur leer aus
            if ch == "history:loadSession" && args.first().is_some_and(|a| a["turns"].is_u64()) { return Ok(json!({ "error": e })); }
            Ok(fallback(ch))
        }
    }
}

// Kopplungslink (wie im QR-Code): swapline://pair?v=1&a=<Adressen>&p=<Port>&c=<Code>&n=<Name>[&r=<Vermittler:Port>&h=<hostId>]
fn parse_pair_link(text: &str) -> Option<(Vec<String>, u16, String, Option<(String, u16, String)>)> {
    let t = text.trim();
    if t.len() > 1000 || !t.starts_with("swapline://pair?") { return None; }
    let q: HashMap<String, String> = url::form_urlencoded::parse(t["swapline://pair?".len()..].as_bytes()).into_owned().collect();
    if q.get("v").map(|v| v.as_str()) != Some("1") { return None; }
    let addresses: Vec<String> = q.get("a").map(|a| a.split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).take(6).collect()).unwrap_or_default();
    let port: u16 = q.get("p")?.parse().ok().filter(|p| *p >= 1024)?;
    let code = q.get("c")?.to_uppercase();
    let code_ok = code.len() == 26 && code.chars().all(|c| "0123456789ABCDEFGHJKMNPQRSTVWXYZ".contains(c));
    if addresses.is_empty() || !addresses.iter().all(|a| valid_address(a)) || !code_ok { return None; }
    let r = q.get("r").cloned().unwrap_or_default();
    let h = q.get("h").cloned().unwrap_or_default();
    let relay = r.rfind(':').and_then(|i| { let (ra, rp) = (&r[..i], r[i + 1..].parse::<u16>().ok()?); (i > 0 && valid_address(ra) && rp >= 1 && hex_n(&h, 16)).then(|| (ra.to_string(), rp, h.clone())) });
    Some((addresses, port, code, relay))
}
fn with_error(e: &str) -> Value { let mut i = remote_info(); i["error"] = json!(e); i }
pub async fn pair_cmd(a: &Value) -> Value {
    let (addresses, port, code, relay, manual) = if a["link"].as_str().map(|l| !l.trim().is_empty()).unwrap_or(false) {
        match parse_pair_link(a["link"].as_str().unwrap_or("")) { Some((ad, p, c, r)) => (ad, p, c, r, None), None => return with_error(&tr("Kopplungslink ungültig", "Invalid pairing link")) }
    } else {
        let addr = a["address"].as_str().unwrap_or("").trim().to_string();
        let port = a["port"].as_u64().filter(|p| (1024..=65535).contains(p)).map(|p| p as u16);
        let code = a["code"].as_str().filter(|c| c.len() <= 64);
        match (valid_address(&addr), port, code) { (true, Some(p), Some(c)) => (vec![addr.clone()], p, c.to_string(), None, Some(addr)), _ => return with_error(&tr("Adresse, Port oder Code ungültig", "Invalid address, port or code")) }
    };
    if !crate::crypt::available() { return with_error(&tr("Verschlüsselter Speicher nicht verfügbar", "Encrypted storage not available")); }
    match pair(addresses.clone(), port, &code, relay.clone()).await {
        Ok(r) => {
            let label = addresses[0].clone();
            let (Ok(key_enc), dial) = (crate::crypt::encrypt(&jstr(&r, "key")), r["dialKey"].as_str().map(|k| crate::crypt::encrypt(k))) else { return with_error("Verschlüsselung fehlgeschlagen") };
            let mut host = json!({ "id": r["deviceId"], "name": clean_name(&r["hostName"], &label), "address": addresses.join(","), "port": port, "deviceId": r["deviceId"], "keyEnc": key_enc });
            if let Some(m) = &manual { host["manual"] = json!(m); }
            if let (Some((ra, rp, rh)), Some(Ok(dk))) = (&relay, dial) { host["relay"] = json!({ "address": ra, "port": rp, "hostId": rh }); host["relayKeyEnc"] = json!(dk); }
            // derselbe Haupt-PC schon gekoppelt (gleiche erste Adresse und Port oder gleiche Kennung beim Vermittler): ersetzen
            let same = |h: &Value| (h["port"] == json!(port) && jstr(h, "address").split(',').next() == Some(label.as_str())) || relay.as_ref().map(|r| h["relay"]["hostId"] == json!(r.2)).unwrap_or(false);
            for old in hosts().iter().filter(|h| same(h)) { app().st.lock().unwrap().clients.remove(&jstr(old, "id")); }
            let h2 = host.clone();
            crate::store::set(|s| { let mut list: Vec<Value> = s["remoteHosts"].as_array().cloned().unwrap_or_default().into_iter().filter(|h| !same(h)).collect(); list.push(h2); s["remoteHosts"] = json!(list); });
            connect_host(&host);
            log(&format!("Fernzugriff: mit Haupt-PC {label}:{port} gekoppelt{}", if r["via"] == "relay" { " (über Vermittler)" } else { "" }));
            let mut i = remote_info(); i["paired"] = r["deviceId"].clone(); i
        }
        Err(e) => {
            let msg = match e.code.as_str() {
                "code" => tr("Code ungültig", "Invalid code"), "denied" => tr("Am Haupt-PC abgelehnt", "Declined on the host PC"), "timeout" | "ETIMEDOUT" => tr("Zeitüberschreitung", "Timed out"),
                "ECONNREFUSED" => tr("Keine Verbindung – Fernzugriff am Haupt-PC an?", "No connection – is remote access on at the host PC?"), "ENOTFOUND" => tr("Adresse nicht gefunden", "Address not found"),
                "EHOSTOFFLINE" => tr("Haupt-PC ist nicht beim Vermittler angemeldet", "Host PC is not signed in at the relay"), "ERELAY" => tr("Vermittler hat abgelehnt", "Relay declined"),
                "WRONG_VERSION_NUMBER" => tr("Unter dieser Adresse antwortet kein Swapline-Haupt-PC – vermutlich der Vermittler. Für den Weg über den Vermittler am Haupt-PC „Kopplungslink kopieren“ und den Link hier einfügen.", "No Swapline host PC answers at this address – probably the relay. To connect via the relay, choose “Copy pairing link” on the host PC and paste the link here."),
                _ => tr("Code falsch oder abgelaufen", "Code wrong or expired"),
            };
            with_error(&msg)
        }
    }
}
pub fn host_update(a: &Value) -> Value {
    crate::store::set(|s| {
        let Some(h) = s["remoteHosts"].as_array_mut().and_then(|l| l.iter_mut().find(|x| x["id"] == a["id"])) else { return };
        if !a["name"].is_null() { h["name"] = json!(clean_name(&a["name"], &jstr(h, "name"))); }
        if !a["color"].is_null() { h["color"] = json!(clean_color(&a["color"], h["color"].as_str().unwrap_or("#475569"))); }
        if a.get("icon").is_some() { match clean_icon(&a["icon"]) { Some(i) => h["icon"] = json!(i), None => { h.as_object_mut().map(|o| o.remove("icon")); } } }
    });
    crate::host::push_status();
    remote_info()
}
pub fn host_remove(id: &Value) -> Value {
    let id = id.as_str().unwrap_or("").to_string();
    app().st.lock().unwrap().clients.remove(&id);
    crate::store::set(|s| { let l: Vec<Value> = s["remoteHosts"].as_array().cloned().unwrap_or_default().into_iter().filter(|h| h["id"] != id).collect(); s["remoteHosts"] = json!(l); });
    crate::host::push_status();
    remote_info()
}

pub fn remote_info() -> Value {
    let st = app().st.lock().unwrap();
    let client_state: HashMap<String, (String, String)> = st.clients.iter().map(|(k, c)| (k.clone(), (c.state(), c.via()))).collect();
    let ssh_state = st.ssh_state.clone();
    drop(st);
    let mut list: Vec<Value> = hosts().iter().map(|h| {
        let id = jstr(h, "id");
        let (state, via) = client_state.get(&id).cloned().unwrap_or(("off".into(), String::new()));
        let mut o = json!({ "id": id, "kind": "swapline", "name": h["name"], "address": jstr(h, "address").split(',').next().unwrap_or(""), "port": h["port"], "relay": h["relay"].is_object(),
            "via": via, "color": h["color"].as_str().unwrap_or("#475569"), "state": state });
        if h["icon"].is_string() { o["icon"] = h["icon"].clone(); }
        o
    }).collect();
    for x in crate::ssh::servers() {
        let s = ssh_state.get(&jstr(&x, "id")).cloned().unwrap_or(json!({}));
        list.push(json!({ "id": format!("ssh:{}", jstr(&x, "id")), "kind": "ssh", "name": x["name"], "address": format!("{}@{}", jstr(&x, "user"), jstr(&x, "host")), "port": x["port"],
            "color": x["color"].as_str().unwrap_or("#0EA5E9"), "folders": x["folders"], "state": s["state"].as_str().unwrap_or("off"), "error": s["error"].as_str().unwrap_or("") }));
    }
    json!({ "available": crate::crypt::available(), "host": crate::host::host_info(), "hosts": list, "sshAvailable": crate::ssh::ssh_exe().exists() })
}
