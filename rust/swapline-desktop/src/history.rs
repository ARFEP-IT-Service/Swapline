// Volltextsuche in den Sitzungen eines Kontos: Nachrichten von dir und Claude (keine Werkzeug-Ausgaben). Liefert je Sitzung
// die Anzahl Treffer und einen Ausschnitt um den ersten Treffer. Eine neuere Suche bricht eine laufende ab.
use crate::app::tr;
use serde_json::{Value, json};
use std::io::BufRead;
use std::sync::atomic::{AtomicU64, Ordering};

static GEN: AtomicU64 = AtomicU64::new(0);
const SEARCH_FILE_MAX: u64 = 50 * 1024 * 1024;

fn text_of(m: &Value) -> String {
    match &m["content"] {
        Value::String(s) => if s.starts_with('<') { String::new() } else { s.clone() },
        Value::Array(a) => a.iter().filter(|b| b["type"] == "text" && !b["text"].as_str().unwrap_or("").starts_with('<')).map(|b| b["text"].as_str().unwrap_or("")).collect::<Vec<_>>().join("\n"),
        _ => String::new(),
    }
}
pub async fn search(a: &Value) -> Value {
    let seq = GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let q = a["query"].as_str().unwrap_or("").trim().to_lowercase();
    let Some(p) = crate::store::profile(&a["profileId"]) else { return json!([]) };
    if q.chars().count() < 2 { return json!([]); }
    let untitled = tr("(ohne Titel)", "(untitled)");
    tokio::task::spawn_blocking(move || {
        let ql = q.chars().count();
        let mut results = Vec::new();
        for h in crate::core::list_sessions(&std::path::Path::new(p["configDir"].as_str().unwrap_or("")).join("projects"), &untitled, 400) {
            if GEN.load(Ordering::SeqCst) != seq { return json!([]); }
            if std::fs::metadata(&h.file).map(|m| m.len() > SEARCH_FILE_MAX).unwrap_or(true) { continue; }
            let Ok(f) = std::fs::File::open(&h.file) else { continue };
            let (mut hits, mut snippet, mut when) = (0, String::new(), 0.0);
            for line in std::io::BufReader::new(f).lines() {
                let Ok(line) = line else { break };
                if !line.to_lowercase().contains(&q) { continue; }
                let Ok(o) = serde_json::from_str::<Value>(&line) else { continue };
                if (o["type"] != "user" && o["type"] != "assistant") || o["isSidechain"] == json!(true) || o["isMeta"] == json!(true) { continue; }
                let text = text_of(&o["message"]);
                let chars: Vec<char> = text.chars().collect();
                let lower: Vec<char> = text.to_lowercase().chars().collect();
                let qc: Vec<char> = q.chars().collect();
                let Some(i) = (0..lower.len().saturating_sub(qc.len() - 1)).find(|&i| lower.len() >= i + qc.len() && lower[i..i + qc.len()] == qc[..]) else { continue };
                hits += 1;
                if snippet.is_empty() {
                    let from = i.saturating_sub(40);
                    let to = (i + ql + 80).min(chars.len());
                    snippet = format!("{}{}…", if i > 40 { "…" } else { "" }, crate::sessions::ws(&chars[from..to].iter().collect::<String>()));
                    when = o["timestamp"].as_str().and_then(parse_iso).unwrap_or(h.mtime);
                }
            }
            if hits > 0 { results.push(json!({ "sessionId": h.session_id, "file": h.file.to_string_lossy(), "mtime": h.mtime, "cwd": h.cwd, "title": h.title, "hits": hits, "snippet": snippet, "when": when })); }
            if results.len() >= 60 { break; }
        }
        for r in &results { if let Some(c) = r["cwd"].as_str().filter(|c| !c.is_empty()) { crate::folders::remember_folder(c); } }
        json!(results)
    }).await.unwrap_or(json!([]))
}
// ISO-Zeit (2026-12-13T10:20:30.123Z) → Millisekunden
pub fn parse_iso(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    if b.len() < 19 { return None; }
    let n = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    let (y, mo, d, h, mi, se) = (n(0..4)?, n(5..7)?, n(8..10)?, n(11..13)?, n(14..16)?, n(17..19)?);
    let ms = if b.get(19) == Some(&b'.') { let mut f: String = s[20..].chars().take_while(|c| c.is_ascii_digit()).take(3).collect(); while f.len() < 3 { f.push('0'); } f.parse::<i64>().unwrap_or(0) } else { 0 };
    // Tage seit 1970 (Howard Hinnant)
    let (y2, m2) = if mo <= 2 { (y - 1, mo + 9) } else { (y, mo - 3) };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * m2 + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(((days * 86400 + h * 3600 + mi * 60 + se) * 1000 + ms) as f64)
}

#[cfg(test)]
mod tests { #[test] fn iso() { assert_eq!(super::parse_iso("1970-01-02T00:00:01.5Z"), Some(86401500.0)); assert_eq!(super::parse_iso("2026-12-13T00:00:00Z"), Some(1797120000000.0)); } }
