// Chats: ein Claude-Prozess je Chat (lokal oder per SSH auf einem Server), Ereignisse an Fenster und Geräte, Rückfragen,
// Kosten und Limits, „!“-Befehle, Hintergrund-Aufgaben.
use crate::app::{app, emit, tr, tr3};
use crate::core::{self, PendingReq, Tab};
use crate::ipc::Caller;
use crate::state::{BashRun, Session};
use crate::util::{folder_key, home, host_name, js_slice, log, now_ms, random_hex};
use indexmap::IndexMap;
use regex::Regex;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;

static OUTPUT_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?:Output is being written to:\s*|"output_file":")((?:[^"\\]|\\.)+?\.output)"#).unwrap());
static BASH_TAG_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"</(bash-[a-z]+)>").unwrap());
static WS_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());
pub fn ws(s: &str) -> String { WS_RE.replace_all(s, " ").into_owned() }
const BASH_TIMEOUT: Duration = Duration::from_secs(120);
const BASH_MAX: usize = 30000;

// Ereignis eines Chats: an das Fenster dieses PCs, an das Gerät (Chat eines Geräts) und an beigetretene Geräte
pub fn send(tab_id: &str, msg: Value) {
    let owner = app().st.lock().unwrap().remote_tabs.get(tab_id).cloned();
    if let Some((dev, t)) = owner { crate::host::push(&dev, "claude", json!({ "tabId": t, "msg": msg })); }
    emit("claude:event", json!({ "tabId": tab_id, "msg": msg }));
    crate::host::push_attached(tab_id, &msg, None);
}

fn collect_outputs(line: &str, s: Option<&mut Session>, seen: &mut HashSet<String>) {
    if !line.contains(".output") { return; }
    let mut keys = Vec::new();
    for c in OUTPUT_RE.captures_iter(line) {
        if let Ok(p) = serde_json::from_str::<String>(&format!("\"{}\"", &c[1])) { keys.push(folder_key(p.trim())); }
    }
    for k in &keys { if seen.len() < 5000 { seen.insert(k.clone()); } }
    if let Some(s) = s { for k in keys { if s.outputs.len() < 500 { s.outputs.insert(k); } } }
}
fn track_bg_task(s: &mut Session, m: &Value) {
    let id = m["task_id"].as_str().map(String::from);
    match m["subtype"].as_str().unwrap_or("") {
        "background_tasks_changed" => s.tasks = m["tasks"].as_array().map(|a| a.iter().filter_map(|x| x["task_id"].as_str().map(String::from)).collect()).unwrap_or_default(),
        "task_started" => { if let Some(i) = id { s.tasks.insert(i); } }
        "task_notification" => { if let Some(i) = id { s.tasks.remove(&i); } }
        "task_updated" => { if let (Some(i), Some(st)) = (id, m.pointer("/patch/status").and_then(|x| x.as_str())) { if st != "running" { s.tasks.remove(&i); } } }
        _ => {}
    }
}

pub fn start_session(mut tab: Tab) -> Result<(), String> {
    let profile = if tab.ssh.is_none() { crate::store::profile(&json!(tab.profile_id)) } else { None };
    let local_model = profile.as_ref().is_some_and(crate::ollama::is);
    if local_model { tab.model = crate::ollama::pick(&tab.model)?; tab.effort = String::new(); }
    let helpers = crate::store::settings()["helpers"] == json!(true);
    let args = core::claude_args(&tab, helpers, crate::store::settings()["artifacts"] != json!(false));
    let mut cmd = match &tab.ssh {
        Some(srv_id) => {
            let srv = crate::ssh::server(srv_id).ok_or("Server unbekannt")?;
            crate::ssh::command(&srv, &crate::ssh::claude_on_server(&args, &tab.cwd))?
        }
        None => {
            let exe = crate::claude::exe().ok_or_else(crate::claude::missing)?;
            let mut c = crate::claude::command(&exe, &args, profile.as_ref(), true);
            if local_model {
                let mut env = crate::claude::env_for(profile.as_ref(), true);
                crate::ollama::apply_env(&mut env, Some(&tab.model));
                c.env_clear().envs(env);
            }
            c.current_dir(if !tab.cwd.is_empty() && Path::new(&tab.cwd).exists() { tab.cwd.clone() } else { home() });
            c
        }
    };
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let tab_id = tab.id.clone();
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            send(&tab_id, json!({ "type": "app_error", "message": tr3(&format!("Claude konnte nicht gestartet werden: {e}"), &format!("Could not start Claude: {e}"), &format!("Claude başlatılamadı: {e}")) }));
            send(&tab_id, json!({ "type": "app_exit", "code": -1, "stderr": "" }));
            return Ok(());
        }
    };
    let sid = crate::app::next_id();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let mut stdin = child.stdin.take().unwrap();
    tokio::spawn(async move { while let Some(l) = rx.recv().await { if stdin.write_all(l.as_bytes()).await.is_err() || stdin.write_all(b"\n").await.is_err() { break; } } });
    let stderr = Arc::new(Mutex::new(String::new()));
    if let Some(e) = child.stderr.take() { tokio::spawn(crate::claude::read_tail(e, stderr.clone(), 4000)); }
    let exited = Arc::new(AtomicBool::new(false));
    // lastCost: letzter Kostenstand der Sitzung (beim Fortsetzen startet Claude Code mit den bisherigen Kosten)
    let last_cost = tab.session_id.as_ref().and_then(|s| crate::store::get()["sessionCost"][s].as_f64()).unwrap_or(0.0);
    let is_ssh = tab.ssh.is_some();
    let profile_id = tab.profile_id.clone();
    {
        let mut st = app().st.lock().unwrap();
        st.sessions.insert(tab_id.clone(), Session { sid, tab, stdin: tx, pid: child.id(), exited: exited.clone(), pending: IndexMap::new(), busy: false, last_cost, tasks: HashSet::new(), outputs: HashSet::new() });
    }
    let stdout = child.stdout.take().unwrap();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await { on_line(&tab_id, sid, is_ssh, &profile_id, &line); }
        let code = child.wait().await.ok().and_then(|s| s.code());
        exited.store(true, Ordering::SeqCst);
        let err = stderr.lock().unwrap().clone();
        let session_id = {
            let mut st = app().st.lock().unwrap();
            let sess = st.sessions.get(&tab_id).filter(|s| s.sid == sid).and_then(|s| s.tab.session_id.clone());
            if st.sessions.get(&tab_id).map(|s| s.sid) == Some(sid) { st.sessions.shift_remove(&tab_id); }
            sess
        };
        if code.unwrap_or(0) != 0 {
            let tail: Vec<&str> = err.trim().lines().collect();
            log(&format!("Claude beendet mit Code {} (Chat {tab_id}, Sitzung {}): {}", code.unwrap_or(-1), session_id.as_deref().unwrap_or("-"), tail[tail.len().saturating_sub(5)..].join(" | ")));
            if is_ssh { if let Some(h) = crate::ssh::exit_message(&err) { send(&tab_id, json!({ "type": "app_error", "message": h })); } }
        }
        send(&tab_id, json!({ "type": "app_exit", "code": code, "stderr": if code.unwrap_or(0) != 0 { err } else { String::new() } }));
    });
    Ok(())
}

fn on_line(tab_id: &str, sid: u64, is_ssh: bool, profile_id: &str, line: &str) {
    if line.trim().is_empty() { return; }
    let Ok(mut m) = serde_json::from_str::<Value>(line) else { return };
    let t = m["type"].as_str().unwrap_or("").to_string();
    let mut limits = None;
    let mut cost = None;
    let mut push_tabs = false;
    let local_model = t == "result" && !is_ssh && crate::store::profile(&json!(profile_id)).is_some_and(|p| crate::ollama::is(&p));
    {
        let mut st = app().st.lock().unwrap();
        let st = &mut *st;
        let device_chat = st.remote_tabs.contains_key(tab_id) && !is_ssh;
        let sess = st.sessions.get_mut(tab_id).filter(|s| s.sid == sid);
        let mut seen = std::mem::take(&mut st.seen_outputs);
        if let Some(s) = sess {
            collect_outputs(line, Some(s), &mut seen);
            if t == "system" && m["subtype"] == "init" {
                let new_id = m["session_id"].as_str().map(String::from);
                // neue statt fortgesetzter Sitzung: Kosten beginnen bei 0
                if new_id != s.tab.session_id { s.last_cost = new_id.as_ref().and_then(|i| crate::store::get()["sessionCost"][i].as_f64()).unwrap_or(0.0); }
                s.tab.session_id = new_id;
            }
            if t == "control_request" && m.pointer("/request/subtype") == Some(&json!("can_use_tool")) {
                if let Some(rid) = m["request_id"].as_str() {
                    let r = &m["request"];
                    s.pending.insert(rid.into(), PendingReq { tool_name: r["tool_name"].as_str().unwrap_or("").into(), input: r["input"].clone(),
                        suggestions: r.get("permission_suggestions").cloned().unwrap_or(Value::Null), description: r["description"].as_str().unwrap_or("").into() });
                }
            }
            if t == "result" { s.busy = false; }
            if t == "system" { track_bg_task(s, &m); }
            // Modell auf diesem PC: kostet nichts, Claude Code rechnet trotzdem mit Claude-Preisen
            if t == "result" && local_model { m.as_object_mut().map(|o| o.remove("total_cost_usd")); }
            if t == "result" { if let Some(total) = m["total_cost_usd"].as_f64() {
                let delta = if total >= s.last_cost { total - s.last_cost } else { total };
                s.last_cost = total;
                m["swapline_cost_delta"] = json!(delta);
                if !is_ssh { cost = Some((delta, s.tab.session_id.clone(), total)); }
            } }
        } else { collect_outputs(line, None, &mut seen); }
        st.seen_outputs = seen;
        if t == "rate_limit_event" && !is_ssh { limits = Some(m["rate_limit_info"].clone()); }
        if device_chat { // Chat eines Geräts: Vorschau und Status für die anderen Geräte
            if t == "assistant" && m["parent_tool_use_id"].is_null() {
                let txt = m.pointer("/message/content").and_then(|c| c.as_array()).map(|c| c.iter().filter(|b| b["type"] == "text").map(|b| b["text"].as_str().unwrap_or("")).collect::<Vec<_>>().join(" ")).unwrap_or_default();
                let txt = ws(&txt).trim().to_string();
                if !txt.is_empty() { let i = st.device_chat_info.entry(tab_id.to_string()).or_default(); i.preview = js_slice(&txt, 90).into(); i.updated = now_ms(); }
            }
            if t == "result" || (t == "system" && m["subtype"] == "init") { push_tabs = true; }
        }
    }
    if let Some(info) = limits.filter(|i| !i.is_null()) { record_limits(profile_id, info); }
    if let Some((d, sid, total)) = cost { record_cost(profile_id, d, sid, total); }
    if push_tabs { crate::host::schedule_push_open_tabs(); }
    send(tab_id, m);
}

pub fn write_to(tab_id: &str, obj: &Value) {
    if let Some(s) = app().st.lock().unwrap().sessions.get(tab_id) { let _ = s.stdin.send(obj.to_string()); }
}
pub fn stop_session(tab_id: &str) {
    let Some(s) = app().st.lock().unwrap().sessions.shift_remove(tab_id) else { return };
    let (pid, exited) = (s.pid, s.exited.clone());
    drop(s); // stdin schließen
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(1500)).await;
        if let Some(p) = pid { if !exited.load(Ordering::SeqCst) { crate::claude::kill_pid(p); } }
    });
}
pub fn stop_all() {
    let ids: Vec<String> = app().st.lock().unwrap().sessions.keys().cloned().collect();
    for id in ids { if let Some(s) = app().st.lock().unwrap().sessions.shift_remove(&id) { if let Some(p) = s.pid { if !s.exited.load(Ordering::SeqCst) { crate::claude::kill_pid(p); } } } }
}

// ---------- Kosten und Limits ----------
const SESSION_COST_MAX: usize = 500;
fn record_cost(profile_id: &str, cost: f64, session_id: Option<String>, total: f64) {
    crate::store::set(|s| {
        if let Some(sid) = session_id.filter(|i| crate::folders::UUID_RE.is_match(i)) {
            if let Some(m) = s["sessionCost"].as_object_mut() {
                m.shift_remove(&sid); // neu einfügen = zuletzt benutzt
                m.insert(sid, json!(total));
                while m.len() > SESSION_COST_MAX { let Some(k) = m.keys().next().cloned() else { break }; m.shift_remove(&k); }
            }
        }
        let u = &mut s["usage"][profile_id];
        if !u.is_object() { *u = json!({}); }
        u["costUsd"] = json!(u["costUsd"].as_f64().unwrap_or(0.0) + cost);
        let day = crate::util::today();
        if !u["days"].is_object() { u["days"] = json!({}); }
        u["days"][&day] = json!(u["days"][&day].as_f64().unwrap_or(0.0) + cost);
    });
    push_usage();
}
pub fn record_limits(profile_id: &str, info: Value) {
    crate::store::set(|s| {
        let u = &mut s["usage"][profile_id];
        if !u.is_object() { *u = json!({}); }
        let mut l = info.clone();
        if l.is_object() { l["seenAt"] = json!(now_ms()); }
        u["limits"] = l;
    });
    push_usage();
}
fn push_usage() {
    let u = crate::store::get()["usage"].clone();
    crate::host::broadcast("usage", u.clone());
    emit("usage:update", u);
}

// ---------- „Alles erlauben“: einmal im Hauptprozess bestätigen (nativer Dialog), dauerhaft gespeichert ----------
pub fn confirm_bypass(caller: &Caller) -> bool {
    if let Caller::Remote(dev) = caller { return dev["allowBypass"] == json!(true); }
    if crate::store::get()["bypassAcknowledged"] == json!(true) { return true; }
    let ok = crate::app::confirm(true, &tr("Alles erlauben", "Allow everything"), &tr("Claude ohne Rückfragen arbeiten lassen?", "Let Claude work without asking?"),
        &tr("Claude Code wird mit --dangerously-skip-permissions gestartet. Claude führt dann Befehle aus, ändert und löscht Dateien und greift auf das Netz zu, ohne vorher zu fragen.\n\nNur in Ordnern verwenden, denen du vertraust – am besten in einer Testumgebung.\n\nDiese Warnung erscheint nur einmal. In den Einstellungen kannst du sie wieder einschalten.",
            "Claude Code will be started with --dangerously-skip-permissions. Claude will then run commands, change and delete files and access the network without asking first.\n\nOnly use this in folders you trust – ideally in a test environment.\n\nThis warning appears only once. You can turn it back on in Settings."),
        &tr("Abbrechen", "Cancel"), &tr("Alles erlauben", "Allow everything"));
    if ok { crate::store::set(|s| { s["bypassAcknowledged"] = json!(true); }); }
    ok
}
pub async fn confirm_bypass_async(caller: Caller) -> bool { tokio::task::spawn_blocking(move || confirm_bypass(&caller)).await.unwrap_or(false) }

// Nachricht für die Anzeige auf den anderen Ansichten: Text und Bilder (Bilder nur als Platzhalter)
pub fn user_echo(c: &Value) -> Value {
    match c {
        Value::String(s) => json!({ "text": js_slice(s, 20000), "images": 0 }),
        Value::Array(a) => json!({ "text": js_slice(&a.iter().filter(|b| b["type"] == "text").map(|b| b["text"].as_str().unwrap_or("")).collect::<Vec<_>>().join("\n"), 20000),
            "images": a.iter().filter(|b| b["type"] == "image").count() }),
        _ => json!({ "text": "", "images": 0 }),
    }
}

pub async fn session_send(caller: Caller, a: &Value) -> Result<Value, String> {
    let raw = &a["tab"];
    let content = &a["content"];
    let Some(tab) = crate::folders::valid_tab(raw).filter(|_| core::valid_content(content)) else {
        log("session:send abgelehnt: ungültige Tab-Daten");
        if raw["cwd"].as_str().map(|c| !c.is_empty()).unwrap_or(false) { if let Some(id) = raw["id"].as_str() {
            send(id, json!({ "type": "app_error", "message": tr("Dieser Arbeitsordner ist nicht freigegeben. Bitte den Ordner über „Neuer Chat“ oder ein Projekt neu wählen.", "This working folder is not approved. Please choose the folder again via “New chat” or a project.") }));
        } }
        return Ok(json!(false));
    };
    if tab.permission_mode == "bypassPermissions" && !confirm_bypass_async(caller.clone()).await {
        send(&tab.id, json!({ "type": "app_error", "message": tr("„Alles erlauben“ wurde nicht bestätigt – Nachricht nicht gesendet.", "“Allow everything” was not confirmed – message not sent.") }));
        return Ok(json!(false));
    }
    if crate::claude::exe().is_none() { send(&tab.id, json!({ "type": "app_error", "message": crate::claude::missing() })); return Ok(json!(false)); }
    let id = tab.id.clone();
    let exists = app().st.lock().unwrap().sessions.contains_key(&id);
    if !exists {
        let local_model = tab.ssh.is_none() && crate::store::profile(&json!(tab.profile_id)).is_some_and(|p| crate::ollama::is(&p));
        match start_session(tab) { // Ollama läuft nicht: steht als Meldung im Chat
            Err(e) if local_model => { send(&id, json!({ "type": "app_error", "message": e })); return Ok(json!(false)); }
            r => r?,
        }
    }
    let c = with_bash_context(&id, content);
    if let Some(s) = app().st.lock().unwrap().sessions.get_mut(&id) { s.busy = true; } // Claude arbeitet an einer Antwort (bis zum result)
    write_to(&id, &json!({ "type": "user", "message": { "role": "user", "content": c } }));
    if matches!(caller, Caller::Local) {
        let echo = json!({ "type": "swapline_user", "content": user_echo(content), "from": host_name() });
        crate::host::push_attached(&id, &echo, None);
        let owner = app().st.lock().unwrap().remote_tabs.get(&id).cloned(); // in einem Gerät-Chat am PC geschrieben: das Gerät sieht es auch
        if let Some((dev, t)) = owner { crate::host::push(&dev, "claude", json!({ "tabId": t, "msg": echo })); }
    }
    Ok(json!(true))
}

// Antwort auf eine Berechtigungsanfrage (nur offene Anfragen dieser CLI, Prüfung wie in core::check_response)
pub fn session_respond(caller: &Caller, a: &Value) -> Value {
    let tab_id = a["tabId"].as_str().unwrap_or("");
    let rid = a["requestId"].as_str().unwrap_or("");
    let mut st = app().st.lock().unwrap();
    let Some(s) = st.sessions.get_mut(tab_id) else { log("session:respond abgelehnt: keine offene Anfrage"); return json!(false) };
    let Some(req) = s.pending.get(rid) else { log("session:respond abgelehnt: keine offene Anfrage"); return json!(false) };
    let out = match core::check_response(req, &a["response"]) { Ok(o) => o, Err(e) => { log(&format!("session:respond abgelehnt: {e}")); return json!(false); } };
    s.pending.shift_remove(rid);
    let behavior = out["behavior"].clone();
    let _ = s.stdin.send(json!({ "type": "control_response", "response": { "subtype": "success", "request_id": rid, "response": out } }).to_string());
    drop(st);
    let from = match caller { Caller::Remote(d) => d["name"].as_str().unwrap_or("").to_string(), Caller::Local => host_name() };
    send(tab_id, json!({ "type": "swapline_answered", "requestId": rid, "behavior": behavior, "from": from }));
    json!(true)
}
pub fn session_interrupt(tab_id: &Value) -> Value {
    let id = tab_id.as_str().unwrap_or("");
    stop_bash(id);
    write_to(id, &json!({ "type": "control_request", "request_id": uuid4(), "request": { "subtype": "interrupt" } }));
    Value::Null
}
pub fn uuid4() -> String {
    let mut b = crate::util::random_bytes(16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h = hex::encode(b);
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32])
}

// ---------- „!“-Befehle (wie in der Claude CLI): Git Bash, sonst PowerShell ----------
fn bash_shell() -> (PathBuf, bool) {
    let mut cands: Vec<PathBuf> = std::env::var("CLAUDE_CODE_GIT_BASH_PATH").ok().map(PathBuf::from).into_iter().collect();
    for v in ["ProgramFiles", "ProgramFiles(x86)"] { if let Ok(p) = std::env::var(v) { cands.push(PathBuf::from(p).join("Git\\bin\\bash.exe")); } }
    if let Ok(p) = std::env::var("LOCALAPPDATA") { cands.push(PathBuf::from(p).join("Programs\\Git\\bin\\bash.exe")); }
    match cands.into_iter().find(|p| !crate::util::is_unc(&p.to_string_lossy()) && p.exists()) { Some(b) => (b, true), None => (crate::util::powershell(), false) }
}
fn with_bash_context(tab_id: &str, content: &Value) -> Value {
    let ctx = app().st.lock().unwrap().bash_context.remove(tab_id).filter(|c| !c.is_empty());
    let Some(ctx) = ctx else { return content.clone() };
    let pre = ctx.join("\n");
    match content { Value::String(s) => json!(format!("{pre}\n\n{s}")), Value::Array(a) => { let mut v = vec![json!({ "type": "text", "text": pre })]; v.extend(a.iter().cloned()); Value::Array(v) } o => o.clone() }
}
pub fn stop_bash(tab_id: &str) { if let Some(b) = app().st.lock().unwrap().bash_runs.get(tab_id) { crate::claude::kill_pid(b.pid); } }
fn esc_tag(s: &str) -> String { BASH_TAG_RE.replace_all(s, "<\\/$1>").into_owned() }
pub fn session_bash(caller: &Caller, a: &Value) -> Value {
    let Some(tab) = crate::folders::valid_tab(&a["tab"]) else { return json!(false) };
    let command = a["command"].as_str().unwrap_or("");
    if command.trim().is_empty() || crate::util::js_len(command) > 8000 || command.contains('\0') { return json!(false); }
    if app().st.lock().unwrap().bash_runs.contains_key(&tab.id) { return json!({ "error": tr("Es läuft schon ein Befehl in diesem Chat", "A command is already running in this chat") }); }
    let cwd = if !tab.cwd.is_empty() && Path::new(&tab.cwd).exists() { tab.cwd.clone() } else { home() };
    let (exe, is_bash) = bash_shell();
    let shell = if is_bash { "bash" } else { "powershell" };
    let id = random_hex(6);
    let from = match caller { Caller::Remote(d) => d["name"].as_str().unwrap_or("").to_string(), Caller::Local => host_name() };
    let tab_id = tab.id.clone();
    let cmd_text = command.to_string();
    send(&tab_id, json!({ "type": "swapline_bash", "id": id, "command": cmd_text, "state": "running", "shell": shell, "from": from }));
    let mut c = Command::new(&exe);
    if is_bash { c.args(["-c", command]); } else { c.args(["-NoProfile", "-NonInteractive", "-Command", command]); }
    c.current_dir(&cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).creation_flags(crate::claude::CREATE_NO_WINDOW);
    let run = crate::app::next_id();
    let out = Arc::new(Mutex::new((Vec::<u8>::new(), false)));
    let finish = move |bytes: Vec<u8>, cut: bool, code: Option<i32>, tab_id: &str, id: &str, cmd_text: &str, shell: &str, from: &str| {
        let truncated = cut || bytes.len() > BASH_MAX;
        let text = decode_console(&bytes[..bytes.len().min(BASH_MAX)]).replace("\r\n", "\n");
        let output = format!("{}{}", text.trim_end(), if truncated { "\n[… output truncated]" } else { "" });
        {
            let mut st = app().st.lock().unwrap();
            let list = st.bash_context.entry(tab_id.to_string()).or_default();
            list.push(format!("<bash-input>{}</bash-input>\n<bash-stdout>{}</bash-stdout>{}", esc_tag(cmd_text), esc_tag(&output),
                match code { Some(c) if c != 0 => format!("\n<bash-stderr>exit code {c}</bash-stderr>"), _ => String::new() }));
            let n = list.len();
            if n > 10 { list.drain(..n - 10); }
        }
        send(tab_id, json!({ "type": "swapline_bash", "id": id, "command": cmd_text, "state": "done", "code": code.unwrap_or(-1), "output": output, "shell": shell, "from": from }));
    };
    let mut child = match c.spawn() {
        Ok(ch) => ch,
        Err(e) => { finish(e.to_string().into_bytes(), false, Some(-1), &tab_id, &id, &cmd_text, shell, &from); return json!(true); }
    };
    app().st.lock().unwrap().bash_runs.insert(tab_id.clone(), BashRun { pid: child.id().unwrap_or(0), run });
    let readers: Vec<_> = [child.stdout.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>)]
        .into_iter().flatten().map(|mut r| {
            let out = out.clone();
            tokio::spawn(async move {
                let mut chunk = [0u8; 8192];
                while let Ok(n) = r.read(&mut chunk).await { if n == 0 { break; } let mut o = out.lock().unwrap(); if o.0.len() < BASH_MAX { o.0.extend_from_slice(&chunk[..n]); } else { o.1 = true; } }
            })
        }).collect();
    let shell = shell.to_string();
    tokio::spawn(async move {
        let pid = child.id();
        let status = match tokio::time::timeout(BASH_TIMEOUT, child.wait()).await { Ok(s) => s.ok(), Err(_) => { if let Some(p) = pid { crate::claude::kill_pid(p); } child.wait().await.ok() } };
        for r in readers { let _ = r.await; }
        let (bytes, cut) = std::mem::take(&mut *out.lock().unwrap());
        {
            let mut st = app().st.lock().unwrap();
            if st.bash_runs.get(&tab_id).map(|b| b.run) != Some(run) { return; }
            st.bash_runs.remove(&tab_id);
        }
        finish(bytes, cut, status.and_then(|s| s.code()), &tab_id, &id, &cmd_text, &shell, &from);
    });
    json!(true)
}

// Windows-Konsolenprogramme schreiben in der OEM-Codepage 850 statt UTF-8 – ist der Text kein gültiges UTF-8, als CP850 lesen
const CP850: &str = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u{ad}±‗¾¶§÷¸°¨·¹³²■\u{a0}";
pub fn decode_console(b: &[u8]) -> String {
    match std::str::from_utf8(b) {
        Ok(s) => s.to_string(),
        Err(e) if e.error_len().is_none() && b.len() - e.valid_up_to() < 4 => String::from_utf8_lossy(b).into_owned(), // nur abgeschnittenes Zeichen am Ende
        Err(_) => { let t: Vec<char> = CP850.chars().collect(); b.iter().map(|&x| if x < 0x80 { x as char } else { t[(x - 0x80) as usize] }).collect() }
    }
}

// ---------- Verlauf: Sitzungsdateien finden und in ein anderes Konto kopieren ----------
fn inside(base: &Path, p: &Path) -> bool { crate::util::resolve(&p.to_string_lossy()).starts_with(crate::util::resolve(&base.to_string_lossy())) && crate::util::resolve(&p.to_string_lossy()) != crate::util::resolve(&base.to_string_lossy()) }
pub fn find_session_file(profile: &Value, session_id: &Value, cwd: &Value) -> Option<PathBuf> {
    let sid = session_id.as_str().filter(|s| crate::folders::UUID_RE.is_match(s))?;
    let root = Path::new(profile["configDir"].as_str()?).join("projects");
    let c = cwd.as_str().filter(|c| !c.is_empty()).map(String::from).unwrap_or_else(home);
    let mut cands = vec![root.join(core::encode_cwd(&c)).join(format!("{sid}.jsonl"))];
    if let Ok(rd) = std::fs::read_dir(&root) { for d in rd.flatten() { cands.push(d.path().join(format!("{sid}.jsonl"))); } }
    cands.into_iter().find(|f| inside(&root, f) && f.is_file())
}
pub fn session_cwd(profile: &Value, session_id: &str) -> Option<String> {
    let f = find_session_file(profile, &json!(session_id), &Value::Null)?;
    let head = core::read_head_pub(&f, 65536);
    for line in head.split('\n') {
        if !line.contains("\"cwd\"") { continue; }
        if let Ok(o) = serde_json::from_str::<Value>(line) { if let Some(c) = o["cwd"].as_str() { return Some(c.to_string()); } }
    }
    Some(String::new())
}
// Einträge eines Verlaufs: Nachrichten nach uuid; Zeilen ohne uuid (Titel, letzte Eingabe …) zählen nicht
fn entry_ids(f: &Path) -> std::io::Result<HashSet<String>> {
    let text = std::fs::read(f)?;
    let mut ids = HashSet::new();
    for line in String::from_utf8_lossy(&text).split('\n').filter(|l| !l.trim().is_empty()) {
        match serde_json::from_str::<Value>(line) {
            Ok(o) => if let Some(u) = o["uuid"].as_str() { ids.insert(u.to_string()); } else if !o["message"].is_null() { ids.insert(line.to_string()); },
            Err(_) => { ids.insert(line.to_string()); }
        }
    }
    Ok(ids)
}
// Verlauf in ein anderes Konto übertragen, ohne etwas zu verlieren: eine vorhandene Datei wird nur ersetzt, wenn alle ihre
// Nachrichten auch in der neuen stehen. Die alte Datei heißt danach „….jsonl.moved“ und erscheint nicht mehr im Verlauf.
fn transfer_file(src: &Path, dst: &Path) -> std::io::Result<Value> {
    let with = |p: &Path, ext: &str| PathBuf::from(format!("{}{ext}", p.to_string_lossy()));
    let a = entry_ids(src)?;
    let b = if dst.exists() { Some(entry_ids(dst)?) } else { None };
    let older = b.as_ref().is_none_or(|b| b.is_subset(&a));
    if !older && !b.is_some_and(|b| a.is_subset(&b)) { return Ok(json!({ "ok": false, "conflict": true })); }
    if older {
        let tmp = with(dst, ".tmp");
        std::fs::copy(src, &tmp)?;
        std::fs::rename(&tmp, dst)?;
    }
    let mut parked = with(src, ".moved");
    if parked.exists() && !entry_ids(&parked).is_ok_and(|p| p.is_subset(&a)) { parked = with(src, &format!(".{}.moved", now_ms())); }
    if let Err(e) = std::fs::rename(src, &parked) { log(&format!("Übertragung: alte Datei bleibt liegen: {e}")); } // gesperrt: Übertragung gilt trotzdem
    Ok(json!({ "ok": true, "newer": !older }))
}
// Gefragt hat vorher die Oberfläche (ask in app.js); hier zählt nur, dass nichts verloren geht
pub async fn move_profile(a: &Value) -> Value {
    let (from, to) = (crate::store::profile(&a["fromProfileId"]), crate::store::profile(&a["toProfileId"]));
    let (Some(from), Some(to)) = (from, to) else { return json!({ "ok": false, "error": tr("Konto unbekannt", "Unknown account") }) };
    if crate::ollama::is(&from) != crate::ollama::is(&to) { return json!({ "ok": false, "error": tr("Chats lassen sich nicht zwischen Claude und Ollama übertragen", "Chats cannot be moved between Claude and Ollama") }); }
    if !crate::folders::is_uuid(&a["sessionId"]) { log("session:moveProfile abgelehnt: ungültige Session-ID"); return json!({ "ok": false, "error": tr("ungültige Session-ID", "invalid session ID") }); }
    if from["configDir"] == to["configDir"] { return json!({ "ok": true }); }
    // Claude zuerst beenden, sonst schreibt es noch in die alte Datei
    let tab_id = a["tabId"].as_str().unwrap_or("").to_string();
    let exited = app().st.lock().unwrap().sessions.get(&tab_id).map(|s| s.exited.clone());
    if let Some(x) = exited {
        stop_session(&tab_id);
        for _ in 0..40 { if x.load(Ordering::SeqCst) { break; } tokio::time::sleep(Duration::from_millis(100)).await; }
    }
    let Some(src) = find_session_file(&from, &a["sessionId"], &a["cwd"]) else { return json!({ "ok": false }) };
    let dst_root = Path::new(to["configDir"].as_str().unwrap_or("")).join("projects");
    let c = a["cwd"].as_str().filter(|c| !c.is_empty()).map(String::from).unwrap_or_else(home);
    let dst_dir = dst_root.join(core::encode_cwd(&c));
    let dst = dst_dir.join(format!("{}.jsonl", a["sessionId"].as_str().unwrap_or("")));
    if !inside(&dst_root, &dst) { return json!({ "ok": false }); }
    let done = tokio::task::spawn_blocking(move || std::fs::create_dir_all(&dst_dir).and_then(|_| transfer_file(&src, &dst))).await;
    match done.unwrap_or_else(|e| Err(std::io::Error::other(e))) {
        Ok(v) => v,
        Err(e) => { log(&format!("Übertragung: {e}")); json!({ "ok": false, "error": e.to_string() }) }
    }
}

// Ausgabe einer Hintergrund-Aufgabe lesen – nur *.output-Dateien, die Claude Code in %TEMP%\claude\…\tasks\ anlegt und
// im Stream gemeldet hat; höchstens die letzten 64 KB
pub fn read_task_output(file: &Value) -> Value {
    let Some(f) = file.as_str().filter(|f| !crate::util::is_unc(f) && f.to_lowercase().ends_with(".output")) else { return json!({ "error": tr("Keine Ausgabedatei", "Not an output file") }) };
    if !app().st.lock().unwrap().seen_outputs.contains(&folder_key(f)) { return json!({ "error": tr("Pfad nicht erlaubt", "Path not allowed") }); }
    let gone = || json!({ "error": tr("Ausgabe nicht (mehr) vorhanden", "Output no longer available") });
    let Ok(base) = std::fs::canonicalize(std::env::temp_dir().join("claude")) else { return gone() };
    let Ok(p) = std::fs::canonicalize(f) else { return gone() };
    let Ok(meta) = std::fs::symlink_metadata(&p) else { return gone() };
    let parent_ok = p.parent().and_then(|d| d.file_name()).map(|n| n.to_string_lossy().eq_ignore_ascii_case("tasks")).unwrap_or(false);
    let base_l = base.to_string_lossy().to_lowercase() + "\\";
    if !p.to_string_lossy().to_lowercase().starts_with(&base_l) || !parent_ok || !meta.is_file() || hard_links(&p) != 1 { return json!({ "error": tr("Pfad nicht erlaubt", "Path not allowed") }); }
    use std::io::{Read, Seek, SeekFrom};
    let size = meta.len();
    let max = 64 * 1024u64;
    let Ok(mut fh) = std::fs::File::open(&p) else { return gone() };
    let _ = fh.seek(SeekFrom::Start(size.saturating_sub(max)));
    let mut buf = Vec::new();
    if fh.take(max).read_to_end(&mut buf).is_err() { return gone(); }
    json!({ "text": decode_console(&buf), "truncated": size > max, "size": size })
}
fn hard_links(p: &Path) -> u32 {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle};
    let Ok(f) = std::fs::File::open(p) else { return 0 };
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    unsafe { if GetFileInformationByHandle(windows::Win32::Foundation::HANDLE(f.as_raw_handle()), &mut info).is_err() { return 0; } }
    info.nNumberOfLinks
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transfer_never_loses_messages() {
        let d = std::env::temp_dir().join(format!("swapline-transfer-{}", random_hex(6)));
        std::fs::create_dir_all(&d).unwrap();
        let (a, b, moved) = (d.join("a.jsonl"), d.join("b.jsonl"), d.join("a.jsonl.moved"));
        let put = |f: &Path, ids: &[&str]| std::fs::write(f, ids.iter().map(|i| format!("{{\"uuid\":\"{i}\"}}\n")).collect::<String>() + "{\"type\":\"ai-title\"}\n").unwrap();
        let n = |f: &Path| entry_ids(f).unwrap().len();
        put(&a, &["1", "2"]); // Ziel fehlt
        assert!(transfer_file(&a, &b).unwrap()["ok"] == true && n(&b) == 2 && !a.exists() && n(&moved) == 2);
        put(&a, &["1", "2", "3"]); // Ziel älter
        assert!(transfer_file(&a, &b).unwrap()["newer"] == false && n(&b) == 3 && n(&moved) == 3);
        put(&a, &["1"]); // Ziel neuer: bleibt; die vorhandene Sicherung auch
        assert!(transfer_file(&a, &b).unwrap()["newer"] == true && n(&b) == 3 && n(&moved) == 3 && !a.exists());
        put(&a, &["1", "9"]); // beide haben eigene Nachrichten: nichts anfassen
        assert!(transfer_file(&a, &b).unwrap()["conflict"] == true && n(&b) == 3 && n(&a) == 2);
        std::fs::remove_dir_all(&d).unwrap();
    }
}
