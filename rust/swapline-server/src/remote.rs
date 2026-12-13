// Fernzugriff wie „Haupt-PC“ in Swapline (src/remote.js): TLS 1.2 mit vorab geteiltem Schlüssel je Gerät (TLS-PSK,
// ECDHE-PSK-CHACHA20-POLY1305). Der Schlüssel ist zugleich Ausweis und Verschlüsselung – ohne Zertifikate. Er entsteht
// beim Koppeln: „swapline-server pair“ zeigt einen Einmal-Code (128 Bit, 5 Minuten), das Gerät meldet sich damit, die
// Kopplung wird im Terminal bestätigt und der Server schickt über die verschlüsselte Verbindung einen eigenen
// 256-Bit-Schlüssel für das Gerät. Nachrichten: eine JSON-Zeile je Nachricht. Gerät → Server {t:'req', id, ch, args},
// Server → Gerät {t:'res', id, ok, value | error} und {t:'evt', kind, data}.
//
// Dazu der Vermittler (src/relay-link.js): eine Steuerverbindung nach außen; meldet sich dort ein Gerät, prüft DIESER
// Server dessen HMAC (dialKey) und baut eine Datenverbindung auf, die wie eine direkte Verbindung angenommen wird.
use crate::config::{self, Device, RelayCfg, hex_n};
use crate::daemon::{App, State};
use crate::util::{hmac_hex, log, now_ms, random_bytes, random_hex, read_line, same_ct, sha256};
use openssl::ssl::{Ssl, SslContext, SslMethod, SslVersion};
use serde_json::{Value, json};
use std::pin::Pin;
use std::sync::{Arc, Weak};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot};
use tokio::task::AbortHandle;

pub const MAX_FRAME: usize = 48 * 1024 * 1024; // größte Nachricht (Bilder als base64)
pub const PAIR_TTL: u64 = 5 * 60 * 1000;
const FAIL_WINDOW: u64 = 10 * 60 * 1000;
const FAIL_LIMIT: usize = 10; // so viele fehlgeschlagene Anmeldungen je Adresse, dann Sperre
const B32: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford-Base32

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
pub fn device_id_ok(s: &str) -> bool { hex_n(s, 16) }

pub struct Pairing { pub key: Vec<u8>, pub dial_key: String, pub expires: u64 }

// Verbindung eines Geräts. Entfernen aus der Liste trennt sie (Drop beendet Lesen und Schreiben).
pub struct Conn { pub cid: u64, pub tx: mpsc::UnboundedSender<String>, reader: Option<AbortHandle>, _kill: oneshot::Sender<()> }
impl Drop for Conn { fn drop(&mut self) { if let Some(r) = &self.reader { r.abort(); } } }

impl State {
    fn blocked(&self, addr: &str) -> bool { self.fails.get(addr).map(|v| v.iter().filter(|t| now_ms() - **t < FAIL_WINDOW).count() >= FAIL_LIMIT).unwrap_or(false) }
    fn note_fail(&mut self, addr: &str) {
        let now = now_ms();
        let v = self.fails.entry(addr.to_string()).or_default();
        v.retain(|t| now - *t < FAIL_WINDOW);
        v.push(now);
        if self.fails.len() > 10000 { self.fails.retain(|_, v| v.iter().any(|t| now - *t < FAIL_WINDOW)); }
    }
    fn key_for(&self, identity: &str) -> Option<Vec<u8>> {
        if identity == "pair" { return self.pairing.as_ref().filter(|p| now_ms() < p.expires).map(|p| p.key.clone()); }
        if !device_id_ok(identity) { return None; }
        let d = self.cfg.devices.iter().find(|d| d.id == identity)?;
        crate::util::b64_decode(&d.key_enc).filter(|k| !k.is_empty())
    }
    pub fn start_pairing(&mut self) -> (String, u64) {
        let secret = random_bytes(16);
        let expires = now_ms() + PAIR_TTL;
        self.pairing = Some(Pairing { key: sha256(&[b"swapline-pair-v1", &secret]), dial_key: hex::encode(sha256(&[b"swapline-pair-dial-v1", &secret])), expires });
        let code = b32encode(&secret);
        let formatted = code.as_bytes().chunks(4).map(|c| std::str::from_utf8(c).unwrap_or("")).collect::<Vec<_>>().join("-");
        (formatted, expires)
    }
    pub fn pair_dial_key(&self) -> Option<String> { self.pairing.as_ref().filter(|p| now_ms() < p.expires).map(|p| p.dial_key.clone()) }
    pub fn push(&self, dev_id: &str, kind: &str, data: &Value) {
        if let Some(c) = self.conns.get(dev_id) { let _ = c.tx.send(json!({ "t": "evt", "kind": kind, "data": data }).to_string()); }
    }
    pub fn broadcast(&self, kind: &str, data: &Value) {
        let line = json!({ "t": "evt", "kind": kind, "data": data }).to_string();
        for c in self.conns.values() { let _ = c.tx.send(line.clone()); }
    }
}

// TLS-Kontext: Schlüssel je Gerät (bzw. beim Koppeln der aus dem Einmal-Code) über die Identität
pub fn tls_context(app: Weak<App>) -> SslContext {
    let mut b = SslContext::builder(SslMethod::tls_server()).expect("OpenSSL");
    b.set_min_proto_version(Some(SslVersion::TLS1_2)).expect("TLS 1.2");
    b.set_max_proto_version(Some(SslVersion::TLS1_2)).expect("TLS 1.2");
    b.set_cipher_list("ECDHE-PSK-CHACHA20-POLY1305").expect("Cipher");
    b.set_psk_server_callback(move |_ssl, identity, out| {
        let (Some(app), Some(id)) = (app.upgrade(), identity.and_then(|i| std::str::from_utf8(i).ok())) else { return Ok(0) };
        let key = app.st.lock().unwrap().key_for(id);
        Ok(match key { Some(k) if k.len() <= out.len() => { out[..k.len()].copy_from_slice(&k); k.len() } _ => 0 })
    });
    b.build()
}

pub async fn listen(app: &Arc<App>, port: u16) -> std::io::Result<u16> {
    let l = TcpListener::bind(("0.0.0.0", port)).await?;
    let p = l.local_addr()?.port();
    let a = app.clone();
    let task = tokio::spawn(async move {
        loop {
            let Ok((s, peer)) = l.accept().await else { tokio::time::sleep(Duration::from_millis(200)).await; continue };
            let ip = match peer.ip() { std::net::IpAddr::V6(v) => v.to_ipv4_mapped().map(|x| format!("::ffff:{x}")).unwrap_or_else(|| v.to_string()), v => v.to_string() };
            tokio::spawn(handle_conn(a.clone(), s, ip));
        }
    });
    app.tasks.lock().unwrap().push(task.abort_handle());
    Ok(p)
}

// Verbindung, die der Vermittler hergestellt hat: wie eine direkte annehmen – Sperre je Gerät-Adresse („relay:…“),
// sonst würde ein Fremder über den Vermittler alle Geräte aussperren
pub fn adopt(app: &Arc<App>, s: TcpStream, from: &str) {
    let clean: String = from.chars().filter(|c| c.is_ascii_hexdigit() || *c == ':' || *c == '.').take(45).collect();
    tokio::spawn(handle_conn(app.clone(), s, format!("relay:{}", if clean.is_empty() { "?" } else { &clean })));
}

async fn handle_conn(app: Arc<App>, s: TcpStream, addr: String) {
    if app.st.lock().unwrap().blocked(&addr) { return; }
    let _ = s.set_nodelay(true);
    let Some(ctx) = app.tls.get() else { return };
    let Ok(ssl) = Ssl::new(ctx) else { return };
    let Ok(mut tls) = tokio_openssl::SslStream::new(ssl, s) else { return };
    let r = tokio::time::timeout(Duration::from_secs(15), Pin::new(&mut tls).accept()).await;
    let err = match r { Ok(Ok(())) => None, Ok(Err(e)) => Some(e.to_string()), Err(_) => Some("ETIMEDOUT".into()) };
    if let Some(e) = err {
        app.st.lock().unwrap().note_fail(&addr);
        log(&format!("Fernzugriff: Anmeldung abgelehnt ({addr}): {}", e.lines().next().unwrap_or("")));
        return;
    }
    let identity = tls.ssl().psk_identity().and_then(|i| std::str::from_utf8(i).ok()).unwrap_or("").to_string();
    if identity == "pair" { handle_pairing(app, tls, addr).await } else { on_secure(app, tls, identity, addr).await }
}

type Tls = tokio_openssl::SslStream<TcpStream>;

async fn on_secure(app: Arc<App>, tls: Tls, identity: String, addr: String) {
    let name = { let st = app.st.lock().unwrap(); st.cfg.devices.iter().find(|d| d.id == identity).map(|d| d.name.clone()) };
    let Some(name) = name else { return };
    let (rd, mut wr) = tokio::io::split(tls);
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let (kill_tx, mut kill_rx) = oneshot::channel::<()>();
    let cid = app.next_id();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                m = rx.recv() => match m {
                    Some(line) => { if wr.write_all(line.as_bytes()).await.is_err() || wr.write_all(b"\n").await.is_err() { break; } }
                    None => break,
                },
                _ = &mut kill_rx => break,
            }
        }
        let _ = wr.shutdown().await;
    });
    {
        let mut st = app.st.lock().unwrap();
        st.conns.insert(identity.clone(), Conn { cid, tx: tx.clone(), reader: None, _kill: kill_tx }); // nur eine Verbindung je Gerät
        let now = now_ms();
        let devices: Vec<Device> = st.cfg.devices.iter().cloned().map(|mut d| {
            if d.id == identity { d.extra.insert("lastSeen".into(), json!(now)); d.extra.insert("lastAddress".into(), json!(addr)); }
            d
        }).collect();
        st.cfg.devices = devices;
        config::save(&st.cfg);
    }
    log(&format!("Fernzugriff: Gerät „{name}“ verbunden ({addr})"));
    let a = app.clone();
    let dev_id = identity.clone();
    let reader = tokio::spawn(async move {
        let mut br = BufReader::new(rd);
        while let Ok(Some(line)) = read_line(&mut br, MAX_FRAME).await {
            if line.is_empty() { continue; }
            let Ok(msg) = serde_json::from_slice::<Value>(&line) else { break };
            if msg.get("t").and_then(|t| t.as_str()) != Some("req") { continue; }
            let Some(ch) = msg.get("ch").and_then(|c| c.as_str()).map(String::from) else { continue };
            let id = msg.get("id").cloned().unwrap_or(Value::Null);
            let args = match msg.get("args") { Some(Value::Array(a)) => a.clone(), _ => vec![] };
            let (a2, tx2, dev_id2) = (a.clone(), tx.clone(), dev_id.clone());
            tokio::spawn(async move {
                // aktueller Stand (z. B. Rechte geändert, entfernt)
                let dev = a2.st.lock().unwrap().cfg.devices.iter().find(|d| d.id == dev_id2).cloned();
                let Some(dev) = dev else { a2.st.lock().unwrap().conns.remove(&dev_id2); return };
                let res = match crate::daemon::dispatch(&a2, &dev, &ch, &args).await {
                    Ok(v) => json!({ "t": "res", "id": id, "ok": true, "value": v }),
                    Err(e) => json!({ "t": "res", "id": id, "ok": false, "error": crate::util::js_slice(&e, 300) }),
                };
                let _ = tx2.send(res.to_string());
            });
        }
        let mut st = a.st.lock().unwrap();
        if st.conns.get(&dev_id).map(|c| c.cid) == Some(cid) { st.conns.remove(&dev_id); drop(st); crate::daemon::push_tabs(&a); }
    });
    {
        let mut st = app.st.lock().unwrap();
        match st.conns.get_mut(&identity) { Some(c) if c.cid == cid => c.reader = Some(reader.abort_handle()), _ => reader.abort() }
    }
    crate::daemon::push_tabs(&app); // Gerät verbunden: Liste der offenen Chats neu verteilen
}

async fn handle_pairing(app: Arc<App>, tls: Tls, addr: String) {
    let p = app.st.lock().unwrap().pairing.take(); // Code gilt genau einmal – auch wenn das Koppeln abgelehnt wird
    let _ = tokio::time::timeout(Duration::from_millis(PAIR_TTL), async move {
        let mut br = BufReader::new(tls);
        let Ok(Some(line)) = read_line(&mut br, 64 * 1024).await else { return };
        let Ok(msg) = serde_json::from_slice::<Value>(&line) else { return };
        if msg.get("t").and_then(|t| t.as_str()) != Some("pair") || p.is_none() { return; }
        let raw = match msg.get("name") { Some(Value::String(s)) => s.clone(), _ => String::new() };
        let name: String = raw.chars().filter(|c| c.is_alphanumeric() || " ._-".contains(*c)).collect();
        let name = crate::util::js_slice(&name, 40).to_string();
        let name = if name.is_empty() { "Gerät".to_string() } else { name };
        // Bestätigung im Terminal; Verbindung weg = abgebrochen (kein verwaister Eintrag)
        let mut probe = [0u8; 1];
        let answer = tokio::select! {
            a = confirm_pair(&app, &name, &addr) => Some(a),
            _ = br.read(&mut probe) => None,
        };
        let Some(answer) = answer else { log(&format!("Fernzugriff: Kopplung von „{name}“ abgebrochen (Verbindung weg)")); return };
        let Some((allow_bypass, allow_bang)) = answer else {
            log(&format!("Fernzugriff: Kopplung von „{name}“ ({addr}) abgelehnt"));
            let _ = br.write_all(b"{\"t\":\"pair-denied\"}\n").await;
            let _ = br.shutdown().await;
            return;
        };
        let id = random_hex(8);
        let key = random_bytes(32);
        let dial_key = random_hex(32); // eigener Schlüssel dieses Geräts für den Vermittler
        {
            let mut st = app.st.lock().unwrap();
            let mut extra = serde_json::Map::new();
            extra.insert("createdAt".into(), json!(now_ms()));
            extra.insert("lastSeen".into(), Value::Null);
            extra.insert("lastAddress".into(), json!(addr));
            extra.insert("allowProjects".into(), json!(false));
            extra.insert("allowServers".into(), json!(false));
            st.cfg.devices.push(Device { id: id.clone(), name: name.clone(), key_enc: crate::util::b64(&key), dial_key_enc: dial_key.clone(), allow_bypass, allow_bang, extra });
            config::save(&st.cfg);
        }
        log(&format!("Fernzugriff: Gerät „{name}“ ({addr}) gekoppelt"));
        let msg = json!({ "t": "paired", "deviceId": id, "key": crate::util::b64(&key), "dialKey": dial_key, "hostName": crate::util::host_name() });
        let _ = br.write_all(format!("{msg}\n").as_bytes()).await;
        let _ = br.flush().await;
        let _ = br.shutdown().await;
        crate::daemon::push_tabs(&app);
    }).await;
}

// Bestätigung über „swapline-server pair“ → Some((allowBypass, allowBang)) oder None (abgelehnt). Rechte nur, wenn dort
// einzeln mit „j“ bestätigt (Standard: nein).
async fn confirm_pair(app: &Arc<App>, name: &str, address: &str) -> Option<(bool, bool)> {
    let rx = {
        let mut st = app.st.lock().unwrap();
        let pairer = st.pairer.as_mut()?;
        let id = random_hex(4);
        let (tx, rx) = oneshot::channel();
        pairer.answers.insert(id.clone(), tx);
        let _ = pairer.tx.send(json!({ "event": "confirm", "id": id, "name": name, "address": address }).to_string());
        rx
    };
    let a = tokio::time::timeout(Duration::from_millis(PAIR_TTL), rx).await.ok()?.ok()?;
    if !a.0 { return None; }
    let (app2, name2) = (app.clone(), name.to_string());
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(200)).await;
        let mut st = app2.st.lock().unwrap();
        if let Some(p) = st.pairer.take() { let _ = p.tx.send(json!({ "event": "paired", "name": name2 }).to_string()); }
    });
    Some((a.1, a.2))
}

// ---------- Vermittler ----------
const RELAY_TIMEOUT: Duration = Duration::from_secs(15);

fn keepalive(s: &TcpStream) {
    use std::os::fd::AsRawFd;
    let fd = s.as_raw_fd();
    let on: libc::c_int = 1;
    let idle: libc::c_int = 30;
    unsafe {
        libc::setsockopt(fd, libc::SOL_SOCKET, libc::SO_KEEPALIVE, &on as *const _ as *const libc::c_void, std::mem::size_of::<libc::c_int>() as u32);
        libc::setsockopt(fd, libc::IPPROTO_TCP, libc::TCP_KEEPIDLE, &idle as *const _ as *const libc::c_void, std::mem::size_of::<libc::c_int>() as u32);
    }
}
// Zeile Byte für Byte lesen – danach folgende Daten (TLS des Geräts) bleiben im Socket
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
async fn dial(r: &RelayCfg) -> Result<TcpStream, String> {
    let s = tokio::time::timeout(RELAY_TIMEOUT, TcpStream::connect((r.address.as_str(), r.port))).await
        .map_err(|_| "Zeitüberschreitung".to_string())?.map_err(|e| e.to_string())?;
    keepalive(&s);
    let _ = s.set_nodelay(true);
    Ok(s)
}

pub fn set_relay_state(app: &Arc<App>, state: &str, detail: &str) {
    app.st.lock().unwrap().relay_state = (state.into(), detail.into());
    log(&format!("Vermittler: {state}{}", if detail.is_empty() { String::new() } else { format!(" – {detail}") }));
}

pub fn apply_relay(app: &Arc<App>) {
    let mut st = app.st.lock().unwrap();
    if let Some(t) = st.relay_task.take() { t.abort(); }
    match st.cfg.relay.clone() {
        None => { st.relay_state = ("off".into(), String::new()); }
        Some(r) => {
            let host_id = st.cfg.host_id.clone();
            let t = tokio::spawn(relay_loop(app.clone(), r, host_id));
            st.relay_task = Some(t.abort_handle());
        }
    }
}

async fn relay_loop(app: Arc<App>, r: RelayCfg, host_id: String) {
    let mut delay = 2000u64;
    loop {
        set_relay_state(&app, "connecting", "");
        match relay_register(&r, &host_id).await {
            Err((pending, msg)) => {
                set_relay_state(&app, if pending { "pending" } else { "error" }, &msg);
                if pending { delay = 15_000; } // bis zur Freigabe regelmäßig nachfragen
                tokio::time::sleep(Duration::from_millis(delay)).await;
                delay = (delay * 2).min(60_000);
            }
            Ok(s) => {
                delay = 2000;
                set_relay_state(&app, "connected", "");
                relay_control(&app, s, &r, &host_id).await;
                set_relay_state(&app, "error", "Verbindung zum Vermittler getrennt");
                tokio::time::sleep(Duration::from_millis(delay)).await;
            }
        }
    }
}

async fn relay_register(r: &RelayCfg, host_id: &str) -> Result<TcpStream, (bool, String)> {
    let mut s = dial(r).await.map_err(|e| (false, e))?;
    let hello = read_line_exact(&mut s).await.map_err(|e| (false, e))?;
    let Some(nonce) = hello.get("nonce").and_then(|n| n.as_str()).filter(|_| hello.get("t").and_then(|t| t.as_str()) == Some("hello")) else { return Err((false, "kein Swapline-Vermittler".into())) };
    let msg = json!({ "t": "host", "key": r.key_id, "hostId": host_id, "mac": hmac_hex(r.key.as_bytes(), &format!("host|{nonce}|{host_id}")) });
    s.write_all(format!("{msg}\n").as_bytes()).await.map_err(|e| (false, e.to_string()))?;
    let reply = read_line_exact(&mut s).await.map_err(|e| (false, e))?;
    if reply.get("t").and_then(|t| t.as_str()) == Some("registered") { return Ok(s); }
    let err = reply.get("error").and_then(|e| e.as_str()).unwrap_or("");
    Err((err == "pending", match err {
        "voll" => "Vermittler ist voll",
        "pending" => "Wartet auf Freigabe in der App „Swapline Relay“ (dort „Erlauben“)",
        "veraltet" => "Alter Einrichtungscode – in Swapline Relay einen neuen Code für diesen PC erzeugen",
        _ => "Anmeldung abgelehnt – Einrichtungscode prüfen (in Swapline Relay entfernt?)",
    }.to_string()))
}

async fn relay_control(app: &Arc<App>, s: TcpStream, r: &RelayCfg, host_id: &str) {
    let (rd, wr) = s.into_split();
    let wr = Arc::new(tokio::sync::Mutex::new(wr));
    let w2 = wr.clone();
    let ping = tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            if w2.lock().await.write_all(b"{\"t\":\"ping\"}\n").await.is_err() { break; }
        }
    });
    let mut br = BufReader::new(rd);
    while let Ok(Some(line)) = read_line(&mut br, 64 * 1024).await {
        let Ok(m) = serde_json::from_slice::<Value>(&line) else { continue };
        if m.get("t").and_then(|t| t.as_str()) != Some("incoming") { continue; }
        let (Some(id), Some(nonce)) = (m.get("id").and_then(|x| x.as_str()), m.get("nonce").and_then(|x| x.as_str())) else { continue };
        let who = m.get("who").and_then(|x| x.as_str()).unwrap_or("");
        let mac = m.get("mac").and_then(|x| x.as_str()).unwrap_or("");
        let from: String = m.get("from").and_then(|x| x.as_str()).unwrap_or("").chars().take(64).collect();
        // nur gekoppelte Geräte (je Gerät ein eigener dialKey, entfernt = ungültig) und ein laufendes Koppeln
        if !verify_dial(app, who, nonce, mac, host_id) {
            log(&format!("Vermittler: Gerät {} abgelehnt (falsche Kennung)", if from.is_empty() { "?" } else { &from }));
            let _ = wr.lock().await.write_all(format!("{}\n", json!({ "t": "reject", "id": id })).as_bytes()).await;
            continue;
        }
        let (app2, r2, id2) = (app.clone(), r.clone(), id.to_string());
        tokio::spawn(async move {
            let res: Result<TcpStream, String> = async {
                let mut s = dial(&r2).await?;
                let hello = read_line_exact(&mut s).await?;
                let nonce = hello.get("nonce").and_then(|n| n.as_str()).filter(|_| hello.get("t").and_then(|t| t.as_str()) == Some("hello")).ok_or("kein Vermittler")?;
                let msg = json!({ "t": "accept", "id": id2, "mac": hmac_hex(r2.key.as_bytes(), &format!("accept|{nonce}|{id2}")) });
                s.write_all(format!("{msg}\n").as_bytes()).await.map_err(|e| e.to_string())?;
                Ok(s)
            }.await;
            match res { Ok(s) => adopt(&app2, s, &from), Err(e) => log(&format!("Vermittler: Datenverbindung fehlgeschlagen – {e}")) }
        });
    }
    ping.abort();
}

// Gerät beim Einwählen: eigener dialKey (entfernte Geräte haben keinen mehr), beim Koppeln der Schlüssel aus dem Code
fn verify_dial(app: &Arc<App>, who: &str, nonce: &str, mac: &str, host_id: &str) -> bool {
    let st = app.st.lock().unwrap();
    let key = if who == "pair" { st.pair_dial_key() } else { st.cfg.devices.iter().find(|d| d.id == who).map(|d| d.dial_key_enc.clone()) };
    match key { Some(k) if !k.is_empty() => same_ct(mac, &hmac_hex(k.as_bytes(), &format!("dial|{nonce}|{host_id}|{who}"))), _ => false }
}

#[cfg(test)]
mod tests {
    #[test] fn base32_like_node() {
        // Werte aus src/remote.js (b32encode)
        assert_eq!(super::b32encode(&[0u8; 16]), "00000000000000000000000000");
        assert_eq!(super::b32encode(b"hello"), "D1JPRV3F");
        assert_eq!(super::b32encode(&[0xffu8; 16]).len(), 26);
    }
}
