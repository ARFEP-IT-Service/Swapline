// Der Dienst: Claude Code läuft hier auf dem Server, das Handy (oder ein anderer PC) ist die Fernbedienung. Gleiche
// Prüfungen wie die PC-App: Nachrichten, Antworten auf Rückfragen, Startparameter, Verlauf. Anmeldung bei Claude nur über
// „claude auth login“ auf dem Server – dieser Dienst speichert keine Claude-Zugangsdaten.
use crate::config::{self, Config, Device, RelayCfg, hex_n};
use crate::core::{self, PendingReq, Tab};
use crate::remote::{self, Conn, Pairing};
use crate::util::{b64_decode, home, host_name, js_slice, log, now_ms, random_hex, read_line, resolve};
use indexmap::IndexMap;
use openssl::ssl::SslContext;
use regex::Regex;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, oneshot};
use tokio::task::AbortHandle;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const UPLOAD_MAX: usize = 25 * 1024 * 1024;
const UPLOAD_DAY: u64 = 500 * 1024 * 1024;
const UPLOAD_TOTAL: u64 = 2 * 1024 * 1024 * 1024;
const UPLOAD_KEEP: u64 = 7 * 24 * 3600 * 1000;
const BASH_TIMEOUT: Duration = Duration::from_secs(120);
const BASH_MAX: usize = 30000;
const MODES: [&str; 4] = ["default", "acceptEdits", "plan", "bypassPermissions"];
const EFFORTS: [&str; 6] = ["", "low", "medium", "high", "xhigh", "max"];

static UUID_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$").unwrap());
static TAB_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^[a-z0-9]{6,23}$").unwrap());
static MODEL_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^[a-z0-9][a-z0-9.\-\[\]]{0,63}$").unwrap());
static OUTPUT_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?:Output is being written to:\s*|"output_file":")((?:[^"\\]|\\.)+?\.output)"#).unwrap());
static BASH_TAG_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"</(bash-[a-z]+)>").unwrap());

pub struct Pairer { pub conn: u64, pub tx: mpsc::UnboundedSender<String>, pub answers: HashMap<String, oneshot::Sender<(bool, bool, bool)>> }
#[derive(Clone, Default)]
struct ChatInfo { title: String, preview: String, updated: u64 }
struct Session {
    sid: u64, dev_id: String, tab_id: String, tab: Tab,
    pending: IndexMap<String, PendingReq>, busy: bool, outputs: HashSet<PathBuf>,
    stdin: mpsc::UnboundedSender<String>,
    pid: Option<u32>, exited: Arc<AtomicBool>,
    last_cost: f64, // letzter Kostenstand der Sitzung (Claude Code meldet die Summe der ganzen Sitzung)
}
struct BashRun { pid: i32, run: u64 }

pub struct State {
    pub cfg: Config,
    pub port: u16,
    pub pairing: Option<Pairing>,
    pub pairer: Option<Pairer>,
    pub conns: HashMap<String, Conn>,
    pub fails: HashMap<String, Vec<u64>>,
    sessions: IndexMap<String, Session>,
    // Offene Chats für alle eigenen Geräte: ein Gerät sieht die Chats der anderen live, tritt bei (attach_of) und bekommt
    // dann dieselben Ereignisse. Beigetretene Chats gehören weiter dem startenden Gerät.
    attach_of: HashMap<String, String>, // "<Geräte-ID>:<Chat-ID des Geräts>" -> Schlüssel der Sitzung
    chat_info: HashMap<String, ChatInfo>,
    bash_runs: HashMap<String, BashRun>,
    bash_context: HashMap<String, Vec<String>>,
    upload_day: HashMap<String, (String, u64)>,
    pub relay_state: (String, String),
    pub relay_task: Option<AbortHandle>,
    tabs_gen: u64,
    // Limits und Gegenwert wie in Swapline am PC: { server: { limits, costUsd, days } } – in usage.json gespeichert
    usage: Value,
}

pub struct App {
    pub st: Mutex<State>,
    pub tls: OnceLock<SslContext>,
    pub tasks: Mutex<Vec<AbortHandle>>,
    ids: AtomicU64,
}
impl App { pub fn next_id(&self) -> u64 { self.ids.fetch_add(1, Ordering::Relaxed) + 1 } }

fn projects_root() -> PathBuf {
    std::env::var_os("CLAUDE_CONFIG_DIR").filter(|d| !d.is_empty()).map(PathBuf::from).unwrap_or_else(|| PathBuf::from(home()).join(".claude")).join("projects")
}

// ---------- Ordner: neue Chats nur in eingetragenen Ordnern (und deren Unterordnern) oder im Home-Verzeichnis ----------
fn within(cwd: &str, f: &str) -> bool { resolve(cwd).starts_with(resolve(f)) }
fn cwd_allowed(cfg: &Config, cwd: &str) -> bool { cwd.is_empty() || resolve(cwd) == resolve(&home()) || cfg.folders.iter().any(|f| within(cwd, f)) }

// Datei an ein Gerät zeigen? `real` ist der echte Pfad (ohne Verknüpfungen). Erlaubt: eingetragene Ordner und das
// Home-Verzeichnis, dort aber nichts Verstecktes (.ssh, .config, .claude.json …), außer dessen Ordner ist selbst eingetragen.
// Nie: Daten von Swapline Server (Geräteschlüssel; nur uploads/ schon) und von Claude Code (Anmeldung, Verläufe).
fn file_shown(real: &Path, folders: &[String]) -> bool {
    let canon = |p: &Path| std::fs::canonicalize(p).ok();
    let data = config::data_dir();
    if canon(&data.join("uploads")).is_some_and(|u| real.starts_with(u)) { return true; }
    let claude = projects_root().parent().map(Path::to_path_buf).unwrap_or_default();
    if [data, claude].iter().filter_map(|p| canon(p)).any(|p| real.starts_with(p)) { return false; }
    let h = canon(Path::new(&home())).filter(|h| h.parent().is_some()); // „/“ zählt nicht als Home
    let shared: Vec<PathBuf> = folders.iter().filter(|f| !f.is_empty()).filter_map(|f| canon(Path::new(f))).filter(|f| real.starts_with(f)).collect();
    match h.and_then(|h| real.strip_prefix(&h).ok().map(|r| (h.clone(), r.to_path_buf()))) {
        Some((h, rest)) => shared.iter().any(|f| *f != h && f.starts_with(&h)) || !rest.components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')),
        None => !shared.is_empty(),
    }
}

// ---------- Claude Code ----------
fn claude_exe(cfg: &Config) -> Option<String> {
    let mut c: Vec<String> = vec![std::env::var("SWAPLINE_SERVER_CLAUDE").unwrap_or_default(), cfg.claude_path.clone(), format!("{}/.local/bin/claude", home())];
    c.extend(std::env::var("PATH").unwrap_or_default().split(':').filter(|d| !d.is_empty()).map(|d| format!("{d}/claude")));
    c.into_iter().find(|p| !p.is_empty() && Path::new(p).exists())
}
// Testläufe: Nachbau als Node-Skript (tests/fake-claude.js)
fn claude_command(exe: &str) -> Command {
    if exe.ends_with(".js") { let mut c = Command::new(std::env::var("SWAPLINE_SERVER_NODE").unwrap_or_else(|_| "node".into())); c.arg(exe); c } else { Command::new(exe) }
}

// ---------- Ereignisse an Geräte ----------
fn to_attached(st: &State, key: &str, msg: &Value, except: Option<&str>) {
    for (ak, k) in &st.attach_of {
        if k == key && Some(ak.as_str()) != except { if let Some((d, t)) = ak.split_once(':') { st.push(d, "claude", &json!({ "tabId": t, "msg": msg })); } }
    }
}
fn emit(st: &State, dev_id: &str, tab_id: &str, msg: &Value) {
    st.push(dev_id, "claude", &json!({ "tabId": tab_id, "msg": msg }));
    to_attached(st, &format!("{dev_id}:{tab_id}"), msg, None);
}
fn open_id(key: &str) -> String { format!("o{}", key.replacen(':', "", 1)) } // höchstens 40 Zeichen, nur a-z0-9
fn key_of_open(st: &State, id: &Value) -> Option<String> { let id = id.as_str()?; st.sessions.keys().find(|k| open_id(k) == id).cloned() }
fn key_of(st: &State, dev: &Device, tab_id: &Value) -> Option<String> {
    let t = tab_id.as_str().filter(|t| TAB_RE.is_match(t))?;
    let k = format!("{}:{t}", dev.id);
    Some(st.attach_of.get(&k).cloned().unwrap_or(k))
}
fn user_echo(c: &Value) -> Value {
    match c {
        Value::String(s) => json!({ "text": js_slice(s, 20000), "images": 0 }),
        Value::Array(a) => {
            let text = a.iter().filter(|b| b.get("type").and_then(|t| t.as_str()) == Some("text")).map(|b| b.get("text").and_then(|t| t.as_str()).unwrap_or("")).collect::<Vec<_>>().join("\n");
            json!({ "text": js_slice(&text, 20000), "images": a.iter().filter(|b| b.get("type").and_then(|t| t.as_str()) == Some("image")).count() })
        }
        _ => json!({ "text": "", "images": 0 }),
    }
}
static WS_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());
fn ws(s: &str) -> String { WS_RE.replace_all(s, " ").into_owned() }
fn note_user(st: &mut State, key: &str, content: &Value) {
    let echo = user_echo(content);
    let raw = echo["text"].as_str().unwrap_or("");
    let text = ws(raw);
    let i = st.chat_info.entry(key.to_string()).or_default();
    if i.title.is_empty() { i.title = js_slice(&text, 60).to_string(); }
    i.preview = js_slice(&text, 90).to_string();
    i.updated = now_ms();
}
// Nachricht eines Geräts allen anderen Teilnehmern dieses Chats zeigen (Eigentümer und Beigetretene)
fn echo_user(st: &State, key: &str, content: &Value, from: &Device, sender_key: &str) {
    let Some(s) = st.sessions.get(key) else { return };
    let msg = json!({ "type": "swapline_user", "content": user_echo(content), "from": from.name });
    if sender_key != key { st.push(&s.dev_id, "claude", &json!({ "tabId": s.tab_id, "msg": msg })); }
    to_attached(st, key, &msg, Some(sender_key));
}
fn open_tabs_for(st: &State, dev_id: &str) -> Value {
    Value::Array(st.sessions.iter().filter(|(_, s)| s.dev_id != dev_id).take(200).map(|(k, s)| {
        let i = st.chat_info.get(k).cloned().unwrap_or_default();
        json!({ "id": open_id(k), "title": if i.title.is_empty() { "Chat".into() } else { i.title }, "profileId": "server", "cwd": s.tab.cwd,
            "sessionId": s.tab.session_id, "model": s.tab.model, "effort": s.tab.effort,
            "permissionMode": if s.tab.permission_mode.is_empty() { "default" } else { &s.tab.permission_mode }, "running": s.busy, "updated": i.updated, "preview": i.preview })
    }).collect())
}
fn schedule_tabs(app: &Arc<App>, st: &mut State) {
    st.tabs_gen += 1;
    let (seq, app) = (st.tabs_gen, app.clone());
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(250)).await;
        let st = app.st.lock().unwrap();
        if st.tabs_gen != seq { return; }
        for d in &st.cfg.devices { if st.conns.contains_key(&d.id) { st.push(&d.id, "tabs", &open_tabs_for(&st, &d.id)); } }
    });
}
pub fn push_tabs(app: &Arc<App>) { let mut st = app.st.lock().unwrap(); schedule_tabs(app, &mut st); }
fn forget_chat(app: &Arc<App>, st: &mut State, key: &str) {
    st.chat_info.remove(key);
    st.attach_of.retain(|_, k| k != key);
    schedule_tabs(app, st);
}

fn valid_tab(cfg: &Config, t: &Value) -> Option<Tab> {
    let o = t.as_object()?;
    let id = o.get("id")?.as_str().filter(|i| TAB_RE.is_match(i))?;
    let session_id = match o.get("sessionId") { None | Some(Value::Null) => None, Some(Value::String(s)) if UUID_RE.is_match(s) => Some(s.clone()), _ => return None };
    let str_or = |k: &str, d: &str| -> Option<String> {
        match o.get(k) { None | Some(Value::Null) => Some(d.into()), Some(Value::String(s)) if s.is_empty() => Some(d.into()), Some(Value::String(s)) => Some(s.clone()), Some(Value::Bool(false)) => Some(d.into()), _ => None }
    };
    let (model, effort, mode) = (str_or("model", "")?, str_or("effort", "")?, str_or("permissionMode", "default")?);
    if !(model.is_empty() || MODEL_RE.is_match(&model)) || !EFFORTS.contains(&effort.as_str()) || !MODES.contains(&mode.as_str()) { return None; }
    let cwd = o.get("cwd").and_then(|c| c.as_str()).unwrap_or("").to_string();
    if !cwd.is_empty() && !cwd_allowed(cfg, &cwd) { return None; }
    // Nachricht bearbeiten: ab einer früheren Stelle als eigener Zweig weiter – nur mit Sitzung und gültiger ID
    let resume_at = match o.get("resumeAt") {
        None | Some(Value::Null) => None,
        Some(v) => { let s = match v { Value::String(s) => s.clone(), other => other.to_string() }; if session_id.is_none() || !UUID_RE.is_match(&s) { return None; } Some(s) }
    };
    Some(Tab { id: id.into(), cwd, session_id, model, effort, permission_mode: mode, resume_at: resume_at.filter(|s| !s.is_empty()) })
}

fn start_session(app: &Arc<App>, st: &mut State, dev: &Device, tab: Tab) -> Result<(), String> {
    let key = format!("{}:{}", dev.id, tab.id);
    let cwd = if !tab.cwd.is_empty() && Path::new(&tab.cwd).exists() { tab.cwd.clone() } else { home() };
    let exe = claude_exe(&st.cfg).ok_or("Claude Code nicht gefunden – bitte installieren (https://claude.com/claude-code) und „claude auth login“ ausführen")?;
    let mut cmd = claude_command(&exe);
    cmd.args(core::claude_args(&tab)).current_dir(&cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let sid = app.next_id();
    let (dev_id, tab_id) = (dev.id.clone(), tab.id.clone());
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            emit(st, &dev_id, &tab_id, &json!({ "type": "app_error", "message": format!("Claude: {e}") }));
            emit(st, &dev_id, &tab_id, &json!({ "type": "app_exit", "code": -2, "stderr": "" }));
            return Ok(());
        }
    };
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let mut stdin = child.stdin.take().expect("stdin");
    tokio::spawn(async move {
        while let Some(line) = rx.recv().await { if stdin.write_all(line.as_bytes()).await.is_err() || stdin.write_all(b"\n").await.is_err() { break; } }
        // Sitzung beendet: stdin schließen
    });
    let exited = Arc::new(AtomicBool::new(false));
    let stderr_buf = Arc::new(Mutex::new(String::new()));
    if let Some(mut err) = child.stderr.take() {
        let buf = stderr_buf.clone();
        tokio::spawn(async move {
            let mut chunk = [0u8; 4096];
            while let Ok(n) = err.read(&mut chunk).await {
                if n == 0 { break; }
                let mut b = buf.lock().unwrap();
                b.push_str(&String::from_utf8_lossy(&chunk[..n]));
                if b.len() > 4000 { let cut = b.len() - 4000; let cut = (cut..b.len()).find(|i| b.is_char_boundary(*i)).unwrap_or(b.len()); b.drain(..cut); }
            }
        });
    }
    let stdout = child.stdout.take().expect("stdout");
    let pid = child.id();
    st.sessions.insert(key.clone(), Session { sid, dev_id: dev_id.clone(), tab_id: tab_id.clone(), tab: Tab { cwd, ..tab }, pending: IndexMap::new(), busy: false, last_cost: 0.0,
        outputs: HashSet::new(), stdin: tx, pid, exited: exited.clone() });
    let app2 = app.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await { on_claude_line(&app2, &key, sid, &dev_id, &tab_id, &line); }
        let status = child.wait().await;
        exited.store(true, Ordering::SeqCst);
        let code = status.ok().and_then(|s| s.code());
        let stderr = stderr_buf.lock().unwrap().clone();
        if code.unwrap_or(0) != 0 {
            let tail: Vec<&str> = stderr.trim().split('\n').collect();
            log(&format!("Claude beendet mit Code {}: {}", code.unwrap_or(0), tail[tail.len().saturating_sub(3)..].join(" | ")));
        }
        let mut st = app2.st.lock().unwrap();
        emit(&st, &dev_id, &tab_id, &json!({ "type": "app_exit", "code": code, "stderr": if code.unwrap_or(0) != 0 { stderr } else { String::new() } }));
        if st.sessions.get(&key).map(|s| s.sid) == Some(sid) { st.sessions.shift_remove(&key); forget_chat(&app2, &mut st, &key); }
    });
    Ok(())
}

fn on_claude_line(app: &Arc<App>, key: &str, sid: u64, dev_id: &str, tab_id: &str, line: &str) {
    if line.trim().is_empty() { return; }
    let Ok(m) = serde_json::from_str::<Value>(line) else { return };
    let mut st = app.st.lock().unwrap();
    let mut tabs = false;
    let mut cost: Option<f64> = None;
    let t = m.get("type").and_then(|t| t.as_str()).unwrap_or("");
    let preview = if t == "assistant" && m.get("parent_tool_use_id").map(|p| p.is_null()).unwrap_or(true) {
        let txt = m.pointer("/message/content").and_then(|c| c.as_array()).map(|c| c.iter().filter(|b| b.get("type").and_then(|t| t.as_str()) == Some("text"))
            .map(|b| b.get("text").and_then(|t| t.as_str()).unwrap_or("")).collect::<Vec<_>>().join(" ")).unwrap_or_default();
        Some(ws(&txt).trim().to_string())
    } else { None };
    if let Some(s) = st.sessions.get_mut(key).filter(|s| s.sid == sid) {
        for c in OUTPUT_RE.captures_iter(line) {
            if let Ok(p) = serde_json::from_str::<String>(&format!("\"{}\"", &c[1])) { s.outputs.insert(resolve(&p)); }
        }
        if t == "system" && m.get("subtype").and_then(|x| x.as_str()) == Some("init") {
            s.tab.session_id = m.get("session_id").and_then(|x| x.as_str()).map(String::from);
            tabs = true;
        }
        if t == "control_request" && m.pointer("/request/subtype").and_then(|x| x.as_str()) == Some("can_use_tool") {
            if let Some(rid) = m.get("request_id").and_then(|x| x.as_str()) {
                let r = &m["request"];
                s.pending.insert(rid.to_string(), PendingReq { tool_name: r.get("tool_name").and_then(|x| x.as_str()).unwrap_or("").into(), input: r.get("input").cloned().unwrap_or(Value::Null),
                    suggestions: r.get("permission_suggestions").cloned().unwrap_or(Value::Null), description: r.get("description").and_then(|x| x.as_str()).unwrap_or("").into() });
            }
        }
        if t == "result" { s.busy = false; tabs = true; }
        if t == "result" { if let Some(total) = m["total_cost_usd"].as_f64() {
            let delta = if total >= s.last_cost { total - s.last_cost } else { total };
            s.last_cost = total;
            cost = Some(delta);
        } }
    }
    if let Some(p) = preview.filter(|p| !p.is_empty()) {
        let i = st.chat_info.entry(key.to_string()).or_default();
        i.preview = js_slice(&p, 90).to_string();
        i.updated = now_ms();
    }
    // Limits (rate_limit_event) und Gegenwert (result) wie am PC – für die Anzeige auf Handy und PC
    let limits = (t == "rate_limit_event").then(|| m["rate_limit_info"].clone()).filter(|i| i.is_object());
    if limits.is_some() || cost.map(|c| c > 0.0).unwrap_or(false) {
        if !st.usage.is_object() { st.usage = json!({}); }
        let u = &mut st.usage["server"];
        if !u.is_object() { *u = json!({}); }
        if let Some(mut l) = limits { l["seenAt"] = json!(now_ms()); u["limits"] = l; }
        if let Some(c) = cost.filter(|c| *c > 0.0) {
            u["costUsd"] = json!(u["costUsd"].as_f64().unwrap_or(0.0) + c);
            let day = crate::util::today();
            if !u["days"].is_object() { u["days"] = json!({}); }
            u["days"][&day] = json!(u["days"][&day].as_f64().unwrap_or(0.0) + c);
        }
        save_usage(&st.usage);
        st.broadcast("usage", &st.usage);
    }
    emit(&st, dev_id, tab_id, &m);
    if tabs { schedule_tabs(app, &mut st); }
}

fn write_session(s: Option<&Session>, obj: &Value) { if let Some(s) = s { let _ = s.stdin.send(obj.to_string()); } }

fn stop_session(app: &Arc<App>, st: &mut State, key: &str) {
    let Some(s) = st.sessions.shift_remove(key) else { return };
    forget_chat(app, st, key);
    let (pid, exited) = (s.pid, s.exited.clone());
    drop(s); // stdin schließen
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(1500)).await;
        if let Some(p) = pid { if !exited.load(Ordering::SeqCst) { unsafe { libc::kill(p as i32, libc::SIGTERM); } } }
    });
}

// ---------- „!“-Befehle (nur Geräte mit eigenem Recht „!“) ----------
fn stop_bash(st: &State, key: &str) { if let Some(b) = st.bash_runs.get(key) { unsafe { libc::kill(-b.pid, libc::SIGTERM); } } }
fn esc_tag(s: &str) -> String { BASH_TAG_RE.replace_all(s, "<\\/$1>").into_owned() }
fn with_bash_context(st: &mut State, key: &str, content: &Value) -> Value {
    let Some(ctx) = st.bash_context.remove(key).filter(|c| !c.is_empty()) else { return content.clone() };
    let pre = ctx.join("\n");
    match content {
        Value::String(s) => json!(format!("{pre}\n\n{s}")),
        Value::Array(a) => { let mut v = vec![json!({ "type": "text", "text": pre })]; v.extend(a.iter().cloned()); Value::Array(v) }
        other => other.clone(),
    }
}
fn run_bash(app: &Arc<App>, st: &mut State, dev: &Device, tab: &Tab, command: &str) -> Value {
    let key = format!("{}:{}", dev.id, tab.id);
    if st.bash_runs.contains_key(&key) { return json!({ "error": "Es läuft schon ein Befehl in diesem Chat" }); }
    let cwd = if !tab.cwd.is_empty() && Path::new(&tab.cwd).exists() { tab.cwd.clone() } else { home() };
    let shell = if Path::new("/bin/bash").exists() { "/bin/bash" } else { "/bin/sh" };
    let id = random_hex(6);
    let (dev_id, tab_id, cmd_text, host) = (dev.id.clone(), tab.id.clone(), command.to_string(), host_name());
    emit(st, &dev_id, &tab_id, &json!({ "type": "swapline_bash", "id": id, "command": cmd_text, "state": "running", "from": host }));
    let run = app.next_id();
    let child = Command::new(shell).arg("-c").arg(command).current_dir(&cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).process_group(0).spawn();
    let out = Arc::new(Mutex::new((Vec::<u8>::new(), false)));
    let mut child = match child {
        Ok(c) => c,
        Err(e) => { finish_bash(st, &key, &dev_id, &tab_id, &id, &cmd_text, &host, e.to_string().into_bytes(), false, None); return json!(true); }
    };
    if let Some(pid) = child.id() { st.bash_runs.insert(key.clone(), BashRun { pid: pid as i32, run }); }
    let readers: Vec<_> = [child.stdout.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>)]
        .into_iter().flatten().map(|mut r| {
            let out = out.clone();
            tokio::spawn(async move {
                let mut chunk = [0u8; 8192];
                while let Ok(n) = r.read(&mut chunk).await {
                    if n == 0 { break; }
                    let mut o = out.lock().unwrap();
                    if o.0.len() < BASH_MAX { o.0.extend_from_slice(&chunk[..n]); } else { o.1 = true; }
                }
            })
        }).collect();
    let app2 = app.clone();
    tokio::spawn(async move {
        let pid = child.id().map(|p| p as i32);
        let status = match tokio::time::timeout(BASH_TIMEOUT, child.wait()).await {
            Ok(s) => s.ok(),
            Err(_) => { if let Some(p) = pid { unsafe { libc::kill(-p, libc::SIGTERM); } } child.wait().await.ok() }
        };
        for r in readers { let _ = r.await; }
        let (bytes, cut) = std::mem::take(&mut *out.lock().unwrap());
        let mut st = app2.st.lock().unwrap();
        if st.bash_runs.get(&key).map(|b| b.run) != Some(run) { return; }
        st.bash_runs.remove(&key);
        finish_bash(&mut st, &key, &dev_id, &tab_id, &id, &cmd_text, &host, bytes, cut, status.and_then(|s| s.code()));
    });
    json!(true)
}
#[allow(clippy::too_many_arguments)]
fn finish_bash(st: &mut State, key: &str, dev_id: &str, tab_id: &str, id: &str, command: &str, host: &str, bytes: Vec<u8>, cut: bool, code: Option<i32>) {
    let truncated = cut || bytes.len() > BASH_MAX;
    let text = String::from_utf8_lossy(&bytes[..bytes.len().min(BASH_MAX)]).replace("\r\n", "\n");
    let output = format!("{}{}", text.trim_end(), if truncated { "\n[… output truncated]" } else { "" });
    let list = st.bash_context.entry(key.to_string()).or_default();
    list.push(format!("<bash-input>{}</bash-input>\n<bash-stdout>{}</bash-stdout>{}", esc_tag(command), esc_tag(&output),
        match code { Some(c) if c != 0 => format!("\n<bash-stderr>exit code {c}</bash-stderr>"), _ => String::new() }));
    let n = list.len();
    if n > 10 { list.drain(..n - 10); }
    emit(st, dev_id, tab_id, &json!({ "type": "swapline_bash", "id": id, "command": command, "state": "done", "code": code.unwrap_or(-1), "output": output, "from": host }));
}

// ---------- Limits/Gegenwert und Modelle ----------
fn load_usage() -> Value { std::fs::read_to_string(config::file("usage.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).filter(|v: &Value| v.is_object()).unwrap_or(json!({})) }
fn save_usage(u: &Value) {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let tmp = config::file("usage.json.tmp");
    let _ = std::fs::remove_file(&tmp);
    if let Ok(mut f) = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&tmp) {
        if f.write_all(u.to_string().as_bytes()).is_ok() { let _ = std::fs::rename(&tmp, config::file("usage.json")); }
    }
}
// Modelle und /-Befehle: Claude Code beantwortet die Steuer-Anfrage `initialize` – ohne eine Nachricht (keine Tokens).
// Ergebnis wird gemerkt (bis zum nächsten Neustart oder refresh), leere Antworten nicht.
static MODELS: Mutex<Option<Value>> = Mutex::new(None);
async fn models(app: &Arc<App>, refresh: bool) -> Value {
    let empty = json!({ "models": [], "account": null, "commands": [] });
    if !refresh { if let Some(v) = MODELS.lock().unwrap().clone() { return v; } }
    let Some(exe) = claude_exe(&app.st.lock().unwrap().cfg) else { return empty };
    let mut c = claude_command(&exe);
    c.args(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-prompt-tool", "stdio"])
        .current_dir(home()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let Ok(mut child) = c.spawn() else { return empty };
    let mut stdin = child.stdin.take().unwrap();
    let _ = stdin.write_all(b"{\"type\":\"control_request\",\"request_id\":\"models\",\"request\":{\"subtype\":\"initialize\"}}\n").await;
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let found = tokio::time::timeout(Duration::from_secs(45), async {
        while let Ok(Some(line)) = lines.next_line().await {
            let Ok(m) = serde_json::from_str::<Value>(&line) else { continue };
            if m["type"] == "control_response" && m.pointer("/response/request_id") == Some(&json!("models")) { return Some(m["response"]["response"].clone()); }
        }
        None
    }).await.ok().flatten();
    let _ = child.kill().await;
    let Some(r) = found else { return empty };
    let commands: Vec<Value> = r["commands"].as_array().cloned().unwrap_or_default().into_iter().filter(|c| c["name"].is_string()).map(|c| json!({
        "name": c["name"], "description": js_slice(c["description"].as_str().unwrap_or(""), 300), "argumentHint": js_slice(c["argumentHint"].as_str().unwrap_or(""), 80) })).collect();
    let mut models = r["models"].as_array().cloned().unwrap_or_default();
    crate::new_models::add_new_models(&mut models);
    let out = json!({ "models": models, "account": r["account"], "commands": commands });
    if out["models"].as_array().map(|a| !a.is_empty()).unwrap_or(false) { *MODELS.lock().unwrap() = Some(out.clone()); }
    out
}

// ---------- Verlauf ----------
fn session_file(id: &Value) -> Option<PathBuf> {
    let id = id.as_str().filter(|i| UUID_RE.is_match(i))?;
    std::fs::read_dir(projects_root()).ok()?.flatten().map(|d| d.path().join(format!("{id}.jsonl"))).find(|f| f.exists())
}
fn search(query: &Value) -> Value {
    let q: String = js_slice(&query.as_str().unwrap_or("").to_lowercase(), 200).to_string();
    if q.chars().count() < 2 { return json!([]); }
    Value::Array(core::list_sessions(&projects_root(), "(untitled)", 400).into_iter()
        .filter(|h| std::fs::read_to_string(&h.file).map(|t| t.to_lowercase().contains(&q)).unwrap_or(false)).take(60)
        .map(|h| json!({ "sessionId": h.session_id, "title": h.title, "cwd": h.cwd, "mtime": h.mtime, "hits": 1, "snippet": "", "when": h.mtime })).collect())
}

// ---------- Erreichbarkeit (für Geräte und den Kopplungslink) ----------
pub fn addresses() -> Vec<String> {
    let mut out: Vec<(bool, String)> = Vec::new();
    unsafe {
        let mut ifa: *mut libc::ifaddrs = std::ptr::null_mut();
        if libc::getifaddrs(&mut ifa) == 0 {
            let mut p = ifa;
            while !p.is_null() {
                let a = &*p;
                if !a.ifa_addr.is_null() && (*a.ifa_addr).sa_family as i32 == libc::AF_INET && (a.ifa_flags & libc::IFF_LOOPBACK as u32) == 0 {
                    let sin = &*(a.ifa_addr as *const libc::sockaddr_in);
                    let ip = std::net::Ipv4Addr::from(u32::from_be(sin.sin_addr.s_addr));
                    let [x, y, ..] = ip.octets();
                    out.push((x == 100 && (64..=127).contains(&y), ip.to_string()));
                }
                p = a.ifa_next;
            }
            libc::freeifaddrs(ifa);
        }
    }
    out.sort_by_key(|a| a.0); // Tailscale (100.64.0.0/10) zuletzt
    out.into_iter().map(|a| a.1).take(6).collect()
}
fn uri_component(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}
// je Gerät mit dessen eigenem dialKey; der Kopplungslink enthält keinen Schlüssel
fn relay_reach(cfg: &Config, dev: &Device) -> Value {
    match &cfg.relay { Some(r) if !dev.dial_key_enc.is_empty() => json!({ "address": r.address, "port": r.port, "hostId": cfg.host_id, "dialKey": dev.dial_key_enc }), _ => Value::Null }
}
fn pair_link(st: &State, code: &str) -> String {
    let mut l = format!("swapline://pair?v=1&a={}&p={}&c={}&n={}", addresses().join(","), st.port, code.replace('-', ""), uri_component(&host_name()));
    if let Some(r) = &st.cfg.relay { l += &format!("&r={}&h={}", uri_component(&format!("{}:{}", r.address, r.port)), st.cfg.host_id); }
    l
}
fn store(st: &State, dev: &Device) -> Value {
    const COLORS: [&str; 6] = ["#0EA5E9", "#22C55E", "#F97316", "#7C5CFF", "#E5007E", "#EAB308"];
    let hn = host_name();
    json!({
        "profiles": [{ "id": "server", "name": hn, "color": "#0EA5E9", "isDefault": true }], "activeProfileId": "server",
        "projects": st.cfg.folders.iter().enumerate().map(|(i, f)| json!({ "id": format!("f{i}"), "name": Path::new(f).file_name().map(|n| n.to_string_lossy().into_owned()).filter(|n| !n.is_empty()).unwrap_or_else(|| f.clone()), "color": COLORS[i % 6], "cwd": f })).collect::<Vec<_>>(),
        "projectGroups": [], "favorites": [], "allowedFolders": st.cfg.folders, "settings": { "model": "", "effort": "", "permissionMode": "default" },
        "scope": { "limited": false, "accountsLimited": false, "newChats": true },
        "hostName": hn, "hostVersion": format!("server {VERSION}"), "allowBypass": dev.allow_bypass, "canEditProjects": false,
        "reach": { "addresses": addresses(), "port": st.port, "relay": relay_reach(&st.cfg, dev) }, "servers": [], "usage": st.usage,
    })
}

// ---------- Anfragen der Geräte ----------
fn not_allowed() -> Result<Value, String> { Err("Auf dem Server nicht verfügbar".into()) }
fn tab_id_ok(v: &Value) -> Option<&str> { v.as_str().filter(|t| TAB_RE.is_match(t)) }

pub async fn dispatch(app: &Arc<App>, dev: &Device, ch: &str, args: &[Value]) -> Result<Value, String> {
    let a0 = args.first().cloned().unwrap_or(Value::Null);
    let g = |k: &str| a0.get(k).cloned().unwrap_or(Value::Null);
    match ch {
        "store:get" => Ok(store(&app.st.lock().unwrap(), dev)),
        "profiles:status" => {
            let exe = claude_exe(&app.st.lock().unwrap().cfg);
            let Some(exe) = exe else { return Ok(json!({ "loggedIn": false, "error": "Claude Code nicht gefunden" })) };
            let mut c = claude_command(&exe);
            c.args(["auth", "status", "--json"]).stdin(Stdio::null()).kill_on_drop(true);
            let r = tokio::time::timeout(Duration::from_secs(25), c.output()).await;
            Ok(match r {
                Ok(Ok(o)) => serde_json::from_slice::<Value>(&o.stdout).unwrap_or_else(|_| json!({ "loggedIn": false, "error": format!("claude auth status: Code {}", o.status.code().unwrap_or(-1)) })),
                Ok(Err(e)) => json!({ "loggedIn": false, "error": format!("claude auth status: {e}") }),
                Err(_) => json!({ "loggedIn": false, "error": "claude auth status: keine Antwort" }),
            })
        }
        "profiles:models" => Ok(models(app, g("refresh") == json!(true)).await),
        "tabs:list" => Ok(open_tabs_for(&app.st.lock().unwrap(), &dev.id)),
        "session:attach" => {
            let mut st = app.st.lock().unwrap();
            let Some(key) = key_of_open(&st, &g("hostTab")) else { return Ok(json!(false)) };
            let Some(s) = st.sessions.get(&key) else { return Ok(json!(false)) };
            let Some(tid) = tab_id_ok(&g("tabId")).map(String::from) else { return Ok(json!(false)) };
            if s.dev_id == dev.id { return Ok(json!(false)); }
            let running = s.busy;
            st.attach_of.insert(format!("{}:{tid}", dev.id), key);
            Ok(json!({ "running": running }))
        }
        "history:list" => Ok(tokio::task::spawn_blocking(|| Value::Array(core::list_sessions(&projects_root(), "(untitled)", 200).into_iter()
            .map(|h| json!({ "sessionId": h.session_id, "mtime": h.mtime, "cwd": h.cwd, "title": h.title })).collect())).await.unwrap_or(json!([]))),
        "history:search" => { let q = g("query"); Ok(tokio::task::spawn_blocking(move || search(&q)).await.unwrap_or(json!([]))) }
        "history:loadSession" => {
            let turns = g("turns").as_i64().filter(|t| (1..=50).contains(t) && g("turns").as_f64().map(|f| f.fract() == 0.0).unwrap_or(false));
            let before = g("before").as_i64();
            let sid = g("sessionId");
            Ok(tokio::task::spawn_blocking(move || {
                let Some(f) = session_file(&sid) else { return if turns.is_some() { json!({ "msgs": [], "start": 0, "total": 0 }) } else { json!([]) } };
                let all = core::load_transcript(&f);
                match turns { Some(t) => core::page_transcript(&all, t as usize, before), None => Value::Array(all) }
            }).await.unwrap_or(Value::Null))
        }
        "session:send" => {
            let mut st = app.st.lock().unwrap();
            let content = g("content");
            let tabv = g("tab");
            // in einen offenen Chat eines anderen Geräts schreiben (beigetreten)
            if let Some(host_tab) = tabv.get("hostTab").filter(|h| h.is_string()) {
                let Some(key) = key_of_open(&st, host_tab) else { return Ok(json!(false)) };
                let owner = st.sessions.get(&key).map(|s| s.dev_id.clone());
                let Some(tid) = tab_id_ok(tabv.get("id").unwrap_or(&Value::Null)).map(String::from) else { return Ok(json!(false)) };
                if owner.as_deref() == Some(dev.id.as_str()) || owner.is_none() || !core::valid_content(&content) { return Ok(json!(false)); }
                let ak = format!("{}:{tid}", dev.id);
                st.attach_of.insert(ak.clone(), key.clone());
                let c = with_bash_context(&mut st, &key, &content);
                if let Some(s) = st.sessions.get_mut(&key) { s.busy = true; }
                write_session(st.sessions.get(&key), &json!({ "type": "user", "message": { "role": "user", "content": c } }));
                note_user(&mut st, &key, &content);
                echo_user(&st, &key, &content, dev, &ak);
                schedule_tabs(app, &mut st);
                return Ok(json!(true));
            }
            let Some(tab) = valid_tab(&st.cfg, &tabv) else { return Ok(json!(false)) };
            if !core::valid_content(&content) { return Ok(json!(false)); }
            if tab.permission_mode == "bypassPermissions" && !dev.allow_bypass { return Ok(json!(false)); }
            let key = format!("{}:{}", dev.id, tab.id);
            if !st.sessions.contains_key(&key) { start_session(app, &mut st, dev, tab)?; }
            if !st.sessions.contains_key(&key) { return Ok(json!(true)); } // Start fehlgeschlagen – Meldung ging als Ereignis
            let c = with_bash_context(&mut st, &key, &content);
            if let Some(s) = st.sessions.get_mut(&key) { s.busy = true; }
            write_session(st.sessions.get(&key), &json!({ "type": "user", "message": { "role": "user", "content": c } }));
            note_user(&mut st, &key, &content);
            echo_user(&st, &key, &content, dev, &key);
            schedule_tabs(app, &mut st);
            Ok(json!(true))
        }
        "session:respond" => {
            let mut st = app.st.lock().unwrap();
            let Some(key) = key_of(&st, dev, &g("tabId")) else { return Ok(json!(false)) };
            let rid = g("requestId");
            let Some(rid) = rid.as_str() else { return Ok(json!(false)) };
            let Some(s) = st.sessions.get_mut(&key) else { return Ok(json!(false)) };
            let Some(req) = s.pending.get(rid) else { return Ok(json!(false)) };
            let out = match core::check_response(req, &g("response")) { Ok(o) => o, Err(e) => { log(&format!("Antwort abgelehnt: {e}")); return Ok(json!(false)); } };
            s.pending.shift_remove(rid);
            let behavior = out["behavior"].clone();
            let _ = s.stdin.send(json!({ "type": "control_response", "response": { "subtype": "success", "request_id": rid, "response": out } }).to_string());
            let (d, t) = (s.dev_id.clone(), s.tab_id.clone());
            emit(&st, &d, &t, &json!({ "type": "swapline_answered", "requestId": rid, "behavior": behavior, "from": dev.name }));
            Ok(json!(true))
        }
        "session:pending" => {
            let st = app.st.lock().unwrap();
            let Some(s) = key_of(&st, dev, &g("tabId")).and_then(|k| st.sessions.get(&k)) else { return Ok(json!({ "running": false, "requests": [] })) };
            Ok(json!({ "running": s.busy, "requests": s.pending.iter().take(20).map(|(rid, p)| json!({ "type": "control_request", "request_id": rid,
                "request": { "subtype": "can_use_tool", "tool_name": p.tool_name, "input": p.input, "permission_suggestions": p.suggestions, "description": p.description } })).collect::<Vec<_>>() }))
        }
        "session:interrupt" => {
            let st = app.st.lock().unwrap();
            let Some(key) = key_of(&st, dev, &a0) else { return Ok(json!(false)) };
            stop_bash(&st, &key);
            write_session(st.sessions.get(&key), &json!({ "type": "control_request", "request_id": uuid4(), "request": { "subtype": "interrupt" } }));
            Ok(json!(true))
        }
        "session:restart" | "session:close" => {
            let mut st = app.st.lock().unwrap();
            // beigetretener Chat: nur austreten (Neustart/Beenden bleibt beim startenden Gerät)
            if let Some(t) = a0.as_str() {
                let ak = format!("{}:{t}", dev.id);
                if st.attach_of.contains_key(&ak) { if ch == "session:close" { st.attach_of.remove(&ak); } return Ok(json!(ch == "session:close")); }
            }
            if let Some(key) = key_of(&st, dev, &a0) { stop_session(app, &mut st, &key); }
            Ok(json!(true))
        }
        "session:confirmBypass" => Ok(json!(dev.allow_bypass)),
        "session:bash" => {
            if !dev.allow_bang { return Err("„!“-Befehle sind für dieses Gerät nicht freigegeben (swapline-server devices bang <Name> on)".into()); }
            let mut st = app.st.lock().unwrap();
            let Some(tab) = valid_tab(&st.cfg, &g("tab")) else { return Ok(json!(false)) };
            let cmd = g("command");
            let Some(command) = cmd.as_str().filter(|c| !c.trim().is_empty() && crate::util::js_len(c) <= 8000 && !c.contains('\0')) else { return Ok(json!(false)) };
            Ok(run_bash(app, &mut st, dev, &tab, command))
        }
        "session:bashStop" => { let st = app.st.lock().unwrap(); if let Some(k) = key_of(&st, dev, &a0) { stop_bash(&st, &k); } Ok(json!(true)) }
        "files:upload" => upload(app, dev, &g("name"), &g("data")),
        "task:readOutput" => {
            let f = a0.as_str().map(resolve);
            let ok = f.as_ref().map(|f| app.st.lock().unwrap().sessions.values().any(|s| s.dev_id == dev.id && s.outputs.contains(f))).unwrap_or(false);
            let Some(f) = f.filter(|_| ok) else { return Ok(json!({ "error": "Nicht freigegeben" })) };
            Ok(match read_tail(&f, 65536) { Ok((text, truncated)) => json!({ "text": text, "truncated": truncated }), Err(e) => json!({ "error": e.to_string() }) })
        }
        "files:image" | "files:media" => {
            let media = ch == "files:media";
            let (cwd, folders) = {
                let st = app.st.lock().unwrap();
                let c = g("cwd").as_str().filter(|c| !c.is_empty() && cwd_allowed(&st.cfg, c)).unwrap_or("").to_string();
                (c, st.cfg.folders.clone())
            };
            let p = g("path");
            // Bild bzw. Datei aus der Antwort (Bild, Video, Ton, Markdown, Text, PDF) – nur aus freigegebenen Ordnern
            Ok(tokio::task::spawn_blocking(move || { let ok = |r: &Path| file_shown(r, &folders); if media { core::read_media(&p, &cwd, &ok) } else { core::read_image(&p, &cwd, &ok) } }).await.unwrap_or(Value::Null))
        }
        "web:image" => {
            let url = match &a0 { Value::String(s) => s.clone(), _ => g("url").as_str().unwrap_or("").to_string() };
            Ok(crate::http::fetch_web_image(&url).await)
        }
        _ => not_allowed(),
    }
}
fn uuid4() -> String {
    let mut b = crate::util::random_bytes(16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h = hex::encode(b);
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32])
}
fn read_tail(f: &Path, bytes: u64) -> std::io::Result<(String, bool)> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(f)?;
    let size = file.metadata()?.len();
    let start = size.saturating_sub(bytes);
    file.seek(SeekFrom::Start(start))?;
    let mut buf = Vec::new();
    file.read_to_end(&mut buf)?;
    Ok((String::from_utf8_lossy(&buf).into_owned(), start > 0))
}
fn upload(app: &Arc<App>, dev: &Device, name: &Value, data: &Value) -> Result<Value, String> {
    let raw = match name { Value::String(s) => s.clone(), Value::Null => String::new(), other => other.to_string() };
    let clean: String = raw.chars().map(|c| if c.is_alphanumeric() || " ._()-".contains(c) { c } else { '_' }).collect();
    let clean = js_slice(clean.trim_start_matches('.'), 120).to_string();
    let name = if clean.is_empty() { "datei".to_string() } else { clean };
    let data = data.as_str().unwrap_or("");
    if !core::is_b64(data, true) || data.len() > UPLOAD_MAX.div_ceil(3) * 4 { return Ok(json!({ "error": "Datei zu groß oder ungültig (höchstens 25 MB)" })); }
    let buf = b64_decode(data).unwrap_or_default();
    // Grenzen: je Gerät 500 MB am Tag, alle Uploads zusammen 2 GB; älter als 7 Tage wird gelöscht
    let day = crate::util::today();
    let mut st = app.st.lock().unwrap();
    let today = st.upload_day.get(&dev.id).filter(|u| u.0 == day).map(|u| u.1).unwrap_or(0);
    if today + buf.len() as u64 > UPLOAD_DAY { return Ok(json!({ "error": "Tagesgrenze für Dateien erreicht (500 MB je Gerät)" })); }
    let dir = config::data_dir().join("uploads");
    {
        use std::os::unix::fs::DirBuilderExt;
        let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&dir);
    }
    let mut total = 0u64;
    for f in std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let q = f.path();
        if let Ok(m) = std::fs::metadata(&q) {
            let age = now_ms().saturating_sub(core::mtime_ms(&q).unwrap_or(0.0) as u64);
            if age > UPLOAD_KEEP { let _ = std::fs::remove_file(&q); } else { total += m.len(); }
        }
    }
    if total + buf.len() as u64 > UPLOAD_TOTAL { return Ok(json!({ "error": "Upload-Ordner ist voll (2 GB) – ältere Dateien werden nach 7 Tagen gelöscht" })); }
    st.upload_day.insert(dev.id.clone(), (day, today + buf.len() as u64));
    drop(st);
    let full = dir.join(format!("{}-{name}", random_hex(4)));
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut f = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&full).map_err(|e| e.to_string())?;
        f.write_all(&buf).map_err(|e| e.to_string())?;
    }
    Ok(json!({ "path": full.to_string_lossy(), "name": name, "size": buf.len() }))
}

// ---------- Steuerung über die Befehlszeile (nur dieser Benutzer: Unix-Socket 0600) ----------
async fn control(app: Arc<App>, sock: tokio::net::UnixStream) {
    let cid = app.next_id();
    let (rd, mut wr) = sock.into_split();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let writer = tokio::spawn(async move {
        while let Some(l) = rx.recv().await { if wr.write_all(format!("{l}\n").as_bytes()).await.is_err() { break; } }
    });
    let mut br = BufReader::new(rd);
    while let Ok(Some(line)) = read_line(&mut br, 1_000_000).await {
        let Ok(m) = serde_json::from_slice::<Value>(&line) else { continue };
        if let Some(reply) = handle_control(&app, cid, &tx, &m) { let _ = tx.send(reply.to_string()); }
    }
    {
        let mut st = app.st.lock().unwrap();
        if st.pairer.as_ref().map(|p| p.conn) == Some(cid) { st.pairer = None; st.pairing = None; } // offene Rückfragen gelten als abgelehnt
    }
    drop(tx);
    let _ = writer.await;
}

fn parse_setup_code(t: &str) -> Option<RelayCfg> {
    if !t.starts_with("srelay2.") || t.len() >= 1000 { return None; }
    let r: Value = serde_json::from_slice(&b64_decode(&t[8..])?).ok()?;
    let a = r.get("a")?.as_str()?;
    let addr_ok = !a.is_empty() && a.len() <= 253 && a.bytes().all(|b| b.is_ascii_alphanumeric() || b".:-".contains(&b));
    let p = r.get("p")?.as_u64().filter(|p| (1..=65535).contains(p) && r["p"].is_u64())?;
    let (i, k) = (r.get("i")?.as_str()?, r.get("k")?.as_str()?);
    (addr_ok && hex_n(i, 8) && hex_n(k, 64)).then(|| RelayCfg { address: a.into(), port: p as u16, key_id: i.into(), key: k.into() })
}

fn handle_control(app: &Arc<App>, cid: u64, tx: &mpsc::UnboundedSender<String>, m: &Value) -> Option<Value> {
    let op = m.get("op").and_then(|o| o.as_str()).unwrap_or("");
    let mut st = app.st.lock().unwrap();
    let dev = m.get("device").and_then(|d| d.as_str()).filter(|d| !d.is_empty()).and_then(|d| st.cfg.devices.iter().find(|x| x.id == d || x.name == d).cloned());
    let set_dev = |st: &mut State, id: &str, f: &dyn Fn(&mut Device)| { for d in st.cfg.devices.iter_mut() { if d.id == id { f(d); } } config::save(&st.cfg); };
    Some(match op {
        "status" => {
            let relay = st.cfg.relay.as_ref().map(|r| json!({ "address": r.address, "port": r.port, "state": st.relay_state.0, "detail": st.relay_state.1 }));
            json!({ "ok": true, "version": VERSION, "port": st.port, "addresses": addresses(), "folders": st.cfg.folders, "relay": relay, "relayLegacy": st.cfg.relay_legacy,
                "devices": st.cfg.devices.iter().map(|d| json!({ "id": d.id, "name": d.name, "allowBypass": d.allow_bypass, "allowBang": d.allow_bang, "lastSeen": d.extra.get("lastSeen").cloned().unwrap_or(Value::Null), "connected": st.conns.contains_key(&d.id) })).collect::<Vec<_>>(),
                "claude": claude_exe(&st.cfg) })
        }
        "pair" => {
            if st.pairer.is_some() { return Some(json!({ "error": "Es läuft schon eine Kopplung" })); }
            let (code, expires) = st.start_pairing();
            st.pairer = Some(Pairer { conn: cid, tx: tx.clone(), answers: HashMap::new() });
            json!({ "ok": true, "code": code, "expires": expires, "link": pair_link(&st, &code) })
        }
        "confirm" => {
            let id = m.get("id").and_then(|i| i.as_str()).unwrap_or("");
            if let Some(p) = st.pairer.as_mut().filter(|p| p.conn == cid) {
                if let Some(r) = p.answers.remove(id) {
                    let b = |k: &str| m.pointer(&format!("/rights/{k}")) == Some(&Value::Bool(true));
                    let _ = r.send((m.get("ok") == Some(&Value::Bool(true)), b("allowBypass"), b("allowBang")));
                }
            }
            return None;
        }
        "device-remove" => {
            let Some(dev) = dev else { return Some(json!({ "error": "Gerät nicht gefunden" })) };
            st.conns.remove(&dev.id);
            let pre = format!("{}:", dev.id);
            for k in st.bash_runs.keys().filter(|k| k.starts_with(&pre)).cloned().collect::<Vec<_>>() { stop_bash(&st, &k); }
            for k in st.sessions.keys().filter(|k| k.starts_with(&pre)).cloned().collect::<Vec<_>>() { stop_session(app, &mut st, &k); }
            st.attach_of.retain(|ak, _| !ak.starts_with(&pre));
            st.cfg.devices.retain(|d| d.id != dev.id);
            config::save(&st.cfg);
            schedule_tabs(app, &mut st);
            json!({ "ok": true })
        }
        "device-bypass" => {
            let Some(dev) = dev else { return Some(json!({ "error": "Gerät nicht gefunden" })) };
            let on = m.get("on") == Some(&Value::Bool(true));
            set_dev(&mut st, &dev.id, &|d| d.allow_bypass = on);
            json!({ "ok": true })
        }
        "device-bang" => {
            let Some(dev) = dev else { return Some(json!({ "error": "Gerät nicht gefunden" })) };
            let on = m.get("on") == Some(&Value::Bool(true));
            set_dev(&mut st, &dev.id, &|d| d.allow_bang = on);
            if !on { let pre = format!("{}:", dev.id); for k in st.bash_runs.keys().filter(|k| k.starts_with(&pre)).cloned().collect::<Vec<_>>() { stop_bash(&st, &k); } }
            json!({ "ok": true })
        }
        "folder-add" => {
            let f = m.get("path").and_then(|p| p.as_str()).map(|p| resolve(p).to_string_lossy().into_owned()).unwrap_or_default();
            if f.is_empty() || !Path::new(&f).is_dir() { return Some(json!({ "error": "Ordner nicht gefunden" })); }
            if !st.cfg.folders.contains(&f) { st.cfg.folders.push(f); config::save(&st.cfg); }
            st.broadcast("store-changed", &json!({}));
            json!({ "ok": true })
        }
        "folder-remove" => {
            let p = m.get("path").and_then(|p| p.as_str()).unwrap_or("").to_string();
            let r = resolve(&p).to_string_lossy().into_owned();
            st.cfg.folders.retain(|f| *f != p && *f != r);
            config::save(&st.cfg);
            st.broadcast("store-changed", &json!({}));
            json!({ "ok": true })
        }
        "relay" => {
            let code = m.get("code").filter(|c| !c.is_null());
            let next = match code {
                None => None,
                Some(c) => {
                    let t = match c { Value::String(s) => s.trim().to_string(), other => other.to_string() };
                    if t.starts_with("srelay1.") { return Some(json!({ "error": "Alter Einrichtungscode – in Swapline Relay (ab 0.3.0) unter „Haupt-PCs“ einen Code für diesen Server erzeugen" })); }
                    let Some(r) = parse_setup_code(&t) else { return Some(json!({ "error": "Einrichtungscode ungültig" })) };
                    Some(r)
                }
            };
            st.cfg.relay = next;
            st.cfg.relay_legacy = false;
            config::save(&st.cfg);
            st.broadcast("store-changed", &json!({}));
            drop(st);
            remote::apply_relay(app);
            json!({ "ok": true })
        }
        _ => json!({ "error": "unbekannt" }),
    })
}

// ---------- Start und Ende ----------
pub async fn start(port: Option<u16>) -> Result<Arc<App>, String> {
    let cfg = config::load();
    config::save(&cfg); // erzeugt hostId und je Gerät einen dialKey beim ersten Start
    let app = Arc::new(App {
        st: Mutex::new(State { cfg, port: 0, pairing: None, pairer: None, conns: HashMap::new(), fails: HashMap::new(), sessions: IndexMap::new(), attach_of: HashMap::new(),
            chat_info: HashMap::new(), bash_runs: HashMap::new(), bash_context: HashMap::new(), upload_day: HashMap::new(), relay_state: ("off".into(), String::new()), relay_task: None, tabs_gen: 0, usage: load_usage() }),
        tls: OnceLock::new(), tasks: Mutex::new(Vec::new()), ids: AtomicU64::new(0),
    });
    let _ = app.tls.set(remote::tls_context(Arc::downgrade(&app)));
    config::ensure_dir();
    let want = port.unwrap_or_else(|| app.st.lock().unwrap().cfg.port);
    let p = remote::listen(&app, want).await.map_err(|e| format!("Port {want}: {e}"))?;
    app.st.lock().unwrap().port = p;
    let ctl = config::control_path();
    let _ = std::fs::remove_file(&ctl);
    let listener = tokio::net::UnixListener::bind(&ctl).map_err(|e| format!("{}: {e}", ctl.display()))?;
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&ctl, std::fs::Permissions::from_mode(0o600));
    }
    let a = app.clone();
    let t = tokio::spawn(async move {
        loop { if let Ok((s, _)) = listener.accept().await { tokio::spawn(control(a.clone(), s)); } }
    });
    app.tasks.lock().unwrap().push(t.abort_handle());
    remote::apply_relay(&app);
    let exe = claude_exe(&app.st.lock().unwrap().cfg);
    log(&format!("Swapline Server {VERSION} läuft – Port {p}, Claude: {}", exe.as_deref().unwrap_or("nicht gefunden")));
    Ok(app)
}

pub fn stop(app: &Arc<App>) {
    let mut st = app.st.lock().unwrap();
    for (_, s) in st.sessions.drain(..) { if let Some(p) = s.pid { if !s.exited.load(Ordering::SeqCst) { unsafe { libc::kill(p as i32, libc::SIGTERM); } } } }
    for b in st.bash_runs.values() { unsafe { libc::kill(-b.pid, libc::SIGTERM); } }
    if let Some(t) = st.relay_task.take() { t.abort(); }
    st.conns.clear();
    drop(st);
    for t in app.tasks.lock().unwrap().drain(..) { t.abort(); }
    let _ = std::fs::remove_file(config::control_path());
}
