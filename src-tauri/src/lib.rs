mod api;
mod auth;
mod store;

use api::{Sc, Stream};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize)]
struct Status {
    client_id: String,
    has_secret: bool,
    redirect_uri: String,
    logged_in: bool,
}

#[tauri::command]
async fn status(sc: State<'_, Sc>) -> Result<Status, String> {
    let cfg = sc.config();
    Ok(Status {
        client_id: cfg.client_id,
        has_secret: !cfg.client_secret.is_empty(),
        redirect_uri: auth::redirect_uri(),
        logged_in: sc.logged_in().await,
    })
}

#[tauri::command]
fn save_keys(sc: State<'_, Sc>, client_id: String, client_secret: String) -> Result<(), String> {
    let mut cfg = sc.config();
    cfg.client_id = client_id.trim().to_string();
    if !client_secret.trim().is_empty() {
        cfg.client_secret = client_secret.trim().to_string();
    }
    sc.save_config(cfg)
}

#[tauri::command]
fn browsers() -> Vec<auth::Browser> {
    auth::browsers()
}

/// `browser`: an id from `browsers()`, or None for the system default.
#[tauri::command]
async fn login(app: AppHandle, sc: State<'_, Sc>, browser: Option<String>) -> Result<Value, String> {
    let opener = app.clone();
    let chosen = browser.and_then(|id| auth::browsers().into_iter().find(|b| b.id == id));
    auth::login(&sc, move |url| match chosen {
        Some(b) => std::process::Command::new(&b.path)
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|_| "browser_failed".to_string()),
        None => opener
            .opener()
            .open_url(url, None::<&str>)
            .map_err(|_| "browser_failed".to_string()),
    })
    .await?;
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    sc.get_json("/me", None).await
}

#[tauri::command]
fn cancel_login(sc: State<'_, Sc>) {
    auth::cancel(&sc);
}

#[tauri::command]
async fn logout(sc: State<'_, Sc>) -> Result<(), String> {
    sc.set_tokens(None).await
}

#[tauri::command]
async fn api_get(
    sc: State<'_, Sc>,
    path: String,
    query: Option<HashMap<String, String>>,
) -> Result<Value, String> {
    sc.get_json(&path, query.as_ref()).await
}

#[tauri::command]
async fn api_send(sc: State<'_, Sc>, method: String, path: String) -> Result<(), String> {
    sc.send_action(&method, &path).await
}

#[tauri::command]
async fn resolve_stream(sc: State<'_, Sc>, urn: String) -> Result<Stream, String> {
    sc.resolve_stream(&urn).await
}

#[tauri::command]
async fn waveform(sc: State<'_, Sc>, url: String, bars: usize) -> Result<Vec<f32>, String> {
    sc.waveform(&url, bars).await
}

/// Opens a SoundCloud page (profile, track, app registration) in the default browser.
#[tauri::command]
fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = url::Url::parse(&url).map_err(|_| "bad_url")?;
    let host = parsed.host_str().unwrap_or_default();
    let allowed = parsed.scheme() == "https"
        && (host == "soundcloud.com" || host.ends_with(".soundcloud.com"));
    if !allowed {
        return Err("bad_url".into());
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|_| "browser_failed".to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage(Sc::new(dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            status,
            save_keys,
            browsers,
            login,
            cancel_login,
            logout,
            api_get,
            api_send,
            resolve_stream,
            waveform,
            open_external
        ])
        .run(tauri::generate_context!())
        .expect("error while running SoundClaude");
}
