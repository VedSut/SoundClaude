//! Things around the player that talk to the outside world: pasted links,
//! lyrics, Last.fm, Windows notifications and saving the recap picture.

use crate::{api::Sc, store};
use base64::Engine;
use md5::{Digest, Md5};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

/// Sent to outside services: names the app, nothing about the person.
const APP_UA: &str = concat!("SoundClaude/", env!("CARGO_PKG_VERSION"), " (desktop player)");

// ------------------------------------------------------------------ links

/// A pasted address as a SoundCloud URL, or None if it is something else.
pub(crate) fn soundcloud_url(text: &str) -> Option<url::Url> {
    let text = text.trim();
    let full = if text.starts_with("http://") {
        text.replacen("http://", "https://", 1)
    } else if text.starts_with("https://") {
        text.to_string()
    } else {
        format!("https://{text}")
    };
    let mut u = url::Url::parse(&full).ok()?;
    match u.host_str()? {
        "soundcloud.com" | "on.soundcloud.com" => {}
        "www.soundcloud.com" | "m.soundcloud.com" => u.set_host(Some("soundcloud.com")).ok()?,
        _ => return None,
    }
    (u.path().len() > 1).then_some(u)
}

/// What a SoundCloud link points at (track, playlist, artist).
#[tauri::command]
pub async fn resolve_link(sc: State<'_, Sc>, url: String) -> Result<Value, String> {
    let mut u = soundcloud_url(&url).ok_or("bad_url")?;
    // short links from the phone app are a redirect to the real address
    if u.host_str() == Some("on.soundcloud.com") {
        let res = sc.http.get(u).send().await.map_err(|_| "network")?;
        u = soundcloud_url(res.url().as_str()).ok_or("bad_url")?;
    }
    let query = HashMap::from([("url".to_string(), u.to_string())]);
    sc.get_json("/resolve", Some(&query)).await
}

// ------------------------------------------------------------------ lyrics

/// Candidates from lrclib.net, an open lyrics database. Asked only when the
/// user opens the lyrics panel.
#[tauri::command]
pub async fn lyrics_search(sc: State<'_, Sc>, track: String, artist: String) -> Result<Value, String> {
    let mut u = url::Url::parse("https://lrclib.net/api/search").map_err(|_| "bad_url")?;
    u.query_pairs_mut().append_pair("track_name", &track);
    if !artist.is_empty() {
        u.query_pairs_mut().append_pair("artist_name", &artist);
    }
    let res = sc.http.get(u).header("User-Agent", APP_UA).send().await.map_err(|_| "lyrics_network")?;
    if !res.status().is_success() {
        return Err("lyrics_network".into());
    }
    res.json().await.map_err(|_| "lyrics_network".into())
}

// ------------------------------------------------------------------ Last.fm

const LASTFM: &str = "https://ws.audioscrobbler.com/2.0/";

#[derive(Serialize, Deserialize, Default)]
struct Lastfm {
    key: String,
    secret: String,
    #[serde(default)]
    token: String,
    #[serde(default)]
    session: String,
    #[serde(default)]
    name: String,
}

fn lastfm_load(sc: &Sc) -> Lastfm {
    store::load(&sc.dir.join("lastfm.json")).unwrap_or_default()
}

/// Last.fm's signature: names and values in name order, then the secret.
fn sign(params: &BTreeMap<String, String>, secret: &str) -> String {
    let mut s = String::new();
    for (k, v) in params {
        s.push_str(k);
        s.push_str(v);
    }
    s.push_str(secret);
    Md5::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

async fn lastfm_call(sc: &Sc, cfg: &Lastfm, mut params: BTreeMap<String, String>) -> Result<Value, String> {
    params.insert("api_key".into(), cfg.key.clone());
    let sig = sign(&params, &cfg.secret);
    params.insert("api_sig".into(), sig);
    params.insert("format".into(), "json".into());
    let body = url::form_urlencoded::Serializer::new(String::new()).extend_pairs(&params).finish();
    let res = sc
        .http
        .post(LASTFM)
        .header("User-Agent", APP_UA)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await
        .map_err(|_| "network")?;
    let v: Value = res.json().await.map_err(|_| "network")?;
    match v.get("error").and_then(Value::as_u64) {
        Some(code) => Err(format!("lastfm_{code}")),
        None => Ok(v),
    }
}

fn method(name: &str) -> BTreeMap<String, String> {
    BTreeMap::from([("method".to_string(), name.to_string())])
}

/// The connected account's name, or None.
#[tauri::command]
pub fn lastfm_status(sc: State<'_, Sc>) -> Option<String> {
    let c = lastfm_load(&sc);
    (!c.session.is_empty()).then_some(c.name)
}

/// First half of connecting: get a token and let the user allow it on last.fm.
#[tauri::command]
pub async fn lastfm_start(app: AppHandle, sc: State<'_, Sc>, key: String, secret: String) -> Result<(), String> {
    let good = |s: &str| s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit());
    let (key, secret) = (key.trim().to_string(), secret.trim().to_string());
    if !good(&key) || !good(&secret) {
        return Err("lastfm_keys".into());
    }
    let mut cfg = Lastfm { key, secret, ..Default::default() };
    let v = lastfm_call(&sc, &cfg, method("auth.getToken")).await?;
    cfg.token = v["token"].as_str().ok_or("network")?.to_string();
    store::save(&sc.dir.join("lastfm.json"), &cfg)?;
    let mut page = url::Url::parse("https://www.last.fm/api/auth/").map_err(|_| "bad_url")?;
    page.query_pairs_mut().append_pair("api_key", &cfg.key).append_pair("token", &cfg.token);
    app.opener().open_url(page.as_str(), None::<&str>).map_err(|_| "browser_failed".to_string())
}

/// Second half, after the user has pressed "Allow" on last.fm.
#[tauri::command]
pub async fn lastfm_finish(sc: State<'_, Sc>) -> Result<String, String> {
    let mut cfg = lastfm_load(&sc);
    if cfg.token.is_empty() {
        return Err("lastfm_keys".into());
    }
    let mut p = method("auth.getSession");
    p.insert("token".into(), cfg.token.clone());
    let v = lastfm_call(&sc, &cfg, p).await?;
    cfg.session = v["session"]["key"].as_str().ok_or("network")?.to_string();
    cfg.name = v["session"]["name"].as_str().unwrap_or_default().to_string();
    cfg.token.clear();
    store::save(&sc.dir.join("lastfm.json"), &cfg)?;
    Ok(cfg.name)
}

#[tauri::command]
pub fn lastfm_disconnect(sc: State<'_, Sc>) {
    store::remove(&sc.dir.join("lastfm.json"));
}

#[derive(Deserialize)]
pub struct Play {
    artist: String,
    track: String,
    /// Seconds.
    duration: u64,
    /// When it started, Unix seconds (scrobbles only).
    #[serde(default)]
    timestamp: u64,
}

/// "Now playing" (scrobble: false) or a finished listen (scrobble: true).
#[tauri::command]
pub async fn lastfm_send(sc: State<'_, Sc>, play: Play, scrobble: bool) -> Result<(), String> {
    let cfg = lastfm_load(&sc);
    if cfg.session.is_empty() {
        return Err("lastfm_off".into());
    }
    let mut p = method(if scrobble { "track.scrobble" } else { "track.updateNowPlaying" });
    p.insert("sk".into(), cfg.session.clone());
    p.insert("artist".into(), play.artist);
    p.insert("track".into(), play.track);
    p.insert("duration".into(), play.duration.to_string());
    if scrobble {
        p.insert("timestamp".into(), play.timestamp.to_string());
    }
    lastfm_call(&sc, &cfg, p).await.map(|_| ())
}

// ------------------------------------------------------------------ Windows

#[tauri::command]
pub fn notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title.chars().take(80).collect::<String>())
        .body(body.chars().take(240).collect::<String>())
        .show()
        .map_err(|e| e.to_string())
}

/// Saves a PNG the UI drew into the Pictures folder; returns where.
#[tauri::command]
pub fn save_picture(app: AppHandle, name: String, png: String) -> Result<String, String> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("bad_name".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(png).map_err(|_| "bad_data")?;
    if !bytes.starts_with(b"\x89PNG") || bytes.len() > 20_000_000 {
        return Err("bad_data".into());
    }
    let dir = app.path().picture_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{name}.png"));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

/// A file name out of a track's title: no path parts, nothing Windows refuses.
fn clip_name(raw: &str) -> String {
    let s: String = raw
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { ' ' } else { c })
        .take(120)
        .collect();
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let s = s.trim_matches(['.', ' ']);
    if s.is_empty() { "clip".into() } else { format!("SoundClaude {s}") }
}

/// Saves a recorded clip into Videos\SoundClaude and shows it in Explorer.
#[tauri::command]
pub async fn save_clip(app: AppHandle, name: String, ext: String, data: String) -> Result<String, String> {
    if ext != "mp4" && ext != "webm" {
        return Err("bad_name".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| "bad_data")?;
    let video = bytes.get(4..8) == Some(b"ftyp") || bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]);
    if !video || bytes.len() > 400_000_000 {
        return Err("bad_data".into());
    }
    let dir = app.path().video_dir().map_err(|e| e.to_string())?.join("SoundClaude");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let base = clip_name(&name);
    let mut path = dir.join(format!("{base}.{ext}"));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{base} {n}.{ext}"));
        n += 1;
    }
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    let _ = tauri_plugin_opener::reveal_item_in_dir(&path);
    Ok(path.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clip_names_stay_in_their_folder() {
        assert_eq!(clip_name("..\\..\\evil/x: y?"), "SoundClaude evil x y");
        assert_eq!(clip_name(" ... "), "clip");
    }

    #[test]
    fn only_soundcloud_addresses() {
        assert_eq!(soundcloud_url("m.soundcloud.com/a/b").unwrap().as_str(), "https://soundcloud.com/a/b");
        assert!(soundcloud_url("https://on.soundcloud.com/AbC1").is_some());
        assert!(soundcloud_url("https://soundcloud.com/").is_none());
        assert!(soundcloud_url("https://evilsoundcloud.com/a").is_none());
        assert!(soundcloud_url("https://soundcloud.com@evil.com/a").is_none());
        assert!(soundcloud_url("hello there").is_none());
    }

    #[test]
    fn lastfm_signature_order() {
        let p = BTreeMap::from([("token".to_string(), "t".to_string()), ("api_key".to_string(), "k".to_string())]);
        // names in order, each followed by its value, then the secret
        let right: String = Md5::digest(b"api_keyktokents").iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(sign(&p, "s"), right);
    }
}
