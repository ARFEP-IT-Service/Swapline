// Gleiche Prüfungen wie Swapline am PC (src/chat-core.js): Startparameter der CLI, Antworten auf Rückfragen,
// Nachrichteninhalt, Verlauf aus ~/.claude/projects (auch in Seiten), Bilder aus freigegebenen Ordnern.
use crate::util::{b64, js_len, js_slice};
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Default)]
pub struct Tab {
    pub id: String,
    pub profile_id: String,
    pub ssh: Option<String>, // Server-ID bei Chats auf einem SSH-Server
    pub cwd: String,
    pub session_id: Option<String>,
    pub model: String,
    pub effort: String,
    pub permission_mode: String,
    pub resume_at: Option<String>,
}

// Hilfsagenten (Einstellung „Kleine Aufgaben an günstigere Modelle“): Claude gibt leichte Aufgaben an Haiku und mittlere
// an Sonnet ab – im selben Claude Code mit demselben Konto. Beschreibungen auf Englisch: Claude entscheidet danach.
pub fn helper_agents() -> Value {
    json!({
        "swapline-light": {
            "description": "Use proactively for small, mechanical tasks that need no deep reasoning: running tests, linters or builds and reporting the result, searching files or code, reading and summarizing logs or command output, checking whether something exists or how it is configured, listing files. Returns a short factual summary.",
            "prompt": "You are a fast helper for small, mechanical tasks. Do exactly what was asked, nothing more. Do not change files unless the task explicitly says so. Report the result briefly and factually (what you ran or read, what came out, any errors with the relevant lines).",
            "tools": ["Read", "Grep", "Glob", "Bash", "PowerShell"],
            "model": "haiku"
        },
        "swapline-medium": {
            "description": "Use for moderately complex but well-defined tasks that do not need the main model: small focused code changes in one or two files, writing straightforward tests, routine refactors, reviewing a diff for obvious bugs. Not for architecture decisions, security-sensitive changes or unclear requirements.",
            "prompt": "You are a careful helper for well-defined, moderately complex tasks. Stay within the scope you were given, follow the existing code style, and report briefly what you changed (files and why) and anything you were unsure about.",
            "model": "sonnet"
        }
    })
}

// Hinweis für Claude: eigenständige Ergebnisse als Datei anlegen, die Swapline als Artefakt neben dem Chat zeigt
const ARTIFACT_HINT: &str = "Swapline, the chat window the user is working in, shows HTML, SVG, Markdown and Mermaid files you write next to the chat as artifacts. When the user asks for a self-contained result to look at or use (a page, mockup, diagram, chart, report or small interactive tool) and names no location, write it with the Write tool as one file named artifacts/<short-name>.html, .svg, .md or .mmd in the working directory, and change it there with Edit. HTML artifacts must be self-contained: inline CSS and JavaScript, no external files, no network access. Do not do this for project code, short answers or snippets.";

// Startparameter für einen Chat (stream-json, Rückfragen über stdio)
pub fn claude_args(tab: &Tab, helpers: bool, artifacts: bool) -> Vec<String> {
    let mut a: Vec<String> = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
        "--permission-prompt-tool", "stdio", "--include-partial-messages"].iter().map(|s| s.to_string()).collect();
    if let Some(sid) = &tab.session_id {
        a.extend(["--resume".into(), sid.clone()]);
        // Nachricht bearbeiten: ab einer früheren Stelle neu weiter – als eigener Zweig (neue Sitzung)
        if let Some(at) = &tab.resume_at { a.extend(["--resume-session-at".into(), at.clone(), "--fork-session".into()]); }
    }
    if !tab.model.is_empty() { a.extend(["--model".into(), tab.model.clone()]); }
    // „Alles erlauben“ = --dangerously-skip-permissions (keine Rückfragen, wie im Terminal)
    if tab.permission_mode == "bypassPermissions" { a.push("--dangerously-skip-permissions".into()); }
    else if !tab.permission_mode.is_empty() && tab.permission_mode != "default" { a.extend(["--permission-mode".into(), tab.permission_mode.clone()]); }
    if !tab.effort.is_empty() { a.extend(["--effort".into(), tab.effort.clone()]); }
    if helpers { a.extend(["--agents".into(), helper_agents().to_string()]); }
    if artifacts { a.extend(["--append-system-prompt".into(), ARTIFACT_HINT.into()]); }
    a
}

// Gleichheit wie JSON.stringify(a) === JSON.stringify(b) in Node – Zahlen nach Wert (1 und 1.0 sind gleich)
pub fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| same(p, q)),
        (Value::Object(x), Value::Object(y)) => {
            // undefined-Felder gibt es in JSON nicht; null bleibt null
            x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).map(|w| same(v, w)).unwrap_or(false))
        }
        _ => a == b,
    }
}

pub struct PendingReq { pub tool_name: String, pub input: Value, pub suggestions: Value, pub description: String }

// Antwort auf eine Rückfrage: Eingabe unverändert (Ausnahme: Antworten auf eine Frage), Regeln nur exakt wie
// vorgeschlagen, nie ein Moduswechsel → Ok(Antwort an die CLI) oder Err(Grund)
pub fn check_response(req: &PendingReq, response: &Value) -> Result<Value, &'static str> {
    let behavior = response.get("behavior").and_then(|b| b.as_str()).unwrap_or("");
    if behavior == "deny" {
        let msg = match response.get("message") { Some(Value::String(s)) if !s.is_empty() => s.clone(), Some(Value::Null) | None => "Declined.".into(), Some(Value::String(_)) => "Declined.".into(), Some(v) => js_string(v) };
        return Ok(json!({ "behavior": "deny", "message": js_slice(&msg, 500) }));
    }
    if behavior != "allow" { return Err("ungültige Antwort"); }
    let mut input = req.input.clone();
    let updated = response.get("updatedInput").cloned().unwrap_or(Value::Null);
    if req.tool_name == "AskUserQuestion" {
        let mut rest = updated.as_object().cloned().unwrap_or_default();
        let answers = rest.remove("answers");
        if !same(&Value::Object(rest), &req.input) { return Err("Eingabe verändert"); }
        let mut clean = Map::new();
        if let Some(Value::Object(a)) = answers {
            for (k, v) in a { if let Value::String(s) = v { clean.insert(js_slice(&k, 500).to_string(), json!(js_slice(&s, 2000))); } }
        }
        if let Value::Object(o) = &mut input { o.insert("answers".into(), Value::Object(clean)); }
    } else if !same(&updated, &req.input) { return Err("Eingabe verändert"); }
    let mut out = json!({ "behavior": "allow", "updatedInput": input });
    match response.get("updatedPermissions") {
        None | Some(Value::Null) => {}
        Some(perms) => {
            let set_mode = perms.as_array().map(|a| a.iter().any(|x| x.get("type").and_then(|t| t.as_str()) == Some("setMode"))).unwrap_or(false);
            if req.suggestions.is_null() || !same(perms, &req.suggestions) || set_mode || !perms.is_array() { return Err("Regeln nicht wie vorgeschlagen"); }
            out["updatedPermissions"] = req.suggestions.clone();
        }
    }
    Ok(out)
}
fn js_string(v: &Value) -> String { match v { Value::String(s) => s.clone(), other => other.to_string() } }

// ---------- Verlauf ----------
pub fn encode_cwd(c: &str) -> String { c.chars().map(|x| if x.is_ascii_alphanumeric() { x } else { '-' }).collect() }
pub fn read_head_pub(file: &Path, bytes: usize) -> String { read_head(file, bytes) }
fn read_head(file: &Path, bytes: usize) -> String {
    use std::io::Read;
    let mut buf = vec![0u8; bytes];
    let n = std::fs::File::open(file).and_then(|mut f| f.read(&mut buf)).unwrap_or(0);
    String::from_utf8_lossy(&buf[..n]).into_owned()
}
fn read_tail(file: &Path, bytes: u64) -> String {
    use std::io::{Read, Seek, SeekFrom};
    let Ok(mut f) = std::fs::File::open(file) else { return String::new() };
    let size = f.metadata().map(|m| m.len()).unwrap_or(0);
    let start = size.saturating_sub(bytes);
    let mut buf = Vec::new();
    if f.seek(SeekFrom::Start(start)).is_ok() { let _ = f.take(bytes).read_to_end(&mut buf); }
    String::from_utf8_lossy(&buf).into_owned()
}
pub fn mtime_ms(p: &Path) -> Option<f64> {
    let m = std::fs::metadata(p).ok()?.modified().ok()?;
    Some(m.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs_f64() * 1000.0)
}

pub struct SessionItem { pub session_id: String, pub file: PathBuf, pub mtime: f64, pub cwd: String, pub title: String }

pub fn list_sessions(root: &Path, untitled: &str, limit: usize) -> Vec<SessionItem> {
    let mut items: Vec<(PathBuf, f64, String)> = Vec::new();
    let Ok(dirs) = std::fs::read_dir(root) else { return vec![] };
    for d in dirs.flatten() {
        let Ok(files) = std::fs::read_dir(d.path()) else { continue };
        for f in files.flatten() {
            let name = f.file_name().to_string_lossy().into_owned();
            let Some(sid) = name.strip_suffix(".jsonl") else { continue };
            let full = f.path();
            if let Some(m) = mtime_ms(&full) { items.push((full, m, sid.to_string())); }
        }
    }
    items.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    items.truncate(limit);
    items.into_iter().filter_map(|(file, mtime, session_id)| {
        let text = read_head(&file, 65536) + "\n" + &read_tail(&file, 32768);
        let (title, cwd, first) = parse_session_head(&text);
        let title = if !title.is_empty() { title } else if !first.is_empty() { js_slice(&first, 80).to_string() } else { untitled.to_string() };
        (!cwd.is_empty() || title != untitled).then_some(SessionItem { session_id, file, mtime, cwd, title })
    }).collect()
}
pub fn parse_session_head(text: &str) -> (String, String, String) {
    let (mut title, mut cwd, mut first) = (String::new(), String::new(), String::new());
    for line in text.split('\n') {
        if !line.starts_with('{') { continue; }
        if line.contains("\"ai-title\"") || line.contains("\"custom-title\"") {
            if let Ok(o) = serde_json::from_str::<Value>(line) {
                let pick = |k: &str| o.get(k).and_then(|x| x.as_str()).filter(|s| !s.is_empty()).map(String::from);
                if let Some(t) = pick("customTitle").or_else(|| pick("aiTitle")) { title = t; }
            }
        } else if cwd.is_empty() && line.contains("\"cwd\"") {
            if let Ok(o) = serde_json::from_str::<Value>(line) { if let Some(c) = o.get("cwd").and_then(|x| x.as_str()).filter(|s| !s.is_empty()) { cwd = c.to_string(); } }
        }
        if first.is_empty() && line.contains("\"type\":\"user\"") {
            if let Ok(o) = serde_json::from_str::<Value>(line) {
                if let Some(c) = o.pointer("/message/content").and_then(|x| x.as_str()) { if !c.starts_with('<') { first = c.to_string(); } }
            }
        }
    }
    (title, cwd, first)
}

pub fn load_transcript(file: &Path) -> Vec<Value> {
    let Ok(bytes) = std::fs::read(file) else { return vec![] };
    transcript_from_text(&String::from_utf8_lossy(&bytes))
}
pub fn transcript_from_text(text: &str) -> Vec<Value> { text.split('\n').filter_map(transcript_line).collect() }
fn transcript_line(line: &str) -> Option<Value> {
    if !line.starts_with('{') { return None; }
    let mut o = serde_json::from_str::<Value>(line).ok()?;
    let t = o.get("type").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let flag = |k: &str| o.get(k).map(|v| !matches!(v, Value::Null | Value::Bool(false))).unwrap_or(false);
    let mut m = Map::new();
    if (t == "user" || t == "assistant") && o.get("message").map(|m| !m.is_null()).unwrap_or(false) && !flag("isSidechain") && !flag("isMeta") {
        m.insert("type".into(), json!(t));
        m.insert("message".into(), o["message"].take());
        if let Some(ts) = o.get("timestamp") { m.insert("timestamp".into(), ts.clone()); }
        if let Some(u) = o.get("uuid").filter(|u| u.is_string()) { m.insert("uuid".into(), u.clone()); }
    } else if t == "system" && o.get("subtype").and_then(|x| x.as_str()) == Some("away_summary") && o.get("content").map(|c| c.is_string()).unwrap_or(false) {
        m.insert("type".into(), json!("system"));
        m.insert("subtype".into(), json!("away_summary"));
        m.insert("content".into(), o["content"].take());
        if let Some(ts) = o.get("timestamp") { m.insert("timestamp".into(), ts.clone()); }
    } else { return None; }
    m.insert("fromHistory".into(), json!(true));
    Some(Value::Object(m))
}

// ---------- Ende eines Verlaufs lesen (Chats dieses PCs) ----------
// Sitzungsdateien werden über 100 MB groß. Deshalb vom Ende her nur so viel lesen, wie die Ansicht braucht: die letzten
// `turns` eigenen Nachrichten, bei langen Abschnitten weniger. „start“ ist die Stelle in der Datei (Byte), vor der die nächste
// Seite endet, „anchor“ die uuid der Nachricht davor (für „Bearbeiten“). Nachrichten bleiben ungekürzt, nur Denkblöcke fehlen.
const TAIL_MSGS: usize = 300; // ab hier endet die Seite bei der nächsten eigenen Nachricht
const TAIL_BYTES: u64 = 6 << 20;
const TAIL_CHUNK: u64 = 1 << 20;
pub fn tail_transcript(file: &Path, turns: Option<usize>, before: Option<u64>) -> Value {
    use std::io::{Read, Seek, SeekFrom};
    let empty = || json!({ "msgs": [], "start": 0 });
    let Ok(mut f) = std::fs::File::open(file) else { return empty() };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let end = before.unwrap_or(len).min(len);
    let (mut pos, mut rest, mut n) = (end, Vec::<u8>::new(), 0);
    let mut msgs: Vec<Value> = Vec::new();
    let mut start: Option<u64> = None; // gesetzt: Seite ist voll, nur noch die Nachricht davor suchen
    while pos > 0 {
        let size = pos.min(TAIL_CHUNK);
        pos -= size;
        let mut data = vec![0u8; size as usize];
        if f.seek(SeekFrom::Start(pos)).and_then(|_| f.read_exact(&mut data)).is_err() { return empty(); }
        data.append(&mut rest);
        // angefangene erste Zeile mit dem nächsten Stück lesen
        let first = if pos == 0 { 0 } else { match data.iter().position(|&b| b == b'\n') { Some(i) => i + 1, None => { rest = data; continue; } } };
        let mut stop = data.len();
        while stop > first {
            let from = data[first..stop - 1].iter().rposition(|&b| b == b'\n').map(|i| first + i + 1).unwrap_or(first);
            let msg = transcript_line(String::from_utf8_lossy(&data[from..stop]).trim_end());
            stop = from;
            let Some(mut m) = msg else { continue };
            if let Some(s) = start {
                if m["uuid"].is_string() { msgs.reverse(); return json!({ "msgs": msgs, "start": s, "anchor": m["uuid"] }); }
                continue;
            }
            let prompt = is_prompt(&m);
            if let Some(Value::Array(c)) = m.pointer_mut("/message/content") { c.retain(|b| !matches!(b.get("type").and_then(|t| t.as_str()), Some("thinking") | Some("redacted_thinking"))); }
            msgs.push(m);
            if prompt { n += 1; }
            let (at, read) = (pos + from as u64, end - pos - from as u64);
            if let Some(max) = turns { if (prompt && (n >= max || msgs.len() >= TAIL_MSGS || read >= TAIL_BYTES)) || msgs.len() >= TAIL_MSGS * 4 || read >= TAIL_BYTES * 8 { start = Some(at); } }
        }
        data.truncate(first);
        rest = data;
    }
    msgs.reverse();
    json!({ "msgs": msgs, "start": 0 }) // davor steht nichts mehr
}
// Dateien, die Claude vor der Stelle `before` geschrieben oder geändert hat (für die Artefakte), ohne fehlgeschlagene Aufrufe
pub fn tail_artifacts(file: &Path, before: u64) -> Value {
    use std::io::{BufRead, Read};
    let Ok(f) = std::fs::File::open(file) else { return json!([]) };
    let (mut r, mut line) = (std::io::BufReader::with_capacity(1 << 20, f.take(before)), Vec::new());
    let mut tools: Vec<Value> = Vec::new();
    let mut failed = std::collections::HashSet::new();
    let mut size = 0;
    loop {
        line.clear();
        if !matches!(r.read_until(b'\n', &mut line), Ok(n) if n > 0) { break; }
        let text = String::from_utf8_lossy(&line);
        let writes = ["\"name\":\"Write\"", "\"name\":\"Edit\"", "\"name\":\"MultiEdit\""].iter().any(|k| text.contains(k));
        if !writes && !text.contains("\"is_error\":true") { continue; }
        let Some(m) = transcript_line(text.trim_end()) else { continue };
        for b in m.pointer("/message/content").and_then(|c| c.as_array()).into_iter().flatten() {
            match b["type"].as_str() {
                Some("tool_result") if b["is_error"] == json!(true) => { if let Some(i) = b["tool_use_id"].as_str() { failed.insert(i.to_string()); } }
                Some("tool_use") if matches!(b["name"].as_str(), Some("Write" | "Edit" | "MultiEdit")) => {
                    let ext = b["input"]["file_path"].as_str().and_then(|p| p.rsplit_once('.')).map(|x| x.1.to_ascii_lowercase()).unwrap_or_default();
                    if !matches!(ext.as_str(), "html" | "htm" | "svg" | "md" | "markdown" | "mmd" | "mermaid") || size > 32 << 20 { continue; }
                    size += line.len();
                    tools.push(json!({ "id": b["id"], "name": b["name"], "input": b["input"] }));
                }
                _ => {}
            }
        }
    }
    tools.retain(|t| !t["id"].as_str().is_some_and(|i| failed.contains(i)));
    json!(tools)
}

// ---------- Verlauf in Seiten ----------
fn hidden(s: &str) -> bool {
    let t = s.trim_start();
    ["<command-", "<local-command", "<system-reminder", "<user-memory", "<task-notification"].iter().any(|p| t.starts_with(p))
}
pub fn is_prompt(m: &Value) -> bool {
    if m.get("type").and_then(|t| t.as_str()) != Some("user") { return false; }
    match m.pointer("/message/content") {
        Some(Value::String(c)) => !c.trim().is_empty() && !hidden(c) && !c.starts_with("[Request interrupted"),
        Some(Value::Array(a)) => a.iter().any(|b| b.get("type").and_then(|t| t.as_str()) == Some("text")
            && b.get("text").and_then(|t| t.as_str()).map(|t| !t.trim().is_empty() && !hidden(t)).unwrap_or(false)),
        _ => false,
    }
}
const PAGE_CUT: usize = 4000;
const PAGE_MAX_MSGS: usize = 600;
fn cut_text(s: &str) -> String {
    let n = js_len(s);
    if n > PAGE_CUT { format!("{}\n… [{} more characters]", js_slice(s, PAGE_CUT), n - PAGE_CUT) } else { s.to_string() }
}
// Für die Anzeige auf dem Gerät verkleinern: Bilder ohne Daten, lange Ergebnisse und Eingaben gekürzt, Denkblöcke weg
pub fn slim_message(m: &Value) -> Value {
    let Some(Value::Array(c)) = m.pointer("/message/content") else { return m.clone() };
    let content: Vec<Value> = c.iter().filter(|b| !b.is_null() && !matches!(b.get("type").and_then(|t| t.as_str()), Some("thinking") | Some("redacted_thinking"))).map(|b| {
        match b.get("type").and_then(|t| t.as_str()) {
            Some("image") => json!({ "type": "image", "source": { "type": "base64", "media_type": b.pointer("/source/media_type").and_then(|x| x.as_str()).filter(|s| !s.is_empty()).unwrap_or("image/png"), "data": "" }, "omitted": true }),
            Some("tool_result") => {
                let r = match b.get("content") {
                    Some(Value::Array(a)) => a.iter().filter(|x| x.get("type").and_then(|t| t.as_str()) == Some("text")).map(|x| x.get("text").map(js_text).unwrap_or_default()).collect::<Vec<_>>().join("\n"),
                    Some(Value::String(s)) => s.clone(),
                    _ => String::new(),
                };
                let mut o = b.clone();
                o["content"] = json!(cut_text(&r));
                o
            }
            Some("tool_use") if b.get("input").map(|i| i.is_object()).unwrap_or(false) => {
                let mut o = b.clone();
                if let Some(Value::Object(inp)) = o.get_mut("input") {
                    for v in inp.values_mut() { if let Value::String(s) = v { *s = cut_text(s); } }
                }
                o
            }
            _ => b.clone(),
        }
    }).collect();
    let mut out = m.clone();
    out["message"]["content"] = Value::Array(content);
    out
}
fn js_text(v: &Value) -> String { match v { Value::String(s) => s.clone(), Value::Null => "null".into(), other => other.to_string() } }

pub fn page_transcript(all: &[Value], turns: usize, before: Option<i64>) -> Value {
    let end = match before { Some(b) if b >= 0 && (b as usize) <= all.len() => b as usize, _ => all.len() };
    let (mut start, mut n) = (end, 0);
    while start > 0 {
        start -= 1;
        if is_prompt(&all[start]) { n += 1; if n >= turns { break; } }
    }
    if end - start > PAGE_MAX_MSGS { start = end - PAGE_MAX_MSGS; }
    json!({ "msgs": all[start..end].iter().map(slim_message).collect::<Vec<_>>(), "start": start, "total": all.len() })
}

// ---------- Nachrichteninhalt: Text oder Liste aus Text- und Bild-Blöcken (Bilder als base64, je max. 5 MB) ----------
pub const IMAGE_MEDIA: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];
pub fn is_b64(s: &str, allow_empty: bool) -> bool {
    let body = s.trim_end_matches('=');
    (allow_empty || !body.is_empty()) && body.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
}
pub fn valid_content(c: &Value) -> bool {
    match c {
        Value::String(s) => js_len(s) <= 2_000_000,
        Value::Array(a) => !a.is_empty() && a.len() <= 20 && a.iter().all(|b| {
            match b.get("type").and_then(|t| t.as_str()) {
                Some("text") => b.get("text").and_then(|t| t.as_str()).map(|t| js_len(t) <= 2_000_000).unwrap_or(false),
                Some("image") => b.pointer("/source/type").and_then(|t| t.as_str()) == Some("base64")
                    && b.pointer("/source/media_type").and_then(|t| t.as_str()).map(|m| IMAGE_MEDIA.contains(&m)).unwrap_or(false)
                    && b.pointer("/source/data").and_then(|t| t.as_str()).map(|d| d.len() <= 7_000_000 && is_b64(d, false)).unwrap_or(false),
                _ => false,
            }
        }),
        _ => false,
    }
}

// ---------- Bilder in Antworten von Claude anzeigen ----------
pub const IMAGE_MAX: u64 = 10 * 1024 * 1024;
fn image_ext(p: &str) -> Option<&'static str> {
    let ext = Path::new(p).extension()?.to_str()?.to_ascii_lowercase();
    // path.extname: „.png“ allein (versteckte Datei) hat keine Endung
    if Path::new(p).file_name()?.to_str()?.starts_with('.') && Path::new(p).file_name()?.to_str()?.matches('.').count() == 1 { return None; }
    match ext.as_str() { "png" => Some("image/png"), "jpg" | "jpeg" => Some("image/jpeg"), "gif" => Some("image/gif"), "webp" => Some("image/webp"), _ => None }
}
pub fn sniff_image(b: &[u8]) -> Option<&'static str> {
    if b.len() > 8 && b[0] == 0x89 && &b[1..4] == b"PNG" { return Some("image/png"); }
    if b.len() > 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff { return Some("image/jpeg"); }
    if b.len() > 6 && &b[0..4] == b"GIF8" { return Some("image/gif"); }
    if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" { return Some("image/webp"); }
    None
}
fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(h, 16).ok()?);
            i += 3;
        } else { out.push(b[i]); i += 1; }
    }
    String::from_utf8(out).ok()
}
fn err(e: &str) -> Value { json!({ "error": e }) }
// Pfad (absolut oder relativ zum Ordner des Chats) → { media, data } – nur Bilddateien (Endung und Inhalt) bis 10 MB,
// deren echter Pfad (ohne Verknüpfungen) in einem der erlaubten Ordner liegt. Sonst { error }.
pub fn read_image(file: &Value, cwd: &str, roots: &[String]) -> Value {
    let Some(file) = file.as_str() else { return err("ungültig") };
    if file.trim().is_empty() || js_len(file) > 1000 || file.contains('\0') { return err("ungültig"); }
    let mut f = file.trim().to_string();
    for p in ["file:///", "file://"] { if f.len() >= p.len() && f[..p.len()].eq_ignore_ascii_case(p) { f = f[p.len()..].to_string(); break; } }
    if let Some(d) = percent_decode(&f) { f = d; }
    if f.starts_with("\\\\") || f.starts_with("//") { return err("Netzwerkpfad"); }
    let Some(media) = image_ext(&f) else { return err("kein Bild") };
    let base = (!cwd.is_empty() && Path::new(cwd).is_absolute()).then_some(cwd);
    if !Path::new(&f).is_absolute() && base.is_none() { return err("kein Ordner"); }
    let joined = if Path::new(&f).is_absolute() { PathBuf::from(&f) } else { Path::new(base.unwrap_or("")).join(&f) };
    let Ok(real) = std::fs::canonicalize(&joined) else { return err("nicht gefunden") };
    let inside = |r: &String| !r.is_empty() && std::fs::canonicalize(r).map(|b| real.starts_with(b)).unwrap_or(false);
    if !roots.iter().any(inside) { return err("nicht freigegeben"); }
    let Ok(st) = std::fs::metadata(&real) else { return err("nicht gefunden") };
    if !st.is_file() || st.len() > IMAGE_MAX { return err("zu groß"); }
    let Ok(buf) = std::fs::read(&real) else { return err("nicht gefunden") };
    if sniff_image(&buf) != Some(media) { return err("kein Bild"); }
    json!({ "media": media, "data": b64(&buf) })
}

// Bild auf einem SSH-Server: Shell-Skript – prüft dort den echten Pfad (realpath) gegen die Server-Ordner und das
// Home-Verzeichnis und gibt „D:<base64>“ oder „E:<Grund>“ aus. Die Prüfung des Inhalts folgt hier.
pub fn shq(v: &str) -> String { format!("'{}'", v.replace('\'', r"'\''")) }
pub fn server_image_script(folders: &[String], cwd: &str, file: &str) -> String { server_file_script(folders, cwd, file, IMAGE_MAX) }
pub fn server_file_script(folders: &[String], cwd: &str, file: &str, max: u64) -> String {
    let target = match file.strip_prefix("~/") { Some(rest) => format!("\"$HOME\"/{}", shq(rest)), None => shq(file) };
    format!("cd {} 2>/dev/null || cd; f=$(realpath -e -- {target} 2>/dev/null) || {{ echo E:nicht gefunden; exit 0; }}; ok=; \
for r in {} \"$HOME\"; do r=$(realpath -e -- \"$r\" 2>/dev/null) || continue; case \"$f/\" in \"$r\"/*) ok=1;; esac; done; \
[ -n \"$ok\" ] || {{ echo E:nicht freigegeben; exit 0; }}; [ -f \"$f\" ] || {{ echo E:nicht gefunden; exit 0; }}; \
[ \"$(stat -c %s -- \"$f\")\" -le {max} ] || {{ echo E:zu groß; exit 0; }}; printf D:; base64 -w0 -- \"$f\"",
        if cwd.is_empty() { "\"$HOME\"".to_string() } else { shq(cwd) }, folders.iter().map(|f| shq(f)).collect::<Vec<_>>().join(" "))
}
pub fn server_image_result(out: &str, file: &str) -> Value {
    let ext = file.rsplit('/').next().and_then(|n| n.rsplit_once('.')).map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    let media = match ext.as_str() { "png" => Some("image/png"), "jpg" | "jpeg" => Some("image/jpeg"), "gif" => Some("image/gif"), "webp" => Some("image/webp"), _ => None };
    let o = out.trim();
    if let Some(e) = o.strip_prefix("E:") { return json!({ "error": e }); }
    let Some(data) = o.strip_prefix("D:") else { return json!({ "error": "keine Antwort" }) };
    match (media, crate::util::b64_decode(data)) {
        (Some(m), Some(buf)) if is_b64(data, true) && sniff_image(&buf) == Some(m) => json!({ "media": m, "data": data }),
        _ => json!({ "error": "kein Bild" }),
    }
}
pub fn is_image_path(p: &str) -> bool { image_ext(p).is_some() }
// Antwort des Skripts für eine Datei beliebiger unterstützter Art → wie read_media
pub fn server_media_result(out: &str, file: &str) -> Value {
    let Some((kind, media)) = media_kind(file) else { return err("Dateityp nicht unterstützt") };
    let o = out.trim();
    if let Some(e) = o.strip_prefix("E:") { return json!({ "error": e, "kind": kind }); }
    let Some(data) = o.strip_prefix("D:") else { return err("keine Antwort") };
    let Some(buf) = crate::util::b64_decode(data).filter(|_| is_b64(data, true)) else { return err("ungültig") };
    if !sniff_ok(kind, media, &buf) { return err("Inhalt passt nicht zur Endung"); }
    let name = file.rsplit('/').next().unwrap_or(file);
    match kind {
        "markdown" | "text" => json!({ "kind": kind, "media": media, "name": name, "size": buf.len(), "text": String::from_utf8_lossy(&buf) }),
        _ => json!({ "kind": kind, "media": media, "name": name, "size": buf.len(), "data": data }),
    }
}

// Öffentliche Adresse? Bilder aus dem Internet holt der PC nie aus dem eigenen Netz
pub fn public_ip(ip: &std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v) => {
            let [a, b, ..] = v.octets();
            !(a == 0 || a == 10 || a == 127 || (a == 100 && (64..=127).contains(&b)) || (a == 169 && b == 254) || (a == 172 && (16..=31).contains(&b))
                || (a == 192 && b == 168) || (a == 192 && b == 0) || (a == 198 && (b == 18 || b == 19)) || a >= 224)
        }
        std::net::IpAddr::V6(v) => {
            if let Some(m) = v.to_ipv4_mapped() { return public_ip(&std::net::IpAddr::V4(m)); }
            let s = v.segments();
            !(v.is_unspecified() || v.is_loopback() || (s[0] & 0xfe00) == 0xfc00 || (s[0] & 0xffc0) == 0xfe80 || (s[0] & 0xff00) == 0xff00)
        }
    }
}

// ---------- Dateien aus Antworten direkt im Chat zeigen (Bild, Video, Ton, Markdown, Text, PDF) ----------
pub const MEDIA_MAX: u64 = 25 * 1024 * 1024;
const TEXT_MAX: u64 = 2 * 1024 * 1024;
// (Art, Medientyp) nach Endung
pub fn media_kind(p: &str) -> Option<(&'static str, &'static str)> {
    let ext = Path::new(p).extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => ("image", "image/png"), "jpg" | "jpeg" => ("image", "image/jpeg"), "gif" => ("image", "image/gif"), "webp" => ("image", "image/webp"),
        "mp4" | "m4v" => ("video", "video/mp4"), "webm" => ("video", "video/webm"), "mov" => ("video", "video/quicktime"),
        "mp3" => ("audio", "audio/mpeg"), "wav" => ("audio", "audio/wav"), "ogg" | "oga" => ("audio", "audio/ogg"), "m4a" => ("audio", "audio/mp4"), "flac" => ("audio", "audio/flac"),
        "md" | "markdown" => ("markdown", "text/markdown"),
        "txt" | "log" | "csv" | "tsv" | "json" | "yml" | "yaml" | "xml" | "toml" | "ini" => ("text", "text/plain"),
        "pdf" => ("pdf", "application/pdf"),
        _ => return None,
    })
}
// Inhalt passt zur Endung? (Bilder, Videos, Ton, PDF am Dateianfang; Texte müssen UTF-8 sein)
fn sniff_ok(kind: &str, media: &str, b: &[u8]) -> bool {
    match kind {
        "image" => sniff_image(b) == Some(media),
        "video" | "audio" => match media {
            "video/mp4" | "video/quicktime" | "audio/mp4" => b.len() > 12 && &b[4..8] == b"ftyp",
            "video/webm" => b.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]),
            "audio/mpeg" => b.starts_with(b"ID3") || (b.len() > 1 && b[0] == 0xff && b[1] & 0xe0 == 0xe0),
            "audio/wav" => b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WAVE",
            "audio/ogg" => b.starts_with(b"OggS"),
            "audio/flac" => b.starts_with(b"fLaC"),
            _ => false,
        },
        "pdf" => b.starts_with(b"%PDF"),
        _ => std::str::from_utf8(b).is_ok(),
    }
}
// Pfad (absolut oder relativ zum Ordner des Chats) → { kind, media, name, size, data (base64) | text } – nur Dateien mit
// bekannter Endung und passendem Inhalt bis 25 MB (Texte 2 MB), deren echter Pfad in einem der erlaubten Ordner liegt.
// PDF mit Inhalt: das Handy öffnet sie in der PDF-App, am PC öffnet sie das Standardprogramm.
pub fn read_media(file: &Value, cwd: &str, roots: &[String]) -> Value {
    let Some(file) = file.as_str() else { return err("ungültig") };
    if file.trim().is_empty() || js_len(file) > 1000 || file.contains('\0') { return err("ungültig"); }
    let mut f = file.trim().to_string();
    for p in ["file:///", "file://"] { if f.len() >= p.len() && f[..p.len()].eq_ignore_ascii_case(p) { f = f[p.len()..].to_string(); break; } }
    if let Some(d) = percent_decode(&f) { f = d; }
    if f.starts_with("\\\\") || f.starts_with("//") { return err("Netzwerkpfad"); }
    let Some((kind, media)) = media_kind(&f) else { return err("Dateityp nicht unterstützt") };
    let base = (!cwd.is_empty() && Path::new(cwd).is_absolute()).then_some(cwd);
    if !Path::new(&f).is_absolute() && base.is_none() { return err("kein Ordner"); }
    let joined = if Path::new(&f).is_absolute() { PathBuf::from(&f) } else { Path::new(base.unwrap_or("")).join(&f) };
    let Ok(real) = std::fs::canonicalize(&joined) else { return err("nicht gefunden") };
    let inside = |r: &String| !r.is_empty() && std::fs::canonicalize(r).map(|b| real.starts_with(b)).unwrap_or(false);
    if !roots.iter().any(inside) { return err("nicht freigegeben"); }
    let Ok(st) = std::fs::metadata(&real) else { return err("nicht gefunden") };
    let max = if kind == "markdown" || kind == "text" { TEXT_MAX } else { MEDIA_MAX };
    if !st.is_file() { return err("nicht gefunden"); }
    let name = real.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if st.len() > max { return json!({ "error": "zu groß", "kind": kind, "name": name, "size": st.len() }); }
    let Ok(buf) = std::fs::read(&real) else { return err("nicht gefunden") };
    if !sniff_ok(kind, media, &buf) { return err("Inhalt passt nicht zur Endung"); }
    if kind == "markdown" || kind == "text" { return json!({ "kind": kind, "media": media, "name": name, "size": st.len(), "text": String::from_utf8_lossy(&buf) }); }
    json!({ "kind": kind, "media": media, "name": name, "size": st.len(), "data": b64(&buf) })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore] // Messung mit einer echten Datei: SWAPLINE_TAIL_FILE=… cargo test --release tail_speed -- --ignored --nocapture
    fn tail_speed() {
        let f = std::path::PathBuf::from(std::env::var("SWAPLINE_TAIL_FILE").unwrap());
        let time = |n: &str, g: &dyn Fn() -> (usize, usize)| { let t = std::time::Instant::now(); let (c, b) = g(); println!("{n}: {} ms, {c} Einträge, {} KB", t.elapsed().as_millis(), b / 1024); };
        let size = |v: &Value| v.to_string().len();
        let at = tail_transcript(&f, Some(10), None)["start"].as_u64().unwrap();
        time("alles", &|| { let v = json!(load_transcript(&f)); (v.as_array().unwrap().len(), size(&v)) });
        time("letzte Seite", &|| { let v = tail_transcript(&f, Some(10), None); (v["msgs"].as_array().unwrap().len(), size(&v)) });
        time("Seite davor", &|| { let v = tail_transcript(&f, Some(20), Some(at)); (v["msgs"].as_array().unwrap().len(), size(&v)) });
        time("Artefakte", &|| { let v = tail_artifacts(&f, at); (v.as_array().unwrap().len(), size(&v)) });
    }
    #[test]
    fn tail_pages_join_without_gaps() {
        let f = std::env::temp_dir().join(format!("swapline-tail-{}.jsonl", crate::util::random_hex(6)));
        let mut text = String::from("{\"type\":\"summary\"}\n");
        for i in 0..40 {
            let big = if i == 20 { "ä".repeat(1_500_000) } else { "ä".repeat(3000) }; // eine Zeile länger als ein Lesestück
            text += &format!("{}\n", json!({ "type": "user", "uuid": format!("u{i}"), "message": { "content": format!("Frage {i}") } }));
            text += &format!("{}\n", json!({ "type": "assistant", "uuid": format!("a{i}"), "message": { "content": [{ "type": "thinking", "thinking": "x" }, { "type": "text", "text": big }, { "type": "tool_use", "id": format!("t{i}"), "name": "Write", "input": { "file_path": "C:/x/a.html", "content": i.to_string() } }] } }));
            text += &format!("{}\n", json!({ "type": "user", "uuid": format!("r{i}"), "message": { "content": [{ "type": "tool_result", "tool_use_id": format!("t{i}"), "is_error": i == 3, "content": "ok" }] } }));
        }
        text += "{\"type\":\"user\",\"mess"; // gerade halb geschrieben
        std::fs::write(&f, &text).unwrap();
        let (mut all, mut before, mut pages) = (Vec::new(), None, 0);
        loop {
            let p = tail_transcript(&f, Some(7), before);
            let m = p["msgs"].as_array().unwrap().clone();
            let start = p["start"].as_u64().unwrap();
            assert!(is_prompt(&m[0]));
            let first: usize = m[0]["uuid"].as_str().unwrap()[1..].parse().unwrap();
            assert!(if start > 0 { p["anchor"] == json!(format!("r{}", first - 1)) } else { first == 0 });
            all.splice(0..0, m); pages += 1;
            if start == 0 { break; }
            before = Some(start);
        }
        let mut whole = load_transcript(&f);
        for m in &mut whole { if let Some(Value::Array(c)) = m.pointer_mut("/message/content") { c.retain(|b| b["type"] != "thinking"); } }
        assert!(pages == 6 && all == whole && all.len() == 120);
        assert!(tail_transcript(&f, None, None)["msgs"].as_array().unwrap().len() == 120);
        let cut = tail_transcript(&f, Some(7), None)["start"].as_u64().unwrap();
        assert!(tail_artifacts(&f, cut).as_array().unwrap().len() == 32); // 33 davor, einer fehlgeschlagen
        std::fs::remove_file(&f).unwrap();
        assert!(tail_transcript(&f, Some(7), None)["start"] == 0);
    }
    #[test] fn args_like_pc() {
        let t = Tab { id: "abcdef".into(), session_id: Some("s".into()), resume_at: Some("u".into()), permission_mode: "bypassPermissions".into(), effort: "high".into(), ..Default::default() };
        let a = claude_args(&t, false, false).join(" ");
        assert!(a.contains("--resume s --resume-session-at u --fork-session") && a.contains("--dangerously-skip-permissions") && a.ends_with("--effort high"));
        let t2 = Tab { permission_mode: "plan".into(), resume_at: Some("u".into()), ..Default::default() };
        let a2 = claude_args(&t2, true, false).join(" ");
        assert!(a2.contains("--agents") && a2.contains("swapline-light"));
        assert!(a2.contains("--permission-mode plan") && !a2.contains("resume"));
    }
    #[test] fn responses_checked() {
        let req = PendingReq { tool_name: "Bash".into(), input: json!({"command": "echo hi", "n": 1.0}), suggestions: json!([{"type": "addRules"}]), description: String::new() };
        assert!(check_response(&req, &json!({"behavior": "allow", "updatedInput": {"n": 1, "command": "echo hi"}})).is_ok());
        assert!(check_response(&req, &json!({"behavior": "allow", "updatedInput": {"command": "rm -rf /", "n": 1}})).is_err());
        assert!(check_response(&req, &json!({"behavior": "allow", "updatedInput": {"command": "echo hi", "n": 1}, "updatedPermissions": [{"type": "setMode"}]})).is_err());
        assert_eq!(check_response(&req, &json!({"behavior": "deny"})).unwrap()["message"], "Declined.");
        let q = PendingReq { tool_name: "AskUserQuestion".into(), input: json!({"questions": []}), suggestions: Value::Null, description: String::new() };
        let r = check_response(&q, &json!({"behavior": "allow", "updatedInput": {"questions": [], "answers": {"a": "b", "x": 1}}})).unwrap();
        assert_eq!(r["updatedInput"]["answers"], json!({"a": "b"}));
    }
    #[test] fn content_and_ips() {
        assert!(valid_content(&json!("hi")) && !valid_content(&json!([])) && !valid_content(&json!(5)));
        assert!(valid_content(&json!([{"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "iVBO=="}}])));
        assert!(!valid_content(&json!([{"type": "image", "source": {"type": "base64", "media_type": "image/svg", "data": "iVBO"}}])));
        for (ip, ok) in [("8.8.8.8", true), ("10.0.0.1", false), ("100.100.1.1", false), ("192.168.1.1", false), ("::1", false), ("::ffff:127.0.0.1", false), ("fd00::1", false), ("2606:4700::1111", true)] {
            assert_eq!(public_ip(&ip.parse().unwrap()), ok, "{ip}");
        }
    }
    #[test] fn paging() {
        let all: Vec<Value> = (1..=4).map(|i| json!({"type": "user", "message": {"role": "user", "content": format!("Frage {i}")}})).collect();
        let p = page_transcript(&all, 2, None);
        assert_eq!((p["start"].as_u64(), p["msgs"].as_array().unwrap().len(), p["total"].as_u64()), (Some(2), 2, Some(4)));
        let long = "x".repeat(4100);
        let s = slim_message(&json!({"message": {"content": [{"type": "thinking"}, {"type": "tool_result", "content": [{"type": "text", "text": long}]}]}}));
        assert_eq!(s["message"]["content"].as_array().unwrap().len(), 1);
        assert!(s["message"]["content"][0]["content"].as_str().unwrap().ends_with("[100 more characters]"));
    }
}
