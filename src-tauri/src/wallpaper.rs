//! Live wallpaper: a window that Explorer keeps between the desktop picture and
//! the icons. Windows has no official way to put one there; this is the same
//! undocumented message to "Progman" every wallpaper program relies on.
//! The page (ui/wall.html) has no commands at all: the main window talks to it
//! over a BroadcastChannel (ui/js/wall.js). Only the primary monitor.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

static ON: AtomicBool = AtomicBool::new(false);
static WATCHED: AtomicBool = AtomicBool::new(false);
static CHANGE: std::sync::Mutex<()> = std::sync::Mutex::new(());

// async: creating a window from a synchronous command deadlocks on Windows
#[tauri::command]
pub async fn wall_set(app: AppHandle, on: bool) -> Result<(), String> {
    let _change = CHANGE.lock().unwrap_or_else(|e| e.into_inner());
    ON.store(on, Ordering::SeqCst);
    if !on {
        if let Some(w) = app.get_webview_window("wall") {
            let _ = w.destroy();
        }
        return Ok(());
    }
    if app.get_webview_window("wall").is_none() {
        if let Err(e) = open(&app) {
            ON.store(false, Ordering::SeqCst);
            return Err(e);
        }
    }
    if !WATCHED.swap(true, Ordering::SeqCst) {
        std::thread::spawn(move || watch(app));
    }
    Ok(())
}

fn open(app: &AppHandle) -> Result<(), String> {
    let e = |e: tauri::Error| e.to_string();
    let m = app.primary_monitor().map_err(e)?.ok_or("wall_failed")?;
    let host = win::host().ok_or("wall_failed")?;
    let mut b = WebviewWindowBuilder::new(app, "wall", WebviewUrl::App("wall.html".into()));
    // WebView2 refuses a second window whose arguments differ from the first one's
    if let Some(args) = app.config().app.windows.first().and_then(|c| c.additional_browser_args.clone()) {
        b = b.additional_browser_args(&args);
    }
    let w = b
        .title("SoundClaude")
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(false)
        .build()
        .map_err(e)?;
    let hwnd = w.hwnd().map_err(e)?.0 as isize;
    if !win::attach(hwnd, host, rect(&m)) {
        let _ = w.destroy();
        return Err("wall_failed".into());
    }
    crate::park_with(&w, false, false);
    Ok(())
}

fn rect(m: &tauri::Monitor) -> [i32; 4] {
    let (p, s) = (m.position(), m.size());
    [p.x, p.y, s.width as i32, s.height as i32]
}

/// Once a second: tells the page's owner when nobody can see the desktop,
/// follows a change of resolution, and comes back after Explorer restarts
/// (which takes our window down with it).
fn watch(app: AppHandle) {
    let (mut covered, mut place) = (None, None);
    loop {
        std::thread::sleep(std::time::Duration::from_secs(1));
        let _change = CHANGE.lock().unwrap_or_else(|e| e.into_inner());
        if !ON.load(Ordering::SeqCst) {
            (covered, place) = (None, None);
            continue;
        }
        let Some(m) = app.primary_monitor().ok().flatten() else { continue };
        let r = rect(&m);
        let hwnd = app.get_webview_window("wall").and_then(|w| w.hwnd().ok()).map(|h| h.0 as isize);
        match hwnd {
            Some(h) if win::alive(h) => {
                if place.is_some_and(|p| p != r) {
                    win::place(h, r);
                }
                place = Some(r);
            }
            _ => {
                if let Some(w) = app.get_webview_window("wall") {
                    let _ = w.destroy();
                } else if open(&app).is_ok() && !ON.load(Ordering::SeqCst) {
                    // turned off while it was opening
                    if let Some(w) = app.get_webview_window("wall") {
                        let _ = w.destroy();
                    }
                }
                continue;
            }
        }
        let now = win::covered(r);
        if covered != Some(now) {
            covered = Some(now);
            let _ = app.emit_to("main", "wall-covered", now);
        }
    }
}

mod win {
    use windows_sys::core::w;
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, POINT, RECT};
    use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows_sys::Win32::Graphics::Gdi::MapWindowPoints;
    use windows_sys::Win32::UI::WindowsAndMessaging::*;

    const NONE: HWND = std::ptr::null_mut();

    /// The parent for our window and, where the icons share that parent, the
    /// icons' window, which must stay above ours.
    pub fn host() -> Option<(isize, isize)> {
        unsafe {
            let progman = FindWindowW(w!("Progman"), std::ptr::null());
            if progman.is_null() {
                return None;
            }
            // "make a separate layer for the picture", what Windows itself does to fade wallpapers
            let mut r = 0usize;
            SendMessageTimeoutW(progman, 0x052C, 0xD, 1, SMTO_NORMAL, 1000, &mut r);
            // Windows 11 24H2 and later: the layers are children of Progman itself
            let icons = FindWindowExW(progman, NONE, w!("SHELLDLL_DefView"), std::ptr::null());
            if !icons.is_null() {
                return Some((progman as isize, icons as isize));
            }
            // before that: the WorkerW right behind the one that holds the icons
            let mut worker = 0isize;
            EnumWindows(Some(find), &mut worker as *mut isize as LPARAM);
            (worker != 0).then_some((worker, 0))
        }
    }

    unsafe extern "system" fn find(h: HWND, out: LPARAM) -> BOOL {
        if FindWindowExW(h, NONE, w!("SHELLDLL_DefView"), std::ptr::null()).is_null() {
            return 1;
        }
        *(out as *mut isize) = FindWindowExW(NONE, h, w!("WorkerW"), std::ptr::null()) as isize;
        0
    }

    pub fn attach(h: isize, (parent, icons): (isize, isize), r: [i32; 4]) -> bool {
        unsafe {
            let w = h as HWND;
            let style = GetWindowLongPtrW(w, GWL_STYLE);
            // with a caption left in the style, Windows paints a frame onto the
            // desktop's own layer when the window goes, and it stays there
            let frame = WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX;
            SetWindowLongPtrW(w, GWL_STYLE, (style & !(frame as isize)) | WS_CHILD as isize);
            if icons != 0 {
                // the new desktop only shows layered children
                SetWindowLongPtrW(w, GWL_EXSTYLE, GetWindowLongPtrW(w, GWL_EXSTYLE) | WS_EX_LAYERED as isize);
                SetLayeredWindowAttributes(w, 0, 255, LWA_ALPHA);
            }
            if SetParent(w, parent as HWND).is_null() {
                return false;
            }
            if icons != 0 {
                SetWindowPos(w, icons as HWND, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
        }
        place(h, r);
        true
    }

    /// Screen coordinates; the parent starts at the corner of the leftmost monitor.
    pub fn place(h: isize, [x, y, cx, cy]: [i32; 4]) {
        unsafe {
            let mut p = POINT { x, y };
            MapWindowPoints(NONE, GetParent(h as HWND), &mut p, 1);
            SetWindowPos(h as HWND, NONE, p.x, p.y, cx, cy, SWP_NOZORDER | SWP_NOACTIVATE);
        }
    }

    pub fn alive(h: isize) -> bool {
        unsafe { IsWindow(h as HWND) != 0 }
    }

    /// A maximized or full-screen window hides the whole monitor.
    pub fn covered(r: [i32; 4]) -> bool {
        let mut s = (r, false);
        unsafe { EnumWindows(Some(covers), &mut s as *mut ([i32; 4], bool) as LPARAM) };
        s.1
    }

    unsafe extern "system" fn covers(h: HWND, out: LPARAM) -> BOOL {
        let s = &mut *(out as *mut ([i32; 4], bool));
        if IsWindowVisible(h) == 0 || IsIconic(h) != 0 {
            return 1;
        }
        // see-through layers of recorders and game overlays cover nothing
        let ex = GetWindowLongPtrW(h, GWL_EXSTYLE) as u32;
        if ex & (WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_NOACTIVATE) != 0 {
            return 1;
        }
        let mut cloaked = 0u32;
        DwmGetWindowAttribute(h, DWMWA_CLOAKED as u32, &mut cloaked as *mut u32 as _, 4);
        let mut b: RECT = std::mem::zeroed();
        if cloaked != 0 || GetWindowRect(h, &mut b) == 0 {
            return 1;
        }
        let [x, y, cx, cy] = s.0;
        let full = b.left <= x && b.top <= y && b.right >= x + cx && b.bottom >= y + cy;
        let (mx, my) = ((b.left + b.right) / 2, (b.top + b.bottom) / 2);
        let here = mx >= x && mx < x + cx && my >= y && my < y + cy;
        if !(full || here && IsZoomed(h) != 0) {
            return 1;
        }
        let mut name = [0u16; 16];
        let n = GetClassNameW(h, name.as_mut_ptr(), 16).max(0) as usize;
        let name = String::from_utf16_lossy(&name[..n]);
        if name == "Progman" || name == "WorkerW" {
            return 1;
        }
        s.1 = true;
        0
    }
}
