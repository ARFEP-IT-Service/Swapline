// Verschlüsselter Speicher wie safeStorage von Electron unter Windows (OSCrypt): ein zufälliger AES-256-Schlüssel, mit
// DPAPI an das Windows-Konto gebunden, liegt in %APPDATA%\Swapline\Local State (os_crypt.encrypted_key = „DPAPI“ + Blob).
// Werte: base64("v10" + 12 Byte Nonce + AES-256-GCM). Gleiches Format wie bisher – gekoppelte Geräte und Haupt-PCs aus
// der Electron-Version bleiben lesbar (und umgekehrt).
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use serde_json::{Value, json};
use std::sync::OnceLock;
use windows::Win32::Foundation::{HLOCAL, LocalFree};
use windows::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CryptProtectData, CryptUnprotectData};

static KEY: OnceLock<Option<Vec<u8>>> = OnceLock::new();

fn dpapi(data: &[u8], protect: bool) -> Option<Vec<u8>> {
    unsafe {
        let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
        let mut out = CRYPT_INTEGER_BLOB::default();
        let r = if protect { CryptProtectData(&input, None, None, None, None, 0, &mut out) } else { CryptUnprotectData(&input, None, None, None, None, 0, &mut out) };
        if r.is_err() || out.pbData.is_null() { return None; }
        let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(out.pbData as *mut core::ffi::c_void)));
        Some(v)
    }
}

fn load_key() -> Option<Vec<u8>> {
    let file = crate::store::data_dir().join("Local State");
    let mut state: Value = std::fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
    if let Some(enc) = state.pointer("/os_crypt/encrypted_key").and_then(|v| v.as_str()) {
        let raw = crate::util::b64_decode(enc)?;
        let blob = raw.strip_prefix(b"DPAPI")?;
        return dpapi(blob, false).filter(|k| k.len() == 32);
    }
    // neu: Schlüssel anlegen (wie Electron beim ersten Start)
    let key = crate::util::random_bytes(32);
    let blob = dpapi(&key, true)?;
    let mut enc = b"DPAPI".to_vec();
    enc.extend_from_slice(&blob);
    if !state.is_object() { state = json!({}); }
    state["os_crypt"] = json!({ "encrypted_key": crate::util::b64(&enc) });
    std::fs::create_dir_all(crate::store::data_dir()).ok()?;
    std::fs::write(&file, state.to_string()).ok()?;
    Some(key)
}
fn key() -> Option<&'static [u8]> { KEY.get_or_init(load_key).as_deref() }

pub fn available() -> bool { key().is_some() }

pub fn encrypt(text: &str) -> Result<String, String> {
    let k = key().ok_or("Verschlüsselter Speicher nicht verfügbar")?;
    let cipher = Aes256Gcm::new_from_slice(k).map_err(|e| e.to_string())?;
    let nonce = crate::util::random_bytes(12);
    let ct = cipher.encrypt(&Nonce::try_from(&nonce[..]).map_err(|_| "ungültig".to_string())?, text.as_bytes()).map_err(|_| "Verschlüsselung fehlgeschlagen".to_string())?;
    let mut out = b"v10".to_vec();
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ct);
    Ok(crate::util::b64(&out))
}

pub fn decrypt(b64: &str) -> Result<String, String> {
    let k = key().ok_or("Verschlüsselter Speicher nicht verfügbar")?;
    let raw = crate::util::b64_decode(b64).ok_or("ungültig")?;
    let body = raw.strip_prefix(b"v10").ok_or("unbekanntes Format")?;
    if body.len() < 12 + 16 { return Err("ungültig".into()); }
    let cipher = Aes256Gcm::new_from_slice(k).map_err(|e| e.to_string())?;
    let pt = cipher.decrypt(&Nonce::try_from(&body[..12]).map_err(|_| "ungültig".to_string())?, &body[12..]).map_err(|_| "Entschlüsselung fehlgeschlagen".to_string())?;
    String::from_utf8(pt).map_err(|_| "ungültig".into())
}
