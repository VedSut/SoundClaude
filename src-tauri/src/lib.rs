mod api;
mod auth;
mod store;

use api::{Sc, Stream};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use tauri::{AppHandle, Emitter, Manager, WindowEvent, PhysicalPosition, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_opener::OpenerExt;

/// The mini player is its own small transparent window ("mini"); the main
/// window hides while it is shown and keeps playing the audio.
const MINI_W: f64 = 460.0;
const MINI_H: f64 = 152.0;

#[derive(Serialize)]
struct Status {
    logged_in: bool,
}

#[tauri::command]
async fn status(sc: State<'_, Sc>) -> Result<Status, String> {
    Ok(Status { logged_in: sc.logged_in().await })
}

#[derive(Serialize)]
struct Browsers {
    list: Vec<auth::Browser>,
    default: Option<&'static str>,
}

#[tauri::command]
fn browsers() -> Browsers {
    Browsers { list: auth::browsers(), default: auth::default_browser() }
}

/// Opens the chosen browser on the SoundCloud sign-in page and waits until
/// the user is signed in there. `browser`: an id from `browsers()`, or None
/// for the Windows default.
#[tauri::command]
async fn login(app: AppHandle, sc: State<'_, Sc>, browser: Option<String>) -> Result<Value, String> {
    auth::login(&sc, browser).await?;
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

/// Signs out of SoundClaude. The browser's own SoundCloud session is left untouched.
#[tauri::command]
async fn logout(sc: State<'_, Sc>) -> Result<(), String> {
    sc.set_session(None).await
}

#[tauri::command]
async fn api_get(sc: State<'_, Sc>, path: String, query: Option<HashMap<String, String>>) -> Result<Value, String> {
    sc.get_json(&path, query.as_ref()).await
}

#[tauri::command]
async fn api_send(sc: State<'_, Sc>, method: String, path: String) -> Result<(), String> {
    sc.send_action(&method, &path).await
}

#[tauri::command]
async fn resolve_stream(sc: State<'_, Sc>, id: String) -> Result<Stream, String> {
    sc.resolve_stream(&id).await
}

#[tauri::command]
async fn waveform(sc: State<'_, Sc>, url: String, bars: usize) -> Result<Vec<f32>, String> {
    sc.waveform(&url, bars).await
}

/// Opens a SoundCloud page (profile, track) in the default browser.
#[tauri::command]
fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = url::Url::parse(&url).map_err(|_| "bad_url")?;
    let host = parsed.host_str().unwrap_or_default();
    let allowed = parsed.scheme() == "https" && (host == "soundcloud.com" || host.ends_with(".soundcloud.com"));
    if !allowed {
        return Err("bad_url".into());
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|_| "browser_failed".to_string())
}

/// Reads and optionally changes "start with Windows".
#[tauri::command]
fn autostart(app: AppHandle, on: Option<bool>) -> Result<bool, String> {
    let m = app.autolaunch();
    if let Some(on) = on {
        if on { m.enable() } else { m.disable() }.map_err(|e| e.to_string())?;
    }
    m.is_enabled().map_err(|e| e.to_string())
}

fn mini_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(w) = app.get_webview_window("mini") {
        return Ok(w);
    }
    WebviewWindowBuilder::new(app, "mini", WebviewUrl::App("mini.html".into()))
        .title("SoundClaude")
        .inner_size(MINI_W, MINI_H)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(true)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())
}

/// Shows the mini player (at `x`,`y` if that point is still on a screen,
/// otherwise in the bottom-right corner) and hides the main window.
#[tauri::command]
async fn mini_show(app: AppHandle, pinned: bool, x: Option<i32>, y: Option<i32>) -> Result<(), String> {
    let e = |e: tauri::Error| e.to_string();
    let mini = mini_window(&app)?;
    let monitors = app.available_monitors().map_err(e)?;
    let on_screen = |px: i32, py: i32| {
        monitors.iter().any(|m| {
            let a = m.work_area();
            px >= a.position.x && py >= a.position.y
                && px < a.position.x + a.size.width as i32 - 40
                && py < a.position.y + a.size.height as i32 - 40
        })
    };
    match (x, y) {
        (Some(x), Some(y)) if on_screen(x, y) => mini.set_position(PhysicalPosition::new(x, y)).map_err(e)?,
        _ => {
            let main = app.get_webview_window("main");
            let monitor = match main.as_ref().map(|w| w.current_monitor()) {
                Some(Ok(Some(m))) => Some(m),
                _ => app.primary_monitor().map_err(e)?,
            };
            if let Some(m) = monitor {
                let a = m.work_area();
                let k = m.scale_factor();
                let (w, h, pad) = ((MINI_W * k) as i32, (MINI_H * k) as i32, (12.0 * k) as i32);
                mini.set_position(PhysicalPosition::new(
                    a.position.x + a.size.width as i32 - w - pad,
                    a.position.y + a.size.height as i32 - h - pad,
                ))
                .map_err(e)?;
            }
        }
    }
    mini.set_always_on_top(pinned).map_err(e)?;
    mini.show().map_err(e)?;
    let _ = mini.unminimize();
    let _ = mini.set_focus();
    if let Some(main) = app.get_webview_window("main") {
        main.hide().map_err(e)?;
    }
    let _ = app.emit("mini-shown", ());
    Ok(())
}

/// Hides the mini player and brings the main window back.
#[tauri::command]
async fn mini_hide(app: AppHandle) -> Result<(), String> {
    if let Some(mini) = app.get_webview_window("mini") {
        let _ = mini.hide();
    }
    let _ = app.emit("mini-hidden", ());
    show_main(app)
}

#[tauri::command]
fn show_main(app: AppHandle) -> Result<(), String> {
    let w = app.get_webview_window("main").ok_or("no_window")?;
    w.show().map_err(|e| e.to_string())?;
    let _ = w.unminimize();
    let _ = w.set_focus();
    Ok(())
}

/// Keeps the mini player above other windows, or not.
#[tauri::command]
fn set_pinned(app: AppHandle, pinned: bool) -> Result<(), String> {
    match app.get_webview_window("mini") {
        Some(w) => w.set_always_on_top(pinned).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// Quits SoundClaude (the mini player's close button: the main window is hidden then).
#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--autostart"])))
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage(Sc::new(dir));
            // The main window starts hidden so it never flashes before the UI
            // decides between it and the mini player; show it anyway if the UI
            // has not done so in a few seconds.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(6));
                let shown = |l: &str| handle.get_webview_window(l).and_then(|w| w.is_visible().ok()).unwrap_or(false);
                if !shown("main") && !shown("mini") {
                    let _ = show_main(handle.clone());
                }
            });
            Ok(())
        })
        // Closing the big window quits, even while the hidden mini window exists.
        .on_window_event(|w, ev| {
            if let WindowEvent::CloseRequested { .. } = ev {
                if w.label() == "main" {
                    w.app_handle().exit(0);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            status,
            browsers,
            login,
            cancel_login,
            logout,
            api_get,
            api_send,
            resolve_stream,
            waveform,
            open_external,
            autostart,
            mini_show,
            mini_hide,
            show_main,
            set_pinned,
            quit
        ])
        .run(tauri::generate_context!())
        .expect("error while running SoundClaude");
}
