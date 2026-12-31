// Chats sichern: Kopien der Verläufe aller Konten (nur <Konto>/projects/<Ordner>/<Sitzung>.jsonl – nie Anmeldedaten oder
// Einstellungen) in einen Ordner auf diesem PC. In der Sicherung wird nie etwas gelöscht: verschwindet ein Verlauf bei Claude
// Code (Standard: nach 30 Tagen ohne Nutzung), lässt er sich von dort zurückholen.
use crate::app::tr;
use crate::core;
use crate::folders::is_uuid;
use crate::util::{is_dir, is_unc, log, now_ms, resolve};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

const EVERY: Duration = Duration::from_secs(30 * 60);
const CHECK: u64 = 64 * 1024;
static LOCK: Mutex<()> = Mutex::new(()); // Sichern und Zurückholen nie gleichzeitig

fn default_dir() -> PathBuf { if cfg!(debug_assertions) { crate::store::data_dir().join("Sicherung") } else { PathBuf::from(crate::util::home()).join("Swapline-Sicherung") } }
fn dir() -> PathBuf { crate::store::get().pointer("/backup/dir").and_then(|d| d.as_str()).filter(|d| !d.is_empty() && !is_unc(d)).map(PathBuf::from).unwrap_or_else(default_dir) }
fn on() -> bool { crate::store::get().pointer("/backup/on") == Some(&json!(true)) }
fn note(f: impl FnOnce(&mut Value)) { crate::store::set(|s| { if !s["backup"].is_object() { s["backup"] = json!({}); } f(&mut s["backup"]); }); }

// Konten: (Kennung, Name, projects-Ordner); die Kennung wird Ordnername und darf deshalb nur einfache Zeichen haben
fn accounts() -> Vec<(String, String, PathBuf)> {
    crate::store::get()["profiles"].as_array().cloned().unwrap_or_default().iter().filter_map(|p| {
        let (id, cfg) = (p["id"].as_str()?, p["configDir"].as_str().filter(|c| !c.is_empty())?);
        (!id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')).then(|| (id.to_string(), p["name"].as_str().unwrap_or(id).to_string(), Path::new(cfg).join("projects")))
    }).collect()
}
// Alle Verläufe unter projects/: (Ordnername, Sitzung, Datei)
fn transcripts(root: &Path) -> Vec<(String, String, PathBuf)> {
    let mut out = vec![];
    for d in std::fs::read_dir(root).into_iter().flatten().flatten().filter(|d| d.file_type().is_ok_and(|t| t.is_dir())) {
        for f in std::fs::read_dir(d.path()).into_iter().flatten().flatten().filter(|f| f.file_type().is_ok_and(|t| t.is_file())) {
            let name = f.file_name().to_string_lossy().into_owned();
            if let Some(sid) = name.strip_suffix(".jsonl").filter(|s| is_uuid(&json!(s))) { out.push((d.file_name().to_string_lossy().into_owned(), sid.to_string(), f.path())); }
        }
    }
    out
}

fn part(f: &Path, from: u64, len: u64) -> std::io::Result<Vec<u8>> {
    let mut h = std::fs::File::open(f)?;
    h.seek(SeekFrom::Start(from))?;
    let mut b = Vec::new();
    h.take(len).read_to_end(&mut b)?;
    Ok(b)
}
// Verläufe wachsen nur am Ende: stimmen Anfang und Ende der Kopie mit dem Original überein, reicht es, den Rest anzuhängen
fn continues(src: &Path, dst: &Path, dst_len: u64) -> std::io::Result<bool> {
    let at = dst_len.saturating_sub(CHECK);
    Ok(part(src, 0, CHECK.min(dst_len))? == part(dst, 0, CHECK)? && part(src, at, dst_len - at)? == part(dst, at, CHECK)?)
}
fn copy_whole(src: &Path, dst: &Path) -> std::io::Result<()> {
    let tmp = dst.with_extension("jsonl.tmp");
    std::fs::copy(src, &tmp).and_then(|_| std::fs::rename(&tmp, dst)).inspect_err(|_| { let _ = std::fs::remove_file(&tmp); })
}
// Eine Datei sichern; Ergebnis: geschriebene Bytes (0 = war schon aktuell)
fn save_file(src: &Path, dst: &Path) -> std::io::Result<u64> {
    let len = std::fs::metadata(src)?.len();
    if let Ok(d) = std::fs::metadata(dst) {
        if d.len() <= len && continues(src, dst, d.len())? {
            if d.len() == len { return Ok(0); }
            let mut from = std::fs::File::open(src)?;
            from.seek(SeekFrom::Start(d.len()))?;
            let mut to = std::fs::OpenOptions::new().append(true).open(dst)?;
            let n = std::io::copy(&mut from.take(len - d.len()), &mut to)?;
            to.flush()?;
            return Ok(n);
        }
        // anderer Inhalt (z. B. gekürzt oder neu begonnen): den alten Stand daneben behalten
        std::fs::rename(dst, dst.with_extension(format!("{}.alt.jsonl", now_ms())))?;
    } else if let Some(p) = dst.parent() { std::fs::create_dir_all(p)?; }
    copy_whole(src, dst)?;
    Ok(len)
}

fn save_all(accounts: &[(String, String, PathBuf)], to: &Path) -> (u64, u64, Vec<String>) {
    let (mut copied, mut bytes, mut errors) = (0, 0, vec![]);
    for (id, _, root) in accounts {
        for (folder, sid, src) in transcripts(root) {
            match save_file(&src, &to.join(id).join(folder).join(format!("{sid}.jsonl"))) {
                Ok(0) => {}
                Ok(n) => { copied += 1; bytes += n; }
                Err(e) => errors.push(format!("{sid}: {e}")),
            }
        }
    }
    (copied, bytes, errors)
}
pub fn run() -> Value {
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let to = dir();
    let (copied, bytes, errors) = match std::fs::create_dir_all(&to) { Ok(_) => save_all(&accounts(), &to), Err(e) => (0, 0, vec![e.to_string()]) };
    if !errors.is_empty() { log(&format!("Chats sichern: {} Fehler, z. B. {}", errors.len(), errors[0])); }
    note(|b| { b["errors"] = json!(errors.len()); if errors.is_empty() { b["at"] = json!(now_ms()); } });
    let mut i = info();
    i["copied"] = json!(copied);
    i["bytes"] = json!(bytes);
    i
}

pub fn info() -> Value {
    let (b, d) = (crate::store::get()["backup"].clone(), dir());
    let (mut count, mut size) = (0u64, 0u64);
    for a in std::fs::read_dir(&d).into_iter().flatten().flatten() { for (_, _, f) in transcripts(&a.path()) { count += 1; size += f.metadata().map(|m| m.len()).unwrap_or(0); } }
    json!({ "on": on(), "dir": d.to_string_lossy(), "at": b["at"], "errors": b["errors"], "count": count, "size": size })
}
pub fn set_on(v: &Value) -> Value {
    let Some(v) = v.as_bool() else { return info() };
    note(|b| b["on"] = json!(v));
    if v { run() } else { info() }
}
// Ordner nur über den Windows-Dialog; nicht im Ordner eines Kontos (dort räumt Claude Code auf) und kein Netzwerkpfad
pub fn pick() -> Value {
    let Some(d) = crate::app::pick_folder(&tr("Ordner für die Sicherung wählen", "Choose the backup folder")) else { return info() };
    let inside = accounts().iter().filter_map(|a| a.2.parent().map(|p| resolve(&p.to_string_lossy()))).any(|c| resolve(&d).to_string_lossy().to_lowercase().starts_with(&c.to_string_lossy().to_lowercase()));
    if inside || !is_dir(&d) {
        let mut i = info();
        i["error"] = json!(tr("Dieser Ordner geht nicht. Bitte einen Ordner auf einem Laufwerk wählen, außerhalb des Claude-Ordners.", "This folder does not work. Please choose a folder on a drive, outside the Claude folder."));
        return i;
    }
    let d = Path::new(&d).join("Swapline-Sicherung");
    note(|b| { b["dir"] = json!(d.to_string_lossy()); b["at"] = Value::Null; });
    if on() { run() } else { info() }
}

// Gesicherte Chats, die in keinem Konto mehr liegen
pub fn lost() -> Value {
    let (acc, d) = (accounts(), dir());
    let there: HashSet<String> = acc.iter().flat_map(|a| transcripts(&a.2)).map(|t| t.1).collect();
    let mut out: Vec<Value> = acc.iter().flat_map(|(id, name, _)| core::list_sessions(&d.join(id), &tr("(ohne Titel)", "(untitled)"), 5000).into_iter()
        .filter(|h| is_uuid(&json!(h.session_id)) && !there.contains(&h.session_id))
        .map(|h| json!({ "profileId": id, "profile": name, "sessionId": h.session_id, "mtime": h.mtime, "cwd": h.cwd, "title": h.title })).collect::<Vec<_>>()).collect();
    out.sort_by(|a, b| b["mtime"].as_f64().partial_cmp(&a["mtime"].as_f64()).unwrap_or(std::cmp::Ordering::Equal));
    json!(out)
}
fn restore_file(from: &Path, projects: &Path, sid: &str) -> std::io::Result<bool> {
    let Some((folder, _, src)) = transcripts(from).into_iter().find(|t| t.1 == sid) else { return Ok(false) };
    if transcripts(projects).iter().any(|t| t.1 == sid) { return Ok(false); } // nie einen vorhandenen Verlauf ersetzen
    let to = projects.join(folder);
    std::fs::create_dir_all(&to)?;
    let dst = to.join(format!("{sid}.jsonl"));
    copy_whole(&src, &dst)?;
    // Claude Code räumt nach dem Änderungsdatum auf: sonst wäre der Verlauf gleich wieder weg
    std::fs::OpenOptions::new().write(true).open(&dst)?.set_modified(std::time::SystemTime::now())?;
    Ok(true)
}
pub fn restore(a: &Value) -> Value {
    let Some(sid) = a["sessionId"].as_str().filter(|_| is_uuid(&a["sessionId"])) else { return json!({ "ok": false }) };
    let Some((id, _, projects)) = accounts().into_iter().find(|p| a["profileId"] == json!(p.0)) else { return json!({ "ok": false }) };
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    match restore_file(&dir().join(&id), &projects, sid) {
        Ok(ok) => {
            if ok { if let Some(c) = crate::store::profile(&json!(id)).and_then(|p| crate::sessions::session_cwd(&p, sid)) { crate::folders::remember_folder(&c); } }
            json!({ "ok": ok })
        }
        Err(e) => { log(&format!("Chat aus der Sicherung holen: {e}")); json!({ "ok": false }) }
    }
}

pub fn init() {
    tokio::spawn(async {
        tokio::time::sleep(Duration::from_secs(20)).await;
        loop {
            if on() { let _ = tokio::task::spawn_blocking(run).await; }
            tokio::time::sleep(EVERY).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn save_and_restore() {
        let base = std::env::temp_dir().join(format!("swapline-backup-{}", crate::util::random_hex(6)));
        let (cfg, to, sid) = (base.join("cfg"), base.join("out"), "77777777-7777-4777-8777-777777777777");
        let projects = cfg.join("projects");
        let src = projects.join("C--x").join(format!("{sid}.jsonl"));
        std::fs::create_dir_all(src.parent().unwrap()).unwrap();
        std::fs::write(cfg.join(".credentials.json"), "geheim").unwrap();
        std::fs::write(projects.join("C--x").join("notiz.txt"), "x").unwrap();
        std::fs::write(&src, "a\n".repeat(100_000)).unwrap();
        let acc = vec![("k1".to_string(), "K".to_string(), projects.clone())];
        let dst = to.join("k1").join("C--x").join(format!("{sid}.jsonl"));
        let files = |d: &Path| std::fs::read_dir(d).unwrap().count();
        assert_eq!(save_all(&acc, &to), (1, 200_000, vec![]));
        assert_eq!(save_all(&acc, &to), (0, 0, vec![])); // unverändert: nichts zu tun
        assert!(files(&to.join("k1")) == 1 && files(dst.parent().unwrap()) == 1, "nur Verläufe, keine Anmeldedaten");
        std::fs::OpenOptions::new().append(true).open(&src).unwrap().write_all(b"neu\n").unwrap();
        assert_eq!(save_all(&acc, &to), (1, 4, vec![])); // nur der neue Teil
        assert_eq!(std::fs::read(&src).unwrap(), std::fs::read(&dst).unwrap());
        assert!(!restore_file(&to.join("k1"), &projects, sid).unwrap(), "vorhandener Verlauf bleibt");
        std::fs::write(&src, "ganz anders\n").unwrap();
        assert_eq!(save_all(&acc, &to).0, 1);
        assert_eq!(files(dst.parent().unwrap()), 2, "alter Stand bleibt daneben");
        std::fs::remove_file(&src).unwrap();
        save_all(&acc, &to);
        assert!(dst.is_file(), "gelöschter Verlauf bleibt in der Sicherung");
        assert!(restore_file(&to.join("k1"), &projects, sid).unwrap());
        assert_eq!(std::fs::read_to_string(&src).unwrap(), "ganz anders\n");
        assert!(src.metadata().unwrap().modified().unwrap().elapsed().unwrap().as_secs() < 60);
        assert!(!restore_file(&to.join("k1"), &projects, "88888888-8888-4888-8888-888888888888").unwrap());
        std::fs::remove_dir_all(&base).unwrap();
    }
}
