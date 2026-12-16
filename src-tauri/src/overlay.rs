//! A small card with the new track that appears over a game (or any other
//! program) for a few seconds. It never takes focus or clicks.

use serde_json::Value;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

const W: f64 = 340.0;
const H: f64 = 92.0;
static CARD: Mutex<Value> = Mutex::new(Value::Null);
static TURN: AtomicU64 = AtomicU64::new(0);

/// What the card should say; its page asks for this when it has loaded.
#[tauri::command]
pub fn overlay_get() -> Value {
    CARD.lock().map(|c| c.clone()).unwrap_or(Value::Null)
}

// async: creating a window from a synchronous command deadlocks on Windows
#[tauri::command]
pub async fn overlay_show(app: AppHandle, card: Value, force: bool) -> Result<bool, String> {
    let visible_focused = |label: &str| {
        app.get_webview_window(label)
            .is_some_and(|w| w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false))
    };
    let mini_up = app.get_webview_window("mini").is_some_and(|w| w.is_visible().unwrap_or(false));
    if !force && (visible_focused("main") || mini_up) {
        return Ok(false);
    }
    let e = |e: tauri::Error| e.to_string();
    // whoever has the keyboard now must still have it afterwards
    #[cfg(windows)]
    let front = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() } as isize;
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    if let Ok(mut c) = CARD.lock() {
        *c = card;
    }
    let w = match app.get_webview_window("overlay") {
        Some(w) => w,
        None => {
            let mut b = WebviewWindowBuilder::new(&app, "overlay", WebviewUrl::App("overlay.html".into()));
            // WebView2 refuses a second window whose arguments differ from the first one's
            if let Some(args) = app.config().app.windows.first().and_then(|c| c.additional_browser_args.clone()) {
                b = b.additional_browser_args(&args);
            }
            b.title("SoundClaude")
            .inner_size(W, H)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .closable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .focused(false)
            .focusable(false)
            .visible(false)
            .build()
            .map_err(e)?
        }
    };
    let _ = w.set_ignore_cursor_events(true);
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or(app.primary_monitor().map_err(e)?);
    if let Some(m) = monitor {
        let k = m.scale_factor();
        let (pos, size) = (m.position(), m.size());
        let _ = w.set_position(PhysicalPosition::new(
            pos.x + size.width as i32 - ((W + 18.0) * k) as i32,
            pos.y + (18.0 * k) as i32,
        ));
    }
    crate::park_with(&w, false, false);
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::*;
        if let Ok(h) = w.hwnd() {
            SetWindowPos(h.0 as _, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            // creating the webview the first time can still grab the focus
            if front != 0 && GetForegroundWindow() as isize == h.0 as isize {
                SetForegroundWindow(front as _);
            }
        }
    }
    let _ = app.emit_to("overlay", "overlay-card", ());
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(3600)).await;
        if TURN.load(Ordering::SeqCst) == turn {
            crate::park_with(&w, true, false);
        }
    });
    Ok(true)
}
