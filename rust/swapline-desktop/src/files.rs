// Dateien und Fenster-Funktionen: Bilder und Dateien aus Antworten, Export, Anhänge, Projektbild, Benachrichtigungen,
// Zwischenablage, Explorer, Diktieren.
use crate::app::{app, emit, tr};
use crate::folders::{allowed_folders, is_allowed_cwd};
use crate::util::{b64, is_dir, is_unc, log};
use serde_json::{Value, json};
use std::path::Path;
use tauri_plugin_opener::OpenerExt;

// Von Claude angelegte Datei: nur Dateien in freigegebenen Ordnern (bzw. dem Ordner des Chats), keine Netzwerkpfade.
// Öffnen mit dem Standardprogramm nur für Dokumente, Bilder und Daten – Programme und Skripte nur im Explorer.
const OPEN_EXT: [&str; 29] = ["txt", "md", "markdown", "json", "csv", "tsv", "log", "xml", "yml", "yaml", "ini", "toml", "pdf", "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg",
    "docx", "xlsx", "pptx", "odt", "ods", "odp", "rtf", "html", "htm"];
fn chat_file(file: &Value, cwd: &Value) -> Option<std::path::PathBuf> {
    let f = file.as_str()?.trim();
    if f.is_empty() || crate::util::js_len(f) > 1000 || f.contains('\0') || is_unc(f) { return None; }
    let dir = cwd.as_str().filter(|c| !c.is_empty() && is_allowed_cwd(c)).unwrap_or("");
    if !Path::new(f).is_absolute() && dir.is_empty() { return None; }
    let joined = if Path::new(f).is_absolute() { Path::new(f).to_path_buf() } else { Path::new(dir).join(f) };
    let real = std::fs::canonicalize(joined).ok()?;
    if !real.is_file() { return None; }
    let mut roots = allowed_folders();
    if !dir.is_empty() { roots.push(dir.to_string()); }
    roots.iter().any(|r| std::fs::canonicalize(r).map(|b| real.starts_with(b)).unwrap_or(false)).then_some(real)
}
fn can_open(f: &Path) -> bool { f.extension().map(|e| OPEN_EXT.contains(&e.to_string_lossy().to_lowercase().as_str())).unwrap_or(false) }
// Pfad aus canonicalize ohne Präfix \\?\ (für Explorer und Anzeige)
pub fn plain(p: &Path) -> String { let s = p.to_string_lossy(); s.strip_prefix("\\\\?\\").unwrap_or(&s).to_string() }

pub fn info(a: &Value) -> Value { match chat_file(&a["path"], &a["cwd"]) { Some(f) => json!({ "ok": true, "canOpen": can_open(&f) }), None => json!({ "ok": false }) } }
pub fn open(a: &Value) -> Value {
    let Some(f) = chat_file(&a["path"], &a["cwd"]) else { return json!({ "error": tr("Datei nicht gefunden oder nicht freigegeben", "File not found or not shared") }) };
    let reveal = a["reveal"] == json!(true);
    if !reveal && !can_open(&f) { return json!({ "error": tr("Dieser Dateityp wird nur im Explorer gezeigt", "This file type is only shown in Explorer") }); }
    if !crate::test_mode() {
        let opener = app().handle.opener();
        let _ = if reveal { opener.reveal_item_in_dir(plain(&f)) } else { opener.open_path(plain(&f), None::<&str>) };
    }
    json!({ "ok": true })
}
pub fn media(a: &Value) -> Value {
    let dir = a["cwd"].as_str().filter(|c| !c.is_empty() && is_allowed_cwd(c)).unwrap_or("").to_string();
    let mut roots = allowed_folders();
    if !dir.is_empty() { roots.push(dir.clone()); }
    crate::core::read_media(&a["path"], &dir, &roots)
}
pub fn image(a: &Value) -> Value {
    let dir = a["cwd"].as_str().filter(|c| !c.is_empty() && is_allowed_cwd(c)).unwrap_or("").to_string();
    let mut roots = allowed_folders();
    if !dir.is_empty() { roots.push(dir.clone()); }
    crate::core::read_image(&a["path"], &dir, &roots)
}

pub async fn export_chat(a: &Value) -> Value {
    let Some(content) = a["content"].as_str().filter(|c| c.len() <= 50_000_000).map(String::from) else { return json!({ "error": tr("Ungültig", "Invalid") }) };
    let base: String = crate::folders::clean_name(&a["name"], "Chat").chars().map(|c| if "\\/:*?".contains(c) { '-' } else { c }).collect();
    let name = format!("{}.md", if base.trim().is_empty() { "Chat" } else { base.trim() });
    let docs = std::env::var("USERPROFILE").ok().map(|h| Path::new(&h).join("Documents"));
    let title = tr("Chat exportieren", "Export chat");
    let r = tokio::task::spawn_blocking(move || crate::app::save_file(&title, docs, &name, ("Markdown", &["md"]))).await.ok().flatten();
    let Some(p) = r else { return json!({ "cancelled": true }) };
    if is_unc(&p) { return json!({ "error": tr("Netzwerkpfade sind nicht erlaubt", "Network paths are not allowed") }); }
    match std::fs::write(&p, content) { Ok(_) => json!({ "ok": true, "path": p }), Err(e) => json!({ "error": e.to_string() }) }
}

// Anhänge über den Datei-Dialog: Bilder werden eingelesen (base64), andere Dateien nur als Pfad übergeben
pub async fn attach_pick() -> Value {
    let title = tr("Dateien anhängen", "Attach files");
    let files = tokio::task::spawn_blocking(move || crate::app::pick_files(&title, None, true)).await.unwrap_or_default();
    let mut out = Vec::new();
    for f in files.into_iter().take(10) {
        if is_unc(&f) { continue; }
        let ext = Path::new(&f).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
        let media = match ext.as_str() { "png" => Some("image/png"), "jpg" | "jpeg" => Some("image/jpeg"), "gif" => Some("image/gif"), "webp" => Some("image/webp"), _ => None };
        let Ok(meta) = std::fs::metadata(&f) else { continue };
        let name = Path::new(&f).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        match media {
            Some(m) if meta.len() <= 5 * 1024 * 1024 => { if let Ok(b) = std::fs::read(&f) { out.push(json!({ "kind": "image", "name": name, "media": m, "data": b64(&b) })); } }
            _ => out.push(json!({ "kind": "file", "name": name, "path": f, "size": meta.len() })),
        }
    }
    json!(out)
}

// Projektbild: per Datei-Dialog gewählt, geprüft und als data:-URL gespeichert (in der Oberfläche nur als <img>)
fn looks_like_image(buf: &[u8], ext: &str) -> bool {
    let h = hex::encode(&buf[..buf.len().min(12)]);
    match ext {
        "png" => h.starts_with("89504e470d0a1a0a"), "jpg" | "jpeg" => h.starts_with("ffd8ff"), "gif" => h.starts_with("47494638"),
        "webp" => h.starts_with("52494646") && buf.len() >= 12 && &buf[8..12] == b"WEBP", "ico" => h.starts_with("00000100"),
        "svg" => regex::Regex::new(r"(?i)<svg[\s>]").unwrap().is_match(&String::from_utf8_lossy(&buf[..buf.len().min(4096)])),
        _ => false,
    }
}
pub async fn pick_icon(title_de: &str, title_en: &str) -> Value {
    const TYPES: [(&str, &str); 7] = [("png", "image/png"), ("jpg", "image/jpeg"), ("jpeg", "image/jpeg"), ("webp", "image/webp"), ("gif", "image/gif"), ("svg", "image/svg+xml"), ("ico", "image/x-icon")];
    let title = tr(title_de, title_en);
    let label = tr("Bilder", "Images");
    let f = tokio::task::spawn_blocking(move || crate::app::pick_files(&title, Some((&label, &["png", "jpg", "jpeg", "webp", "gif", "svg", "ico"])), false)).await.unwrap_or_default();
    let Some(f) = f.into_iter().next() else { return Value::Null };
    let ext = Path::new(&f).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let Some(media) = TYPES.iter().find(|t| t.0 == ext).map(|t| t.1).filter(|_| !is_unc(&f)) else { return json!({ "error": tr("Dateityp nicht unterstützt", "File type not supported") }) };
    match std::fs::metadata(&f) { Ok(m) if m.len() > crate::folders::ICON_MAX as u64 => return json!({ "error": tr("Bild ist größer als 512 KB", "Image is larger than 512 KB") }), Err(_) => return json!({ "error": tr("Datei kann nicht gelesen werden", "Cannot read the file") }), _ => {} }
    let Ok(buf) = std::fs::read(&f) else { return json!({ "error": tr("Datei kann nicht gelesen werden", "Cannot read the file") }) };
    if !looks_like_image(&buf, &ext) { return json!({ "error": tr("Datei ist kein gültiges Bild", "The file is not a valid image") }); }
    json!({ "icon": format!("data:{media};base64,{}", b64(&buf)) })
}

pub fn clipboard(text: &Value) -> Value {
    let Some(t) = text.as_str() else { return json!(false) };
    let t = crate::util::js_slice(t, 5 * 1024 * 1024).to_string();
    json!(arboard::Clipboard::new().and_then(|mut c| c.set_text(t)).is_ok())
}
pub fn open_path(p: &Value) -> Value {
    let p = p.as_str().unwrap_or("");
    if !is_dir(p) { log(&format!("openPath abgelehnt (kein Ordner): {}", crate::util::js_slice(p, 200))); return json!(false); }
    if !crate::test_mode() { let _ = app().handle.opener().open_path(p, None::<&str>); }
    json!(true)
}
// Externe Links nur über https in den Standard-Browser
pub fn open_external(url: &str) -> bool {
    match url::Url::parse(url) {
        // Tests öffnen keinen Browser, sie bekommen die Adresse gemeldet
        Ok(u) if u.scheme() == "https" && crate::test_mode() => { emit("test:link", json!(u.as_str())); true }
        Ok(u) if u.scheme() == "https" => { let _ = app().handle.opener().open_url(u.as_str(), None::<&str>); true }
        Ok(u) => { log(&format!("Link abgelehnt (nur https erlaubt): {}:", u.scheme())); false }
        Err(_) => { log(&format!("Link abgelehnt (ungültig): {}", crate::util::js_slice(url, 200))); false }
    }
}

// Windows-Benachrichtigung: kann bis zum Klick stehen bleiben; Klick holt Swapline nach vorne und öffnet den Chat
pub fn notify(a: &Value) -> Value {
    use tauri_winrt_notification::{Duration as TD, Scenario, Sound, Toast};
    let sticky = crate::store::settings()["notifyStay"].as_str().unwrap_or("sticky") == "sticky";
    let title = crate::util::js_slice(a["title"].as_str().filter(|s| !s.is_empty()).unwrap_or("Swapline"), 120).to_string();
    let body = crate::util::js_slice(a["body"].as_str().unwrap_or(""), 300).to_string();
    let tab = a["tabId"].as_str().map(String::from);
    let aumid = if cfg!(debug_assertions) { Toast::POWERSHELL_APP_ID.to_string() } else { "de.arfep.swapline".to_string() };
    let mut t = Toast::new(&aumid).title(&title).text1(&body).duration(if sticky { TD::Long } else { TD::Short });
    if sticky { t = t.scenario(Scenario::Reminder); }
    if a["silent"] != json!(false) { t = t.sound(None); } else { t = t.sound(Some(Sound::Default)); }
    let t = t.on_activated(move |_| {
        crate::app::focus_main();
        if let Some(id) = &tab { emit("notify:click", json!(id)); }
        Ok(())
    });
    json!(t.show().is_ok())
}
pub fn attention() -> Value {
    if let Some(w) = crate::app::main_window() { if !w.is_focused().unwrap_or(true) { let _ = w.request_user_attention(Some(tauri::UserAttentionType::Informational)); } }
    Value::Null
}

// Diktieren: startet die Windows-Spracheingabe (Windows + H) im fokussierten Eingabefeld – drückt nur die Tastenkombination
pub fn dictation() -> Value {
    if crate::test_mode() { return json!(true); }
    use windows::Win32::UI::Input::KeyboardAndMouse::{KEYBD_EVENT_FLAGS, KEYEVENTF_KEYUP, keybd_event};
    unsafe {
        keybd_event(0x5B, 0, KEYBD_EVENT_FLAGS(0), 0);
        keybd_event(0x48, 0, KEYBD_EVENT_FLAGS(0), 0);
        keybd_event(0x48, 0, KEYEVENTF_KEYUP, 0);
        keybd_event(0x5B, 0, KEYEVENTF_KEYUP, 0);
    }
    json!(true)
}
