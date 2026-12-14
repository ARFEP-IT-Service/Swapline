// Öffentliche IPv4-Adresse des Routers per UPnP (wie src/upnp.js): nur im eigenen Netz – SSDP-Suche, Gerätebeschreibung
// und Abfrage nur bei privaten Adressen. Es wird nur gelesen (GetExternalIPAddress), nie eine Portfreigabe angelegt.
use crate::app::app;
use serde_json::{Value, json};
use std::net::Ipv4Addr;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const TARGETS: [&str; 5] = ["urn:schemas-upnp-org:device:InternetGatewayDevice:1", "urn:schemas-upnp-org:device:InternetGatewayDevice:2",
    "urn:schemas-upnp-org:service:WANIPConnection:1", "urn:schemas-upnp-org:service:WANIPConnection:2", "urn:schemas-upnp-org:service:WANPPPConnection:1"];

fn private_v4(ip: &Ipv4Addr) -> bool { let [a, b, ..] = ip.octets(); a == 10 || a == 127 || (a == 172 && (16..=31).contains(&b)) || (a == 192 && b == 168) || (a == 169 && b == 254) }
fn not_public(ip: &Ipv4Addr) -> bool { let [a, b, ..] = ip.octets(); ip.is_unspecified() || private_v4(ip) || (a == 100 && (64..=127).contains(&b)) || a >= 224 }
// Nur http-Adressen im eigenen Netz (Router), nie Namen oder fremde Adressen
fn local_url(u: &str, base: Option<&url::Url>) -> Option<url::Url> {
    let url = match base { Some(b) => b.join(u).ok()?, None => url::Url::parse(u).ok()? };
    let ok = url.scheme() == "http" && matches!(url.host(), Some(url::Host::Ipv4(ip)) if private_v4(&ip));
    ok.then_some(url)
}
fn lan_addresses() -> Vec<Ipv4Addr> {
    let virt = regex::Regex::new(r"(?i)vEthernet|WSL|Hyper-V|VirtualBox|VMware|Loopback|Docker|Radmin|Hamachi|ZeroTier|Tailscale|VPN").unwrap();
    crate::host::local_addresses().into_iter().filter(|a| !virt.is_match(&a.1)).filter_map(|a| a.0.parse().ok()).filter(private_v4).collect()
}
async fn request(url: &url::Url, post: Option<(&str, &str)>) -> Option<String> {
    let host = url.host_str()?.to_string();
    let port = url.port().unwrap_or(80);
    let path = &url[url::Position::BeforePath..url::Position::AfterQuery];
    let f = async {
        let mut s = tokio::net::TcpStream::connect((host.as_str(), port)).await.ok()?;
        let req = match post {
            Some((action, body)) => format!("POST {path} HTTP/1.1\r\nHost: {host}:{port}\r\nContent-Type: text/xml; charset=\"utf-8\"\r\nSOAPAction: \"{action}\"\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()),
            None => format!("GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\n\r\n"),
        };
        s.write_all(req.as_bytes()).await.ok()?;
        let mut buf = Vec::new();
        let mut chunk = [0u8; 8192];
        loop { let n = s.read(&mut chunk).await.ok()?; if n == 0 { break; } buf.extend_from_slice(&chunk[..n]); if buf.len() > 256 * 1024 { return None; } }
        let text = String::from_utf8_lossy(&buf).into_owned();
        let (head, body) = text.split_once("\r\n\r\n")?;
        head.lines().next().filter(|l| l.split(' ').nth(1) == Some("200"))?;
        Some(body.to_string())
    };
    tokio::time::timeout(Duration::from_secs(3), f).await.ok().flatten()
}
async fn discover() -> Vec<String> {
    let mut found = Vec::new();
    let locals = lan_addresses();
    for local in locals {
        let Ok(sock) = tokio::net::UdpSocket::bind((local, 0)).await else { continue };
        for st in TARGETS {
            let m = format!("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: {st}\r\n\r\n");
            let _ = sock.send_to(m.as_bytes(), ("239.255.255.250", 1900)).await;
        }
        let end = tokio::time::Instant::now() + Duration::from_millis(2500);
        let mut buf = [0u8; 4096];
        while let Ok(Ok((n, from))) = tokio::time::timeout_at(end, sock.recv_from(&mut buf)).await {
            let text = String::from_utf8_lossy(&buf[..n]);
            let loc = text.lines().find_map(|l| { let (k, v) = l.split_once(':')?; k.trim().eq_ignore_ascii_case("location").then(|| v.trim().to_string()) });
            if let Some(u) = loc.and_then(|l| local_url(&l, None)) {
                // Beschreibung nur vom antwortenden Gerät selbst
                if u.host_str() == Some(&from.ip().to_string()) && !found.contains(&u.to_string()) { found.push(u.to_string()); }
            }
        }
    }
    found
}
async fn query(location: &str) -> Option<Value> {
    let loc = local_url(location, None)?;
    let xml = request(&loc, None).await?;
    let svc = regex::Regex::new(r"(?s)<service>(.*?)</service>").unwrap();
    let ty = regex::Regex::new(r"<serviceType>\s*([^<\s]+)\s*</serviceType>").unwrap();
    let ctrl = regex::Regex::new(r"<controlURL>\s*([^<\s]+)\s*</controlURL>").unwrap();
    let wan = regex::Regex::new(r"^urn:schemas-upnp-org:service:WAN(IP|PPP)Connection:\d$").unwrap();
    let ipre = regex::Regex::new(r"<NewExternalIPAddress>\s*([^<\s]*)\s*</NewExternalIPAddress>").unwrap();
    for m in svc.captures_iter(&xml) {
        let (Some(t), Some(c)) = (ty.captures(&m[1]).map(|x| x[1].to_string()), ctrl.captures(&m[1]).map(|x| x[1].to_string())) else { continue };
        if !wan.is_match(&t) { continue; }
        let Some(u) = local_url(&c, Some(&loc)) else { continue };
        let body = format!("<?xml version=\"1.0\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body><u:GetExternalIPAddress xmlns:u=\"{t}\"/></s:Body></s:Envelope>");
        if let Some(res) = request(&u, Some((&format!("{t}#GetExternalIPAddress"), &body))).await {
            if let Some(ip) = ipre.captures(&res).map(|x| x[1].to_string()) {
                let addr = ip.parse::<Ipv4Addr>().ok().filter(|i| !not_public(i)).map(|i| i.to_string());
                return Some(json!({ "address": addr, "found": addr.is_some(), "router": loc.host_str() }));
            }
        }
    }
    None
}
async fn external_address() -> Option<Value> {
    let guesses: Vec<String> = lan_addresses().iter().map(|a| { let o = a.octets(); format!("http://{}.{}.{}.1:49000/igddesc.xml", o[0], o[1], o[2]) }).collect();
    for loc in discover().await.into_iter().chain(guesses) { if let Some(r) = query(&loc).await { return Some(r); } }
    None
}
// höchstens alle 10 Minuten (force: sofort)
pub fn refresh_public(force: bool) {
    {
        let mut st = app().st.lock().unwrap();
        if st.public_busy || crate::test_mode() || (!force && crate::util::now_ms().saturating_sub(st.public_at) < 10 * 60 * 1000) { return; }
        st.public_busy = true;
    }
    tokio::spawn(async {
        let r = external_address().await;
        { let mut st = app().st.lock().unwrap(); st.public_addr = r; st.public_busy = false; st.public_at = crate::util::now_ms(); }
        crate::host::push_status();
    });
}
