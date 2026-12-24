// Übernahme aus der Electron-Version: die Oberfläche speichert offene Chats, Eingabeverlauf und Ansicht im localStorage. Den
// hat Electron in %APPDATA%\Swapline\Local Storage\leveldb abgelegt – WebView2 hat einen eigenen Speicher. Beim Start
// liest Swapline diese Einträge (aus einer Kopie, nur lesend) und führt sie einmal je Stand mit den vorhandenen zusammen
// (import.js). Dazu die einmalige Übernahme der Einstellungen aus früheren Namen der App (Switchdesk, ConsoleAI).
use crate::util::log;
use std::collections::BTreeMap;
use std::path::Path;

pub fn legacy_store() {
    let dir = crate::store::data_dir();
    if dir.join("swapline.json").exists() { return; }
    let Some(appdata) = dir.parent().map(|p| p.to_path_buf()) else { return };
    for (d, f) in [("Switchdesk", "switchdesk.json"), ("ConsoleAI", "consoleai.json")] {
        let src = appdata.join(d).join(f);
        if !src.exists() { continue; }
        if std::fs::create_dir_all(&dir).and_then(|_| std::fs::copy(&src, dir.join("swapline.json"))).is_ok() {
            let _ = std::fs::write(appdata.join(d).join("MOVED-TO-SWAPLINE.txt"), format!("Die Einstellungen wurden aus diesem Ordner nach {} übernommen. Dieser Ordner kann gelöscht werden.\r\n", dir.display()));
            log(&format!("Einstellungen übernommen aus {d}"));
        }
        return;
    }
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for e in std::fs::read_dir(from)?.flatten() {
        let name = e.file_name();
        if name == "LOCK" { continue; }
        if e.path().is_file() { std::fs::copy(e.path(), to.join(name))?; }
    }
    Ok(())
}
// Einträge des Ursprungs file:// aus Electrons localStorage: Schlüssel „_file://\0\x01<Name>“, Wert mit Kennbyte
// (1 = Latin-1, 0 = UTF-16LE)
pub fn electron_local_storage() -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let src = crate::store::data_dir().join("Local Storage").join("leveldb");
    if !src.is_dir() { return out; }
    let tmp = std::env::temp_dir().join(format!("swapline-ls-{}", crate::util::random_hex(4)));
    if let Err(e) = copy_dir(&src, &tmp) { log(&format!("Übernahme aus der Electron-Version: Kopieren fehlgeschlagen: {e}")); let _ = std::fs::remove_dir_all(&tmp); return out; }
    let opts = rusty_leveldb::Options { create_if_missing: false, ..Default::default() };
    let db = rusty_leveldb::DB::open(&tmp, opts);
    if let Err(e) = &db { log(&format!("Übernahme aus der Electron-Version: nicht lesbar: {e}")); }
    if let Ok(mut db) = db {
        if let Ok(mut it) = db.new_iter() {
            use rusty_leveldb::LdbIterator;
            while let Some((k, v)) = it.next() {
                let Some(rest) = k.strip_prefix(b"_file://\0") else { continue };
                let name = match rest.split_first() { Some((1, n)) => n.iter().map(|&b| b as char).collect::<String>(), Some((0, n)) => utf16(n), _ => continue };
                let val = match v.split_first() { Some((1, n)) => n.iter().map(|&b| b as char).collect::<String>(), Some((0, n)) => utf16(n), _ => continue };
                if name.starts_with("swapline.") || name.starts_with("switchdesk.") || name.starts_with("consoleai.") { out.insert(name, val); }
            }
        }
    }
    let _ = std::fs::remove_dir_all(&tmp);
    out
}
fn utf16(b: &[u8]) -> String { String::from_utf16_lossy(&b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>()) }

// Skript für das Hauptfenster (import.js): führt die Einträge mit den vorhandenen zusammen, einmal je Electron-Stand
pub fn local_storage_script() -> String {
    let data = electron_local_storage();
    if data.is_empty() { return String::new(); }
    let json = serde_json::to_string(&data).unwrap_or_else(|_| "{}".into());
    let stamp = hex::encode(crate::util::sha256(&[json.as_bytes()]))[..16].to_string();
    format!("\n;(() => {{ if (location.pathname.endsWith('pair-confirm.html')) return;\n{}\ntry {{ importElectron(localStorage, {json}, '{stamp}'); }} catch (e) {{ console.error('Übernahme', e); }} }})();\n", include_str!("import.js"))
}
