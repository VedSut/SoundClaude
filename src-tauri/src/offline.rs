//! Tracks kept for listening without a connection. They live in `offline/`
//! next to the session: one sound file per track and one `index.json`.

use crate::{api::Sc, store};
use base64::Engine as _;
use serde_json::{json, Map, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::State;

static INDEX: Mutex<()> = Mutex::new(());
const LIMIT: usize = 500 * 1024 * 1024;

fn folder(sc: &Sc) -> PathBuf {
    sc.dir.join("offline")
}

fn check(id: &str) -> Result<(), String> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err("bad_path".into());
    }
    Ok(())
}

fn index(sc: &Sc) -> Map<String, Value> {
    store::load(&folder(sc).join("index.json")).unwrap_or_default()
}

async fn fetch(sc: &Sc, url: &str) -> Result<Vec<u8>, String> {
    if !url.starts_with("https://") {
        return Err("bad_url".into());
    }
    let res = sc
        .http
        .get(url)
        .timeout(std::time::Duration::from_secs(240))
        .send()
        .await
        .map_err(|_| "network")?;
    if !res.status().is_success() {
        return Err(format!("http_{}", res.status().as_u16()));
    }
    Ok(res.bytes().await.map_err(|_| "network")?.to_vec())
}

/// The addresses that make up an HLS stream, in order: init segment, then media.
fn parts(base: &str, text: &str) -> Result<Vec<String>, String> {
    let base = url::Url::parse(base).map_err(|_| "bad_url")?;
    let join = |u: &str| base.join(u).map(String::from).map_err(|_| "bad_url".to_string());
    let mut out = Vec::new();
    for line in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
        if line.starts_with("#EXT-X-KEY") && !line.contains("METHOD=NONE") {
            return Err("offline_protected".into());
        }
        if line.starts_with("#EXT-X-BYTERANGE") || line.starts_with("#EXT-X-STREAM-INF") {
            return Err("offline_format".into());
        }
        if let Some(rest) = line.strip_prefix("#EXT-X-MAP:") {
            if rest.contains("BYTERANGE") {
                return Err("offline_format".into());
            }
            let uri = rest.split("URI=\"").nth(1).and_then(|s| s.split('"').next());
            out.push(join(uri.ok_or("offline_format")?)?);
        } else if !line.starts_with('#') {
            out.push(join(line)?);
        }
    }
    if out.is_empty() {
        return Err("offline_format".into());
    }
    Ok(out)
}

/// The whole sound of a track, as one file.
async fn download(sc: &Sc, id: &str) -> Result<Vec<u8>, String> {
    let stream = sc.resolve_stream(id).await?;
    let mut audio = Vec::new();
    if stream.kind == "hls" {
        let text = String::from_utf8(fetch(sc, &stream.url).await?).map_err(|_| "offline_format")?;
        for url in parts(&stream.url, &text)? {
            audio.extend(fetch(sc, &url).await?);
            if audio.len() > LIMIT {
                return Err("offline_too_big".into());
            }
        }
    } else {
        audio = fetch(sc, &stream.url).await?;
    }
    if audio.len() < 1024 {
        return Err("no_stream".into());
    }
    Ok(audio)
}

/// For tempo analysis: the saved file if there is one, otherwise fetched and not kept.
#[tauri::command]
pub async fn track_audio(sc: State<'_, Sc>, id: String) -> Result<tauri::ipc::Response, String> {
    check(&id)?;
    let path = folder(&sc).join(format!("{id}.audio"));
    if let Ok(Ok(bytes)) = tokio::task::spawn_blocking(move || std::fs::read(path)).await {
        return Ok(tauri::ipc::Response::new(bytes));
    }
    Ok(tauri::ipc::Response::new(download(&sc, &id).await?))
}

#[tauri::command]
pub async fn offline_save(sc: State<'_, Sc>, id: String, track: Value) -> Result<Value, String> {
    check(&id)?;
    let audio = download(&sc, &id).await?;

    let mut track = track;
    if !track.is_object() {
        return Err("bad_path".into());
    }
    // the cover goes into the entry itself, so it shows without a connection
    let art = track["artwork_url"].as_str().unwrap_or_default().replace("-large", "-t300x300");
    let host_ok = url::Url::parse(&art)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.ends_with(".sndcdn.com")))
        .unwrap_or(false);
    if host_ok {
        if let Ok(img) = fetch(&sc, &art).await {
            let mime = if img.starts_with(&[0x89, b'P']) { "image/png" } else { "image/jpeg" };
            let data = base64::engine::general_purpose::STANDARD.encode(img);
            track["artwork_url"] = json!(format!("data:{mime};base64,{data}"));
        }
    }

    let dir = folder(&sc);
    std::fs::create_dir_all(&dir).map_err(|_| "offline_disk")?;
    let _lock = INDEX.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = dir.join(format!("{id}.part"));
    let bytes = audio.len();
    std::fs::write(&tmp, audio).map_err(|_| "offline_disk")?;
    std::fs::rename(&tmp, dir.join(format!("{id}.audio"))).map_err(|_| "offline_disk")?;

    let entry = json!({ "track": track, "bytes": bytes });
    let mut all = index(&sc);
    all.insert(id, entry.clone());
    store::save(&dir.join("index.json"), &all)?;
    Ok(entry)
}

#[tauri::command]
pub fn offline_list(sc: State<'_, Sc>) -> Map<String, Value> {
    let _lock = INDEX.lock().unwrap_or_else(|e| e.into_inner());
    let mut all = index(&sc);
    let dir = folder(&sc);
    all.retain(|id, _| check(id).is_ok() && dir.join(format!("{id}.audio")).is_file());
    all
}

#[tauri::command]
pub async fn offline_read(sc: State<'_, Sc>, id: String) -> Result<tauri::ipc::Response, String> {
    check(&id)?;
    let path = folder(&sc).join(format!("{id}.audio"));
    let bytes = tokio::task::spawn_blocking(move || std::fs::read(path))
        .await
        .map_err(|_| "offline_disk")?
        .map_err(|_| "offline_disk")?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn offline_remove(sc: State<'_, Sc>, id: String) -> Result<(), String> {
    check(&id)?;
    let _lock = INDEX.lock().unwrap_or_else(|e| e.into_inner());
    let dir = folder(&sc);
    let mut all = index(&sc);
    all.remove(&id);
    store::save(&dir.join("index.json"), &all)?;
    let _ = std::fs::remove_file(dir.join(format!("{id}.audio")));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::parts;

    #[test]
    fn playlist_parts() {
        let m = "#EXTM3U\n#EXT-X-MAP:URI=\"init.mp4?t=1\"\n#EXTINF:10,\nseg0.m4s\n#EXTINF:10,\nhttps://cdn.example/seg1.m4s\n#EXT-X-ENDLIST\n";
        assert_eq!(
            parts("https://cdn.example/a/playlist.m3u8", m).unwrap(),
            ["https://cdn.example/a/init.mp4?t=1", "https://cdn.example/a/seg0.m4s", "https://cdn.example/seg1.m4s"]
        );
        let locked = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"k\"\nseg.ts\n";
        assert_eq!(parts("https://cdn.example/p", locked).unwrap_err(), "offline_protected");
        assert!(parts("https://cdn.example/p", "#EXTM3U\n").is_err());
    }
}
