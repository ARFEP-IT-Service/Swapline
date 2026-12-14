// Schlanker HTTPS-Client (nur GET, HTTP/1.1) über OpenSSL mit Zertifikatsprüfung. Für „swapline-server update“
// (nur GitHub) und Bilder aus dem Internet (nur öffentliche Adressen, Prüfung vor jeder Verbindung – auch nach Umleitungen).
use crate::core::{public_ip, sniff_image, IMAGE_MAX};
use crate::util::b64;
use openssl::ssl::{SslConnector, SslMethod, SslVerifyMode};
use serde_json::{Value, json};
use std::net::SocketAddr;
use std::pin::Pin;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

pub struct Response { pub status: u16, pub location: Option<String>, pub body: Vec<u8> }

fn connector() -> Result<SslConnector, String> {
    let mut b = SslConnector::builder(SslMethod::tls_client()).map_err(|e| e.to_string())?;
    // fest eingebautes OpenSSL: Stammzertifikate aus dem Windows-Zertifikatspeicher übernehmen
    for name in ["ROOT", "CA"] {
        let Ok(store) = schannel::cert_store::CertStore::open_current_user(name) else { continue };
        for c in store.certs() {
            if let Ok(x) = openssl::x509::X509::from_der(c.to_der()) { let _ = b.cert_store_mut().add_cert(x); }
        }
    }
    b.set_verify(SslVerifyMode::PEER);
    Ok(b.build())
}

// Eine Anfrage an genau diese Adresse(n). allow(addr) entscheidet vor der Verbindung.
pub async fn get(url: &str, accept: &str, max: usize, timeout: Duration, allow: &(dyn Fn(&SocketAddr) -> bool + Sync)) -> Result<Response, String> {
    tokio::time::timeout(timeout, get_inner(url, accept, max, allow)).await.map_err(|_| "Zeitüberschreitung".to_string())?
}
async fn get_inner(url: &str, accept: &str, max: usize, allow: &(dyn Fn(&SocketAddr) -> bool + Sync)) -> Result<Response, String> {
    let u = url::Url::parse(url).map_err(|_| "Ungültige Adresse".to_string())?;
    if u.scheme() != "https" { return Err("nur https".into()); }
    let host = u.host_str().ok_or("Ungültige Adresse")?.trim_start_matches('[').trim_end_matches(']').to_string();
    let port = u.port().unwrap_or(443);
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), port)).await.map_err(|_| "Adresse nicht gefunden".to_string())?.collect();
    if addrs.is_empty() { return Err("Adresse nicht gefunden".into()); }
    if !addrs.iter().all(allow) { return Err("keine öffentliche Adresse".into()); }
    let tcp = TcpStream::connect(addrs[0]).await.map_err(|_| "nicht erreichbar".to_string())?;
    let mut cfg = connector()?.configure().map_err(|e| e.to_string())?;
    if host.parse::<std::net::IpAddr>().is_ok() { cfg.set_use_server_name_indication(false); }
    let ssl = cfg.into_ssl(&host).map_err(|e| e.to_string())?;
    let mut s = tokio_openssl::SslStream::new(ssl, tcp).map_err(|e| e.to_string())?;
    Pin::new(&mut s).connect().await.map_err(|e| format!("TLS: {e}"))?;
    let path = &u[url::Position::BeforePath..url::Position::AfterQuery];
    let host_hdr = match u.port() { Some(p) => format!("{}:{p}", u.host_str().unwrap_or("")), None => u.host_str().unwrap_or("").to_string() };
    let req = format!("GET {} HTTP/1.1\r\nHost: {host_hdr}\r\nUser-Agent: Swapline-Server (+https://github.com/ARFEP-IT-Service/Swapline)\r\nAccept: {accept}\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n", if path.is_empty() { "/" } else { path });
    s.write_all(req.as_bytes()).await.map_err(|e| e.to_string())?;
    // Kopf lesen
    let mut buf = Vec::new();
    let mut chunk = [0u8; 16384];
    let head_end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") { break i; }
        if buf.len() > 65536 { return Err("ungültige Antwort".into()); }
        let n = s.read(&mut chunk).await.map_err(|e| e.to_string())?;
        if n == 0 { return Err("abgebrochen".into()); }
        buf.extend_from_slice(&chunk[..n]);
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).into_owned();
    let mut rest = buf[head_end + 4..].to_vec();
    let mut lines = head.split("\r\n");
    let status: u16 = lines.next().and_then(|l| l.split(' ').nth(1)).and_then(|c| c.parse().ok()).ok_or("ungültige Antwort")?;
    let (mut location, mut length, mut chunked) = (None, None::<usize>, false);
    for l in lines {
        let Some((k, v)) = l.split_once(':') else { continue };
        let (k, v) = (k.trim().to_ascii_lowercase(), v.trim());
        match k.as_str() {
            "location" => location = Some(v.to_string()),
            "content-length" => length = v.parse().ok(),
            "transfer-encoding" => chunked = v.to_ascii_lowercase().contains("chunked"),
            _ => {}
        }
    }
    if (300..400).contains(&status) || status != 200 { return Ok(Response { status, location, body: vec![] }); }
    if length.map(|l| l > max).unwrap_or(false) { return Err("Datei zu groß".into()); }
    // Inhalt (bis Verbindungsende bzw. Länge)
    loop {
        if let Some(l) = length { if !chunked && rest.len() >= l { rest.truncate(l); break; } }
        if rest.len() > max + 65536 { return Err("Datei zu groß".into()); }
        let n = match s.read(&mut chunk).await { Ok(n) => n, Err(_) if length.is_none() || chunked => 0, Err(e) => return Err(e.to_string()) };
        if n == 0 { break; }
        rest.extend_from_slice(&chunk[..n]);
    }
    let body = if chunked { dechunk(&rest).ok_or("ungültige Antwort")? } else { rest };
    if body.len() > max { return Err("Datei zu groß".into()); }
    Ok(Response { status, location, body })
}
fn dechunk(mut b: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let i = b.windows(2).position(|w| w == b"\r\n")?;
        let size_txt = std::str::from_utf8(&b[..i]).ok()?.split(';').next()?.trim();
        let size = usize::from_str_radix(size_txt, 16).ok()?;
        b = &b[i + 2..];
        if size == 0 { return Some(out); }
        if b.len() < size { return None; }
        out.extend_from_slice(&b[..size]);
        b = b.get(size + 2..)?;
    }
}

// Bild aus dem Internet (nur auf Klick): nur https, nur öffentliche Adressen (auch nach Umleitungen), ohne Cookies,
// höchstens 10 MB und nur echte Bilder → { media, data } oder { error }
pub async fn fetch_web_image(url: &str) -> Value {
    let mut url = url.to_string();
    for _ in 0..4 {
        let Ok(u) = url::Url::parse(&url) else { return json!({ "error": "ungültige Adresse" }) };
        if u.scheme() != "https" || !u.username().is_empty() || u.password().is_some() { return json!({ "error": "nur https" }); }
        let allow = |a: &SocketAddr| public_ip(&a.ip());
        match get(&url, "image/*", IMAGE_MAX as usize, Duration::from_secs(15), &allow).await {
            Err(e) => return json!({ "error": e }),
            Ok(r) if [301, 302, 303, 307, 308].contains(&r.status) && r.location.is_some() => {
                match u.join(r.location.as_deref().unwrap_or("")) { Ok(n) => url = n.to_string(), Err(_) => return json!({ "error": "ungültige Adresse" }) }
            }
            Ok(r) if r.status != 200 => return json!({ "error": format!("HTTP {}", r.status) }),
            Ok(r) => return match sniff_image(&r.body) { Some(m) => json!({ "media": m, "data": b64(&r.body) }), None => json!({ "error": "kein Bild" }) },
        }
    }
    json!({ "error": "zu viele Umleitungen" })
}

#[cfg(test)]
mod tests {
    #[test] fn chunked() {
        assert_eq!(super::dechunk(b"4\r\nWiki\r\n5;x=1\r\npedia\r\n0\r\n\r\n").unwrap(), b"Wikipedia");
        assert!(super::dechunk(b"5\r\nab").is_none());
    }
}
