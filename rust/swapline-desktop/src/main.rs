// Swapline Desktop – Hauptprozess in Rust (Tauri): Fenster, Konten (Profile), Claude-Prozesse, Verlauf, Fernzugriff.
// Die Oberfläche kommt unverändert aus src/renderer (tools/desktop-dist.js), window.api über src/bridge.js.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod artifact;
mod app;
mod backup;
mod cc_update;
mod claude;
mod client;
mod core;
mod crypt;
mod files;
mod folders;
mod history;
mod host;
mod http;
mod ipc;
mod migrate;
mod ollama;
mod sessions;
mod ssh;
mod state;
mod store;
#[path = "../../shared/new_models.rs"]
mod new_models;
mod update;
mod upnp;
mod util;

use serde_json::{Value, json};
use tauri::Manager;

pub const VERSION: &str = env!("SWAPLINE_VERSION");

// Testläufe aus dem Quellcode (nur Debug-Build): SWAPLINE_TEST_JS wird in der Oberfläche ausgeführt
pub fn test_mode() -> bool { cfg!(debug_assertions) && std::env::var("SWAPLINE_TEST_JS").map(|v| !v.is_empty()).unwrap_or(false) }

// Der einzige Befehl der Oberfläche: Kanal + Argumente. Das Hauptfenster darf alle Kanäle außer denen des Kopplungsfensters,
// das Kopplungsfenster nur seine beiden.
#[tauri::command]
async fn ipc(webview: tauri::Webview, ch: String, args: Vec<Value>) -> Result<Value, String> {
    let label = webview.label().to_string();
    if label == "pair" {
        return Ok(match ch.as_str() { "pairc:info" => host::pair_info(), "pairc:answer" => host::pair_answer(args.first().unwrap_or(&Value::Null)), _ => return Err("nicht erlaubt".into()) });
    }
    if label != "main" || ch.starts_with("pairc:") { return Err("nicht erlaubt".into()); }
    if ch == "test:log" && cfg!(debug_assertions) { // Fortschritt eines Testlaufs (nur Debug-Build)
        if let Ok(out) = std::env::var("SWAPLINE_TEST_OUT") { use std::io::Write; if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(format!("{out}.log")) { let _ = writeln!(f, "{}", args.first().unwrap_or(&Value::Null)); } }
        return Ok(Value::Null);
    }
    if ch == "test:done" && cfg!(debug_assertions) {
        if let Ok(out) = std::env::var("SWAPLINE_TEST_OUT") { let _ = std::fs::write(out, serde_json::to_string_pretty(args.first().unwrap_or(&Value::Null)).unwrap_or_default()); }
        sessions::stop_all();
        app::app().handle.exit(0);
        return Ok(Value::Null);
    }
    ipc::call(ipc::Caller::Local, ch, args).await
}

fn busy_chats() -> usize { app::app().st.lock().unwrap().sessions.values().filter(|s| s.busy || !s.tasks.is_empty()).count() }

fn main() {
    migrate::legacy_store();
    // Nur eine Swapline je Benutzer. Testläufe mit eigenem Datenordner (Debug-Build) dürfen neben der installierten laufen.
    let own_profile = cfg!(debug_assertions) && std::env::var("SWAPLINE_PROFILE").map(|p| !p.is_empty()).unwrap_or(false);
    let mut builder = tauri::Builder::default();
    if !own_profile { builder = builder.plugin(tauri_plugin_single_instance::init(|_app, _argv, _cwd| app::focus_main())); }
    builder
        .plugin(tauri_plugin_dialog::init())
        // Ohne das Klick-Skript des Plugins: es fängt „_blank“- und Strg-Klicks ab und scheitert dann an unseren Rechten
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .register_uri_scheme_protocol("artifact", |ctx, req| {
            if ctx.webview_label() != "main" { return tauri::http::Response::builder().status(404).body(Vec::new()).unwrap(); }
            artifact::serve(req.uri().path(), || ctx.app_handle().asset_resolver().get("vendor/mermaid.min.js".into()).map(|a| a.bytes))
        })
        .invoke_handler(tauri::generate_handler![ipc])
        .setup(|a| {
            app::init(a.handle().clone());
            // WebView2 fügt Startskripte auch in Unterrahmen ein: die Brücke und übernommene Daten nur ins Hauptfenster, nie in den
            // Rahmen eines Artefakts
            let init_js = format!("if (window.top === window) {{\n{}\n{}\n}}", include_str!("bridge.js"), migrate::local_storage_script());
            let index = tauri::WebviewUrl::App("index.html".into());
            let mut wb = tauri::WebviewWindowBuilder::new(a, "main", index);
            // Debug-Build: immer eigener WebView2-Speicher (localStorage) – nie der Ordner der installierten App. Testprofile im
            // Datenordner des Profils, wie bei Electron
            if cfg!(debug_assertions) {
                let profile = std::env::var("SWAPLINE_PROFILE").map(|p| !p.is_empty()).unwrap_or(false);
                wb = wb.data_directory(if profile { store::data_dir().join("WebView2") } else { std::env::temp_dir().join("swapline-dev-webview2") });
            }
            let w = wb
                .title("Swapline").inner_size(1280.0, 820.0).min_inner_size(900.0, 560.0)
                .background_color(tauri::window::Color(0x0f, 0x11, 0x15, 0xff))
                .initialization_script(&init_js)
                // Keine Gerätezugriffe (Kamera, Mikrofon, Standort, Zwischenablage lesen …), Benachrichtigungen ausgenommen
                .on_permission_request(|_, kind| match kind { tauri::webview::PermissionKind::Notifications => tauri::webview::PermissionResponse::Allow, _ => tauri::webview::PermissionResponse::Deny })
                // Das Fenster zeigt nur die eigene Oberfläche; https-Links öffnen sich im Standard-Browser, alles andere wird abgelehnt
                .on_navigation(|url| {
                    let origin = url.scheme() == "tauri" || (url.scheme() == "http" && url.host_str() == Some("tauri.localhost"));
                    if origin { return matches!(url.path(), "/" | "/index.html"); } // nur die eigene Seite, keine anderen Pfade
                    files::open_external(url.as_str());
                    false
                })
                // Links mit „_blank“, Strg-Klick, mittlere Maustaste: nie ein neues Fenster, https geht in den Standard-Browser
                .on_new_window(|url, _| { files::open_external(url.as_str()); tauri::webview::NewWindowResponse::Deny })
                .on_page_load(|w, p| {
                    if p.event() != tauri::webview::PageLoadEvent::Finished { return; }
                    if let (true, Ok(file)) = (test_mode(), std::env::var("SWAPLINE_TEST_JS")) {
                        let code = std::fs::read_to_string(file).unwrap_or_default();
                        // Testskript ist ein Ausdruck (z. B. „(async () => {…})()“) – direkt eingesetzt, ohne eval (CSP der Oberfläche)
                        let wrapped = format!("setTimeout(async () => {{ let r; try {{ r = await (
{code}
); }} catch (e) {{ r = {{ error: String(e && e.stack || e) }}; }} window.__TAURI__.core.invoke('ipc', {{ ch: 'test:done', args: [r === undefined ? null : r] }}); }}, {});",
                            std::env::var("SWAPLINE_TEST_DELAY").ok().and_then(|d| d.parse::<u64>().ok()).unwrap_or(1500));
                        let _ = w.eval(&wrapped);
                    }
                })
                .build()?;
            if let Some(icon) = a.default_window_icon() { let _ = w.set_icon(icon.clone()); }
            // Schließen, während Claude noch arbeitet: nachfragen (die laufende Antwort würde abgebrochen)
            let w2 = w.clone();
            w.on_window_event(move |e| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                    let busy = busy_chats();
                    if busy == 0 { sessions::stop_all(); return; }
                    api.prevent_close();
                    let w3 = w2.clone();
                    app::CLOSE_SEEN.store(false, std::sync::atomic::Ordering::SeqCst);
                    app::focus_main();
                    app::emit("app:askClose", json!({ "busy": busy }));
                    std::thread::spawn(move || {
                        // Die Oberfläche fragt selbst; antwortet sie nicht (hängt), fragt Windows – schließen geht immer
                        std::thread::sleep(std::time::Duration::from_millis(1500));
                        if app::CLOSE_SEEN.load(std::sync::atomic::Ordering::SeqCst) { return; }
                        let msg = if busy == 1 { app::tr("Claude arbeitet noch in 1 Chat (Antwort oder Hintergrund-Aufgabe).", "Claude is still working in 1 chat (reply or background task).") }
                            else { app::tr3(&format!("Claude arbeitet noch in {busy} Chats (Antwort oder Hintergrund-Aufgabe)."), &format!("Claude is still working in {busy} chats (reply or background task)."), &format!("Claude hâlâ {busy} sohbette çalışıyor (yanıt veya arka plan görevi).")) };
                        let ok = app::confirm(false, &app::tr("Swapline schließen", "Close Swapline"), &msg,
                            &app::tr("Beim Schließen wird die laufende Antwort abgebrochen. Bisherige Änderungen und der Verlauf bleiben erhalten – danach kannst du den Chat mit „mach weiter“ fortsetzen.",
                                "Closing cancels the current reply. Changes so far and the history are kept – afterwards you can continue the chat with “continue”."),
                            &app::tr("Abbrechen", "Cancel"), &app::tr("Trotzdem schließen", "Close anyway"));
                        if ok { sessions::stop_all(); let _ = w3.destroy(); }
                    });
                }
                if let tauri::WindowEvent::Focused(true) = e { let _ = w2.request_user_attention(None); }
            });
            tauri::async_runtime::spawn(async { start_background().await; });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Swapline konnte nicht starten")
        .run(|_app, e| { if let tauri::RunEvent::Exit = e { sessions::stop_all(); } });
}

async fn start_background() {
    // Arbeitsordner aus Claude Codes eigenem Verlauf freigeben (einmal) – damit bestehende Chats gültig bleiben
    tokio::spawn(async {
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
        if store::get()["knownFoldersSeeded"] == json!(true) { return; }
        let _ = tokio::task::spawn_blocking(|| {
            for p in store::get()["profiles"].as_array().cloned().unwrap_or_default() {
                for h in core::list_sessions(&std::path::Path::new(p["configDir"].as_str().unwrap_or("")).join("projects"), "", 200) { if !h.cwd.is_empty() { folders::remember_folder(&h.cwd); } }
            }
        }).await;
        store::set(|s| { s["knownFoldersSeeded"] = json!(true); });
    });
    if store::get().get("remoteTarget").is_some() { store::set(|s| { s.as_object_mut().map(|o| o.remove("remoteTarget")); }); }
    client::init();
    ssh::init();
    host::migrate();
    if store::get().pointer("/remoteHost/rightsNotice") == Some(&json!(true)) && !test_mode() {
        tokio::spawn(async {
            tokio::time::sleep(std::time::Duration::from_millis(2500)).await;
            let _ = tokio::task::spawn_blocking(host::show_rights_notice).await;
            store::set(|s| { s["remoteHost"].as_object_mut().map(|o| o.remove("rightsNotice")); });
        });
    }
    if store::get().pointer("/remoteHost/enabled") == Some(&json!(true)) { if let Err(e) = host::start().await { util::log(&format!("Fernzugriff: {e}")); } }
    update::init();
    cc_update::init();
    backup::init();
    let _ = app::app().handle.get_webview_window("main");
}
