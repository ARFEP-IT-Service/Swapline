// Artefakte: Seiten, Grafiken und Diagramme aus dem Chat ansehen. Die Oberfläche legt den Inhalt hier ab und zeigt ihn in einem
// Rahmen unter http://artifact.localhost/<Kennung> – eigene Herkunft, in der Sandbox und mit dieser Content-Security-Policy:
// kein Zugriff auf Swapline oder andere Seiten und kein Internet, solange der Nutzer es nicht für das Artefakt erlaubt.
use crate::app::tr;
use crate::util::is_unc;
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::path::Path;
use std::sync::Mutex;
use tauri::http::Response;

const MAX: usize = 6_000_000;
const KEEP: usize = 8;
static DOCS: Mutex<VecDeque<(String, String, bool)>> = Mutex::new(VecDeque::new());

pub fn put(a: &Value) -> Value {
    let Some(html) = a["html"].as_str().filter(|h| h.len() <= MAX) else { return json!({ "error": tr("Zu groß für die Vorschau", "Too large for the preview") }) };
    let id = hex::encode(rand::random::<[u8; 16]>());
    let mut d = DOCS.lock().unwrap();
    d.push_back((id.clone(), html.to_string(), a["net"] == json!(true)));
    while d.len() > KEEP { d.pop_front(); }
    json!({ "url": format!("http://artifact.localhost/{id}") })
}

fn policy(net: bool) -> String {
    let n = if net { " https:" } else { "" };
    format!("sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob: http://artifact.localhost/lib/{n}; style-src 'unsafe-inline' data: blob:{n}; \
        img-src data: blob:{n}; font-src data:{n}; media-src data: blob:{n}; connect-src data: blob:{n}; worker-src blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; webrtc 'block'")
}

pub fn serve(path: &str, mermaid: impl FnOnce() -> Option<Vec<u8>>) -> Response<Vec<u8>> {
    let r = Response::builder().header("X-Content-Type-Options", "nosniff").header("Referrer-Policy", "no-referrer").header("Cache-Control", "no-store");
    let none = || Response::builder().status(404).header("Content-Security-Policy", policy(false)).body(Vec::new()).unwrap();
    if path == "/lib/mermaid.js" { return mermaid().map_or_else(none, |js| r.header("Content-Type", "text/javascript; charset=utf-8").body(js).unwrap()); }
    let doc = DOCS.lock().unwrap().iter().find(|(id, ..)| path.strip_prefix('/') == Some(id)).map(|(_, h, n)| (h.clone(), *n));
    doc.map_or_else(none, |(html, net)| r.header("Content-Type", "text/html; charset=utf-8").header("Content-Security-Policy", policy(net)).body(html.into_bytes()).unwrap())
}

const SAVE_EXT: [&str; 4] = ["html", "svg", "md", "mmd"];
pub async fn save(a: &Value) -> Value {
    let Some(content) = a["content"].as_str().filter(|c| c.len() <= MAX).map(String::from) else { return json!({ "error": tr("Ungültig", "Invalid") }) };
    let name = a["name"].as_str().unwrap_or("");
    let Some(ext) = SAVE_EXT.iter().find(|e| name.ends_with(&format!(".{e}"))).copied() else { return json!({ "error": tr("Ungültig", "Invalid") }) };
    let base: String = crate::folders::clean_name(&json!(name[..name.len() - ext.len() - 1]), "Artefakt").chars().map(|c| if "\\/:*?\"<>|".contains(c) { '-' } else { c }).collect();
    let file = format!("{}.{ext}", if base.trim().is_empty() { "Artefakt" } else { base.trim() });
    let docs = std::env::var("USERPROFILE").ok().map(|h| Path::new(&h).join("Documents"));
    let title = tr("Artefakt speichern", "Save artifact");
    let r = tokio::task::spawn_blocking(move || crate::app::save_file(&title, docs, &file, (ext, &[ext]))).await.ok().flatten();
    let Some(p) = r else { return json!({ "cancelled": true }) };
    if is_unc(&p) { return json!({ "error": tr("Netzwerkpfade sind nicht erlaubt", "Network paths are not allowed") }); }
    match std::fs::write(&p, content) { Ok(_) => json!({ "ok": true, "path": p }), Err(e) => json!({ "error": e.to_string() }) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn served_only_with_policy() {
        let u = put(&json!({ "html": "<b>x</b>" }))["url"].as_str().unwrap().to_string();
        let path = &u["http://artifact.localhost".len()..];
        let r = serve(path, || None);
        let csp = r.headers()["Content-Security-Policy"].to_str().unwrap().to_string();
        assert!(r.body() == b"<b>x</b>" && csp.starts_with("sandbox allow-scripts allow-forms;") && !csp.contains("https:") && !csp.contains("allow-same-origin"));
        let n = put(&json!({ "html": "x", "net": true }))["url"].as_str().unwrap()["http://artifact.localhost".len()..].to_string();
        assert!(serve(&n, || None).headers()["Content-Security-Policy"].to_str().unwrap().contains("https:"));
        assert!(serve("/unbekannt", || None).status() == 404 && serve("/", || None).status() == 404);
        for _ in 0..KEEP { put(&json!({ "html": "y" })); }
        assert_eq!(serve(path, || None).status(), 404);
    }
}
