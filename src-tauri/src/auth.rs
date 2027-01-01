//! Sign-in without an embedded browser and without automation flags, so
//! "Continue with Google" works exactly as on the website.
//!
//! The app reads the SoundCloud session (`oauth_token` cookie) straight from
//! the user's real browser profile. If they are already signed in there,
//! sign-in is instant. Otherwise it opens soundcloud.com in their normal
//! browser and waits until they have signed in, then picks the session up.
//!
//! Firefox stores cookies in a plain SQLite file. Chromium browsers encrypt
//! the value with AES-256-GCM under a DPAPI-protected key in "Local State".

use crate::api::{Sc, Session};

/// Sign-in with a session code the user copied from their browser by hand:
/// the fallback for browsers whose cookies only they can decrypt (Chrome v20),
/// and for Android accounts created via Google/Apple OAuth.
pub async fn login_with_token(sc: &Sc, raw: &str) -> Result<serde_json::Value, String> {
    let token = clean_token(raw).ok_or("token_bad")?;
    let profile = sc.session_profile(&token).await?.ok_or("token_rejected")?;
    sc.set_session(Some(Session { oauth_token: token, ..Default::default() })).await?;
    Ok(profile)
}

/// Accepts the bare value, `oauth_token=…`, `OAuth …` or a quoted copy.
pub(crate) fn clean_token(raw: &str) -> Option<String> {
    let trim = |c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '\u{feff}' | '\u{200b}');
    let raw = raw.trim_matches(trim);
    let field = raw.split(';').find_map(|part| {
        let (key, value) = part.split_once('=')?;
        (key.trim() == "oauth_token").then_some(value)
    }).unwrap_or(raw.split(';').next()?);
    let t = field.trim_matches(trim);
    let t = match t.split_once(char::is_whitespace) {
        Some((scheme, value)) if scheme.eq_ignore_ascii_case("oauth") || scheme.eq_ignore_ascii_case("bearer") => value.trim_matches(trim),
        _ => t,
    };
    let ok = t.len() >= 16
        // old tokens are 2-123-…, current ones are JWTs of ~900 characters
        && t.len() <= 4096
        && t.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b));
    ok.then(|| t.to_string())
}

#[cfg(windows)]
mod win {
use crate::api::{Sc, Session};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};
use tokio::sync::oneshot;

const SIGNIN_URL: &str = "https://soundcloud.com/signin";
const LOGIN_TIMEOUT: Duration = Duration::from_secs(15 * 60);

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Chromium,
    Firefox,
}

#[derive(serde::Serialize, Clone)]
pub struct Browser {
    pub id: &'static str,
    pub name: &'static str,
    #[serde(skip)]
    pub path: PathBuf,
    #[serde(skip)]
    pub kind: Kind,
    #[serde(skip)]
    /// Chromium "User Data" dir, or the Firefox base dir; where cookies live.
    pub data: PathBuf,
}

fn env(k: &str) -> String {
    std::env::var(k).unwrap_or_default()
}

/// Known install paths plus the one the browser registered in
/// `App Paths` (HKCU, then HKLM), which covers custom install folders.
fn with_registered(exe: &str, mut paths: Vec<String>) -> Vec<String> {
    use winreg::{enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE}, RegKey};
    for root in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        let key = RegKey::predef(root)
            .open_subkey(format!(r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe}"));
        if let Ok(v) = key.and_then(|k| k.get_value::<String, _>("")) {
            paths.push(v.trim_matches('"').to_string());
        }
    }
    paths
}

/// Browsers installed on this PC that we can read a session from.
pub fn browsers() -> Vec<Browser> {
    let (pf, pf86, local, appdata) =
        (env("ProgramFiles"), env("ProgramFiles(x86)"), env("LOCALAPPDATA"), env("APPDATA"));
    let ff_base = PathBuf::from(&appdata).join("Mozilla").join("Firefox");
    let defs: [(&str, &str, Kind, Vec<String>, PathBuf); 7] = [
        ("chrome", "Chrome", Kind::Chromium,
            with_registered("chrome.exe", vec![format!(r"{pf}\Google\Chrome\Application\chrome.exe"),
                 format!(r"{pf86}\Google\Chrome\Application\chrome.exe"),
                 format!(r"{local}\Google\Chrome\Application\chrome.exe")]),
            PathBuf::from(format!(r"{local}\Google\Chrome\User Data"))),
        ("firefox", "Firefox", Kind::Firefox,
            // also per-user installs, the Microsoft Store version (its app alias)
            // and wherever the installer registered itself
            with_registered("firefox.exe", vec![format!(r"{pf}\Mozilla Firefox\firefox.exe"),
                 format!(r"{pf86}\Mozilla Firefox\firefox.exe"),
                 format!(r"{local}\Mozilla Firefox\firefox.exe"),
                 format!(r"{local}\Programs\Mozilla Firefox\firefox.exe"),
                 format!(r"{local}\Microsoft\WindowsApps\firefox.exe")]),
            ff_base.clone()),
        ("edge", "Edge", Kind::Chromium,
            with_registered("msedge.exe", vec![format!(r"{pf86}\Microsoft\Edge\Application\msedge.exe"),
                 format!(r"{pf}\Microsoft\Edge\Application\msedge.exe")]),
            PathBuf::from(format!(r"{local}\Microsoft\Edge\User Data"))),
        ("yandex", "Яндекс Браузер", Kind::Chromium,
            vec![format!(r"{local}\Yandex\YandexBrowser\Application\browser.exe")],
            PathBuf::from(format!(r"{local}\Yandex\YandexBrowser\User Data"))),
        ("opera", "Opera", Kind::Chromium,
            vec![format!(r"{local}\Programs\Opera\opera.exe")],
            PathBuf::from(format!(r"{appdata}\Opera Software\Opera Stable"))),
        ("operagx", "Opera GX", Kind::Chromium,
            vec![format!(r"{local}\Programs\Opera GX\opera.exe")],
            PathBuf::from(format!(r"{appdata}\Opera Software\Opera GX Stable"))),
        ("brave", "Brave", Kind::Chromium,
            with_registered("brave.exe", vec![format!(r"{pf}\BraveSoftware\Brave-Browser\Application\brave.exe"),
                 format!(r"{local}\BraveSoftware\Brave-Browser\Application\brave.exe")]),
            PathBuf::from(format!(r"{local}\BraveSoftware\Brave-Browser\User Data"))),
    ];
    defs.into_iter()
        .filter_map(|(id, name, kind, paths, data)| {
            paths
                .into_iter()
                .map(PathBuf::from)
                // a Store app alias is a reparse point: is_file() cannot follow it
                .find(|p| p.is_file() || std::fs::symlink_metadata(p).is_ok_and(|m| !m.is_dir()))
                .map(|path| Browser { id, name, path, kind, data })
        })
        .collect()
}

/// Id of the Windows default browser, if it is one we know.
pub fn default_browser() -> Option<&'static str> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let key = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice")
        .ok()?;
    let prog: String = key.get_value("ProgId").ok()?;
    let p = prog.to_ascii_lowercase();
    Some(if p.starts_with("chromehtml") {
        "chrome"
    } else if p.starts_with("firefox") {
        "firefox"
    } else if p.starts_with("msedgehtm") {
        "edge"
    } else if p.starts_with("yandex") {
        "yandex"
    } else if p.contains("opera gx") {
        "operagx"
    } else if p.starts_with("opera") {
        "opera"
    } else if p.starts_with("brave") {
        "brave"
    } else {
        return None;
    })
}

pub async fn login(sc: &Sc, browser: Option<String>) -> Result<(), String> {
    static LOGIN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _login = LOGIN.try_lock().map_err(|_| "login_busy")?;
    let list = browsers();
    let wanted = browser
        .filter(|s| !s.is_empty())
        .or_else(|| default_browser().map(str::to_string));
    let b = wanted
        .and_then(|id| list.iter().find(|b| b.id == id).cloned())
        .or_else(|| list.first().cloned())
        .ok_or("no_browser")?;

    let (tx, mut rx) = oneshot::channel::<()>();
    *sc.cancel_login.lock().unwrap() = Some(tx);
    let result = run(sc, &b, &sc.dir, &mut rx).await;
    let was_cancelled = cancelled(&mut rx);
    sc.cancel_login.lock().unwrap().take();
    let token = result?;
    if was_cancelled { return Err("cancelled".into()); }
    sc.set_session(Some(Session { oauth_token: token, user: None, browser: b.id.to_string() })).await
}

/// The session a browser holds right now, without opening it or waiting:
/// SoundCloud renews it there while ours grows old. `id`: the browser ours
/// came from, or empty for the default one.
pub async fn browser_session(id: &str, dir: &Path) -> Option<String> {
    let id = if id.is_empty() { default_browser()? } else { id };
    let b = browsers().into_iter().find(|b| b.id == id)?;
    match read_profile(&b, dir).await {
        Found::Token(t) => Some(t),
        _ => None,
    }
}

/// What a browser profile holds for soundcloud.com.
enum Found {
    Token(String),
    Nothing,
    /// The cookie is there but cannot be read: the file is locked, or it is
    /// encrypted in a way only the browser itself can undo (Chrome app-bound).
    Unreadable(&'static str),
}

async fn read_profile(b: &Browser, tmp_base: &Path) -> Found {
    let (b, tmp) = (b.clone(), tmp_base.to_path_buf());
    // file copies and SQLite: off the async runtime
    tokio::task::spawn_blocking(move || match b.kind {
        Kind::Firefox => firefox_token(&tmp).map_or(Found::Nothing, Found::Token),
        Kind::Chromium => chromium_token(&b, &tmp),
    })
    .await
    .unwrap_or(Found::Nothing)
}

async fn run(sc: &Sc, b: &Browser, tmp_base: &Path, rx: &mut oneshot::Receiver<()>) -> Result<String, String> {
    // Already signed in there with a working session? Pick it up immediately.
    let mut rejected: Option<String> = None;
    match read_profile(b, tmp_base).await {
        Found::Token(t) => {
            if sc.token_works(&t).await? {
                return Ok(t);
            }
            rejected = Some(t); // stale cookie: wait for a new one
        }
        Found::Unreadable(why) => return Err(why.into()),
        Found::Nothing => {}
    }
    // Open SoundCloud in their normal browser and wait for the session.
    Command::new(&b.path)
        .arg(SIGNIN_URL)
        .spawn()
        .map_err(|_| "browser_failed")?;

    let started = Instant::now();
    let mut unreadable = 0;
    loop {
        tokio::time::sleep(Duration::from_millis(1000)).await;
        match read_profile(b, tmp_base).await {
            Found::Token(t) if rejected.as_deref() != Some(t.as_str()) => {
                if sc.token_works(&t).await? {
                    return Ok(t);
                }
                rejected = Some(t);
            }
            // a lock can be momentary; a cookie that stays unreadable will not change
            Found::Unreadable(why) => {
                unreadable += 1;
                if unreadable >= 5 {
                    return Err(why.into());
                }
            }
            _ => unreadable = 0,
        }
        if cancelled(rx) {
            return Err("cancelled".into());
        }
        if started.elapsed() > LOGIN_TIMEOUT {
            return Err("timeout".into());
        }
    }
}

pub fn cancel(sc: &Sc) {
    if let Some(tx) = sc.cancel_login.lock().unwrap().take() {
        let _ = tx.send(());
    }
}

fn cancelled(rx: &mut oneshot::Receiver<()>) -> bool {
    !matches!(rx.try_recv(), Err(oneshot::error::TryRecvError::Empty))
}

/// Copies a SQLite db (and its -wal) to a scratch dir so a running browser's
/// lock does not block the read; returns the copy's path.
fn copy_db(db: &Path, scratch: &Path) -> Option<PathBuf> {
    if !db.exists() {
        return None;
    }
    let _ = std::fs::remove_dir_all(scratch);
    std::fs::create_dir_all(scratch).ok()?;
    let copy = scratch.join("db.sqlite");
    std::fs::copy(db, &copy).ok()?;
    for ext in ["-wal", "-shm"] {
        let side = db.with_file_name(format!("{}{ext}", db.file_name()?.to_string_lossy()));
        if side.exists() {
            let _ = std::fs::copy(&side, scratch.join(format!("db.sqlite{ext}")));
        }
    }
    Some(copy)
}

// ------------------------------------------------------------------ Firefox

fn firefox_token(tmp_base: &Path) -> Option<String> {
    // Every profile, not just the one profiles.ini calls default: with several
    // installs, a reinstall or the new profile manager that guess picks a
    // stale profile and sign-in then waits forever. The freshest cookie wins.
    let scratch = tmp_base.join("tmp-ff");
    let best = firefox_profiles()
        .into_iter()
        .filter_map(|dir| {
            let copy = copy_db(&dir.join("cookies.sqlite"), &scratch)?;
            let row = (|| {
                let conn = rusqlite::Connection::open(&copy).ok()?;
                conn.query_row(
                    "SELECT value, lastAccessed FROM moz_cookies WHERE name='oauth_token' AND host LIKE '%soundcloud.com' AND value<>'' ORDER BY lastAccessed DESC LIMIT 1",
                    [],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
                )
                .ok()
            })();
            let _ = std::fs::remove_dir_all(&scratch);
            row
        })
        .max_by_key(|(_, at)| *at);
    best.map(|(t, _)| t).filter(|t| !t.is_empty())
}

/// Every Firefox profile folder that has cookies: the ones profiles.ini
/// lists (relative or absolute) and whatever sits in Profiles\.
fn firefox_profiles() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for base in firefox_bases() {
        if let Ok(ini) = std::fs::read_to_string(base.join("profiles.ini")) {
            for line in ini.lines() {
                let Some((k, v)) = line.trim().split_once('=') else { continue };
                if matches!(k.trim(), "Path" | "Default") && !v.trim().is_empty() {
                    // [Install*] Default= and [Profile*] Path= both name a folder
                    out.push(base.join(v.trim().replace('/', "\\")));
                }
            }
        }
        if let Ok(dir) = std::fs::read_dir(base.join("Profiles")) {
            out.extend(dir.flatten().map(|e| e.path()));
        }
    }
    let mut seen = std::collections::HashSet::new();
    out.retain(|d| {
        d.join("cookies.sqlite").is_file()
            && seen.insert(std::fs::canonicalize(d).unwrap_or_else(|_| d.clone()))
    });
    out
}

/// Where Firefox keeps profiles.ini: %APPDATA%, or for the Microsoft Store
/// version its package's redirected AppData.
fn firefox_bases() -> Vec<PathBuf> {
    let mut out = vec![PathBuf::from(env("APPDATA")).join("Mozilla").join("Firefox")];
    if let Ok(dir) = std::fs::read_dir(PathBuf::from(env("LOCALAPPDATA")).join("Packages")) {
        for e in dir.flatten() {
            if e.file_name().to_string_lossy().starts_with("Mozilla.Firefox") {
                out.push(e.path().join(r"LocalCache\Roaming\Mozilla\Firefox"));
            }
        }
    }
    out
}

// ------------------------------------------------------------------ Chromium

fn chromium_token(b: &Browser, tmp_base: &Path) -> Found {
    // Local State holds the AES key (DPAPI-wrapped). For Opera it sits in the
    // profile root; for others in the User Data root.
    let Some(key) = chromium_key(&b.data).or_else(|| b.data.parent().and_then(chromium_key)) else {
        return Found::Nothing;
    };
    let mut result = Found::Nothing;
    // The cookie db is under the default profile, or the data dir itself (Opera).
    for root in [b.data.join("Default"), b.data.clone(), b.data.join("Profile 1")] {
        let db = {
            let net = root.join("Network").join("Cookies");
            if net.exists() { net } else { root.join("Cookies") }
        };
        if !db.exists() {
            continue;
        }
        let scratch = tmp_base.join("tmp-cr");
        let Some(copy) = copy_db(&db, &scratch) else {
            result = Found::Unreadable("cookies_locked");
            continue;
        };
        let row: Option<(Vec<u8>, i64)> = (|| {
            let conn = rusqlite::Connection::open(&copy).ok()?;
            // DB version 24+ (Chrome/Edge 130+) puts SHA-256(host) before the value.
            let version: i64 = conn
                .query_row("SELECT value FROM meta WHERE key='version'", [], |r| r.get::<_, String>(0))
                .ok()
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
            let blob = conn
                .query_row(
                    "SELECT encrypted_value FROM cookies WHERE name='oauth_token' AND host_key LIKE '%soundcloud.com' ORDER BY expires_utc DESC LIMIT 1",
                    [],
                    |r| r.get::<_, Vec<u8>>(0),
                )
                .ok()?;
            Some((blob, version))
        })();
        let _ = std::fs::remove_dir_all(&scratch);
        let Some((blob, version)) = row else { continue };
        if blob.is_empty() {
            continue;
        }
        match decrypt_cookie(&blob, &key, version >= 24) {
            Some(t) if !t.is_empty() => return Found::Token(t),
            _ => result = Found::Unreadable("cookie_unreadable"),
        }
    }
    result
}

fn chromium_key(user_data: &Path) -> Option<Vec<u8>> {
    let text = std::fs::read_to_string(user_data.join("Local State")).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    let b64 = v.pointer("/os_crypt/encrypted_key")?.as_str()?;
    let mut raw = STANDARD.decode(b64).ok()?;
    if raw.len() < 5 || &raw[..5] != b"DPAPI" {
        return None;
    }
    dpapi_unprotect(&raw.split_off(5))
}

fn decrypt_cookie(value: &[u8], key: &[u8], hashed_host: bool) -> Option<String> {
    use aes_gcm::aead::Aead;
    use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
    if value.len() > 3 && (&value[..3] == b"v10" || &value[..3] == b"v11") {
        if value.len() < 3 + 12 + 16 {
            return None;
        }
        let cipher = Aes256Gcm::new_from_slice(key).ok()?;
        let nonce = Nonce::from_slice(&value[3..15]);
        let mut plain = cipher.decrypt(nonce, &value[15..]).ok()?;
        if hashed_host {
            if plain.len() < 32 {
                return None;
            }
            plain.drain(..32);
        }
        String::from_utf8(plain).ok()
    } else if value.len() > 3 && &value[..3] == b"v20" {
        // App-bound: only the browser's own elevated service holds this key.
        None
    } else {
        // Legacy: the value is DPAPI-protected directly.
        let out = dpapi_unprotect(value)?;
        String::from_utf8(out).ok()
    }
}

/// Encrypts text so that only this Windows user can read it back.
pub fn seal(text: &str) -> Option<String> {
    use base64::Engine as _;
    Some(base64::engine::general_purpose::STANDARD.encode(dpapi_protect(text.as_bytes())?))
}

pub fn unseal(sealed: &str) -> Option<String> {
    use base64::Engine as _;
    let raw = base64::engine::general_purpose::STANDARD.decode(sealed).ok()?;
    String::from_utf8(dpapi_unprotect(&raw)?).ok()
}

#[cfg(windows)]
fn dpapi_protect(data: &[u8]) -> Option<Vec<u8>> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CRYPT_INTEGER_BLOB};
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    // 1 = CRYPTPROTECT_UI_FORBIDDEN
    let ok = unsafe {
        CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), 1, &mut output)
    };
    if ok == 0 || output.pbData.is_null() {
        return None;
    }
    let out = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe { LocalFree(output.pbData as _) };
    Some(out)
}

#[cfg(not(windows))]
fn dpapi_protect(_data: &[u8]) -> Option<Vec<u8>> {
    None
}

#[cfg(windows)]
fn dpapi_unprotect(data: &[u8]) -> Option<Vec<u8>> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptUnprotectData, CRYPT_INTEGER_BLOB};
    let mut input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    let ok = unsafe {
        CryptUnprotectData(&mut input, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), 0, &mut output)
    };
    if ok == 0 || output.pbData.is_null() {
        return None;
    }
    let out = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe { LocalFree(output.pbData as _) };
    Some(out)
}
}

#[cfg(windows)]
pub use win::*;

#[cfg(test)]
mod tests {
    use super::clean_token;

    #[test]
    fn token_forms() {
        let t = "2-312345-987654321-AbCdEfGhIjKl";
        assert_eq!(clean_token(t).as_deref(), Some(t));
        assert_eq!(clean_token(&format!("  oauth_token={t}; path=/ ")).as_deref(), Some(t));
        assert_eq!(clean_token(&format!("OAuth {t}")).as_deref(), Some(t));
        assert_eq!(clean_token(&format!("\"{t}\"")).as_deref(), Some(t));
        assert_eq!(clean_token("nonsense"), None);
        assert_eq!(clean_token(&format!("oauth_token = \"{t}\"; path=/")).as_deref(), Some(t));
        assert_eq!(clean_token(&format!("Bearer {t}\u{200b}")).as_deref(), Some(t));
        let jwt = format!("eyJhbGciOiJSUzI1NiJ9.{}.{}", "a".repeat(600), "B-_c".repeat(60));
        assert_eq!(clean_token(&format!("oauth_token={jwt}")).as_deref(), Some(jwt.as_str()));
        assert_eq!(clean_token("2-1234 5678 90ab cdef"), None);
    }
}
