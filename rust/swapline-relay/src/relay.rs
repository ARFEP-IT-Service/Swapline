// Der Vermittler – gleiches Protokoll wie relay/app/core.js (Relay 0.3):
//   Vermittler → jede neue Verbindung:  {"t":"hello","v":2,"nonce":"<hex>"}
//   Haupt-PC (Steuerung):  {"t":"host","key":"<Eintrag>","hostId":"<hex16>","mac":HMAC(Schlüssel,"host|nonce|hostId")}
//   Haupt-PC (Daten):      {"t":"accept","id":"<id>","mac":HMAC(Schlüssel,"accept|nonce|id")}
//   Gerät:                 {"t":"dial","hostId":"<hex16>","who":"<Geräte-ID|pair>","mac":HMAC(dialKey,"dial|nonce|hostId|who")}
// Der Vermittler prüft Haupt-PCs (Schlüssel je PC, „Erlauben“) und reicht danach nur Bytes durch; die Kennung eines
// Geräts prüft der Haupt-PC. Er sieht keine Inhalte (innen läuft TLS-PSK zwischen Gerät und Haupt-PC).
use crate::store::{self, is_hex, now_ms, Entry};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot};

const MAX_LINE: usize = 4096;
const AUTH_TIMEOUT: Duration = Duration::from_secs(10);
const DIAL_TIMEOUT: Duration = Duration::from_secs(15);
const FAIL_WINDOW: u64 = 10 * 60_000;
const FAIL_LIMIT: usize = 10;
const RATE_WINDOW: u64 = 60_000;
const RATE_LIMIT: usize = 60;

pub fn hmac_hex(key: &[u8], msg: &str) -> String {
    let mut k = if key.len() > 64 { Sha256::digest(key).to_vec() } else { key.to_vec() };
    k.resize(64, 0);
    let ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    let mut inner = Sha256::new(); inner.update(&ipad); inner.update(msg.as_bytes());
    let ih = inner.finalize();
    let mut outer = Sha256::new(); outer.update(&opad); outer.update(ih);
    hex::encode(outer.finalize())
}
// Vergleich in konstanter Zeit
fn same(a: &str, b: &str) -> bool { a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0 }

enum DialAnswer { Accept(BufReader<TcpStream>), Reject }

struct HostConn { tx: mpsc::UnboundedSender<String>, entry: String, ip: String, since: u64, pipes: usize, seq: u64 }
struct Pending { host_id: String, ip: String, answer: oneshot::Sender<DialAnswer> }
struct Waiting { host_id: String, ip: String, since: u64 }

pub struct Limits { pub per_host: usize, pub total: usize, pub connections: usize }

#[derive(Default)]
struct Inner {
    hosts: HashMap<String, HostConn>,
    pending: HashMap<String, Pending>,
    waiting: HashMap<String, Waiting>,
    fails: HashMap<String, Vec<u64>>,
    rate: HashMap<String, Vec<u64>>,
    reasons: HashMap<String, String>,
    entries: Vec<Entry>,
    connections: usize,
    seq: u64,
}

#[derive(Clone)]
pub struct Relay { inner: Arc<Mutex<Inner>>, limits: Arc<Limits>, log: Arc<dyn Fn(String) + Send + Sync> }

fn recent(m: &HashMap<String, Vec<u64>>, ip: &str, win: u64) -> Vec<u64> {
    let now = now_ms();
    m.get(ip).map(|v| v.iter().copied().filter(|t| now - t < win).collect()).unwrap_or_default()
}
fn note(m: &mut HashMap<String, Vec<u64>>, ip: &str, win: u64) {
    let mut v = recent(m, ip, win); v.push(now_ms()); m.insert(ip.into(), v);
}
fn line(o: Value) -> String { o.to_string() + "\n" }

impl Relay {
    pub fn new(entries: Vec<Entry>, limits: Limits, log: impl Fn(String) + Send + Sync + 'static) -> Self {
        let r = Relay { inner: Arc::new(Mutex::new(Inner { entries, ..Default::default() })), limits: Arc::new(limits), log: Arc::new(log) };
        // Sperrlisten aufräumen
        let me = r.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(60)).await;
                let mut g = me.inner.lock().unwrap();
                let ips: Vec<String> = g.fails.keys().chain(g.rate.keys()).cloned().collect();
                for ip in ips {
                    if recent(&g.fails, &ip, FAIL_WINDOW).is_empty() { g.fails.remove(&ip); g.reasons.remove(&ip); }
                    if recent(&g.rate, &ip, FAIL_WINDOW).is_empty() { g.rate.remove(&ip); }
                }
            }
        });
        r
    }

    fn log(&self, s: String) { (self.log)(s) }
    fn fail(&self, ip: &str, why: &str) {
        let mut g = self.inner.lock().unwrap();
        note(&mut g.fails, ip, FAIL_WINDOW);
        g.reasons.insert(ip.into(), why.into());
        drop(g);
        self.log(format!("abgelehnt {ip}: {why}"));
    }

    // nach Änderung von hosts.json: entfernte oder nicht mehr freigegebene PCs sofort trennen
    pub fn set_entries(&self, entries: Vec<Entry>) {
        let mut g = self.inner.lock().unwrap();
        g.entries = entries;
        let gone: Vec<String> = g.hosts.keys().filter(|h| !g.entries.iter().any(|e| e.approved && e.host_id.as_deref() == Some(h.as_str()))).cloned().collect();
        for h in gone { if g.hosts.remove(&h).is_some() { drop(g); self.log(format!("Haupt-PC {}… entfernt – getrennt", &h[..6])); g = self.inner.lock().unwrap(); } }
        let stale: Vec<String> = g.waiting.keys().filter(|id| !g.entries.iter().any(|e| &e.id == *id && !e.approved)).cloned().collect();
        for id in stale { g.waiting.remove(&id); }
    }

    pub fn unblock(&self, ip: &str) -> bool {
        let mut g = self.inner.lock().unwrap();
        let had = g.fails.remove(ip).is_some() | g.rate.remove(ip).is_some();
        g.reasons.remove(ip);
        drop(g);
        if had { self.log(format!("Sperre für {ip} aufgehoben")); }
        had
    }

    // Für status.json: Zähler, angemeldete und wartende PCs, gesperrte Adressen
    pub fn status(&self) -> Value {
        let g = self.inner.lock().unwrap();
        let pipes: usize = g.hosts.values().map(|h| h.pipes).sum();
        let blocked: Vec<Value> = g.fails.keys().filter_map(|ip| {
            let mut t = recent(&g.fails, ip, FAIL_WINDOW); t.sort();
            (t.len() >= FAIL_LIMIT).then(|| json!({ "ip": ip, "count": t.len(), "last": t[t.len() - 1], "until": t[t.len() - FAIL_LIMIT] + FAIL_WINDOW, "reason": g.reasons.get(ip).cloned().unwrap_or_default() }))
        }).take(50).collect();
        json!({
            "hosts": g.hosts.len(), "pipes": pipes, "pending": g.pending.len(),
            "hostList": g.hosts.iter().map(|(id, h)| json!({ "id": &id[..6], "entry": h.entry, "ip": h.ip, "since": h.since, "pipes": h.pipes })).collect::<Vec<_>>(),
            "waiting": g.waiting.iter().map(|(e, w)| json!({ "entry": e, "hostId": w.host_id, "ip": w.ip, "since": w.since })).collect::<Vec<_>>(),
            "blocked": blocked.len(), "blockedList": blocked,
        })
    }

    pub async fn serve(self, listener: TcpListener) {
        loop {
            let Ok((sock, addr)) = listener.accept().await else { continue };
            let me = self.clone();
            tokio::spawn(async move { me.on_connection(sock, addr).await; });
        }
    }

    async fn on_connection(&self, sock: TcpStream, addr: SocketAddr) {
        let ip = match addr.ip() { std::net::IpAddr::V6(v6) => v6.to_ipv4_mapped().map(|v4| v4.to_string()).unwrap_or(v6.to_string()), v4 => v4.to_string() };
        let _ = sock.set_nodelay(true);
        {
            let mut g = self.inner.lock().unwrap();
            if g.connections >= self.limits.connections || recent(&g.fails, &ip, FAIL_WINDOW).len() >= FAIL_LIMIT || recent(&g.rate, &ip, RATE_WINDOW).len() >= RATE_LIMIT { return; }
            note(&mut g.rate, &ip, RATE_WINDOW);
            g.connections += 1;
        }
        let me = self.clone();
        let ip2 = ip.clone();
        me.handle(sock, ip2).await;
        self.inner.lock().unwrap().connections -= 1;
    }

    async fn handle(&self, sock: TcpStream, ip: String) {
        let nonce = store::rand_hex(16);
        let mut rd = BufReader::new(sock);
        if rd.get_mut().write_all(line(json!({ "t": "hello", "v": 2, "nonce": nonce })).as_bytes()).await.is_err() { return; }
        // erste Zeile (Anmeldung) – TLS statt Anmeldung erkennen (0x16 = Handshake)
        let first = tokio::time::timeout(AUTH_TIMEOUT, async {
            let buf = rd.fill_buf().await.ok()?;
            if buf.first() == Some(&0x16) { return Some(Err(())); }
            let mut l = Vec::new();
            let mut limited = (&mut rd).take(MAX_LINE as u64 + 1);
            limited.read_until(b'\n', &mut l).await.ok()?;
            if l.last() != Some(&b'\n') { return None; }
            Some(Ok(l))
        }).await;
        let l = match first {
            Ok(Some(Ok(l))) => l,
            Ok(Some(Err(()))) => { self.fail(&ip, "verschlüsselte Verbindung statt Anmeldung – vermutlich wurde in Swapline die Adresse des Vermittlers als Haupt-PC eingetragen (richtig: Kopplungslink vom Haupt-PC)"); return; }
            _ => return, // Zeitüberschreitung, zu lang oder Verbindung weg
        };
        let m: Value = match serde_json::from_slice(&l) { Ok(v @ Value::Object(_)) => v, _ => { self.fail(&ip, "ungültige Anmeldung"); return; } };
        match m.get("t").and_then(|x| x.as_str()) {
            Some("host") => self.on_host(rd, ip, nonce, m).await,
            Some("accept") => self.on_accept(rd, ip, nonce, m).await,
            Some("dial") => self.on_dial(rd, ip, nonce, m).await,
            _ => self.fail(&ip, "unbekannt"),
        }
    }

    async fn on_host(&self, mut rd: BufReader<TcpStream>, ip: String, nonce: String, m: Value) {
        let s = |k: &str| m.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
        // alter Einrichtungscode (gemeinsames Kennwort, Relay 0.2): gibt es nicht mehr
        if m.get("key").is_none() {
            let _ = rd.get_mut().write_all(line(json!({ "t": "error", "error": "veraltet" })).as_bytes()).await;
            { let mut g = self.inner.lock().unwrap(); note(&mut g.fails, &ip, FAIL_WINDOW); }
            self.log(format!("abgelehnt {ip}: alter Einrichtungscode (gemeinsames Kennwort)"));
            let _ = rd.get_mut().shutdown().await;
            return;
        }
        let (key, host_id, mac) = (s("key"), s("hostId"), s("mac"));
        let entry = { let g = self.inner.lock().unwrap(); if is_hex(&key, 8) { g.entries.iter().find(|e| e.id == key).cloned() } else { None } };
        let Some(e) = entry.filter(|e| is_hex(&host_id, 16) && same(&mac, &hmac_hex(e.key.as_bytes(), &format!("host|{nonce}|{host_id}")))) else {
            self.fail(&ip, "Haupt-PC: falsche Anmeldung"); return;
        };
        if e.host_id.as_deref().is_some_and(|h| h != host_id) { self.fail(&ip, &format!("Haupt-PC: Einrichtungscode „{}“ gehört zu einem anderen PC", e.name)); return; }
        if !e.approved {
            self.inner.lock().unwrap().waiting.insert(e.id.clone(), Waiting { host_id: host_id.clone(), ip: ip.clone(), since: now_ms() });
            self.log(format!("Haupt-PC {}… ({ip}) wartet auf Freigabe („{}“)", &host_id[..6], e.name));
            let _ = rd.get_mut().write_all(line(json!({ "t": "error", "error": "pending" })).as_bytes()).await;
            let _ = rd.get_mut().shutdown().await;
            return;
        }
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        let seq = {
            let mut g = self.inner.lock().unwrap();
            g.waiting.remove(&e.id);
            g.seq += 1;
            let seq = g.seq;
            // nur eine Steuerverbindung je Haupt-PC (die alte endet, weil ihr Kanal wegfällt)
            g.hosts.insert(host_id.clone(), HostConn { tx: tx.clone(), entry: e.id.clone(), ip: ip.clone(), since: now_ms(), pipes: 0, seq });
            seq
        };
        let _ = tx.send(line(json!({ "t": "registered" })));
        drop(tx); // nur der Eintrag in `hosts` hält den Kanal: wird er ersetzt oder entfernt, endet diese Verbindung
        self.log(format!("Haupt-PC „{}“ {}… verbunden ({ip})", e.name, &host_id[..6]));
        let _ = rd.get_mut().set_keepalive();
        let (r, mut w) = rd.into_inner().into_split();
        let mut lines = BufReader::new(r).lines();
        loop {
            tokio::select! {
                out = rx.recv() => match out { Some(o) => { if w.write_all(o.as_bytes()).await.is_err() { break; } } None => break },
                l = lines.next_line() => match l {
                    Ok(Some(l)) => {
                        if l.len() > 64 * 1024 { break; }
                        let Ok(msg) = serde_json::from_str::<Value>(&l) else { continue };
                        match msg.get("t").and_then(|x| x.as_str()) {
                            Some("reject") => if let Some(id) = msg.get("id").and_then(|x| x.as_str()) {
                                let p = { let mut g = self.inner.lock().unwrap(); let ok = g.pending.get(id).is_some_and(|p| p.host_id == host_id); if ok { g.pending.remove(id) } else { None } };
                                if let Some(p) = p { { let mut g = self.inner.lock().unwrap(); note(&mut g.fails, &p.ip, FAIL_WINDOW); } let _ = p.answer.send(DialAnswer::Reject); }
                            },
                            Some("ping") => { let _ = w.write_all(line(json!({ "t": "pong" })).as_bytes()).await; }
                            _ => {}
                        }
                    }
                    _ => break,
                },
            }
            // abgelöst oder entfernt?
            let still = self.inner.lock().unwrap().hosts.get(&host_id).is_some_and(|h| h.seq == seq);
            if !still { break; }
        }
        let removed = { let mut g = self.inner.lock().unwrap(); if g.hosts.get(&host_id).is_some_and(|h| h.seq == seq) { g.hosts.remove(&host_id); true } else { false } };
        if removed { self.log(format!("Haupt-PC „{}“ {}… getrennt", e.name, &host_id[..6])); }
    }

    async fn on_dial(&self, mut rd: BufReader<TcpStream>, ip: String, nonce: String, m: Value) {
        let s = |k: &str| m.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
        let (host_id, mac, who) = (s("hostId"), s("mac"), s("who"));
        let host_tx = { let g = self.inner.lock().unwrap(); if is_hex(&host_id, 16) { g.hosts.get(&host_id).map(|h| h.tx.clone()) } else { None } };
        let Some(host_tx) = host_tx else {
            let _ = rd.get_mut().write_all(line(json!({ "t": "error", "error": "offline" })).as_bytes()).await;
            let _ = rd.get_mut().shutdown().await;
            return;
        };
        if !is_hex(&mac, 64) || !(who == "pair" || is_hex(&who, 16)) { self.fail(&ip, "Gerät: ungültig (veraltete App?)"); return; }
        let id = store::rand_hex(8);
        let (atx, arx) = oneshot::channel();
        let full = {
            let mut g = self.inner.lock().unwrap();
            let mine = g.pending.values().filter(|p| p.host_id == host_id).count();
            let pipes = g.hosts.get(&host_id).map(|h| h.pipes).unwrap_or(0);
            let open: usize = g.hosts.values().map(|h| h.pipes).sum::<usize>() + g.pending.len();
            let full = pipes + mine >= self.limits.per_host || open >= self.limits.total;
            if !full { g.pending.insert(id.clone(), Pending { host_id: host_id.clone(), ip: ip.clone(), answer: atx }); }
            full
        };
        if full {
            let _ = rd.get_mut().write_all(line(json!({ "t": "error", "error": "voll" })).as_bytes()).await;
            let _ = rd.get_mut().shutdown().await;
            return;
        }
        let _ = host_tx.send(line(json!({ "t": "incoming", "id": id, "nonce": nonce, "mac": mac, "who": who, "from": ip })));
        match tokio::time::timeout(DIAL_TIMEOUT, arx).await {
            Ok(Ok(DialAnswer::Accept(mut data))) => {
                if rd.get_mut().write_all(line(json!({ "t": "ok" })).as_bytes()).await.is_err() { return; }
                let _ = rd.get_mut().set_keepalive();
                { let mut g = self.inner.lock().unwrap(); if let Some(h) = g.hosts.get_mut(&host_id) { h.pipes += 1; } }
                // ab hier nur noch durchreichen (TLS zwischen Gerät und Haupt-PC)
                let _ = tokio::io::copy_bidirectional(&mut rd, &mut data).await;
                let mut g = self.inner.lock().unwrap();
                if let Some(h) = g.hosts.get_mut(&host_id) { h.pipes = h.pipes.saturating_sub(1); }
            }
            Ok(Ok(DialAnswer::Reject)) => {
                let _ = rd.get_mut().write_all(line(json!({ "t": "error", "error": "abgelehnt" })).as_bytes()).await;
                let _ = rd.get_mut().shutdown().await;
            }
            _ => {
                // keine Antwort vom Haupt-PC (oder Verbindung weg): zählt als Fehlversuch dieser Adresse
                if self.inner.lock().unwrap().pending.remove(&id).is_some() { self.fail(&ip, "Gerät: keine Antwort / abgelehnt"); }
            }
        }
    }

    async fn on_accept(&self, rd: BufReader<TcpStream>, ip: String, nonce: String, m: Value) {
        let id = m.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let mac = m.get("mac").and_then(|x| x.as_str()).unwrap_or("").to_string();
        let p = {
            let mut g = self.inner.lock().unwrap();
            let key = g.pending.get(&id).and_then(|p| g.entries.iter().find(|e| e.approved && e.host_id.as_deref() == Some(p.host_id.as_str())).map(|e| e.key.clone()));
            match key { Some(k) if same(&mac, &hmac_hex(k.as_bytes(), &format!("accept|{nonce}|{id}"))) => g.pending.remove(&id), _ => None }
        };
        let Some(p) = p else { self.fail(&ip, "Datenverbindung: falsche Anmeldung"); return; };
        let _ = rd.get_ref().set_keepalive();
        let _ = p.answer.send(DialAnswer::Accept(rd));
    }
}

trait KeepAlive { fn set_keepalive(&self) -> std::io::Result<()>; }
impl KeepAlive for TcpStream {
    fn set_keepalive(&self) -> std::io::Result<()> {
        // TCP-Keepalive (30 s) über socket2 wäre genauer; tokio bietet nur nodelay – die Gegenseiten senden selbst Pings
        self.set_nodelay(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn hmac_matches_node() {
        // Werte aus Node: crypto.createHmac('sha256','key').update('The quick brown fox jumps over the lazy dog').digest('hex')
        assert_eq!(hmac_hex(b"key", "The quick brown fox jumps over the lazy dog"), "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8");
        assert!(same("abc", "abc") && !same("abc", "abd") && !same("ab", "abc"));
    }
}
