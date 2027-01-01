mod api;
mod auth;
#[cfg(windows)]
mod discord;
#[cfg(windows)]
mod duck;
mod extras;
#[cfg(windows)]
mod linkcard;
mod offline;
#[cfg(windows)]
mod overlay;
mod pair;
mod store;
mod wallpaper;

use api::{Sc, Stream};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
#[cfg(windows)]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(windows)]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
#[cfg(windows)]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State};
#[cfg(windows)]
use tauri::{Emitter, WindowEvent, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
#[cfg(windows)]
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
#[cfg(windows)]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_opener::OpenerExt;
#[cfg(windows)]
use tauri_plugin_updater::UpdaterExt;

/// The mini player is its own small transparent window ("mini"); the main
/// window hides while it is shown and keeps playing the audio.
/// Closing a window hides SoundClaude to the tray instead of quitting (setting).
#[cfg(windows)]
static CLOSE_TO_TRAY: AtomicBool = AtomicBool::new(true);
static WINDOW_DECIDED: AtomicBool = AtomicBool::new(false);

#[cfg(windows)]
const MINI_W: f64 = 460.0;
#[cfg(windows)]
const MINI_H: f64 = 152.0;

/// Releases are published on GitHub; the app only checks and links there.
const REPO_PATH: &str = "/VedSut/SoundClaude/";
#[cfg(windows)]
const LATEST_RELEASE: &str = "https://api.github.com/repos/VedSut/SoundClaude/releases/latest";

#[cfg(windows)]
#[derive(Serialize)]
struct Update {
    version: String,
    url: String,
}

/// A newer release than this build, if GitHub has one.
#[cfg(windows)]
#[tauri::command]
async fn check_update(sc: State<'_, Sc>) -> Result<Option<Update>, String> {
    let res = sc
        .http
        .get(LATEST_RELEASE)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "network")?;
    if res.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None); // nothing released yet
    }
    if !res.status().is_success() {
        return Err(format!("http_{}", res.status().as_u16()));
    }
    let v: Value = res.json().await.map_err(|_| "network")?;
    let tag = v["tag_name"].as_str().unwrap_or_default();
    let url = v["html_url"].as_str().unwrap_or_default();
    let newer = version_key(tag) > version_key(env!("CARGO_PKG_VERSION"));
    Ok((newer && url.starts_with("https://github.com/VedSut/SoundClaude/"))
        .then(|| Update { version: tag.trim_start_matches('v').to_string(), url: url.to_string() }))
}

/// "v1.2.10" → [1, 2, 10]; anything unparsable counts as 0.
#[cfg(windows)]
fn version_key(v: &str) -> Vec<u64> {
    v.trim().trim_start_matches('v')
        .split(['.', '-', '+'])
        .take(3)
        .map(|p| p.parse().unwrap_or(0))
        .collect()
}

#[derive(Serialize)]
struct Status {
    logged_in: bool,
}

#[tauri::command]
async fn status(sc: State<'_, Sc>) -> Result<Status, String> {
    Ok(Status { logged_in: sc.logged_in().await })
}

#[cfg(windows)]
#[derive(Serialize)]
struct Browsers {
    list: Vec<auth::Browser>,
    default: Option<&'static str>,
}

#[cfg(windows)]
#[tauri::command]
fn browsers() -> Browsers {
    Browsers { list: auth::browsers(), default: auth::default_browser() }
}

/// Opens the chosen browser on the SoundCloud sign-in page and waits until
/// the user is signed in there. `browser`: an id from `browsers()`, or None
/// for the Windows default.
#[cfg(windows)]
#[tauri::command]
async fn login(app: AppHandle, sc: State<'_, Sc>, browser: Option<String>) -> Result<Value, String> {
    auth::login(&sc, browser).await?;
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
    sc.get_json("/me", None).await
}

/// Signs in with a session code pasted by the user.
#[tauri::command]
async fn login_token(sc: State<'_, Sc>, token: String) -> Result<Value, String> {
    auth::login_with_token(&sc, &token).await
}

#[cfg(windows)]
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
async fn api_send(sc: State<'_, Sc>, method: String, path: String, body: Option<Value>) -> Result<Value, String> {
    sc.send_action(&method, &path, body.as_ref()).await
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
    let allowed = parsed.scheme() == "https"
        && (host == "soundcloud.com"
            || host.ends_with(".soundcloud.com")
            || (host == "github.com" && parsed.path().starts_with(REPO_PATH)));
    if !allowed {
        return Err("bad_url".into());
    }
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|_| "browser_failed".to_string())
}

/// Reads and optionally changes "start with Windows".
#[cfg(windows)]
#[tauri::command]
fn autostart(app: AppHandle, on: Option<bool>) -> Result<bool, String> {
    let m = app.autolaunch();
    if let Some(on) = on {
        if on { m.enable() } else { m.disable() }.map_err(|e| e.to_string())?;
    }
    m.is_enabled().map_err(|e| e.to_string())
}

/// Hides or shows a window together with its page. Tauri's `hide()` only hides
/// the window: the page inside keeps rendering. Hidden, the page stops drawing
/// (CSS animations, canvas) and WebView2 is asked to keep its memory low; the
/// audio keeps playing.
#[cfg(windows)]
fn park(w: &WebviewWindow, hidden: bool) {
    park_with(w, hidden, true);
}

/// `activate: false` is for the overlay: Tauri's show() takes the keyboard
/// away from whatever is in front, which in a game means losing control.
#[cfg(windows)]
fn park_with(w: &WebviewWindow, hidden: bool, activate: bool) {
    if matches!(w.label(), "main" | "mini") {
        WINDOW_DECIDED.store(true, Ordering::Relaxed);
        if hidden && w.label() == "mini" { let _ = w.app_handle().emit("mini-hidden", ()); }
    }
    #[cfg(windows)]
    let quiet = |shown: bool| {
        use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE, SW_SHOWNOACTIVATE};
        if let Ok(h) = w.hwnd() {
            unsafe { ShowWindow(h.0 as _, if shown { SW_SHOWNOACTIVATE } else { SW_HIDE }) };
        }
    };
    #[cfg(not(windows))]
    let quiet = |shown: bool| {
        let _ = if shown { w.show() } else { w.hide() };
    };
    if hidden {
        if activate {
            let _ = w.hide();
        } else {
            quiet(false);
        }
    }
    #[cfg(windows)]
    let _ = w.with_webview(move |pv| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows_core::Interface;
        let c = pv.controller();
        let _ = c.SetIsVisible(!hidden);
        if let Ok(w19) = c.CoreWebView2().and_then(|v| v.cast::<ICoreWebView2_19>()) {
            let level = if hidden { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
            let _ = w19.SetMemoryUsageTargetLevel(level);
        }
    });
    if !hidden {
        if activate {
            let _ = w.show();
        } else {
            quiet(true);
        }
    }
}


#[cfg(windows)]
fn mini_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(w) = app.get_webview_window("mini") {
        return Ok(w);
    }
    let mut b = WebviewWindowBuilder::new(app, "mini", WebviewUrl::App("mini.html".into()));
    // WebView2 refuses a second window whose arguments differ from the first one's
    if let Some(args) = app.config().app.windows.first().and_then(|c| c.additional_browser_args.clone()) {
        b = b.additional_browser_args(&args);
    }
    b.title("SoundClaude")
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
#[cfg(windows)]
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
    park(&mini, false);
    let _ = mini.unminimize();
    let _ = mini.set_focus();
    if let Some(main) = app.get_webview_window("main") {
        park(&main, true);
    }
    let _ = app.emit("mini-shown", ());
    Ok(())
}

/// Hides the mini player and brings the main window back.
#[cfg(windows)]
#[tauri::command]
async fn mini_hide(app: AppHandle) -> Result<(), String> {
    if let Some(mini) = app.get_webview_window("mini") {
        park(&mini, true);
    }
    let _ = app.emit("mini-hidden", ());
    show_main(app)
}

#[cfg(windows)]
#[tauri::command]
fn show_main(app: AppHandle) -> Result<(), String> {
    let w = app.get_webview_window("main").ok_or("no_window")?;
    park(&w, false);
    let _ = w.unminimize();
    let _ = w.set_focus();
    Ok(())
}

/// Keeps the mini player above other windows, or not.
#[cfg(windows)]
#[tauri::command]
fn set_pinned(app: AppHandle, pinned: bool) -> Result<(), String> {
    match app.get_webview_window("mini") {
        Some(w) => w.set_always_on_top(pinned).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

#[cfg(windows)]
#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

/// The mini player's close button: to the tray, or quit if that is turned off.
#[cfg(windows)]
#[tauri::command]
fn mini_close(app: AppHandle) {
    if CLOSE_TO_TRAY.load(Ordering::Relaxed) {
        if let Some(w) = app.get_webview_window("mini") {
            park(&w, true);
        }
    } else {
        app.exit(0);
    }
}

#[cfg(windows)]
#[tauri::command]
fn set_close_to_tray(on: bool) {
    CLOSE_TO_TRAY.store(on, Ordering::Relaxed);
}

/// Tray tooltip: what is playing.
#[cfg(windows)]
#[tauri::command]
fn set_tray_tooltip(app: AppHandle, text: String) {
    if let Some(t) = app.tray_by_id("main") {
        let _ = t.set_tooltip(Some(text.chars().take(120).collect::<String>()));
    }
}

/// The UI's own data files: the queue and position from last time, listening
/// statistics, measured loudness and playlists made here. Nothing here leaves the computer.
fn data_path(sc: &Sc, name: &str) -> Result<std::path::PathBuf, String> {
    match name {
        "queue" | "position" => Ok(sc.dir.join(format!("resume-{name}.json"))),
        "stats" | "loudness" | "playlists" | "blocked" | "folders" | "likes-seen" | "releases" | "lastfm-queue" | "remote" | "radio" => Ok(sc.dir.join(format!("{name}.json"))),
        _ => Err("bad_name".into()),
    }
}

#[tauri::command]
fn data_load(sc: State<'_, Sc>, name: String) -> Result<Option<Value>, String> {
    Ok(store::load(&data_path(&sc, &name)?))
}

/// Saves one of them; null deletes it.
#[tauri::command]
fn data_save(sc: State<'_, Sc>, name: String, value: Value) -> Result<(), String> {
    let path = data_path(&sc, &name)?;
    if value.is_null() {
        store::remove(&path);
        return Ok(());
    }
    store::save(&path, &value)
}

/// Replaces all system-wide shortcuts: action → "Control+Alt+Space". Returns
/// the actions whose keys could not be taken (another program holds them).
#[cfg(windows)]
#[tauri::command]
fn hotkeys_set(app: AppHandle, keys: HashMap<String, String>) -> Vec<String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    keys.into_iter()
        .filter_map(|(action, combo)| {
            let name = action.clone();
            let taken = gs.on_shortcut(combo.as_str(), move |app, _, ev| {
                if ev.state() == ShortcutState::Pressed {
                    let _ = app.emit("hotkey", name.clone());
                }
            });
            taken.is_err().then_some(action)
        })
        .collect()
}

/// Downloads the new version, checks its signature against the key built into
/// this one and starts the installer, which closes and reopens SoundClaude.
/// Emits "update-progress" (0..100). Returns only if something went wrong.
#[cfg(windows)]
#[tauri::command]
async fn update_install(app: AppHandle) -> Result<(), String> {
    let e = |e: tauri_plugin_updater::Error| e.to_string();
    let Some(update) = app.updater().map_err(e)?.check().await.map_err(e)? else {
        return Err("no_update".into());
    };
    let (mut got, mut shown) = (0u64, 101u64);
    let bytes = update
        .download(
            |n, total| {
                got += n as u64;
                let pct = total.filter(|t| *t > 0).map_or(0, |t| got * 100 / t);
                if pct != shown {
                    shown = pct;
                    let _ = app.emit("update-progress", pct);
                }
            },
            || {},
        )
        .await
        .map_err(e)?;
    // debug builds stop here: SC_TEST=update checks download and signature only
    #[cfg(debug_assertions)]
    if std::env::var("SC_TEST").is_ok_and(|t| t.contains("update")) {
        return Err(format!("verified {} bytes of {}", bytes.len(), update.version));
    }
    update.install(bytes).map_err(e)
}

/// Turns the Discord status on or off. Off is the default: until the UI calls
/// this with `true`, nothing looks for Discord at all.
#[cfg(windows)]
#[tauri::command]
fn discord_enable(d: State<'_, discord::Discord>, on: bool) {
    d.enable(on);
}

/// What Discord should show; None clears it.
#[cfg(windows)]
#[tauri::command]
fn discord_set(d: State<'_, discord::Discord>, playing: Option<discord::Playing>) {
    d.show(playing);
}

/// Brings the big window back from the tray (and puts the mini player away).
#[cfg(windows)]
fn restore_from_tray(app: &AppHandle) {
    if let Some(mini) = app.get_webview_window("mini") {
        if mini.is_visible().unwrap_or(false) {
            park(&mini, true);
            let _ = app.emit("mini-hidden", ());
        }
    }
    let _ = show_main(app.clone());
}

#[cfg(windows)]
fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Открыть SoundClaude", true, None::<&str>)?;
    let mini = MenuItem::with_id(app, "mini", "Мини-плеер", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "toggle", "Пауза / продолжить", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "Следующий трек", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[
        &show, &mini,
        &PredefinedMenuItem::separator(app)?,
        &toggle, &next,
        &PredefinedMenuItem::separator(app)?,
        &quit,
    ])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("SoundClaude")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| match ev.id.as_ref() {
            "show" => restore_from_tray(app),
            "quit" => app.exit(0),
            // the main window owns the player and the mini player's settings
            other => { let _ = app.emit("tray", other.to_string()); }
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                restore_from_tray(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg(windows)]
pub fn run() {
    tauri::Builder::default()
        // Starting SoundClaude again (Start menu, shortcut, autostart) brings the
        // running one back from the tray instead of opening a second player.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| restore_from_tray(app)))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--autostart"])))
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage(Sc::new(dir));
            app.manage(pair::Pair::default());
            app.manage(discord::Discord::new(app.handle().clone()));
            build_tray(app)?;
            // Asks the UI to look for new tracks of followed artists. From
            // here, because timers in a hidden page are slowed down.
            let ticker = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(40));
                loop {
                    let _ = ticker.emit("releases-tick", ());
                    std::thread::sleep(std::time::Duration::from_secs(20 * 60));
                }
            });
            // The main window starts hidden so it never flashes before the UI
            // decides between it and the mini player; show it anyway if the UI
            // has not done so in a few seconds.
            let handle = app.handle().clone();
            // Measurement hook (debug builds only): SC_TEST=play starts playback,
            // SC_TEST=play,hide also hides the main window like the tray does.
            #[cfg(debug_assertions)]
            if let Ok(test) = std::env::var("SC_TEST") {
                let h = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(12));
                    if test.contains("play") { let _ = h.emit("tray", "toggle"); }
                    if test.contains("hide") {
                        std::thread::sleep(std::time::Duration::from_secs(2));
                        if let Some(w) = h.get_webview_window("main") { park(&w, true); }
                    }
                });
            }
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(6));
                let shown = |l: &str| handle.get_webview_window(l).and_then(|w| w.is_visible().ok()).unwrap_or(false);
                if !WINDOW_DECIDED.load(Ordering::Relaxed) && !shown("main") && !shown("mini") {
                    let _ = show_main(handle.clone());
                }
            });
            Ok(())
        })
        // Closing hides to the tray; with that off, closing any window quits.
        .on_window_event(|w, ev| {
            if let WindowEvent::CloseRequested { api, .. } = ev {
                if ["overlay", "link", "wall"].contains(&w.label()) {
                    return;
                }
                if CLOSE_TO_TRAY.load(Ordering::Relaxed) {
                    api.prevent_close();
                    if let Some(ww) = w.app_handle().get_webview_window(w.label()) {
                        park(&ww, true);
                    } else {
                        let _ = w.hide();
                    }
                } else {
                    // the other window is hidden: closing either one quits
                    w.app_handle().exit(0);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            status,
            browsers,
            login,
            login_token,
            wallpaper::wall_set,
            pair::qr,
            pair::pair_start,
            pair::pair_stop,
            pair::pair_frame,
            pair::pair_allow,
            pair::pair_send,
            check_update,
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
            quit,
            mini_close,
            set_close_to_tray,
            set_tray_tooltip,
            discord_enable,
            discord_set,
            data_load,
            data_save,
            hotkeys_set,
            update_install,
            offline::offline_save,
            offline::track_audio,
            extras::save_clip,
            offline::offline_list,
            offline::offline_read,
            offline::offline_remove,
            overlay::overlay_show,
            overlay::overlay_get,
            linkcard::link_watch,
            linkcard::link_show,
            linkcard::link_get,
            linkcard::link_act,
            duck::duck_set,
            extras::resolve_link,
            extras::lyrics_search,
            extras::lastfm_status,
            extras::lastfm_start,
            extras::lastfm_finish,
            extras::lastfm_disconnect,
            extras::lastfm_send,
            extras::notify,
            extras::save_picture
        ])
        .run(tauri::generate_context!())
        .expect("error while running SoundClaude");
}

#[cfg(all(test, windows))]
mod tests {
    use super::version_key;

    #[test]
    fn versions() {
        assert!(version_key("v0.2.0") > version_key("0.1.0"));
        assert!(version_key("v0.1.10") > version_key("0.1.9"));
        assert!(version_key("v1.0.0") > version_key("0.9.9"));
        assert!(version_key("v0.1.0") <= version_key("0.1.0"));
    }
}

#[cfg(target_os = "android")]
#[tauri::mobile_entry_point]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage(Sc::new(dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            status, login_token, logout, api_get, api_send, resolve_stream, waveform,
            open_external, data_load, data_save,
            offline::offline_save, offline::offline_list, offline::offline_read,
            offline::offline_remove, offline::track_audio, extras::resolve_link,
            extras::lyrics_search, extras::lastfm_status, extras::lastfm_start,
            extras::lastfm_finish, extras::lastfm_disconnect, extras::lastfm_send,
            extras::notify, extras::save_picture, extras::save_clip
        ])
        .run(tauri::generate_context!())
        .expect("failed to run SoundClaude on Android");
}
