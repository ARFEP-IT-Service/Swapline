// „swapline-server update“: neueste Version unter den GitHub-Releases „server-v…“ finden, Paket und SHA256SUMS.txt
// herunterladen (nur von GitHub, ohne Anmeldung), Prüfsumme vergleichen, in einem privaten Temp-Ordner entpacken und
// install.sh daraus ausführen. Geräte und Einstellungen (~/.config/swapline-server) bleiben dabei unberührt.
use crate::http;
use serde_json::Value;
use std::time::Duration;

const REPO: &str = "ARFEP-IT-Service/Swapline";
const MAX_PACKAGE: usize = 80 * 1024 * 1024;

// Downloads beginnen bei github.com und werden auf GitHubs Datei-Server umgeleitet – nur dorthin folgen
pub fn allowed_host(h: &str) -> bool {
    h == "github.com" || h == "api.github.com"
        || h.strip_suffix(".githubusercontent.com").map(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')).unwrap_or(false)
}
fn parse_ver(v: &str) -> Option<[u64; 3]> {
    let p: Vec<u64> = v.split('.').map(|x| x.parse().ok()).collect::<Option<_>>()?;
    (p.len() == 3).then(|| [p[0], p[1], p[2]])
}

#[derive(Debug, PartialEq)]
pub struct Update { pub version: String, pub pkg: Option<(String, String)>, pub sums: String }

// Aus der Release-Liste: neueste Server-Version über `current` mit Paket und Prüfsummen – sonst None
pub fn pick_update(releases: &Value, current: &str) -> Option<Update> {
    let cur = parse_ver(current)?;
    let best = releases.as_array()?.iter().filter(|r| r.get("draft") != Some(&Value::Bool(true)) && r.get("prerelease") != Some(&Value::Bool(true)))
        .filter_map(|r| { let tag = r.get("tag_name")?.as_str()?; let v = tag.strip_prefix("server-v")?; Some((parse_ver(v)?, v.to_string(), tag.to_string(), r)) })
        .max_by_key(|x| x.0)?;
    if best.0 <= cur { return None; }
    let asset = |name: &str| best.3.get("assets").and_then(|a| a.as_array()).and_then(|a| a.iter().find(|x| x.get("name").and_then(|n| n.as_str()) == Some(name)))
        .and_then(|x| x.get("browser_download_url").and_then(|u| u.as_str()).map(String::from));
    let prefix = format!("https://github.com/{REPO}/releases/download/{}/", best.2);
    let name = format!("swapline-server-{}.tar.gz", best.1);
    match (asset(&name), asset("SHA256SUMS.txt")) {
        (Some(p), Some(s)) if p.starts_with(&prefix) && s.starts_with(&prefix) => Some(Update { version: best.1, pkg: Some((name, p)), sums: s }),
        _ => Some(Update { version: best.1, pkg: None, sums: String::new() }),
    }
}

// Zeile „<sha256>  <Dateiname>“ aus SHA256SUMS.txt
pub fn hash_for(sums: &str, name: &str) -> Option<String> {
    sums.trim_start_matches('\u{feff}').lines().find_map(|l| {
        let l = l.trim_end();
        let (h, rest) = l.split_once(char::is_whitespace)?;
        let file = rest.trim_start().trim_start_matches('*');
        (h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit()) && file == name).then(|| h.to_ascii_lowercase())
    })
}

// GET mit Umleitungen (nur GitHub)
async fn get(url: &str, accept: &str, max: usize, timeout: Duration) -> Result<Vec<u8>, String> {
    let mut url = url.to_string();
    for _ in 0..6 {
        let u = url::Url::parse(&url).map_err(|_| "Ungültige Adresse".to_string())?;
        if u.scheme() != "https" || !allowed_host(u.host_str().unwrap_or("")) { return Err("Download nur von GitHub".into()); }
        let r = http::get(&url, accept, max, timeout, &|_| true).await?;
        if [301, 302, 303, 307, 308].contains(&r.status) {
            url = u.join(r.location.as_deref().ok_or("Umleitung ohne Ziel")?).map_err(|_| "Ungültige Adresse".to_string())?.to_string();
            continue;
        }
        if r.status != 200 { return Err(format!("GitHub: HTTP {}", r.status)); }
        return Ok(r.body);
    }
    Err("Zu viele Umleitungen".into())
}

pub async fn check(current: &str) -> Result<Option<Update>, String> {
    let body = get(&format!("https://api.github.com/repos/{REPO}/releases?per_page=100"), "application/vnd.github+json", 8_000_000, Duration::from_secs(30)).await?;
    let v: Value = serde_json::from_slice(&body).map_err(|_| "GitHub: ungültige Antwort".to_string())?;
    Ok(pick_update(&v, current))
}

// Herunterladen, prüfen, entpacken, install.sh ausführen; liefert den Exitcode von install.sh
pub async fn install(info: &Update, log: impl Fn(&str)) -> Result<i32, String> {
    let (name, url) = info.pkg.as_ref().ok_or("Kein Paket im Release")?;
    let sums = String::from_utf8_lossy(&get(&info.sums, "application/octet-stream", 1_000_000, Duration::from_secs(60)).await?).into_owned();
    let want = hash_for(&sums, name).ok_or(format!("Keine Prüfsumme für {name}"))?;
    log(&format!("Lade {name} …"));
    let data = get(url, "application/octet-stream", MAX_PACKAGE, Duration::from_secs(900)).await?;
    if hex::encode(crate::util::sha256(&[&data])) != want { return Err("Prüfsumme stimmt nicht – Update abgebrochen".into()); }
    log("Prüfsumme OK");
    // privater Temp-Ordner (0700)
    let dir = std::env::temp_dir().join(format!("swapline-server-update-{}", crate::util::random_hex(6)));
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new().mode(0o700).create(&dir).map_err(|e| e.to_string())?;
    }
    let result = (|| -> Result<i32, String> {
        let file = dir.join(name);
        std::fs::write(&file, &data).map_err(|e| e.to_string())?;
        // GNU tar lehnt absolute Pfade und „..“ ab; erwartet wird genau ein Ordner swapline-server-<Version>
        let ok = std::process::Command::new("tar").arg("xzf").arg(&file).arg("-C").arg(&dir).status().map(|s| s.success()).unwrap_or(false);
        if !ok { return Err("Paket ließ sich nicht entpacken".into()); }
        let root = dir.join(format!("swapline-server-{}", info.version));
        let script = root.join("install.sh");
        if !script.exists() { return Err("Paket unvollständig".into()); }
        let st = std::process::Command::new("sh").arg(&script).current_dir(&root).status().map_err(|e| e.to_string())?;
        Ok(st.code().unwrap_or(1))
    })();
    let _ = std::fs::remove_dir_all(&dir);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn dl(tag: &str, name: &str) -> Value { json!({ "name": name, "browser_download_url": format!("https://github.com/ARFEP-IT-Service/Swapline/releases/download/{tag}/{name}") }) }
    fn rel(tag: &str, v: &str, draft: bool) -> Value { json!({ "tag_name": tag, "draft": draft, "prerelease": false, "assets": [dl(tag, &format!("swapline-server-{v}.tar.gz")), dl(tag, "SHA256SUMS.txt")] }) }
    #[test] fn picks_newest_server_release() {
        let list = json!([rel("server-v0.10.0", "0.10.0", false), rel("server-v0.9.0", "0.9.0", false), rel("v0.99.0", "0.99.0", false), rel("relay-v9.0.0", "9.0.0", false), rel("server-v1.0.0", "1.0.0", true)]);
        let p = pick_update(&list, "0.3.0").unwrap();
        assert_eq!(p.version, "0.10.0");
        assert_eq!(p.pkg.unwrap().0, "swapline-server-0.10.0.tar.gz");
        assert!(pick_update(&list, "0.10.0").is_none() && pick_update(&list, "0.11.0").is_none());
        let foreign = json!([{ "tag_name": "server-v0.4.0", "assets": [{ "name": "swapline-server-0.4.0.tar.gz", "browser_download_url": "https://evil.example/x.tar.gz" }, dl("server-v0.4.0", "SHA256SUMS.txt")] }]);
        assert!(pick_update(&foreign, "0.3.0").unwrap().pkg.is_none());
    }
    #[test] fn checksums_and_hosts() {
        let h = "ab".repeat(32);
        assert_eq!(hash_for(&format!("{h}  swapline-server-0.4.0.tar.gz\n{}  andere.tar.gz\n", "cd".repeat(32)), "swapline-server-0.4.0.tar.gz"), Some(h));
        assert!(hash_for("kaputt", "x").is_none());
        assert!(allowed_host("github.com") && allowed_host("objects.githubusercontent.com") && !allowed_host("github.com.evil.example") && !allowed_host("example.com") && !allowed_host(".githubusercontent.com"));
    }
}
