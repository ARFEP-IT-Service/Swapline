// Kanäle der Oberfläche (wie ipcMain.handle in der Electron-Version): jeder Kanal prüft seine Eingaben selbst. Dieselbe
// Tabelle nutzt der Fernzugriff des Haupt-PCs (host::host_dispatch), damit Anfragen gekoppelter Geräte durch dieselben
// Prüfungen laufen wie lokale Eingaben.
use crate::app::{jstr, tr};
use crate::folders::{clean_color, clean_icon, clean_name, is_allowed_cwd, is_model, rand_id, remember_folder, EFFORTS, MODES};
use crate::util::log;
use serde_json::{Value, json};
use std::future::Future;
use std::pin::Pin;

#[derive(Clone)]
pub enum Caller { Local, Remote(Value) }
impl Caller { pub fn local(&self) -> bool { matches!(self, Caller::Local) } }

// Antworten an die Oberfläche: Geräteschlüssel (auch verschlüsselt) und interne Zähler aus dem Speicherstand entfernen
fn public_view(mut v: Value) -> Value {
    if let Some(o) = v.as_object_mut() { if o.contains_key("profiles") && o.contains_key("settings") { o.remove("remoteHost"); o.remove("remoteHosts"); o.remove("sessionCost"); } }
    v
}
fn store_view() -> Value { let mut s = crate::store::get(); s["appVersion"] = json!(crate::VERSION); s }

const THEMES: [&str; 3] = ["system", "light", "dark"];
const NOTIFY: [&str; 3] = ["always", "background", "off"];
const SOUND: [&str; 8] = ["off", "on", "chime", "ping", "drop", "rise", "soft", "system"];
const TOOLVIEW: [&str; 3] = ["all", "compact", "hidden"];
const NOTIFYSTAY: [&str; 2] = ["sticky", "auto"];
const LANGS: [&str; 4] = ["auto", "de", "en", "tr"];

async fn settings_set(patch: &Value) -> Value {
    let reject = |why: String| { log(&format!("settings:set abgelehnt: {why}")); let mut s = store_view(); s["rejected"] = json!(why); s };
    let Some(p) = patch.as_object() else { return reject("kein Objekt".into()) };
    let mut ok = serde_json::Map::new();
    let one_of = |v: &Value, list: &[&str]| v.as_str().map(|s| list.contains(&s)).unwrap_or(false);
    for (k, v) in p {
        let good = match k.as_str() {
            "model" => is_model(v) && v.is_string(), "effort" => one_of(v, &EFFORTS), "theme" => one_of(v, &THEMES), "notify" => one_of(v, &NOTIFY), "sound" => one_of(v, &SOUND),
            "toolView" => one_of(v, &TOOLVIEW), "notifyStay" => one_of(v, &NOTIFYSTAY), "updateMode" => one_of(v, &crate::store::UPDATE_MODES), "language" => one_of(v, &LANGS),
            "emoji" | "helpers" | "artifacts" | "speak" => v.is_boolean(),
            "voice" => v.as_str().map(|s| s.chars().count() <= 120 && !s.chars().any(|c| (c as u32) < 0x20)).unwrap_or(false),
            "speakRate" => v.as_f64().map(|r| (0.5..=2.0).contains(&r)).unwrap_or(false),
            "permissionMode" => {
                if !one_of(v, &MODES) { false }
                else if v == "bypassPermissions" && !crate::sessions::confirm_bypass_async(Caller::Local).await { return reject("Bypass nicht bestätigt".into()); }
                else { true }
            }
            "claudePath" => v == "", // setzen nur über settings:pickClaude
            _ => false,
        };
        if !good { return reject(format!("Schlüssel/Wert nicht erlaubt: {}", crate::util::js_slice(k, 40))); }
        let val = if k == "speakRate" { json!((v.as_f64().unwrap_or(1.0) * 10.0).round() / 10.0) } else { v.clone() };
        ok.insert(k.clone(), val);
    }
    if ok.contains_key("claudePath") { crate::claude::forget_exe(); }
    let update_mode = ok.get("updateMode").and_then(|m| m.as_str()).map(String::from);
    crate::store::set(|s| { for (k, v) in &ok { s["settings"][k] = v.clone(); } });
    if let Some(m) = update_mode { if m != "off" { tokio::spawn(crate::update::check(false)); } }
    store_view()
}

pub fn call(caller: Caller, ch: String, args: Vec<Value>) -> Pin<Box<dyn Future<Output = Result<Value, String>> + Send>> {
    Box::pin(async move { dispatch(caller, &ch, args).await.map(public_view) })
}

async fn dispatch(caller: Caller, ch: &str, args: Vec<Value>) -> Result<Value, String> {
    let a0 = args.first().cloned().unwrap_or(Value::Null);
    let local = caller.local();
    let blocking = |f: Box<dyn FnOnce() -> Value + Send>| async move { tokio::task::spawn_blocking(f).await.unwrap_or(Value::Null) };
    Ok(match ch {
        "store:get" => store_view(),
        // ---------- Konten ----------
        "profiles:add" => {
            let name = clean_name(&a0["name"], "Neues Konto");
            let color = clean_color(&a0["color"], "#22c55e");
            let slug: String = name.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect::<String>().split('-').filter(|x| !x.is_empty()).collect::<Vec<_>>().join("-");
            let id = format!("{}-{}", if slug.is_empty() { "konto".into() } else { slug }, crate::util::random_hex(3));
            // Testläufe: im Testprofil, nicht im Benutzerordner
            let base = if crate::test_mode() { crate::store::data_dir().join("profiles") } else { std::path::PathBuf::from(crate::util::home()).join(".claude-profiles") };
            let dir = base.join(&id);
            let _ = std::fs::create_dir_all(&dir);
            let mut p = json!({ "id": id, "name": name, "color": color, "configDir": dir.to_string_lossy() });
            if a0["provider"] == json!("ollama") { p["provider"] = json!("ollama"); }
            crate::store::set(|s| { s["profiles"].as_array_mut().map(|l| l.push(p)); })
        }
        "profiles:update" => crate::store::set(|s| {
            let patch = &a0["patch"];
            if let Some(p) = s["profiles"].as_array_mut().and_then(|l| l.iter_mut().find(|x| x["id"] == a0["id"])) {
                if patch.is_object() { p["name"] = json!(clean_name(&patch["name"], &jstr(p, "name"))); p["color"] = json!(clean_color(&patch["color"], &jstr(p, "color"))); }
                if let Some(b) = patch["envToken"].as_bool() { p["envToken"] = json!(b); }
            }
        }),
        "profiles:remove" => crate::store::set(|s| {
            let is_default = s["profiles"].as_array().and_then(|l| l.iter().find(|x| x["id"] == a0)).map(|p| p["isDefault"] == json!(true));
            if is_default != Some(false) { return; }
            let l: Vec<Value> = s["profiles"].as_array().cloned().unwrap_or_default().into_iter().filter(|x| x["id"] != a0).collect();
            s["profiles"] = json!(l);
            if s["activeProfileId"] == a0 { s["activeProfileId"] = json!("default"); }
        }),
        "profiles:setActive" => crate::store::set(|s| { s["activeProfileId"] = a0.clone(); }),
        "profiles:status" => {
            let Some(p) = crate::store::profile(&a0) else { return Ok(json!({ "loggedIn": false })) };
            let mut st = crate::claude::auth_status(&p).await;
            if crate::ollama::is(&p) { return Ok(st); }
            // envToken: dieses Konto bekommt die selbst gesetzte Umgebungsvariable (nur ja/nein, nie der Inhalt)
            st["envToken"] = json!(crate::claude::uses_env_token(&p) && crate::claude::has_env_token(&p));
            st["envTokenAvailable"] = json!(crate::claude::has_env_token(&p));
            st["tokenVar"] = json!(crate::claude::token_var(&p));
            st
        }
        "usage:refresh" => { if !crate::test_mode() { crate::claude::refresh_limits().await; } Value::Null }
        "profiles:models" => crate::claude::models(&a0["id"], a0["refresh"] == json!(true)).await,
        "profiles:tokenSet" => crate::claude::token_set(local, &a0).await,
        "profiles:tokenClear" => crate::claude::token_clear(local, &a0).await,
        "profiles:tokenCreate" => json!(crate::claude::token_create(local, &a0)),
        // Modelle in Ollama: nur an diesem PC
        "ollama:list" | "ollama:pull" | "ollama:cancel" | "ollama:delete" if !local => return Err(tr("Nur an diesem PC möglich", "Only possible on this PC")),
        "ollama:list" => blocking(Box::new(crate::ollama::list_all)).await,
        "ollama:pull" => blocking(Box::new(move || crate::ollama::pull(&a0))).await,
        "ollama:delete" => blocking(Box::new(move || crate::ollama::delete(&a0))).await,
        "ollama:cancel" => { crate::ollama::cancel_pull(); Value::Null }
        "profiles:login" => json!(crate::claude::login(&a0)),
        "profiles:loginConsole" => json!(crate::claude::login_console(&a0)),
        "profiles:loginCancel" => { crate::claude::cancel_login(a0.as_str().unwrap_or("")); Value::Null }
        "profiles:logout" => json!(crate::claude::logout(&a0).await),
        "profiles:openTerminal" => json!(crate::claude::open_terminal(&a0)),
        "ext:list" => crate::claude::ext_list(&a0).await,
        "ext:action" => crate::claude::ext_action(&a0).await,
        // ---------- Favoriten, Ordner, Einstellungen ----------
        "favorites:add" => {
            let t = tr("Projektordner als Favorit hinzufügen", "Add project folder as favorite");
            let dir = tokio::task::spawn_blocking(move || crate::app::pick_folder(&t)).await.ok().flatten();
            match dir {
                Some(d) if !crate::util::is_unc(&d) => crate::store::set(|s| {
                    if !s["favorites"].as_array().map(|f| f.iter().any(|x| x["path"] == d)).unwrap_or(false) {
                        let name = std::path::Path::new(&d).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                        s["favorites"].as_array_mut().unwrap().push(json!({ "path": d, "name": name }));
                    }
                }),
                _ => store_view(),
            }
        }
        "favorites:remove" => crate::store::set(|s| { let l: Vec<Value> = s["favorites"].as_array().cloned().unwrap_or_default().into_iter().filter(|f| f["path"] != a0).collect(); s["favorites"] = json!(l); }),
        "dialog:pickFolder" => {
            let d = tokio::task::spawn_blocking(|| crate::app::pick_folder("")).await.ok().flatten();
            match d { Some(d) if !crate::util::is_unc(&d) => { remember_folder(&d); json!(d) } _ => Value::Null }
        }
        "settings:set" => settings_set(&a0).await,
        "settings:pickClaude" => {
            let t = tr("claude.exe auswählen", "Choose claude.exe");
            let f = tokio::task::spawn_blocking(move || crate::app::pick_files(&t, Some(("claude.exe", &["exe"])), false)).await.unwrap_or_default();
            match f.into_iter().next() {
                None => store_view(),
                Some(f) if !crate::claude::is_claude_exe(&f) => { let mut s = store_view(); s["rejected"] = json!(tr("Datei heißt nicht claude.exe", "The file is not named claude.exe")); s }
                Some(f) => { crate::claude::forget_exe(); crate::store::set(|s| { s["settings"]["claudePath"] = json!(f); }); store_view() }
            }
        }
        "settings:resetBypassWarning" => { crate::store::set(|s| { s.as_object_mut().map(|o| o.remove("bypassAcknowledged")); }); store_view() }
        // ---------- Projekte ----------
        "projects:pickIcon" => crate::files::pick_icon("Bild für das Projekt wählen", "Choose an image for the project").await,
        "projects:add" => { let cwd = a0["cwd"].as_str().filter(|c| is_allowed_cwd(c)).unwrap_or("").to_string(); crate::store::set(|s| { // nur per Dialog gesehene Ordner
            if s["projects"].as_array().map(|p| p.len() >= 100).unwrap_or(true) { return; }
            let id = rand_id("p-");
            let mut pr = json!({ "id": id, "name": clean_name(&a0["name"], "Projekt"), "color": clean_color(&a0["color"], "#1581FF"), "cwd": cwd });
            if let Some(i) = clean_icon(&a0["icon"]) { pr["icon"] = json!(i); }
            if a0["groupId"].is_string() && s["projectGroups"].as_array().map(|g| g.iter().any(|x| x["id"] == a0["groupId"])).unwrap_or(false) { pr["groupId"] = a0["groupId"].clone(); }
            s["projects"].as_array_mut().unwrap().push(pr);
            s["activeProjectId"] = json!(id);
        }) }
        "projects:update" => { let new_cwd = a0["patch"]["cwd"].as_str().filter(|c| is_allowed_cwd(c)).unwrap_or("").to_string(); crate::store::set(|s| {
            let patch = &a0["patch"];
            let vg = patch["groupId"].is_string() && s["projectGroups"].as_array().map(|g| g.iter().any(|x| x["id"] == patch["groupId"])).unwrap_or(false);
            let Some(p) = s["projects"].as_array_mut().and_then(|l| l.iter_mut().find(|x| x["id"] == a0["id"])) else { return };
            if !patch.is_object() { return; }
            if patch.get("name").is_some() { p["name"] = json!(clean_name(&patch["name"], &jstr(p, "name"))); }
            if patch.get("color").is_some() { p["color"] = json!(clean_color(&patch["color"], &jstr(p, "color"))); }
            if patch.get("cwd").is_some() { p["cwd"] = json!(new_cwd); }
            if patch.get("icon").is_some() { match clean_icon(&patch["icon"]) { Some(i) => p["icon"] = json!(i), None => { p.as_object_mut().map(|o| o.remove("icon")); } } }
            if patch.get("groupId").is_some() { if vg { p["groupId"] = patch["groupId"].clone(); } else { p.as_object_mut().map(|o| o.remove("groupId")); } }
        }) }
        "projects:remove" => crate::store::set(|s| {
            let l: Vec<Value> = s["projects"].as_array().cloned().unwrap_or_default().into_iter().filter(|x| x["id"] != a0).collect();
            s["projects"] = json!(l);
            if s["activeProjectId"] == a0 { s["activeProjectId"] = json!("all"); }
        }),
        "projects:setActive" => crate::store::set(|s| { s["activeProjectId"] = a0.clone(); }),
        "projects:groupAdd" => crate::store::set(|s| { if s["projectGroups"].as_array().map(|g| g.len() < 50).unwrap_or(false) { s["projectGroups"].as_array_mut().unwrap().push(json!({ "id": rand_id("g-"), "name": clean_name(&a0["name"], "Ordner"), "color": clean_color(&a0["color"], "#64748B") })); } }),
        "projects:groupUpdate" => crate::store::set(|s| {
            let patch = &a0["patch"];
            if let Some(g) = s["projectGroups"].as_array_mut().and_then(|l| l.iter_mut().find(|x| x["id"] == a0["id"])) {
                if patch.get("name").is_some() { g["name"] = json!(clean_name(&patch["name"], &jstr(g, "name"))); }
                if patch.get("color").is_some() { g["color"] = json!(clean_color(&patch["color"], &jstr(g, "color"))); }
            }
        }),
        "projects:groupRemove" => crate::store::set(|s| {
            let l: Vec<Value> = s["projectGroups"].as_array().cloned().unwrap_or_default().into_iter().filter(|x| x["id"] != a0).collect();
            s["projectGroups"] = json!(l);
            for p in s["projects"].as_array_mut().unwrap() { if p["groupId"] == a0 { p.as_object_mut().map(|o| o.remove("groupId")); } }
        }),
        "projects:reorder" => crate::store::set(|s| {
            let order: Vec<Value> = a0.as_array().cloned().unwrap_or_default();
            let pos = |p: &Value| order.iter().position(|x| *x == p["id"]).map(|i| i as i64).unwrap_or(-1);
            if let Some(l) = s["projects"].as_array_mut() { l.sort_by_key(pos); }
        }),
        // ---------- Verlauf ----------
        // Chats sichern: nur von diesem PC aus, nie über den Fernzugriff
        "backup:info" if local => blocking(Box::new(crate::backup::info)).await,
        "backup:set" if local => blocking(Box::new(move || crate::backup::set_on(&a0))).await,
        "backup:pick" if local => blocking(Box::new(crate::backup::pick)).await,
        "backup:run" if local => blocking(Box::new(crate::backup::run)).await,
        "backup:lost" if local => blocking(Box::new(crate::backup::lost)).await,
        "backup:restore" if local => blocking(Box::new(move || crate::backup::restore(&a0))).await,
        "history:list" => {
            let Some(p) = crate::store::profile(&a0) else { return Ok(json!([])) };
            let untitled = tr("(ohne Titel)", "(untitled)");
            blocking(Box::new(move || {
                let list = crate::core::list_sessions(&std::path::Path::new(p["configDir"].as_str().unwrap_or("")).join("projects"), &untitled, 200);
                for h in &list { if !h.cwd.is_empty() { remember_folder(&h.cwd); } } // Ordner aus Claude Codes eigenem Verlauf
                json!(list.iter().map(|h| json!({ "sessionId": h.session_id, "file": h.file.to_string_lossy(), "mtime": h.mtime, "cwd": h.cwd, "title": h.title })).collect::<Vec<_>>())
            })).await
        }
        "history:search" => crate::history::search(&a0).await,
        "history:loadSession" => {
            let turns = a0["turns"].as_u64().filter(|t| (1..=50).contains(t) && a0["turns"].is_u64());
            let empty = if turns.is_some() { json!({ "msgs": [], "start": 0, "total": 0 }) } else { json!([]) };
            let Some(p) = crate::store::profile(&a0["profileId"]) else { return Ok(empty) };
            let Some(f) = crate::sessions::find_session_file(&p, &a0["sessionId"], &a0["cwd"]) else {
                if a0["sessionId"].is_string() && !crate::folders::is_uuid(&a0["sessionId"]) { log("history:loadSession abgelehnt: ungültige Session-ID"); }
                // Datei weg (Claude Code löscht lange nicht benutzte Verläufe): der Oberfläche sagen, nicht nur „leer“
                else if local && a0["tail"] == json!(true) && a0["before"].is_null() && a0["sessionId"].is_string()
                    && p["configDir"].as_str().is_some_and(|d| std::path::Path::new(d).join("projects").is_dir()) { return Ok(json!({ "msgs": [], "start": 0, "missing": true })); }
                return Ok(empty);
            };
            if local && a0["tail"] == json!(true) { // Chats dieses PCs: vom Ende der Datei her (before = Stelle in der Datei)
                let at = a0["before"].as_u64();
                if a0["artifacts"] == json!(true) { return Ok(blocking(Box::new(move || crate::core::tail_artifacts(&f, at.unwrap_or(0)))).await); }
                return Ok(blocking(Box::new(move || crate::core::tail_transcript(&f, turns.map(|t| t as usize), at))).await);
            }
            let before = a0["before"].as_i64();
            blocking(Box::new(move || { let all = crate::core::load_transcript(&f); match turns { Some(t) => crate::core::page_transcript(&all, t as usize, before), None => json!(all) } })).await
        }
        // ---------- Dateien ----------
        "files:image" => crate::files::image(&a0),
        "files:media" => { let a = a0.clone(); tokio::task::spawn_blocking(move || crate::files::media(&a)).await.unwrap_or(Value::Null) }
        "web:image" => crate::http::fetch_web_image(a0.as_str().unwrap_or("")).await,
        "files:info" => crate::files::info(&a0),
        "files:open" => crate::files::open(&a0),
        "artifact:put" => crate::artifact::put(&a0),
        "artifact:save" => crate::artifact::save(&a0).await,
        "chat:export" => crate::files::export_chat(&a0).await,
        "attach:pick" => crate::files::attach_pick().await,
        "task:readOutput" => crate::sessions::read_task_output(&a0),
        "clipboard:write" => crate::files::clipboard(&a0),
        "shell:openPath" => crate::files::open_path(&a0),
        "notify:show" => crate::files::notify(&a0),
        // Größe der Oberfläche (Einstellung bzw. automatisch nach Fenstergröße)
        "ui:zoom" => json!(local && a0.as_f64().filter(|f| (0.8..=2.0).contains(f)).is_some_and(|f| crate::app::set_zoom(f))),
        "app:focus" => { crate::app::focus_main(); Value::Null }
        // Rückfrage beim Schließen (siehe main.rs): Oberfläche zeigt sie / Benutzer hat bestätigt
        "app:closeSeen" => { if local { crate::app::CLOSE_SEEN.store(true, std::sync::atomic::Ordering::SeqCst); } Value::Null }
        "app:closeNow" => { if !local { return Ok(json!(false)); } crate::sessions::stop_all(); json!(crate::app::main_window().is_some_and(|w| w.destroy().is_ok())) }
        "app:attention" => crate::files::attention(),
        "dictation:start" => crate::files::dictation(),
        // ---------- Chats ----------
        "session:confirmBypass" => json!(crate::sessions::confirm_bypass_async(caller.clone()).await),
        "session:send" => crate::sessions::session_send(caller.clone(), &a0).await?,
        "session:respond" => crate::sessions::session_respond(&caller, &a0),
        "session:interrupt" => crate::sessions::session_interrupt(&a0),
        "session:bash" => crate::sessions::session_bash(&caller, &a0),
        "session:bashStop" => { if let Some(t) = a0.as_str() { crate::sessions::stop_bash(t); } json!(true) }
        // Gerät-Chats gehören dem Gerät: am PC weder neu starten noch beenden (Schließen blendet sie dort nur aus)
        "session:restart" | "session:close" => {
            let id = a0.as_str().unwrap_or("").to_string();
            if local && crate::app::app().st.lock().unwrap().remote_tabs.contains_key(&id) { return Ok(json!(false)); }
            crate::sessions::stop_session(&id);
            json!(true)
        }
        "session:moveProfile" => crate::sessions::move_profile(&a0).await,
        // ---------- Fernzugriff ----------
        "tabs:publish" => { if !local { return Ok(json!(false)); } crate::host::publish_tabs(&a0) }
        "remote:deviceChats" => { if !local { return Ok(json!([])); } crate::host::device_chats() }
        "remote:call" => crate::client::remote_call(&a0, args.get(1).unwrap_or(&Value::Null), args.get(2).unwrap_or(&Value::Null)).await?,
        "remote:info" => crate::client::remote_info(),
        "remote:relayCode" => crate::host::relay_code(&a0),
        "remote:relaySet" => crate::host::relay_set(&a0),
        "remote:hostSet" => crate::host::host_set(&a0).await,
        "remote:pairStart" => crate::host::pair_start(),
        "remote:pairCancel" => { crate::host::cancel_pairing(); json!(true) }
        "remote:deviceSet" => crate::host::device_set(&a0),
        "remote:deviceRemove" => crate::host::device_remove(&a0),
        "remote:pair" => crate::client::pair_cmd(&a0).await,
        "remote:hostUpdate" => crate::client::host_update(&a0),
        "remote:hostRemove" => crate::client::host_remove(&a0),
        "ssh:add" => crate::ssh::add(&a0),
        "ssh:update" => crate::ssh::update(&a0),
        "ssh:remove" => crate::ssh::remove(&a0),
        "ssh:test" => crate::ssh::test(&a0),
        "ssh:terminal" => crate::ssh::terminal(&a0),
        // ---------- Updates ----------
        "update:state" => crate::update::get_state(),
        "update:check" => { let r = crate::update::supported(); if r { tokio::spawn(crate::update::check(true)); } json!(r) }
        "update:download" => { let ok = crate::update::can_download(); if ok { tokio::spawn(crate::update::download()); } json!(ok) }
        "update:install" => json!(crate::update::install()),
        "claudeUpdate:state" => crate::cc_update::state(),
        "claudeUpdate:check" => { tokio::spawn(crate::cc_update::check(true)); json!(true) }
        "claudeUpdate:install" => json!(crate::cc_update::install()),
        _ => { log(&format!("Unbekannter Kanal abgelehnt: {}", crate::util::js_slice(ch, 60))); return Err(format!("Unbekannter Kanal: {}", crate::util::js_slice(ch, 60))); }
    })
}
