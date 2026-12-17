//! A SoundCloud link copied in another program brings up a small card with
//! "play / to the queue / like". The clipboard is looked at only when it
//! changes, and only a SoundCloud address ever leaves this file. A copy that
//! a password manager marked as private is not read.

use serde_json::Value;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, Once};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

const W: f64 = 360.0;
const H: f64 = 148.0;
static ON: AtomicBool = AtomicBool::new(false);
static START: Once = Once::new();
static CARD: Mutex<Value> = Mutex::new(Value::Null);
static TURN: AtomicU64 = AtomicU64::new(0);

#[tauri::command]
pub fn link_watch(app: AppHandle, on: bool) {
    ON.store(on, Ordering::Relaxed);
    if on {
        START.call_once(|| {
            std::thread::spawn(move || watch(app));
        });
    }
}

/// The first SoundCloud address in a copied text, if it is a short text.
fn find_link(text: &str) -> Option<String> {
    if text.len() > 2000 {
        return None;
    }
    text.split_whitespace()
        .map(|w| w.trim_matches(|c: char| "<>()[]\"'«»,;!".contains(c)))
        .filter(|w| w.contains("soundcloud.com/"))
        .find_map(crate::extras::soundcloud_url)
        .map(|u| u.to_string())
}

#[cfg(windows)]
fn watch(app: AppHandle) {
    use windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber;
    let mut seen = unsafe { GetClipboardSequenceNumber() };
    loop {
        std::thread::sleep(std::time::Duration::from_millis(500));
        let now = unsafe { GetClipboardSequenceNumber() };
        if now == seen {
            continue;
        }
        seen = now;
        if !ON.load(Ordering::Relaxed) {
            continue;
        }
        // copied inside SoundClaude: the user does not need to be told
        if app.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false)) {
            continue;
        }
        if let Some(url) = read_text().as_deref().and_then(find_link) {
            let _ = app.emit_to("main", "clip-link", url);
        }
    }
}

#[cfg(windows)]
fn read_text() -> Option<String> {
    use windows_sys::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, OpenClipboard};
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    const CF_UNICODETEXT: u32 = 13;
    unsafe {
        // the program that just copied may still hold the clipboard for a moment
        let mut open = false;
        for _ in 0..5 {
            if OpenClipboard(std::ptr::null_mut()) != 0 {
                open = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(40));
        }
        if !open {
            return None;
        }
        let mut out = None;
        let h = if private_copy() { std::ptr::null_mut() } else { GetClipboardData(CF_UNICODETEXT) };
        if !h.is_null() {
            let p = GlobalLock(h) as *const u16;
            if !p.is_null() {
                let max = (GlobalSize(h) / 2).min(2100);
                let all = std::slice::from_raw_parts(p, max);
                let len = all.iter().position(|&c| c == 0).unwrap_or(max);
                out = Some(String::from_utf16_lossy(&all[..len]));
                GlobalUnlock(h);
            }
        }
        CloseClipboard();
        out
    }
}

/// Password managers mark what they copy so that clipboard watchers leave it
/// alone: such a copy is not read at all. Call with the clipboard open.
#[cfg(windows)]
unsafe fn private_copy() -> bool {
    use windows_sys::Win32::System::DataExchange::{GetClipboardData, IsClipboardFormatAvailable, RegisterClipboardFormatW};
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    let format = |name: &str| {
        let w: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
        RegisterClipboardFormatW(w.as_ptr())
    };
    for name in ["ExcludeClipboardContentFromMonitorProcessing", "Clipboard Viewer Ignore"] {
        let f = format(name);
        if f != 0 && IsClipboardFormatAvailable(f) != 0 {
            return true;
        }
    }
    // a DWORD 0 here means "keep this out of the clipboard history": a secret
    for name in ["CanIncludeInClipboardHistory", "CanUploadToCloudClipboard"] {
        let f = format(name);
        if f == 0 || IsClipboardFormatAvailable(f) == 0 {
            continue;
        }
        let h = GetClipboardData(f);
        if h.is_null() {
            return true;
        }
        let p = GlobalLock(h) as *const u32;
        let zero = p.is_null() || GlobalSize(h) < 4 || p.read_unaligned() == 0;
        if !p.is_null() {
            GlobalUnlock(h);
        }
        if zero {
            return true;
        }
    }
    false
}

#[cfg(not(windows))]
fn watch(_app: AppHandle) {}

#[tauri::command]
pub fn link_get() -> Value {
    CARD.lock().map(|c| c.clone()).unwrap_or(Value::Null)
}

/// A button on the card. The main window does the work; the card goes away.
#[tauri::command]
pub fn link_act(app: AppHandle, act: String) -> Result<(), String> {
    if !matches!(act.as_str(), "play" | "queue" | "like" | "close") {
        return Err("bad_act".into());
    }
    TURN.fetch_add(1, Ordering::SeqCst);
    if let Some(w) = app.get_webview_window("link") {
        crate::park_with(&w, true, false);
    }
    if act != "close" {
        let _ = app.emit_to("main", "link-act", act);
    }
    Ok(())
}

// async: creating a window from a synchronous command deadlocks on Windows
#[tauri::command]
pub async fn link_show(app: AppHandle, card: Value) -> Result<(), String> {
    let e = |e: tauri::Error| e.to_string();
    #[cfg(windows)]
    let front = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() } as isize;
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    if let Ok(mut c) = CARD.lock() {
        *c = card;
    }
    let w = match app.get_webview_window("link") {
        Some(w) => w,
        None => {
            let mut b = WebviewWindowBuilder::new(&app, "link", WebviewUrl::App("link.html".into()));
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
                .visible(false)
                .build()
                .map_err(e)?
        }
    };
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or(app.primary_monitor().map_err(e)?);
    if let Some(m) = monitor {
        let k = m.scale_factor();
        let a = m.work_area();
        let _ = w.set_position(PhysicalPosition::new(
            a.position.x + a.size.width as i32 - ((W + 14.0) * k) as i32,
            a.position.y + a.size.height as i32 - ((H + 14.0) * k) as i32,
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
    let _ = app.emit_to("link", "link-card", ());
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(9)).await;
        if TURN.load(Ordering::SeqCst) == turn {
            crate::park_with(&w, true, false);
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::find_link;

    #[test]
    fn only_soundcloud_addresses_are_taken() {
        assert_eq!(find_link("глянь https://soundcloud.com/a/b, топ").as_deref(), Some("https://soundcloud.com/a/b"));
        assert_eq!(find_link("<https://on.soundcloud.com/AbC12>").as_deref(), Some("https://on.soundcloud.com/AbC12"));
        assert_eq!(find_link("https://evil.example/soundcloud.com/a"), None);
        assert_eq!(find_link("мой пароль qwerty123"), None);
        assert_eq!(find_link("https://soundcloud.com.evil.example/a"), None);
    }
}
