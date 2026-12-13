// Kleine Hilfen: Zeit, HMAC, Base64, Pfade, Zeilen lesen, Protokoll
use sha2::{Digest, Sha256};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncBufRead, AsyncBufReadExt};

pub fn now_ms() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0) }

// Tage seit 1970 → (Jahr, Monat, Tag) (Algorithmus von Howard Hinnant)
fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}
pub fn iso_now() -> String {
    let ms = now_ms();
    let secs = (ms / 1000) as i64;
    let rem = secs.rem_euclid(86400);
    let (y, m, d) = civil(secs.div_euclid(86400));
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rem / 3600, rem % 3600 / 60, rem % 60, ms % 1000)
}
pub fn today() -> String { iso_now()[..10].to_string() }

// stderr: landet bei systemd im Journal
pub fn log(msg: &str) { eprintln!("[{}] {}", iso_now(), msg); }

pub fn sha256(parts: &[&[u8]]) -> Vec<u8> {
    let mut h = Sha256::new();
    for p in parts { h.update(p); }
    h.finalize().to_vec()
}
pub fn hmac_hex(key: &[u8], msg: &str) -> String {
    let mut k = if key.len() > 64 { sha256(&[key]) } else { key.to_vec() };
    k.resize(64, 0);
    let ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    let ih = sha256(&[&ipad, msg.as_bytes()]);
    hex::encode(sha256(&[&opad, &ih]))
}
// Vergleich in konstanter Zeit
pub fn same_ct(a: &str, b: &str) -> bool { a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0 }

pub fn random_hex(n: usize) -> String { let mut b = vec![0u8; n]; rand::fill(&mut b[..]); hex::encode(b) }
pub fn random_bytes(n: usize) -> Vec<u8> { let mut b = vec![0u8; n]; rand::fill(&mut b[..]); b }

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
pub fn b64(data: &[u8]) -> String {
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 { out.push(if i <= c.len() { B64[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' }); }
    }
    out
}
// Standard- und URL-Alphabet, mit oder ohne „=“ (wie Buffer.from(x, 'base64') in Node, nur strenger bei Müll)
pub fn b64_decode(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len() / 4 * 3);
    let (mut acc, mut bits) = (0u32, 0u32);
    for ch in s.trim_end_matches('=').bytes() {
        let v = match ch { b'A'..=b'Z' => ch - b'A', b'a'..=b'z' => ch - b'a' + 26, b'0'..=b'9' => ch - b'0' + 52, b'+' | b'-' => 62, b'/' | b'_' => 63, _ => return None } as u32;
        acc = acc << 6 | v; bits += 6;
        if bits >= 8 { bits -= 8; out.push((acc >> bits) as u8); acc &= (1 << bits) - 1; }
    }
    Some(out)
}

// wie path.resolve: absolut machen und „.“/„..“ auflösen (ohne Dateisystem)
pub fn resolve(p: &str) -> PathBuf {
    let base = if Path::new(p).is_absolute() { PathBuf::from("/") } else { std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/")) };
    let mut out = base;
    for c in Path::new(p).components() {
        match c { Component::RootDir => out = PathBuf::from("/"), Component::ParentDir => { out.pop(); } Component::Normal(x) => out.push(x), _ => {} }
    }
    out
}
pub fn home() -> String { std::env::var("HOME").ok().filter(|h| !h.is_empty()).unwrap_or_else(|| "/".into()) }
pub fn host_name() -> String {
    let h = std::fs::read_to_string("/proc/sys/kernel/hostname").unwrap_or_default();
    let h = h.trim();
    (if h.is_empty() { "server" } else { h }).chars().take(40).collect()
}

// Eine Zeile lesen (ohne „\n“), höchstens max Bytes; None am Ende
pub async fn read_line<R: AsyncBufRead + Unpin>(r: &mut R, max: usize) -> std::io::Result<Option<Vec<u8>>> {
    let mut line = Vec::new();
    loop {
        let buf = r.fill_buf().await?;
        if buf.is_empty() { return Ok(if line.is_empty() { None } else { Some(line) }); }
        if let Some(i) = buf.iter().position(|&b| b == b'\n') {
            line.extend_from_slice(&buf[..i]);
            r.consume(i + 1);
            if line.len() > max { return Err(std::io::Error::other("Zeile zu lang")); }
            return Ok(Some(line));
        }
        let n = buf.len();
        line.extend_from_slice(buf);
        r.consume(n);
        if line.len() > max { return Err(std::io::Error::other("Zeile zu lang")); }
    }
}

// Länge wie String.length in JavaScript (UTF-16-Einheiten) – für dieselben Grenzen wie in Swapline am PC
pub fn js_len(s: &str) -> usize { s.encode_utf16().count() }
// Erste n UTF-16-Einheiten (wie s.slice(0, n)), ohne ein Zeichen zu zerteilen
pub fn js_slice(s: &str, n: usize) -> &str {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        units += c.len_utf16();
        if units > n { return &s[..i]; }
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn base64_roundtrip() {
        assert_eq!(b64(b"hello"), "aGVsbG8=");
        assert_eq!(b64_decode("aGVsbG8=").unwrap(), b"hello");
        assert_eq!(b64_decode("aGVsbG8").unwrap(), b"hello");
        assert!(b64_decode("a b").is_none());
    }
    #[test] fn hmac_known() {
        // RFC 4231, Testfall 2
        assert_eq!(hmac_hex(b"Jefe", "what do ya want for nothing?"), "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
    }
    #[test] fn resolve_like_node() {
        assert_eq!(resolve("/a/b/../c/./d/"), PathBuf::from("/a/c/d"));
        assert_eq!(resolve("/.."), PathBuf::from("/"));
    }
    #[test] fn js_lengths() { assert_eq!(js_len("a😀"), 3); assert_eq!(js_slice("a😀b", 2), "a"); assert_eq!(js_slice("abc", 5), "abc"); }
}
