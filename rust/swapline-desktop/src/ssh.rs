// Server per SSH (z. B. ein VPS mit Claude Code): Swapline startet Claude Code dort über den SSH-Client von Windows – im
// selben Chat-Modus wie lokal. Anmeldung nur per SSH-Schlüssel (BatchMode); Swapline speichert keine Schlüssel oder
// Passwörter. Alle Werte, die in den Befehl auf dem Server gelangen, sind geprüft oder in einfache Anführungszeichen gesetzt.
use crate::app::{app, jstr, tr};
use crate::core::{parse_session_head, shq};
use crate::folders::{clean_color, clean_name, is_model, rand_id, EFFORTS, MODES, UUID_RE};
use crate::ipc::Caller;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;

const SERVER_PATH: &str = "export PATH=\"$HOME/.local/bin:$HOME/.npm-global/bin:/usr/local/bin:$PATH\"; ";
const COLORS: [&str; 6] = ["#0EA5E9", "#22C55E", "#F97316", "#7C5CFF", "#E5007E", "#EAB308"];

pub fn ssh_exe() -> PathBuf { crate::util::system32("OpenSSH\\ssh.exe") }
pub fn servers() -> Vec<Value> { crate::store::get()["sshServers"].as_array().cloned().unwrap_or_default() }
pub fn server(id: &str) -> Option<Value> { servers().into_iter().find(|x| x["id"] == id) }
fn valid_user(u: &str) -> bool { regex::Regex::new(r"(?i)^[a-z_][a-z0-9_.-]{0,31}$").unwrap().is_match(u) }
fn valid_path(p: &str) -> bool { p.len() <= 400 && p.starts_with('/') && !p.contains(['\0', '\n', '\r']) }
fn ssh_args(srv: &Value, cmd: &str, tty: bool) -> Vec<String> {
    vec![if tty { "-t" } else { "-T" }.into(), "-p".into(), srv["port"].as_u64().unwrap_or(22).to_string(), "-o".into(), format!("BatchMode={}", if tty { "no" } else { "yes" }),
        "-o".into(), "StrictHostKeyChecking=accept-new".into(), "-o".into(), "ServerAliveInterval=30".into(), "-o".into(), "ConnectTimeout=15".into(), "--".into(),
        format!("{}@{}", jstr(srv, "user"), jstr(srv, "host")), cmd.into()]
}
pub fn claude_on_server(args: &[String], cwd: &str) -> String {
    format!("{SERVER_PATH}cd {} && exec claude {}", if cwd.is_empty() { "\"$HOME\"".into() } else { shq(cwd) }, args.iter().map(|a| shq(a)).collect::<Vec<_>>().join(" "))
}
pub fn command(srv: &Value, cmd: &str) -> Result<Command, String> {
    if !ssh_exe().exists() { return Err(tr("SSH-Client von Windows fehlt (Einstellungen → Apps → Optionale Features → OpenSSH-Client)", "Windows SSH client missing (Settings → Apps → Optional features → OpenSSH Client)")); }
    let mut c = Command::new(ssh_exe());
    c.args(ssh_args(srv, cmd, false)).creation_flags(crate::claude::CREATE_NO_WINDOW);
    Ok(c)
}
async fn run(srv: &Value, cmd: &str, timeout: u64, max: usize) -> (i32, String, String) {
    let mut c = match command(srv, cmd) { Ok(c) => c, Err(e) => return (-1, String::new(), e) };
    c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    match tokio::time::timeout(Duration::from_millis(timeout), c.output()).await {
        Ok(Ok(o)) => { let mut out = o.stdout; out.truncate(max); let e = String::from_utf8_lossy(&o.stderr); (o.status.code().unwrap_or(-1), String::from_utf8_lossy(&out).into_owned(), e[e.len().saturating_sub(4000)..].to_string()) }
        Ok(Err(e)) => (-1, String::new(), e.to_string()),
        Err(_) => (-1, String::new(), tr("Zeitüberschreitung", "Timed out")),
    }
}
fn ssh_error(err: &str) -> String { err.trim().lines().filter(|l| !l.is_empty()).last().map(|l| crate::util::js_slice(l, 300).to_string()).unwrap_or_else(|| tr("Keine Verbindung", "No connection")) }
pub async fn check(srv: Value) {
    let id = jstr(&srv, "id");
    app().st.lock().unwrap().ssh_state.insert(id.clone(), json!({ "state": "checking" }));
    crate::host::push_status();
    let (code, out, err) = run(&srv, &format!("{SERVER_PATH}claude --version"), 25000, 1 << 20).await;
    let st = if code == 0 { json!({ "state": "connected", "version": crate::util::js_slice(out.trim(), 60) }) }
        else { json!({ "state": "error", "error": if code == 127 || err.contains("not found") { tr("Claude Code ist auf dem Server nicht installiert", "Claude Code is not installed on the server") } else { ssh_error(&err) } }) };
    app().st.lock().unwrap().ssh_state.insert(id, st);
    crate::host::push_status();
}
pub fn init() { for s in servers() { tokio::spawn(check(s)); } }

// Verlauf auf dem Server: neueste Sitzungsdateien mit Kopf und Ende (nur lesen)
const SERVER_HISTORY: &str = "d=\"$HOME/.claude/projects\"; [ -d \"$d\" ] || exit 0; ls -t \"$d\"/*/*.jsonl 2>/dev/null | head -n 150 | while IFS= read -r f; do printf '\\036%s\\t%s\\n' \"$(stat -c %Y \"$f\" 2>/dev/null || echo 0)\" \"$f\"; head -c 16384 \"$f\"; printf '\\n'; tail -c 16384 \"$f\"; printf '\\n'; done";
async fn history(srv: &Value) -> Vec<Value> {
    let (code, out, _) = run(srv, SERVER_HISTORY, 45000, 20 << 20).await;
    if code != 0 { return vec![]; }
    let untitled = tr("(ohne Titel)", "(untitled)");
    out.split('\x1e').skip(1).filter_map(|block| {
        let nl = block.find('\n')?;
        let (mtime, file) = block[..nl].split_once('\t')?;
        let sid = file.rsplit('/').next()?.strip_suffix(".jsonl")?;
        if !UUID_RE.is_match(sid) { return None; }
        let (title, cwd, first) = parse_session_head(&block[nl + 1..]);
        let title = if !title.is_empty() { title } else if !first.is_empty() { crate::util::js_slice(&first, 80).to_string() } else { untitled.clone() };
        Some(json!({ "sessionId": sid, "mtime": mtime.trim().parse::<f64>().unwrap_or(0.0) * 1000.0, "cwd": cwd, "title": title }))
    }).collect()
}
// Projekte eines Servers: früher nur die eingetragenen Ordner – daraus werden Projekte
fn projects(srv: &Value) -> Vec<Value> {
    if let Some(p) = srv["projects"].as_array() { return p.clone(); }
    srv["folders"].as_array().cloned().unwrap_or_default().iter().enumerate().map(|(i, f)| {
        let f = f.as_str().unwrap_or("");
        json!({ "id": format!("f{i}"), "name": f.split('/').filter(|x| !x.is_empty()).last().unwrap_or(f), "color": COLORS[i % 6], "cwd": f })
    }).collect()
}
fn folders(srv: &Value) -> Vec<String> {
    let mut out: Vec<String> = srv["folders"].as_array().cloned().unwrap_or_default().iter().filter_map(|f| f.as_str().map(String::from)).collect();
    for p in projects(srv) { let c = jstr(&p, "cwd"); if !c.is_empty() && !out.contains(&c) { out.push(c); } }
    out
}
fn store(srv: &Value) -> Value {
    let version = app().st.lock().unwrap().ssh_state.get(&jstr(srv, "id")).and_then(|s| s["version"].as_str().map(String::from)).unwrap_or_default();
    json!({ "profiles": [{ "id": "server", "name": srv["name"], "color": srv["color"].as_str().unwrap_or("#0EA5E9") }], "activeProfileId": "server", "favorites": [],
        "projects": projects(srv), "projectGroups": srv["projectGroups"].as_array().cloned().unwrap_or_default(), "allowedFolders": folders(srv),
        "settings": { "model": "", "effort": "", "permissionMode": "default" }, "scope": { "limited": false, "accountsLimited": false, "newChats": true },
        "hostName": srv["name"], "hostVersion": version, "allowBypass": true, "canEditProjects": true, "canRemoveProjects": true })
}
fn server_tab(srv: &Value, t: &Value) -> Option<crate::core::Tab> {
    let id = t["id"].as_str().filter(|i| i.len() >= 6 && i.len() <= 40 && i.chars().all(|c| c.is_ascii_alphanumeric()))?;
    let sid = match &t["sessionId"] { Value::Null => None, v if crate::folders::is_uuid(v) => v.as_str().map(String::from), _ => return None };
    let effort = t["effort"].as_str().unwrap_or("");
    let mode = t["permissionMode"].as_str().filter(|m| !m.is_empty()).unwrap_or("default");
    if !is_model(&t["model"]) || !EFFORTS.contains(&effort) || !MODES.contains(&mode) { return None; }
    let cwd = t["cwd"].as_str().unwrap_or("");
    if !cwd.is_empty() && !folders(srv).iter().any(|f| f == cwd) { return None; }
    Some(crate::core::Tab { id: id.into(), profile_id: "server".into(), ssh: Some(jstr(srv, "id")), cwd: cwd.into(), session_id: sid, model: t["model"].as_str().unwrap_or("").into(),
        effort: effort.into(), permission_mode: mode.into(), resume_at: None })
}
fn save(srv: &Value, f: impl FnOnce(&mut Value)) {
    let id = jstr(srv, "id");
    crate::store::set(|s| {
        let Some(x) = s["sshServers"].as_array_mut().and_then(|l| l.iter_mut().find(|y| y["id"] == id)) else { return };
        if !x["projects"].is_array() { x["projects"] = json!(projects(x)); }
        if !x["projectGroups"].is_array() { x["projectGroups"] = json!([]); }
        f(x);
        x["folders"] = json!(folders(x));
    });
}
async fn project_edit(srv: &Value, ch: &str, a: &Value) -> Result<Value, String> {
    let groups = srv["projectGroups"].as_array().cloned().unwrap_or_default();
    let ok_group = |id: &Value| id.is_string() && groups.iter().any(|g| g["id"] == *id);
    match ch {
        "projects:add" | "projects:update" => {
            let patch = if ch == "projects:add" { a.clone() } else if a["patch"].is_object() { a["patch"].clone() } else { json!({}) };
            if patch.get("cwd").is_some() && patch["cwd"] != "" && !valid_path(patch["cwd"].as_str().unwrap_or("")) { return Ok(json!(false)); }
            if patch["mkdir"] == json!(true) && !jstr(&patch, "cwd").is_empty() {
                let (code, _, err) = run(srv, &format!("mkdir -p -- {}", shq(&jstr(&patch, "cwd"))), 25000, 1 << 16).await;
                if code != 0 { return Err(format!("{}{}", tr("Ordner konnte auf dem Server nicht angelegt werden: ", "Could not create the folder on the server: "), ssh_error(&err))); }
            }
            let og = ok_group(&patch["groupId"]);
            save(srv, |x| {
                let list = x["projects"].as_array_mut().unwrap();
                if ch == "projects:add" {
                    if list.len() >= 100 { return; }
                    let mut p = json!({ "id": rand_id("p-"), "name": clean_name(&patch["name"], "Projekt"), "color": clean_color(&patch["color"], "#0EA5E9"), "cwd": patch["cwd"].as_str().unwrap_or("") });
                    if og { p["groupId"] = patch["groupId"].clone(); }
                    list.push(p);
                    return;
                }
                let Some(p) = list.iter_mut().find(|y| y["id"] == a["id"]) else { return };
                if patch.get("name").is_some() { p["name"] = json!(clean_name(&patch["name"], &jstr(p, "name"))); }
                if patch.get("color").is_some() { p["color"] = json!(clean_color(&patch["color"], &jstr(p, "color"))); }
                if patch.get("cwd").is_some() { p["cwd"] = patch["cwd"].clone(); }
                if patch.get("groupId").is_some() { if og { p["groupId"] = patch["groupId"].clone(); } else { p.as_object_mut().map(|o| o.remove("groupId")); } }
            });
        }
        "projects:remove" => save(srv, |x| {
            let l: Vec<Value> = x["projects"].as_array().cloned().unwrap_or_default().into_iter().filter(|p| p["id"] != a["id"]).collect();
            let keep: Vec<Value> = x["folders"].as_array().cloned().unwrap_or_default().into_iter().filter(|f| l.iter().any(|p| p["cwd"] == *f)).collect();
            x["projects"] = json!(l); x["folders"] = json!(keep);
        }),
        "projects:groupAdd" => save(srv, |x| { let g = x["projectGroups"].as_array_mut().unwrap(); if g.len() < 50 { g.push(json!({ "id": rand_id("g-"), "name": clean_name(&a["name"], "Ordner"), "color": clean_color(&a["color"], "#64748B") })); } }),
        "projects:groupUpdate" => {
            let patch = if a["patch"].is_object() { a["patch"].clone() } else { json!({}) };
            save(srv, |x| { if let Some(g) = x["projectGroups"].as_array_mut().unwrap().iter_mut().find(|y| y["id"] == a["id"]) {
                if patch.get("name").is_some() { g["name"] = json!(clean_name(&patch["name"], &jstr(g, "name"))); }
                if patch.get("color").is_some() { g["color"] = json!(clean_color(&patch["color"], &jstr(g, "color"))); }
            } });
        }
        "projects:groupRemove" => save(srv, |x| {
            let l: Vec<Value> = x["projectGroups"].as_array().cloned().unwrap_or_default().into_iter().filter(|g| g["id"] != a["id"]).collect();
            x["projectGroups"] = json!(l);
            for p in x["projects"].as_array_mut().unwrap() { if p["groupId"] == a["id"] { p.as_object_mut().map(|o| o.remove("groupId")); } }
        }),
        _ => {}
    }
    crate::host::push_status();
    Ok(store(&server(&jstr(srv, "id")).unwrap_or_else(|| srv.clone())))
}
async fn image(srv: &Value, cwd: &Value, file: &Value) -> Value {
    let Some(f) = file.as_str().filter(|f| !f.trim().is_empty() && f.len() <= 1000 && !f.contains(['\0', '\n', '\r'])) else { return json!({ "error": "ungültig" }) };
    if !crate::core::is_image_path(f) { return json!({ "error": "kein Bild" }); }
    let fl = folders(srv);
    let dir = cwd.as_str().filter(|c| fl.iter().any(|x| c == x || c.starts_with(&format!("{}/", x.trim_end_matches('/'))))).unwrap_or("");
    let (code, out, err) = run(srv, &crate::core::server_image_script(&fl, dir, f), 60000, 16 << 20).await;
    let r = crate::core::server_image_result(&out, f);
    if r["error"] == "keine Antwort" && code != 0 { json!({ "error": ssh_error(&err) }) } else { r }
}
async fn media(srv: &Value, cwd: &Value, file: &Value) -> Value {
    let Some(f) = file.as_str().filter(|f| !f.trim().is_empty() && f.len() <= 1000 && !f.contains(['\0', '\n', '\r'])) else { return json!({ "error": "ungültig" }) };
    let Some((kind, _)) = crate::core::media_kind(f) else { return json!({ "error": "Dateityp nicht unterstützt" }) };
    let max = if kind == "markdown" || kind == "text" { 2 << 20 } else { crate::core::MEDIA_MAX };
    let fl = folders(srv);
    let dir = cwd.as_str().filter(|c| fl.iter().any(|x| c == x || c.starts_with(&format!("{}/", x.trim_end_matches('/'))))).unwrap_or("");
    let (code, out, err) = run(srv, &crate::core::server_file_script(&fl, dir, f, max), 120000, (max as usize) * 4 / 3 + 1024).await;
    let r = crate::core::server_media_result(&out, f);
    if r["error"] == "keine Antwort" && code != 0 { json!({ "error": ssh_error(&err) }) } else { r }
}
// dev: Aufruf kommt von einem Gerät (über „server:call“) – „Alles erlauben“ dann nach dessen Freigabe statt Dialog
pub async fn dispatch(srv: &Value, ch: &str, args: Vec<Value>, dev: Option<&Value>) -> Result<Value, String> {
    let a0 = args.first().cloned().unwrap_or(Value::Null);
    let bypass_ok = || async { match dev { Some(d) => d["allowBypass"] == json!(true), None => crate::sessions::confirm_bypass_async(Caller::Local).await } };
    match ch {
        "store:get" => Ok(store(srv)),
        "projects:add" | "projects:update" | "projects:remove" | "projects:groupAdd" | "projects:groupUpdate" | "projects:groupRemove" => project_edit(srv, ch, &a0).await,
        "profiles:status" => { let (_, out, err) = run(srv, &format!("{SERVER_PATH}claude auth status --json"), 25000, 1 << 20).await; Ok(serde_json::from_str(&out).unwrap_or_else(|_| json!({ "loggedIn": false, "error": ssh_error(&err) }))) }
        "profiles:models" => Ok(Value::Null),
        "history:list" => Ok(json!(history(srv).await)),
        "history:search" => {
            let q = crate::util::js_slice(a0["query"].as_str().unwrap_or(""), 200).to_string();
            if q.chars().count() < 2 { return Ok(json!([])); }
            let (_, out, _) = run(srv, &format!("grep -rlis -F --include=*.jsonl -- {} \"$HOME/.claude/projects\" 2>/dev/null | head -n 60", shq(&q)), 45000, 1 << 20).await;
            let hit: Vec<String> = out.lines().map(|f| f.rsplit('/').next().unwrap_or("").trim_end_matches(".jsonl").to_string()).collect();
            Ok(json!(history(srv).await.into_iter().filter(|h| hit.contains(&jstr(h, "sessionId"))).map(|mut h| { h["hits"] = json!(1); h["snippet"] = json!(""); h["when"] = h["mtime"].clone(); h }).collect::<Vec<_>>()))
        }
        "history:loadSession" => {
            let turns = a0["turns"].as_u64().filter(|t| (1..=50).contains(t));
            if !crate::folders::is_uuid(&a0["sessionId"]) { return Ok(if turns.is_some() { json!({ "msgs": [], "start": 0, "total": 0 }) } else { json!([]) }); }
            let (_, out, _) = run(srv, &format!("cat \"$HOME\"/.claude/projects/*/{}.jsonl 2>/dev/null | head -c 50000000", jstr(&a0, "sessionId")), 60000, 50 << 20).await;
            let all = crate::core::transcript_from_text(&out);
            Ok(match turns { Some(t) => crate::core::page_transcript(&all, t as usize, a0["before"].as_i64()), None => json!(all) })
        }
        "session:send" => {
            let Some(tab) = server_tab(srv, &a0["tab"]).filter(|_| crate::core::valid_content(&a0["content"])) else { return Ok(json!(false)) };
            if tab.permission_mode == "bypassPermissions" && !bypass_ok().await { return Ok(json!(false)); }
            let id = tab.id.clone();
            let exists = app().st.lock().unwrap().sessions.contains_key(&id);
            if !exists { if let Err(e) = crate::sessions::start_session(tab) { crate::sessions::send(&id, json!({ "type": "app_error", "message": e })); return Ok(json!(false)); } }
            if let Some(s) = app().st.lock().unwrap().sessions.get_mut(&id) { s.busy = true; }
            crate::sessions::write_to(&id, &json!({ "type": "user", "message": { "role": "user", "content": a0["content"] } }));
            Ok(json!(true))
        }
        "session:respond" | "session:interrupt" | "session:restart" | "session:close" => {
            let tid = a0.as_str().map(String::from).unwrap_or_else(|| jstr(&a0, "tabId"));
            let is_ssh = app().st.lock().unwrap().sessions.get(&tid).map(|s| s.tab.ssh.is_some()).unwrap_or(false);
            if !is_ssh && ch != "session:close" && ch != "session:restart" { return Ok(json!(false)); }
            match ch {
                "session:respond" => Ok(crate::sessions::session_respond(&dev.map(|d| Caller::Remote(d.clone())).unwrap_or(Caller::Local), &a0)),
                "session:interrupt" => Ok(crate::sessions::session_interrupt(&a0)),
                _ => { crate::sessions::stop_session(&tid); Ok(json!(true)) }
            }
        }
        "session:confirmBypass" => Ok(json!(bypass_ok().await)),
        "task:readOutput" => Ok(json!({ "error": tr("Auf Servern nicht verfügbar", "Not available on servers") })),
        "files:image" => Ok(image(srv, &a0["cwd"], &a0["path"]).await),
        "files:media" => Ok(media(srv, &a0["cwd"], &a0["path"]).await),
        "web:image" => Ok(crate::http::fetch_web_image(a0.as_str().unwrap_or_else(|| a0["url"].as_str().unwrap_or(""))).await),
        "tabs:list" => Ok(json!([])),
        _ => Ok(json!(false)),
    }
}
pub fn exit_message(stderr: &str) -> Option<String> {
    let l = stderr.to_lowercase();
    if l.contains("permission denied") { return Some(tr("SSH: Anmeldung abgelehnt – ist dein SSH-Schlüssel auf dem Server eingetragen?", "SSH: login refused – is your SSH key authorized on the server?")); }
    if l.contains("host key verification failed") || l.contains("remote host identification has changed") { return Some(tr("SSH: Server-Schlüssel hat sich geändert – Verbindung abgebrochen (Sicherheit).", "SSH: the server key has changed – connection aborted (security).")); }
    if l.contains("command not found") || l.contains("claude: not found") { return Some(tr("Claude Code ist auf dem Server nicht installiert oder nicht im PATH.", "Claude Code is not installed on the server or not in PATH.")); }
    None
}

// Gerät → SSH-Server dieses PCs: nur mit Freigabe „SSH-Server“ und nur Chat-Kanäle
const SERVER_CALLS: [&str; 15] = ["store:get", "profiles:status", "history:list", "history:search", "history:loadSession", "session:send", "session:pending", "files:image", "files:media", "web:image",
    "session:respond", "session:interrupt", "session:restart", "session:close", "session:confirmBypass"];
pub async fn server_call(dev: &Value, a: &Value) -> Result<Value, String> {
    if dev["allowServers"] != json!(true) { return Err(tr("Für dieses Gerät nicht freigegeben", "Not shared with this device")); }
    let ch = a["ch"].as_str().unwrap_or("");
    let Some(srv) = server(&jstr(a, "server")).filter(|_| SERVER_CALLS.contains(&ch)) else { return Ok(json!(false)) };
    let args = a["args"].as_array().cloned().unwrap_or_default();
    let a0 = args.first().cloned().unwrap_or(Value::Null);
    let id_of = |id: &Value| -> Option<String> {
        let t = id.as_str().filter(|t| t.len() >= 6 && t.len() <= 23 && t.chars().all(|c| c.is_ascii_alphanumeric()))?;
        let h = format!("r{}{t}", jstr(dev, "id"));
        app().st.lock().unwrap().remote_tabs.insert(h.clone(), (jstr(dev, "id"), t.to_string()));
        Some(h)
    };
    match ch {
        "session:send" => {
            let Some(id) = id_of(&a0["tab"]["id"]) else { return Ok(json!(false)) };
            let mut x = a0.clone(); x["tab"]["id"] = json!(id);
            let ok = dispatch(&srv, ch, vec![x], Some(dev)).await?;
            if ok == json!(true) { crate::host::push_attached(&id, &json!({ "type": "swapline_user", "content": crate::sessions::user_echo(&a0["content"]), "from": dev["name"] }), None); }
            Ok(ok)
        }
        "session:respond" => { let Some(id) = id_of(&a0["tabId"]) else { return Ok(json!(false)) }; let mut x = a0.clone(); x["tabId"] = json!(id); dispatch(&srv, ch, vec![x], Some(dev)).await }
        "session:interrupt" | "session:restart" | "session:close" => {
            let Some(id) = id_of(&a0) else { return Ok(json!(false)) };
            let r = dispatch(&srv, ch, vec![json!(id)], Some(dev)).await;
            if ch == "session:close" { app().st.lock().unwrap().remote_tabs.shift_remove(&id); }
            r
        }
        "session:pending" => {
            let Some(id) = id_of(&a0["tabId"]) else { return Ok(json!({ "running": false, "requests": [] })) };
            let st = app().st.lock().unwrap();
            let Some(s) = st.sessions.get(&id).filter(|s| s.tab.ssh.is_some()) else { return Ok(json!({ "running": false, "requests": [] })) };
            Ok(json!({ "running": s.busy, "requests": s.pending.iter().take(20).map(|(rid, p)| json!({ "type": "control_request", "request_id": rid,
                "request": { "subtype": "can_use_tool", "tool_name": p.tool_name, "input": p.input, "permission_suggestions": p.suggestions, "description": p.description } })).collect::<Vec<_>>() }))
        }
        "session:confirmBypass" => Ok(json!(dev["allowBypass"] == json!(true))),
        _ => {
            let v = dispatch(&srv, ch, args, Some(dev)).await?;
            if ch == "store:get" && v.is_object() { let mut c = crate::client::clean_host_store(&v); c["allowBypass"] = json!(dev["allowBypass"] == json!(true)); c.as_object_mut().map(|o| o.remove("reach")); return Ok(c); }
            Ok(v)
        }
    }
}

// ---------- Kanäle ssh:* ----------
fn with_error(e: &str) -> Value { let mut i = crate::client::remote_info(); i["error"] = json!(e); i }
fn clean_folders(v: &Value) -> Option<Vec<String>> {
    let f: Vec<String> = v.as_array()?.iter().map(|x| match x { Value::String(s) => s.trim().to_string(), o => o.to_string() }).filter(|x| !x.is_empty()).collect();
    (f.len() <= 50 && f.iter().all(|x| valid_path(x))).then_some(f)
}
pub fn add(a: &Value) -> Value {
    let port = match &a["port"] { Value::Null => Some(22), Value::String(s) if s.is_empty() => Some(22), Value::String(s) => s.parse::<u64>().ok(), v => v.as_u64() };
    let host = a["host"].as_str().unwrap_or("").trim().to_string();
    let folders = if a["folders"].is_array() { clean_folders(&a["folders"]) } else { Some(vec![]) };
    let (Some(port), Some(folders)) = (port.filter(|p| (1..=65535).contains(p)), folders) else { return with_error(&tr("Benutzer, Adresse, Port oder Ordner ungültig (Ordner als /absoluter/pfad)", "Invalid user, address, port or folder (folders as /absolute/path)")) };
    if !valid_user(a["user"].as_str().unwrap_or("")) || !crate::host::valid_address(&host) { return with_error(&tr("Benutzer, Adresse, Port oder Ordner ungültig (Ordner als /absoluter/pfad)", "Invalid user, address, port or folder (folders as /absolute/path)")); }
    let srv = json!({ "id": rand_id("s"), "name": clean_name(&a["name"], &host), "user": a["user"], "host": host, "port": port, "folders": folders });
    let s2 = srv.clone();
    crate::store::set(|s| { if !s["sshServers"].is_array() { s["sshServers"] = json!([]); } s["sshServers"].as_array_mut().unwrap().push(s2); });
    tokio::spawn(check(srv));
    crate::client::remote_info()
}
pub fn update(a: &Value) -> Value {
    let Some(srv) = server(&jstr(a, "id")) else { return crate::client::remote_info() };
    let folders = if a.get("folders").map(|f| !f.is_null()).unwrap_or(false) { match clean_folders(&a["folders"]) { Some(f) => Some(f), None => return with_error(&tr("Ordner ungültig (als /absoluter/pfad)", "Invalid folder (as /absolute/path)")) } } else { None };
    let id = jstr(&srv, "id");
    crate::store::set(|s| {
        let Some(x) = s["sshServers"].as_array_mut().and_then(|l| l.iter_mut().find(|y| y["id"] == id)) else { return };
        if let Some(f) = &folders { x["folders"] = json!(f); }
        if !a["name"].is_null() { x["name"] = json!(clean_name(&a["name"], &jstr(x, "name"))); }
        if !a["color"].is_null() { x["color"] = json!(clean_color(&a["color"], x["color"].as_str().unwrap_or("#0EA5E9"))); }
    });
    crate::host::push_status();
    crate::client::remote_info()
}
pub fn remove(id: &Value) -> Value {
    let id = id.as_str().unwrap_or("").to_string();
    let ks: Vec<String> = app().st.lock().unwrap().sessions.iter().filter(|(_, s)| s.tab.ssh.as_deref() == Some(id.as_str())).map(|(k, _)| k.clone()).collect();
    for k in ks { crate::sessions::stop_session(&k); }
    crate::store::set(|s| { let l: Vec<Value> = s["sshServers"].as_array().cloned().unwrap_or_default().into_iter().filter(|x| x["id"] != id).collect(); s["sshServers"] = json!(l); });
    app().st.lock().unwrap().ssh_state.remove(&id);
    crate::host::push_status();
    crate::client::remote_info()
}
pub fn test(id: &Value) -> Value { if let Some(s) = server(id.as_str().unwrap_or("")) { tokio::spawn(check(s)); } json!(true) }
// Sichtbares Terminal mit SSH zum Server (z. B. für „claude auth login“) – Eingaben macht der Nutzer selbst
pub fn terminal(a: &Value) -> Value {
    let Some(srv) = server(&jstr(a, "id")).filter(|_| ssh_exe().exists()) else { return json!(false) };
    let cmd = format!("{SERVER_PATH}{}exec \"${{SHELL:-/bin/sh}}\" -l", if a["login"] == json!(true) { "claude auth login; " } else { "" });
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_CONSOLE: u32 = 0x10;
    json!(std::process::Command::new(ssh_exe()).args(ssh_args(&srv, &cmd, true)).creation_flags(CREATE_NEW_CONSOLE).spawn().is_ok())
}
