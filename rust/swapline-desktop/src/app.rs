// Gemeinsamer Zustand des Hauptprozesses, Ereignisse an die Oberfläche, Sprache für Dialoge und Meldungen, native Dialoge.
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

pub struct App {
    pub handle: AppHandle,
    pub st: Mutex<crate::state::State>,
    ids: AtomicU64,
}
static APP: OnceLock<Arc<App>> = OnceLock::new();

pub fn init(handle: AppHandle) -> Arc<App> {
    let a = Arc::new(App { handle, st: Mutex::new(crate::state::State::default()), ids: AtomicU64::new(0) });
    let _ = APP.set(a.clone());
    a
}
pub fn app() -> &'static Arc<App> { APP.get().expect("App") }
pub fn try_app() -> Option<&'static Arc<App>> { APP.get() }
pub fn next_id() -> u64 { app().ids.fetch_add(1, Ordering::Relaxed) + 1 }

// Ereignis an das Hauptfenster
pub fn emit(event: &str, payload: Value) {
    if let Some(a) = try_app() { if let Some(w) = a.handle.get_webview_window("main") { let _ = w.emit(event, payload); } }
}
pub fn main_window() -> Option<tauri::WebviewWindow> { try_app()?.handle.get_webview_window("main") }

// ---------- Sprache: wie in der Oberfläche (Einstellung, sonst Systemsprache) ----------
fn system_lang() -> &'static str {
    static L: OnceLock<&'static str> = OnceLock::new();
    L.get_or_init(|| {
        let mut buf = [0u16; 85];
        let n = unsafe { windows::Win32::Globalization::GetUserDefaultLocaleName(&mut buf) };
        let name = String::from_utf16_lossy(&buf[..(n.max(1) as usize - 1)]).to_lowercase();
        if name.starts_with("de") { "de" } else if name.starts_with("tr") { "tr" } else { "en" }
    })
}
pub fn ui_lang() -> &'static str {
    match crate::store::settings()["language"].as_str() { Some("de") => "de", Some("en") => "en", Some("tr") => "tr", _ => system_lang() }
}
// Türkische Texte der Oberfläche (Schlüssel = deutscher Text) – für Dialoge ohne eigenen türkischen Text
static TR_DICT: LazyLock<HashMap<String, String>> = LazyLock::new(|| {
    let re = regex::Regex::new(r"^\s*'((?:[^'\\]|\\.)*)':\s*'((?:[^'\\]|\\.)*)',?\s*$").unwrap();
    let un = |s: &str| s.replace("\\'", "'").replace("\\\\", "\\");
    include_str!("../../../src/renderer/i18n-tr.js").lines().filter_map(|l| re.captures(l).map(|c| (un(&c[1]), un(&c[2])))).collect()
});
pub fn tr(de: &str, en: &str) -> String {
    match ui_lang() { "de" => de.into(), "tr" => TR_DICT.get(de).cloned().unwrap_or_else(|| en.into()), _ => en.into() }
}
pub fn tr3(de: &str, en: &str, tk: &str) -> String { match ui_lang() { "de" => de.into(), "tr" => tk.into(), _ => en.into() } }

// ---------- Native Dialoge (blockierend – nur aus Hintergrund-Aufgaben aufrufen) ----------
// Rückgabe true, wenn der zweite Knopf (OK) gewählt wurde; Standard und Escape = Abbrechen
pub fn confirm(warning: bool, title: &str, message: &str, detail: &str, cancel: &str, ok: &str) -> bool {
    let Some(a) = try_app() else { return false };
    let mut d = a.handle.dialog().message(if detail.is_empty() { message.to_string() } else { format!("{message}\n\n{detail}") })
        .title(title).kind(if warning { MessageDialogKind::Warning } else { MessageDialogKind::Info })
        .buttons(MessageDialogButtons::OkCancelCustom(ok.to_string(), cancel.to_string()));
    if let Some(w) = main_window() { d = d.parent(&w); }
    d.blocking_show()
}
pub fn info(title: &str, message: &str, detail: &str) {
    let Some(a) = try_app() else { return };
    let mut d = a.handle.dialog().message(if detail.is_empty() { message.to_string() } else { format!("{message}\n\n{detail}") }).title(title).kind(MessageDialogKind::Info);
    if let Some(w) = main_window() { d = d.parent(&w); }
    d.show(|_| {});
}
pub fn pick_folder(title: &str) -> Option<String> {
    let a = try_app()?;
    let mut d = a.handle.dialog().file().set_title(title);
    if let Some(w) = main_window() { d = d.set_parent(&w); }
    d.blocking_pick_folder().and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
}
pub fn pick_files(title: &str, filter: Option<(&str, &[&str])>, multi: bool) -> Vec<String> {
    let Some(a) = try_app() else { return vec![] };
    let mut d = a.handle.dialog().file().set_title(title);
    if let Some((name, ext)) = filter { d = d.add_filter(name, ext); }
    if let Some(w) = main_window() { d = d.set_parent(&w); }
    let list = if multi { d.blocking_pick_files().unwrap_or_default() } else { d.blocking_pick_file().into_iter().collect() };
    list.into_iter().filter_map(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned()).collect()
}
pub fn save_file(title: &str, dir: Option<std::path::PathBuf>, name: &str, filter: (&str, &[&str])) -> Option<String> {
    let a = try_app()?;
    let mut d = a.handle.dialog().file().set_title(title).set_file_name(name).add_filter(filter.0, filter.1);
    if let Some(dir) = dir { d = d.set_directory(dir); }
    if let Some(w) = main_window() { d = d.set_parent(&w); }
    d.blocking_save_file().and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
}

pub fn set_zoom(f: f64) -> bool { main_window().is_some_and(|w| w.set_zoom(f).is_ok()) }

pub static CLOSE_SEEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false); // Oberfläche zeigt die Rückfrage beim Schließen
pub fn focus_main() {
    if let Some(w) = main_window() { let _ = w.unminimize(); let _ = w.show(); let _ = w.set_focus(); }
}

pub fn jstr(v: &Value, k: &str) -> String { v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string() }
